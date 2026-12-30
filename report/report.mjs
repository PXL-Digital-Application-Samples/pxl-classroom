#!/usr/bin/env node
// PXL Classroom - deadline report generator.
//
// Reads observations, acceptances, repository records, and overrides for a
// given assignment and produces:
//   - reports/<id>.json - structured deadline report
//   - reports/<id>.csv  - CSV export (one row per student)
//   - reports/dashboard.json - aggregated dashboard data
//
// The report classifies each student's submission as on-time, late, or
// no-submission based on the observation evidence. It does NOT treat Git
// commit dates as authoritative.
//
// Inputs via env: ASSIGNMENT_ID, DATA_DIR, OUTPUT_FORMAT
// Outputs via GITHUB_OUTPUT: student_count, on_time_count, late_count, outcome

import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { loadYaml } from "../lib/yaml.mjs";
import { buildDashboardEntry, pruneMissingAssignments } from "../lib/dashboard-aggregate.mjs";
import { ASSIGNMENTS_DIR } from "../lib/control-layout.mjs";
import { REPORT_SOURCE_DIRS } from "../lib/report-freshness.mjs";
import { validateAgainst } from "../lib/validate.mjs";
import { csvCell } from "../lib/csv-cell.mjs";
import { REPORT_ROW_COLUMNS } from "../lib/report-csv.mjs";
import { effectiveDeadlineFor, indexOverrides } from "../lib/effective-deadline.mjs";
// GitHub logins are case-insensitive, so every index below is keyed lowercased
// and the spelling shown is chosen separately. See lib/github-login.mjs for the
// row-doubling this prevents.
import { displayLogins, indexByLogin, normalizeLogin } from "../lib/github-login.mjs";
import { ROSTER_PATH } from "../lib/roster-entries.mjs";
import { normalizeRosterMode } from "../lib/roster-mode.mjs";
import { assignmentAdmitsStudent, restrictsCohort } from "../lib/cohort.mjs";
import { CLAIM_ADDRESS_FORMAT, CLAIM_DOMAINS, CONTROL_REPO } from "../lib/deployment.mjs";
import { addressFormatAllowed, domainAllowed, resolveAddressFormat, resolveClaimDomains } from "../lib/claim.mjs";
import { teamRepresentative } from "../lib/team-representative.mjs";
import { addedCommits, starterFor, unstartedRepo } from "../lib/starter-commit.mjs";
import { preservationStatus, preservesSnapshot } from "../lib/preservation-status.mjs";
import { classifySubmission } from "../lib/submission-status.mjs";

async function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `${name}=${value ?? ""}\n`);
}
async function summaryMd(md) {
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

/**
 * The control-repository commit this report is computed from, or null.
 *
 * What a delete compares with the newest commit to the report's sources
 * (lib/report-freshness.mjs). A timestamp cannot answer that: a regeneration
 * that checks out before a finalize pushes and finishes after it stamps a later
 * `generated_at` over pre-deadline data.
 *
 * NULL when the sources in the checkout differ from that commit - the finalize
 * job runs this over observations and a lockdown record it has not committed
 * yet, so HEAD would be a claim about data the report did not read. And null
 * outside a git checkout. Absent reads as "not known to be current", which is
 * the safe direction.
 */
function derivedFromCommit(dataDir, assignmentId) {
  const git = (args) => spawnSync("git", ["-C", dataDir, ...args], { encoding: "utf8" });
  const head = git(["rev-parse", "HEAD"]);
  const sha = head.status === 0 ? head.stdout.trim() : "";
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  const dirty = git(["status", "--porcelain", "--", ...REPORT_SOURCE_DIRS(assignmentId)]);
  if (dirty.status !== 0 || dirty.stdout.trim() !== "") return null;
  return sha;
}

async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, "utf-8"));
  } catch {
    return null;
  }
}

// A file that will not parse is DROPPED, and it has to say so.
//
// This reads overrides/, acceptances/, repositories/ and observations/, and a
// silent drop means something different and bad in each: a lost override is a
// student's extension vanishing, a lost observation is missing evidence, a lost
// acceptance is a student absent from their own cohort report.
//
// The override case is the sharp one. lockdown.mjs's reader logs a failure line
// for exactly this, on the reasoning that an unreadable extension file is the
// only trace a lecturer would have - but this reader stayed quiet, so a file
// readable by one and not the other produced the divergence that made
// extensions worth fixing in the first place: the report telling a lecturer the
// extension was running while lockdown demoted the student anyway.
//
// An ABSENT directory is still simply "none" - git cannot store an empty one,
// and most assignments have no overrides at all.
// `preservation.json` lives in the SAME directory as a student's observations
// and is not one. It carries no `observed_at` and no `sha`, so read as an
// observation it sorts nowhere in particular and then blanks
// `latest_observed_sha` / `latest_observed_at` on its way past.
//
// There WAS a guard - `if (obs.collection_type === "preservation") continue` -
// and it never matched anything: preserve.mjs has never written that field.
// A guard whose anchor does not exist checks nothing, silently. Excluded by
// the one thing that actually identifies the document, its filename, which is
// the same constant the read a few hundred lines below joins.
//
// Seen on a live drill (2026-09-08): the two students with a preservation
// record had no `latest_observed_sha` at all, and the one whose record had been
// lost to a failed push had one. The same natural experiment, run by accident.
const PRESERVATION_FILE = "preservation.json";

async function readDirJsonFiles(dir, { exclude = null } = {}) {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json") && f !== exclude);
  const results = [];
  for (const f of files) {
    const data = await readJsonSafe(join(dir, f));
    if (data) results.push(data);
    else console.error(`[warn] unreadable, skipped: ${join(dir, f)}`);
  }
  return results;
}

async function main() {
  const assignmentId = process.env.ASSIGNMENT_ID;
  const dataDir = process.env.DATA_DIR || ".";
  const outputFormat = process.env.OUTPUT_FORMAT || "both";

  if (!assignmentId) {
    console.error("[FAIL] ASSIGNMENT_ID is required");
    await setOutput("outcome", "fail:validation");
    process.exit(1);
  }

  // Load assignment definition
  const assignmentPath = join(dataDir, "assignments", `${assignmentId}.yml`);
  if (!existsSync(assignmentPath)) {
    console.error(`[FAIL] Assignment not found: ${assignmentPath}`);
    await setOutput("outcome", "fail:no-assignment");
    process.exit(1);
  }
  const assignment = await loadYaml(assignmentPath);

  // Load roster (now that we have a real YAML parser, arrays parse correctly)
  const rosterPath = join(dataDir, ROSTER_PATH);
  let roster = [];
  if (existsSync(rosterPath)) {
    const rosterData = await loadYaml(rosterPath);
    if (Array.isArray(rosterData?.students)) roster = rosterData.students;
  }

  // THIS ASSIGNMENT'S COHORT, not the whole organization's.
  //
  // The roster is org-wide and unaccepted roster students are folded into the
  // population below, so that a dashboard reads "15 of 22 accepted" rather than
  // counting only the people already in. Once an assignment names its class
  // groups, the other sections' students are not part of its 22 - leaving them
  // in would report a cohort of 40 as half-finished for ever, because 20 of
  // them were never invited.
  //
  // Only the ROSTER-derived half is narrowed. A student who somehow accepted is
  // always reported: the report says what happened, and quietly dropping a row
  // because it should not have happened is how you never find out that it did.
  if (restrictsCohort(assignment)) {
    roster = roster.filter((s) => assignmentAdmitsStudent(assignment, s));
  }

  const rosterByLogin = indexByLogin(roster);

  // Load acceptances
  const acceptances = await readDirJsonFiles(
    join(dataDir, "acceptances", assignmentId)
  );
  const acceptanceByLogin = indexByLogin(acceptances);

  // Every student's CURRENT address binding, org-wide (students/claims/), by
  // github_id and by login. What they confirmed last outranks the copy their
  // acceptance froze: a re-confirmation is how a stale address gets fixed.
  const claims = await readDirJsonFiles(join(dataDir, "students", "claims"));
  const claimById = new Map(claims.filter((c) => Number.isInteger(c?.github_id)).map((c) => [c.github_id, c]));
  const claimByLogin = indexByLogin(claims);
  // Judged against THIS assignment's rules today, never against the flag the
  // binding was written with: the binding is org-wide and may come from an
  // assignment with other domains, and the hub re-asks by today's rules.
  // The form only where the address is the student's own word - `open`. Under
  // `claim` the roster registered it and the gate admits it whatever its form;
  // under `enforced` no address was asked for. Flagging either would prompt a
  // lecturer to chase students the gate never asks again.
  // The domains likewise, except under `enforced`, where no address is asked
  // for and the flag is true (nothing to flag) - judged against the default
  // domains there, a binding made on an assignment with `claim_domains: []`
  // read "outside the allowed domains" on one that never asked.
  const addressAsked = normalizeRosterMode(assignment.roster_mode) !== "enforced";
  const claimDomains = resolveClaimDomains(assignment, CLAIM_DOMAINS);
  const addressFormat = normalizeRosterMode(assignment.roster_mode) === "open"
    ? resolveAddressFormat(assignment, CLAIM_ADDRESS_FORMAT)
    : null;

  // Load repository records
  const repos = await readDirJsonFiles(
    join(dataDir, "repositories", assignmentId)
  );
  const repoByLogin = indexByLogin(repos);

  // Load observations.
  //
  // The DIRECTORY name is kept beside the parsed documents: it is the spelling
  // lockdown.mjs wrote and the only one `preservation.json` can be found under,
  // so it cannot be reconstructed from the normalised key.
  const obsDir = join(dataDir, "observations", assignmentId);
  const observationsByLogin = new Map();
  const obsDirNameByLogin = new Map();
  if (existsSync(obsDir)) {
    const loginDirs = await readdir(obsDir);
    for (const dirName of loginDirs) {
      const key = normalizeLogin(dirName);
      if (!key) continue;
      const loginPath = join(obsDir, dirName);
      const obs = await readDirJsonFiles(loginPath, { exclude: PRESERVATION_FILE });
      observationsByLogin.set(
        key,
        obs.sort((a, b) => new Date(a.observed_at) - new Date(b.observed_at))
      );
      obsDirNameByLogin.set(key, dirName);
    }
  }

  // Load overrides
  const overrides = await readDirJsonFiles(
    join(dataDir, "overrides", assignmentId)
  );
  const overrideByLogin = indexOverrides(overrides);

  // THE LOCKDOWN RECORD IS THE AUTHORITY ON WHEN WRITES STOPPED.
  //
  // The report used to take `lock_down_at` from the lockdown OBSERVATION's
  // `observed_at` - which is when the nightly happened to look, not when the
  // student stopped being able to push. Those are the same only when the
  // nightly is what froze them; with a deadline sentinel they are hours apart,
  // and the record already carries the right instant (per target, credited to a
  // fired sentinel). Nothing read it, so that correctness was invisible.
  //
  // It also carries the freeze DELAY, which is the number the preservation
  // banner claims to show and did not have.
  const lockdownRecord = await readJsonSafe(
    join(dataDir, "lockdowns", assignmentId, "lockdown-record.json")
  );
  const lockdownByLogin = indexByLogin(lockdownRecord?.results || []);

  // WHO WAS LET BACK IN. Nothing here read `lockdowns/<id>/unlocked/` at all, so
  // a student a lecturer had deliberately reopened still reported `locked` -
  // the report saying the opposite of what the lecturer did, on the document a
  // grade dispute is read from months later.
  //
  // One file per student, because the lockdown record is rewritten whole by the
  // next finalize pass and a reopened student is skipped by it: their row is
  // gone from the record while this file survives. That makes it the ONLY
  // durable statement that the reopen happened.
  const unlockedByLogin = indexByLogin(
    await readDirJsonFiles(join(dataDir, "lockdowns", assignmentId, "unlocked")),
  );
  // ...and a reopen that ended: Lock again removes the record above and keeps
  // it under relocked/<login>/ with when it ended (R6-13). The newest per
  // student, so a row can say they could push from then to then.
  const relockedByLogin = new Map();
  const relockedRoot = join(dataDir, "lockdowns", assignmentId, "relocked");
  if (existsSync(relockedRoot)) {
    for (const dir of await readdir(relockedRoot)) {
      for (const doc of await readDirJsonFiles(join(relockedRoot, dir))) {
        const key = normalizeLogin(doc?.github_login);
        if (!key || !doc?.relocked_at) continue;
        const prev = relockedByLogin.get(key);
        if (!prev || Date.parse(doc.relocked_at) > Date.parse(prev.relocked_at)) relockedByLogin.set(key, doc);
      }
    }
  }

  // Load teams (for group assignments)
  const teams = await readDirJsonFiles(
    join(dataDir, "teams", assignmentId)
  );
  const teamBySlug = new Map(teams.map((t) => [t.team_slug, t]));
  const teamByMemberLogin = new Map();
  for (const t of teams) {
    for (const m of t.members || []) {
      teamByMemberLogin.set(normalizeLogin(m), t);
    }
  }

  // Build per-student report.
  // Include roster students who haven't accepted yet so the dashboard shows
  // the full population, not just the active acceptors.
  //
  // ONE ROW PER ACCOUNT, not one per spelling. The four indexes are keyed
  // lowercased, so a roster entry a lecturer typed as `Alice-PXL` and the
  // acceptance GitHub dispatched as `alice-pxl` are the same student here -
  // they used to be two, and the accepted one carried no name or student
  // number. The SHOWN spelling comes from GitHub where we have it, and falls
  // back to the roster's only when the student has not accepted.
  //
  // NOT UNDER `open`. There the roster invites nobody - anyone with the link
  // may accept, and the form offers no cohort for that reason (lib/cohort.mjs)
  // - so its students are not this assignment's population. Folding them in
  // listed every student the organization had ever promoted as "Not accepted"
  // / "No submission" on an open test assignment (PXL-Automation-II,
  // 2627-pe-1-test-1, 2026-09-26): five of last year's exam cohort, never
  // invited. The roster still names the students who DID accept, below.
  const rosterInvites = normalizeRosterMode(assignment.roster_mode) !== "open";
  const displayByLogin = displayLogins(
    acceptances.map((a) => a?.github_login),
    repos.map((r) => r?.github_login),
    obsDirNameByLogin.values(),
    rosterInvites ? roster.map((s) => s?.github_login) : [],
  );
  const allLogins = new Set(displayByLogin.keys());

  const students = [];
  let onTimeCount = 0;
  let lateCount = 0;
  let noSubCount = 0;
  // The worst evidence gap in the cohort, for ONE notification at the end.
  let worstUncertaintySeconds = 0;
  let worstUncertaintyLogin = null;

  for (const key of [...allLogins].sort()) {
    // `key` looks things up; `login` is what a lecturer reads.
    const login = displayByLogin.get(key) ?? key;
    const acceptance = acceptanceByLogin.get(key);
    const currentClaim =
      (Number.isInteger(acceptance?.github_id) ? claimById.get(acceptance.github_id) : null) ?? claimByLogin.get(key) ?? null;
    const repo = repoByLogin.get(key);
    const observations = observationsByLogin.get(key) || [];
    const studentTeam = teamByMemberLogin.get(key) || (acceptance?.team_slug ? teamBySlug.get(acceptance.team_slug) : null);

    // Determine submission status from observations, against the deadline that
    // applies to *this* student (P0-7): the assignment's, moved by any
    // extension granted to them or - on a group assignment, where the team
    // shares one repository - to any of their team-mates.
    //
    // lib/effective-deadline.mjs is the single implementation, shared with
    // lockdown.mjs and find-finalizable.mjs. It must not fork: this file's
    // inline version read a field the Admin Panel stopped writing in June 2026,
    // so every extension silently did nothing here while the lockdown demoted
    // the student anyway.
    const effective = effectiveDeadlineFor(assignment, login, {
      overrides: overrideByLogin,
      team: studentTeam,
    });
    const effectiveDeadline = effective.deadline;

    let lastOnTimeSha = null;
    let lastOnTimeObservedAt = null;
    let firstLateSha = null;
    let firstLateObservedAt = null;
    let latestObservedSha = null;
    let latestObservedAt = null;
    // How that look was made (`collection_type`): the Progress tab says it
    // beside the read time, so a lecturer knows whether the nightly or a
    // Refresh is the last thing that looked.
    let latestObservationType = null;
    let latestCommitCount = null;
    let latestCommitDate = null;
    // Counted by the collector against this student's effective deadline. null
    // means "not known" - an assignment collected before the field existed, or
    // a count the API would not answer - and is deliberately distinct from 0.
    let latestLateCommitCount = null;
    let lateCountSha = null;
    // Whether the head is still only what the repository was given, as the
    // look that saw it judged (`head_provided`, R6-9) - a judgement AT ONE
    // COMMIT, carried only while the observed commit is that one.
    let latestHeadProvided = null;
    let headProvidedSha = null;
    let latestCommitMessage = null;
    let latestAuthorName = null;
    let latestAuthorEmail = null;
    let uncertaintySeconds = null;

    for (const obs of observations) {
      // The preservation record is excluded at load, by filename. The guard
      // that used to sit here read a `collection_type` preserve.mjs has never
      // written - see PRESERVATION_FILE above.

      // Only snapshots are observations. A `tagged-submission` file from the
      // submit tags removed on 2026-10-14 is read as nothing, never as a
      // snapshot (it has no `sha`, and its dates are not the branch's).
      if (obs.type && obs.type !== "snapshot") continue;

      if (obs.commit_count != null) {
        latestCommitCount = obs.commit_count;
      }
      if (obs.commit_date) {
        latestCommitDate = obs.commit_date;
      }
      // A late count is a count AT ONE COMMIT. A later observation that did
      // not count (a Refresh writes null) but saw a NEW commit makes the old
      // number wrong - "0 late commits" beside a late push. Carried forward
      // only while the observed commit is the one it was counted at.
      if (obs.late_commit_count != null) {
        latestLateCommitCount = obs.late_commit_count;
        lateCountSha = obs.sha ?? null;
      } else if (obs.sha && lateCountSha && obs.sha !== lateCountSha) {
        latestLateCommitCount = null;
        lateCountSha = null;
      }
      if (typeof obs.head_provided === "boolean") {
        latestHeadProvided = obs.head_provided;
        headProvidedSha = obs.sha ?? null;
      } else if (obs.sha && headProvidedSha && obs.sha !== headProvidedSha) {
        latestHeadProvided = null;
        headProvidedSha = null;
      }
      if (obs.commit_message) {
        latestCommitMessage = obs.commit_message;
      }
      if (obs.author_name) {
        latestAuthorName = obs.author_name;
      }
      if (obs.author_email) {
        latestAuthorEmail = obs.author_email;
      }

      // An observation with no `observed_at` cannot be placed on the timeline,
      // and every comparison below against `Invalid Date` is false - so it does
      // not become "late", it silently becomes nothing while still overwriting
      // the latest-seen fields above. Skip it and say so.
      if (!obs.observed_at) {
        console.error(`[warn] observation with no observed_at, skipped: ${login}`);
        continue;
      }

      const obsTime = new Date(obs.observed_at);
      latestObservedSha = obs.sha;
      latestObservedAt = obs.observed_at;
      latestObservationType = obs.collection_type ?? null;

      // A LOCKDOWN OBSERVATION IS A SYSTEM EVENT, NOT A SUBMISSION.
      //
      // lockdown.mjs writes one when it freezes a repository, to record WHAT it
      // froze (`collection_type: "lockdown"`). It carries no commit_date, and
      // its observed_at is necessarily after the deadline because that is when
      // lockdown runs - so letting it into the comparison marks every frozen
      // student late on the strength of the system's own clock. It was the
      // source of the false `first_late_sha === last_on_time_sha` rows.
      //
      // Worse, it claims `first_late_sha`, and the `!firstLateSha` guard below
      // then stops a GENUINELY late commit from ever being recorded - which
      // reports a late submission as on-time. Caught by a deliberately-late test
      // commit on 2526-examen-aut2-ek2 (2026-09-02) that the report called
      // on-time 52 hours after the deadline. Failing open is the one direction
      // this must never fail in.
      if (obs.collection_type === "lockdown") continue;

      // THE COMMIT'S OWN TIMESTAMP DECIDES, not when the collector looked.
      //
      // `observed_at` is when the nightly ran. A student who pushes at 13:00 on
      // the deadline day is not SEEN until the run at 00:34 the next morning, so
      // comparing observation time against the deadline marks them late for
      // finishing early. It is exactly the mistake this file already fixed one
      // field over for `lock_down_at` - "when the nightly happened to look, not
      // when the student stopped being able to push" - and the systematic shape
      // is the worst possible one for grading: it penalises precisely the
      // students who work up to the deadline, and nobody else.
      //
      // Measured on PXL-Automation-II/2526-examen-aut2-ek2 (2026-09-02): every
      // student in a finished exam had committed BEFORE the deadline, zero
      // commits existed after it, and the two marked late were the two whose
      // last commit fell between the two nightly runs.
      //
      // `observed_at` remains the fallback when an observation carries no
      // commit_date, and `uncertainty_interval_seconds` below still measures the
      // observation window - so the tamper-evidence the old rule gave is
      // recorded rather than thrown away.
      const commitTime = obs.commit_date ? new Date(obs.commit_date) : null;
      const decidingTime =
        commitTime && !Number.isNaN(commitTime.getTime()) ? commitTime : obsTime;

      if (effectiveDeadline && decidingTime <= effectiveDeadline) {
        lastOnTimeSha = obs.sha;
        lastOnTimeObservedAt = obs.observed_at;
      } else if (effectiveDeadline && decidingTime > effectiveDeadline && !firstLateSha) {
        firstLateSha = obs.sha;
        firstLateObservedAt = obs.observed_at;
      }
    }

    // How stale our last pre-deadline evidence was: the gap between the final
    // on-time observation and the student's own deadline.
    //
    // ONLY ONCE THE DEADLINE HAS PASSED. Before it, this same subtraction is
    // simply the time REMAINING - the deadline minus a recent observation - and
    // calling that "uncertainty" was not a rounding error but a different
    // quantity wearing the name. Live 2026-08-26: an assignment due on the 30th
    // reported "116h" for every student, which was the four days left to run.
    if (effectiveDeadline && lastOnTimeObservedAt && effectiveDeadline <= new Date()) {
      const lastOnTimeTime = new Date(lastOnTimeObservedAt);
      const gapMs = effectiveDeadline - lastOnTimeTime;
      uncertaintySeconds = Math.max(0, gapMs / 1000);
      if (uncertaintySeconds > worstUncertaintySeconds) {
        worstUncertaintySeconds = uncertaintySeconds;
        worstUncertaintyLogin = login;
      }
    }

    // Determine status using the effective (post-override) deadline.
    // A repo with 0 commits or only the single automatic "Initial commit" (commit_count <= 1)
    // represents an unstarted repository where the student submitted no work.
    // One provisioning added to has more commits from the start, and is
    // unstarted while it is still at the commit it was given
    // (lib/starter-commit.mjs).
    const given = starterFor(repo, repos);
    const isUnstarted = unstartedRepo({
      starterSha: given.sha,
      latestSha: latestObservedSha,
      commitCount: latestCommitCount,
      headProvided: headProvidedSha && headProvidedSha === latestObservedSha ? latestHeadProvided : null,
    });
    // A full-history copy's latest commit can be the template's - at the start,
    // and after a fast-forward or a rebase of a prepared branch - and so its
    // author the lecturer, whom the roster harvest (lib/roster-harvest.mjs)
    // would offer as this student. Its authors are not evidence of who the
    // student is, so none is carried. By the records' `full_history`, never by
    // a start being recorded (GitHub's copy plus provisioning's grading
    // workflow records one too), and by the assignment's setting as well, so a
    // copy whose start was never recorded still carries no lecturer as its
    // student (review 2026-10-14).
    const historyCopy = given.fullHistory || assignment.template_full_history === true;

    // LATE ACTIVITY IS A DIFFERENT SHA, NOT A LATER OBSERVATION.
    //
    // Observations are COLLECTOR RUNS, not commits. The nightly, the lockdown
    // pass and preservation all re-read an untouched repository after the
    // deadline and record an observation whose `observed_at` is "now" and whose
    // `sha` is still the student's last on-time commit - so `firstLateSha`
    // comes back equal to `lastOnTimeSha` for a repo nobody touched.
    //
    // The status logic has always known this. The `warnings` array did not, and
    // used the weaker `if (firstLateSha)`, so an entire finished exam cohort was
    // flagged "late activity" while every row's status read "on-time" (reported
    // from live use, PXLAutomation, 2026-09-02). One boolean now, so the two
    // cannot drift apart again.
    const hasLateActivity = Boolean(firstLateSha) && firstLateSha !== lastOnTimeSha;

    // A RECONSTRUCTED SNAPSHOT IS AN ANSWER, AND IT OUTRANKS THE OBSERVATIONS.
    //
    // Observations are collector runs, so `lastOnTimeSha` exists only if some
    // run happened to look while an on-time commit was HEAD. Under
    // `late_policy: block` lockdown does not wait for one: it asks GitHub for
    // the newest commit committed at or before this student's own effective
    // deadline and preserves THAT. So a student who accepted, worked, and
    // pushed once more after the deadline - all inside one nightly interval,
    // which is an ordinary exam day - has no observation carrying an on-time
    // SHA, and this row read `no-submission` while the archive held their work
    // and the row itself carried `preserved_sha`. One row, two answers.
    // Measured on a live drill against a Team organization, 2026-09-08.
    //
    // `reconstructed` is what makes the SHA usable here rather than
    // `snapshot_sha` on its own: it means the commit was selected BY the
    // deadline, so it is on-time by construction. lockdown.mjs passes
    // `deadlineFor` to phase 2 only under `block`, so this flag cannot be set
    // under `report`, where a snapshot is merely HEAD at lock time and proves
    // nothing about when the work was done.
    //
    // It is checked BEFORE `lastOnTimeSha` deliberately. Under `block` a late
    // push is not part of the submission - that is what the policy means - so
    // it must not turn a reconstructed on-time submission into `late`. The
    // `late-activity-detected` warning still says the pushing happened.
    // Find preservation info. The directory is whatever spelling preserve.mjs
    // wrote, not the normalised key - there is nothing to read otherwise. Read
    // here rather than below the status block, because under `block` it is
    // EVIDENCE OF THE SUBMISSION and not merely a column.
    const preservationPath = join(obsDir, obsDirNameByLogin.get(key) ?? login, "preservation.json");
    const preservation = existsSync(preservationPath)
      ? await readJsonSafe(preservationPath)
      : null;

    // UNDER `block`, A PRESERVED COMMIT IS ON-TIME BY CONSTRUCTION.
    //
    // Lockdown under that policy takes one of two commits: HEAD, when nothing
    // was pushed after the deadline, or the newest commit committed at or
    // before this student's own effective deadline, reconstructed with
    // `?until=`. Both are at or before the deadline, and preservation archived
    // whichever it was. So a verified preservation settles the question that
    // the observations - which are collector RUNS, not commits - may simply
    // never have been in a position to answer.
    //
    // That gap is not exotic. A student who accepted, worked, and pushed once
    // more after the deadline, all inside one nightly interval, has no
    // observation carrying an on-time SHA: `lastOnTimeSha` is null and this row
    // read `no-submission` while the same row carried `preserved_sha` and the
    // archive held the work. One row, two answers. Measured on a live drill
    // against a Team organization, 2026-09-08.
    //
    // Judged on PRESERVATION rather than on the lockdown row, because the row
    // does not survive: the record is rewritten whole on every pass and a
    // student who has been reopened is no longer in it, so a reopen would have
    // taken the answer away again. preservation.json is per student and is
    // never rewritten by somebody else's pass.
    // `source_sha` is the field preserve.mjs writes, and it is the same one the
    // `preserved_sha` column below reads - which spent a long time reading a
    // `preserved_sha` that has never existed in that document. Spelled once
    // here, and the fixture in tests/report.test.mjs is the shape preserve.mjs
    // actually writes rather than one the test invented.
    // Of THIS lock's snapshot (R7-3): one locked again after a reopen has a
    // second, and the first one's archive does not settle the second.
    const blocksLate = assignment?.late_policy === "block";
    // Not for a row still deferred (R7-40): the copy it is owed is to come,
    // and an older preservation is not it.
    const deferredNow = Boolean(lockdownByLogin.get(key)?.deferred_until) && !lockdownByLogin.get(key)?.snapshot_sha;
    const preservedOnTimeSha =
      blocksLate && !deferredNow && preservesSnapshot(preservation, lockdownByLogin.get(key)?.snapshot_sha)
        ? (preservation.source_sha ?? lockdownByLogin.get(key)?.snapshot_sha ?? null)
        : null;

    // The other direction, and it matters just as much: a repository whose
    // every commit is after the deadline reconstructs to `snapshot_sha: null`,
    // which is lockdown saying there is no submission and preservation
    // archiving nothing. Reading that as `late` off the observations would
    // report work that does not count as though it did, under the very policy
    // whose meaning is that it does not.
    const lockdownRowForStatus = lockdownByLogin.get(key);
    const reconstructedNothing =
      lockdownRowForStatus?.reconstructed === true && !lockdownRowForStatus.snapshot_sha;

    // AN ABSENT ACCEPTANCE RECORD DOES NOT ERASE A REPOSITORY. The acceptance
    // file is the one record a later run deletes: retry-acceptance used to
    // commit its wipe before the gates ran, so a Retry pressed for a locked
    // student after the deadline was refused as frozen and still left no
    // record - and this row turned from on-time into `no-submission` while it
    // carried `preserved_sha` (testbed drill-20260927-0146). A repository
    // record or a preservation says this student was given a repository, and
    // then the observations decide, exactly as they would with the record.
    const hadRepository = Boolean(acceptance || repo || preservation);

    // One rule, shared with Refresh (lib/submission-status.mjs, R6-14).
    const submissionStatus = classifySubmission({
      hadRepository,
      unstarted: isUnstarted,
      preservedOnTimeSha,
      reconstructedNothing,
      lastOnTimeSha,
      hasLateActivity,
      latestObservedSha,
      hasDeadline: Boolean(effectiveDeadline),
    });
    if (submissionStatus === "no-submission") noSubCount++;
    else if (submissionStatus === "on-time") onTimeCount++;
    else if (submissionStatus === "late") lateCount++;

    // Find lockdown info from observations
    const lockdownObs = observations.find((o) => o.collection_type === "lockdown");
    const lockdownRow = lockdownRowForStatus;
    // A TEAM'S REPOSITORY IS ONE OBJECT (review 2026-10-15, R6-23): Reopen
    // writes the record of the member clicked and reopens it for every member,
    // so a teammate's record naming this same repository is theirs too - their
    // rows said locked over an open repository. The same for a reopen kept.
    const sameRepo = (doc) => Boolean(doc?.repo_name) && Boolean(repo?.repo_name) &&
      String(doc.repo_name).split("/").pop().toLowerCase() === String(repo.repo_name).split("/").pop().toLowerCase();
    const teammates = (studentTeam?.members || []).map((m) => normalizeLogin(m)).filter((m) => m && m !== key);
    const unlocked = unlockedByLogin.get(key) ?? teammates.map((m) => unlockedByLogin.get(m)).find(sameRepo) ?? null;
    const relocked = relockedByLogin.get(key) ?? teammates.map((m) => relockedByLogin.get(m)).find(sameRepo) ?? null;

    const warnings = [];
    if (repo && !repo.repo_id) warnings.push("missing-repo-id");
    if (acceptance && !repo) warnings.push("accepted-not-provisioned");
    if (hasLateActivity) warnings.push("late-activity-detected");

    const team = studentTeam;
    const rosterEntry = rosterByLogin.get(key);
    students.push({
      github_login: login,
      team_slug: team?.team_slug ?? acceptance?.team_slug ?? null,
      team_name: team?.team_name ?? acceptance?.team_name ?? null,
      student_number: rosterEntry?.student_number ?? null,
      full_name: rosterEntry?.full_name ?? null,
      email: rosterEntry?.email ?? null,
      class_group: rosterEntry?.class_group ?? null,
      author_name: historyCopy ? null : latestAuthorName ?? null,
      author_email: historyCopy ? null : latestAuthorEmail ?? null,
      acceptance_state: acceptance?.status ?? "not-accepted",
      // When they first accepted (a repeat acceptance keeps it, accept.mjs):
      // the Progress table sorts its Acceptance column by it, which is how a
      // student nobody expected is found (asked 2026-11-24).
      accepted_at: typeof acceptance?.accepted_at === "string" ? acceptance.accepted_at : null,
      // What this acceptance was admitted on. accept.mjs has written these
      // since roster_mode: claim shipped and NOTHING had ever read them - the
      // `preserved_sha` shape again, a field written at one end with nobody at
      // the other.
      //
      // Under `claim` the Roster tab answers "who is bound" from the org-scoped
      // binding. Under `open` there is often no roster at all, so this report
      // is the ONLY surface a lecturer has, and it is where the detection half
      // of the claim has to land: an address outside `claim_domains` is
      // recorded rather than refused, and a lecturer who cannot see it might as
      // well not have it.
      // Null, not false, without an acceptance record: "they did not start from
      // the template" is a statement about an acceptance, and there is no
      // acceptance to make it about. accept.mjs writes the field only when it
      // is true, so `=== true` is the read - `?? null` would report every
      // ordinary acceptance as unknown.
      reused_existing_repo: acceptance ? acceptance.reused_existing_repo === true : null,
      // THE STUDENT'S CURRENT BINDING first (students/claims/, org-wide), the
      // acceptance's copy second. The acceptance record froze the address at
      // the moment of accepting, so a student who confirmed again - because
      // their `12345678@` address no longer met the rules - still showed the
      // old one, flagged, for ever. The binding is what they said LAST.
      claimed_email: currentClaim?.email ?? acceptance?.claimed_email ?? null,
      claim_verified: currentClaim ? Boolean(currentClaim.claim_verified) : (acceptance?.claim_verified ?? null),
      // Null, not true, when there is no claim: "inside the allowed domains" is
      // a statement about an address, and there is no address to make it about.
      claim_domain_allowed: (currentClaim?.email ?? acceptance?.claimed_email)
        ? (!addressAsked || domainAllowed(currentClaim?.email ?? acceptance.claimed_email, claimDomains))
        : null,
      // Whether that address has the FORM deployment.yml asks for (firstname.lastname
      // at PXL). Computed now, against today's rule, so a binding confirmed
      // before the rule is flagged without rewriting anything. Null with no
      // address, and TRUE where no form is required - nothing to flag (which
      // includes every mode but `open`, above).
      claim_format_allowed: (currentClaim?.email ?? acceptance?.claimed_email)
        ? addressFormatAllowed(currentClaim?.email ?? acceptance.claimed_email, addressFormat)
        : null,
      effective_deadline_at: effectiveDeadline?.toISOString() ?? null,
      // "an extension moved this student's deadline", not "an override document
      // exists" - the columns sit beside effective_deadline_at and an
      // annotation or exemption override must not read as extra time.
      override_applied: effective.extended,
      override_reason: effective.reason,
      repo_id: repo?.repo_id ?? null,
      repo_name: repo?.repo_name ?? null,
      repo_url: repo?.repo_url ?? null,
      submission_status: submissionStatus,
      last_on_time_sha: lastOnTimeSha,
      last_on_time_observed_at: lastOnTimeObservedAt,
      first_late_sha: firstLateSha,
      first_late_observed_at: firstLateObservedAt,
      latest_observed_sha: latestObservedSha,
      latest_observed_at: latestObservedAt,
      latest_observation_type: latestObservationType,
      commit_date: latestCommitDate ?? null,
      latest_commit_date: latestCommitDate ?? null,
      commit_message: latestCommitMessage ?? null,
      latest_commit_message: latestCommitMessage ?? null,
      // The student's commits: a full-history copy's own are subtracted.
      commit_count: addedCommits({ starterCount: given.count, commitCount: latestCommitCount ?? null }),
      // What it was given, for the page's Refresh to apply the same rule.
      ...(given.sha ? { starter_sha: given.sha } : {}),
      ...(given.sha && given.count != null ? { starter_commit_count: given.count } : {}),
      ...(given.sha && given.fullHistory ? { full_history: true } : {}),
      late_commit_count: latestLateCommitCount ?? null,
      uncertainty_interval_seconds: uncertaintySeconds,
      // The record first: it is when writes actually stopped. The observation's
      // timestamp is only when the nightly looked, and falls back to it for a
      // control repo whose record predates this field.
      lock_down_at: lockdownRow?.lockdown_at ?? lockdownObs?.observed_at ?? null,
      // REOPENED OUTRANKS LOCKED, because it happened afterwards and because a
      // lecturer did it on purpose. Both facts can be true of one student - they
      // were locked at the deadline and let back in on Tuesday - and reporting
      // only the first is the report contradicting the person reading it.
      lock_down_outcome: unlocked ? "reopened" : lockdownObs || lockdownRow ? "locked" : null,
      // Exported, unlike `lock_down_outcome` beside it: this is the question a
      // grade dispute actually asks - could this student have pushed after the
      // deadline, and from when - and a spreadsheet is where it gets asked.
      // A reopen that was ended by Lock again still happened: its kept copy
      // says from when, and `relocked_at` until when (R6-13).
      reopened_at: unlocked?.unlocked_at ?? relocked?.unlocked_at ?? null,
      relocked_at: unlocked ? null : relocked?.relocked_at ?? null,
      // How long after their own deadline this student could still push. NOT
      // `uncertainty_interval_seconds` below, which is the opposite side of the
      // deadline - the gap between the last observation and the deadline, i.e.
      // how stale the evidence was going in. The preservation banner promised
      // this one and was showing that one.
      lockdown_delay_seconds: lockdownRow?.uncertainty_seconds ?? null,
      // Required or not is the lockdown row's to say, never the preservation
      // file's absence (lib/preservation-status.mjs).
      preservation_status: preservationStatus({ preservation, lockdownRow }),
      // `source_sha`, which is what preserve.mjs actually writes. It read
      // `preservation.preserved_sha` - a field that has never existed in that
      // document - so `preserved_sha` was null on EVERY report ever generated,
      // including the one real preservation in production, whose
      // preservation.json carries `source_sha: a7655427…` beside
      // `preservation_status: "preserved"` and a null sha.
      //
      // The name is right and the source was wrong: preserve pushes this exact
      // commit to the archive and verifies the remote SHA equals it, so the
      // preserved SHA and the source SHA are the same object by construction.
      //
      // Everything gated on the field being truthy was dead: the archive link
      // in the student table, `pxl-classroom download`, `pxl-classroom grade`,
      // and the export manifest. Same class as the `earned_points` bug already
      // recorded in LESSONS.md - a report field every consumer reads and nothing
      // writes - and it survived for the same reason: the fixtures supplied it.
      preserved_sha: preservation?.source_sha ?? null,
      // Which archive repository holds it. Archives are per assignment now
      // (`pxl-classroom-archive-<id>`), so "the org's archive" is no longer a
      // thing any consumer can assume - and a submission preserved before that
      // change is in the old per-org repository and must keep resolving there.
      //
      // preserve.mjs has always written this field; nothing had ever read it,
      // which is the `preserved_sha` shape one field over. The record is the
      // authority, not lib/archive-repo.mjs's naming rule: derive the name and
      // every pre-change archive link 404s.
      archive_repo: preservation?.archive_repo ?? null,
      // The ref the push actually targeted. Reconstructing it from the login is
      // what every archive link in the SPA did, and it is wrong for a group
      // assignment: a team shares one repository and preserve.mjs pushes to
      // `preserved/<id>/<team-slug>`, so every group submission linked to a
      // branch that does not exist.
      archive_ref: preservation?.preserved_ref ?? null,
      warnings,
    });

    // Fire notifications for anomalies
    if (process.env.ORG && process.env.GITHUB_TOKEN) {
      const { notifyEvent } = await import("../notify/notify.mjs");
      // The row's own boolean, never the weaker `firstLateSha` (review
      // 2026-10-14): the warning and the notice are one condition, and the
      // weaker one notified "late activity" over a row that had none.
      if (hasLateActivity) {
        await notifyEvent({
          org: process.env.ORG,
          controlRepo: CONTROL_REPO,
          eventType: "late-activity",
          assignmentId: assignmentId,
          details: `Late activity detected for student \`${login}\`. First late SHA: \`${firstLateSha}\`.`,
          dedupKey: `late-${assignmentId}-${login}`,
        }).catch(e => console.error(`Failed to notify late activity for ${login}: ${e.message}`));
      }
    }
  }

  // ONE deadline-gap notification for the cohort, not one per student.
  //
  // This fired at a 1-hour threshold, per student, on every report run - and
  // the nightly collect only observes once a day, so the gap between the last
  // pre-deadline observation and the deadline is routinely many hours by
  // construction. It was therefore guaranteed to fire for everybody, always:
  // measured live 2026-08-26, PXL-Automation-II's tracking issue held six
  // comments for six students, every one of them a deadline-gap.
  //
  // An alarm that always fires is not an alarm. The threshold is now tied to
  // the observation cadence, so it means the thing a lecturer would act on:
  // a nightly did not run, and the evidence for this cohort is older than it
  // should be. One comment, naming the worst case.
  const NIGHTLY_MS = 24 * 3600;
  const GAP_ALERT_SECONDS = NIGHTLY_MS + 2 * 3600; // a missed nightly, plus slack
  if (
    process.env.ORG &&
    process.env.GITHUB_TOKEN &&
    worstUncertaintySeconds > GAP_ALERT_SECONDS
  ) {
    const { notifyEvent } = await import("../notify/notify.mjs");
    await notifyEvent({
      org: process.env.ORG,
      controlRepo: CONTROL_REPO,
      eventType: "deadline-gap",
      assignmentId,
      details:
        `The last observation before the deadline was ${Math.round(worstUncertaintySeconds / 3600)}h ` +
        `old (worst case: \`${worstUncertaintyLogin}\`). The nightly observes once a day, so a gap ` +
        `this large means a run was missed - submission times for this cohort rest on GitHub's own ` +
        `\`pushed_at\` in the lockdown record rather than on an observation close to the deadline.`,
      dedupKey: `gap-${assignmentId}`,
    }).catch((e) => console.error(`Failed to notify deadline gap: ${e.message}`));
  }

  const teamsReport = teams.map((t) => {
    const members = t.members || [];
    // The member whose row is ON this team's repository, never simply the
    // alphabetically first - see lib/team-representative.mjs.
    const firstMember = teamRepresentative(t, students);
    const underCapacity = assignment.group_config?.min_team_size
      ? members.length < assignment.group_config.min_team_size
      : false;
    const warnings = [];
    if (underCapacity) warnings.push("under-capacity");
    return {
      team_slug: t.team_slug,
      team_name: t.team_name,
      members,
      repo_name: t.repo_name || firstMember?.repo_name || null,
      repo_url: t.repo_url || firstMember?.repo_url || null,
      repo_id: t.repo_id || firstMember?.repo_id || null,
      submission_status: firstMember?.submission_status || "no-submission",
      latest_observed_sha: firstMember?.latest_observed_sha || null,
      // `??`: a full-history copy nobody has touched added 0, which is an answer.
      commit_count: firstMember?.commit_count ?? null,
      lock_down_at: firstMember?.lock_down_at || null,
      preservation_status: firstMember?.preservation_status || null,
      preserved_sha: firstMember?.preserved_sha || null,
      archive_repo: firstMember?.archive_repo || null,
      archive_ref: firstMember?.archive_ref || null,
      under_capacity: underCapacity,
      ...(t.seeded_from ? { seeded_from: t.seeded_from } : {}),
      warnings,
    };
  });

  // Build report
  const derivedFrom = derivedFromCommit(dataDir, assignmentId);
  const report = {
    schema_version: 1,
    assignment_id: assignmentId,
    generated_at: new Date().toISOString(),
    ...(derivedFrom ? { derived_from: derivedFrom } : {}),
    generator_version: "1.0.0",
    source_revision: process.env.GITHUB_SHA || "unknown",
    ...(assignment.assignment_type === "group" ? { teams: teamsReport } : {}),
    students,
  };

  // Write outputs
  const reportsDir = join(dataDir, "reports");
  await mkdir(reportsDir, { recursive: true });

  if (outputFormat === "json" || outputFormat === "both") {
    await writeFile(
      join(reportsDir, `${assignmentId}.json`),
      JSON.stringify(report, null, 2) + "\n"
    );
    console.log(`[ok] Wrote reports/${assignmentId}.json`);
  }

  if (outputFormat === "csv" || outputFormat === "both") {
    // lib/report-csv.mjs, not a list of its own. The Assignment detail view
    // exports the same report and kept a second copy of this; both were 35
    // columns and they were not the same 35.
    const csvHeaders = REPORT_ROW_COLUMNS;

    const csvRows = [csvHeaders.join(",")];
    for (const s of students) {
      csvRows.push(csvHeaders.map((h) => csvCell(s[h])).join(","));
    }

    await writeFile(
      join(reportsDir, `${assignmentId}.csv`),
      csvRows.join("\n") + "\n"
    );
    console.log(`[ok] Wrote reports/${assignmentId}.csv`);
  }

  // Generate dashboard aggregate
  const dashboardPath = join(reportsDir, "dashboard.json");
  let dashboard = { schema_version: 1, assignments: {} };
  if (existsSync(dashboardPath)) {
    dashboard = await readJsonSafe(dashboardPath) || dashboard;
  }
  dashboard.assignments[assignmentId] = buildDashboardEntry(assignment, students);

  // Drop entries whose assignment no longer exists.
  //
  // This file was APPEND-ONLY: every run added or updated the entry for its own
  // assignment and nothing ever removed one. Delete an assignment and its card
  // stayed on the lecturer's dashboard for ever, linking to a detail page whose
  // YAML and report both 404 - which is exactly what happened to
  // `phasea-live-sysex` in PXL-Systems-Expert, and it took the page down before
  // the view learned to guard itself.
  //
  // UNREADABLE IS NOT EVIDENCE. Only a directory we could actually list is
  // grounds for deciding an assignment is gone; if the read fails, every entry
  // is left alone. Removing a live cohort's card because a listing hiccuped
  // would be far worse than the stale card this fixes.
  //
  // The LISTING goes through, not a set of ids built from it: an empty
  // `assignments/` and an unreadable one are different answers and the scaffold's
  // `.gitkeep` is what tells them apart, so the decision needs the names.
  let listing = null;
  try {
    listing = await readdir(join(dataDir, ASSIGNMENTS_DIR));
  } catch (e) {
    console.error(`[warn] could not list assignments/, leaving dashboard entries untouched: ${e.message}`);
  }
  // `keep` is the assignment this run just generated - on disk by definition,
  // and a rename mid-run must not delete the entry just written.
  //
  // The decision itself is `lib/dashboard-aggregate.mjs`, shared with
  // scripts/prune-dashboard.mjs. It used to live here alone, which made the
  // reconciliation a side effect of generating some OTHER assignment's report:
  // an org whose remaining assignments are all draft or archived generates no
  // reports at all and never reconciled.
  const { dashboard: reconciled, pruned } = pruneMissingAssignments(dashboard, listing, {
    keep: assignmentId,
  });
  dashboard = reconciled;
  for (const id of pruned) {
    console.error(`[ok] pruned dashboard entry for ${id} - assignments/${id}.yml no longer exists`);
  }

  dashboard.generated_at = new Date().toISOString();

  // Validate before writing, and let the blame decide how loudly.
  //
  // OUR OWN ENTRY is this run's work: an invalid one is a bug in
  // buildDashboardEntry or in the assignment document it read, and it must stop
  // the run rather than land on the overview. A SIBLING entry is not - it was
  // carried forward from a file this run merely read, so refusing to write would
  // freeze the dashboard for every assignment in the org over a document this
  // run did not produce and cannot fix. `with_warnings` became
  // `with_repo_faults` once already; the next rename would otherwise take the
  // nightly down org-wide, silently, and be diagnosed as "the cron is broken".
  const { valid, errors } = validateAgainst("dashboard", dashboard);
  if (!valid) {
    // The exact entry, not everything it prefixes. `test-pe` startsWith-matches
    // `/assignments/test-pe-1`, and both ids are live in PXL-Automation-II - a
    // plain startsWith would fail this run over a sibling's defect.
    const mine = `/assignments/${assignmentId}`;
    const ours = errors.filter((e) => {
      const at = e.instancePath || "";
      return at === mine || at.startsWith(`${mine}/`);
    });
    if (ours.length > 0) {
      console.error(`[FAIL] dashboard entry for ${assignmentId} does not match schemas/dashboard.schema.json`);
      console.error(JSON.stringify(ours, null, 2));
      await setOutput("outcome", "fail:dashboard-invalid");
      process.exit(1);
    }
    for (const e of errors) {
      console.error(`[warn] dashboard.json ${e.instancePath || "/"} ${e.message} - carried forward untouched`);
    }
  }

  await writeFile(dashboardPath, JSON.stringify(dashboard, null, 2) + "\n");

  // Set outputs
  await setOutput("student_count", String(students.length));
  await setOutput("on_time_count", String(onTimeCount));
  await setOutput("late_count", String(lateCount));
  await setOutput("outcome", "generated");

  await summaryMd(
    `### Report: \`${assignmentId}\`\n\n` +
      `| metric | count |\n|---|---|\n` +
      `| total | ${students.length} |\n` +
      `| on-time | ${onTimeCount} |\n` +
      `| late | ${lateCount} |\n` +
      `| no submission | ${noSubCount} |\n` +
      `| warnings | ${students.filter((s) => s.warnings.length > 0).length} |\n`
  );
  console.log(`[ok] Report generated for ${assignmentId}: ${students.length} students`);
}

main().catch(async (e) => {
  console.error(`[FAIL] ${e.message}`);
  await setOutput("outcome", "fail:exception");
  process.exit(1);
});
