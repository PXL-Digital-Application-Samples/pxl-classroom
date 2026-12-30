#!/usr/bin/env node
// PXL Classroom - acceptance handler.
//
// Runs in the private control repo, triggered by repository_dispatch from the
// public broker.  Validates the dispatch payload, checks assignment guardrails
// (open window, per-assignment cap), and records the acceptance.
//
// Inputs via env:  ASSIGNMENT_ID, GITHUB_LOGIN, GITHUB_ID, WORKFLOW_RUN_URL,
//                  ORG, CONTROL_REPO, DATA_DIR
// Outputs via GITHUB_OUTPUT:  assignment_id, github_login, github_id, outcome,
//                              target_repo

import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { judgeWrite } from "../lib/record-write-check.mjs";
import { loadYaml } from "../lib/yaml.mjs";
import { gh } from "../lib/gh.mjs";
import { isSubmissionLockName, listRulesets } from "../lib/submission-lock.mjs";
import { existingRepoVerdict, frozenFromRulesets, leftoverOfOwnAttempt, manifestRepoName, normalizeExistingRepoPolicy, ownDecisionMadeTeamRepo, retriedOwnRepo, teamManifestNamesRepo, teammateAlreadyAdmitted } from "../lib/existing-repo.mjs";
import { normalizeRosterMode, rosterGatesAcceptance, claimRequired } from "../lib/roster-mode.mjs";
import { ROSTER_PATH } from "../lib/roster-entries.mjs";
import { assignmentAdmitsStudent, assignmentCohort } from "../lib/cohort.mjs";
import { maxTeamSize as teamMaxSize } from "../lib/group-config.mjs";
import { isWellFormedJoinCode, joinCodeMatches, normalizeJoinCode, requiresJoinCode, teamNeedsJoinCode } from "../lib/team-join-code.mjs";
import { SUPERSEDED, actedInTime, lockRanFor, parseActedAt, parseIssueNumber, supersededBy } from "../lib/acceptance-reservation.mjs";
import { acceptanceWindow, acceptsUntilInForce } from "../lib/acceptance-window.mjs";
import { lockdownRecordPath, lockdownsDir } from "../lib/control-layout.mjs";
import { readSentinelTimelines } from "../lib/sentinel-timelines.mjs";
import { repoTouched } from "../lib/untouched-repo.mjs";
import { repositoryNameFor, repositoryNameProblem, slugifyTeamName } from "../lib/repo-name.mjs";
import { sameLogin } from "../lib/github-login.mjs";
import { accountsOnRecord, renamesPath } from "../lib/login-rename.mjs";
import { loginFromRepoName } from "../lib/unrecorded-repos.mjs";
import { APP_SLUG, CLAIM_ADDRESS_FORMAT, CLAIM_DOMAINS, INSTITUTION } from "../lib/deployment.mjs";
import {
  CLAIM_REJECTIONS,
  addressFormatAllowed,
  attemptsAfterSuccess,
  bindingMeetsRules,
  resolveAddressFormat,
  buildClaimRecord,
  claimAttemptsExhausted,
  claimAttemptsPath,
  claimPath,
  decryptClaimWithAnyKey,
  decryptTeamCodeWithAnyKey,
  claimPrivateKeys,
  domainAllowed,
  byFirstHolder,
  emailStorable,
  normalizeEmail,
  unstorableAddressMessage,
  recordFailedAttempt,
  resolveClaimDomains,
  rosterEntryForEmail,
} from "../lib/claim.mjs";

const env = (k, d) => process.env[k] ?? d;

// --- Actions output / summary helpers ----------------------------------------
async function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `${name}=${value ?? ""}\n`);
}
async function summary(md) {
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}
const log = (step, detail) =>
  console.log(
    `[${detail.ok === false ? "FAIL" : "ok"}] ${step}${detail.note ? ` - ${detail.note}` : ""}`
  );

// A system error: the run should go red so somebody looks at it.
async function fail(category, note) {
  log(category, { ok: false, note });
  await setOutput("outcome", category);
  await summary(`### Acceptance FAILED: \`${category}\`\n\n${note ?? ""}`);
  process.exit(1);
}

// EVERY DOCUMENT THIS SCRIPT SAVES IS CHECKED AGAINST ITS SCHEMA FIRST
// (lib/record-write-check.mjs), before acceptance/reserve.mjs pushes it and
// before anything is provisioned. A refusal is a defect of ours, never the
// student's, so it fails red and creates nothing; a file that was invalid
// before this run is written with a warning.
async function writeDocument(path, schemaName, doc) {
  let before = null;
  try {
    before = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  } catch {
    before = undefined; // there, and unreadable: not a valid document either
  }
  const { refuse, warn } = judgeWrite(schemaName, doc, before);
  if (refuse) {
    await fail(
      "fail:invalid-record",
      `the ${schemaName} record this acceptance would save does not meet its schema (${refuse}), so nothing was saved or created. This is a defect in PXL Classroom, not something the student did.`,
    );
  }
  if (warn) console.log(`::warning::${path.split(/[\\/]/).slice(-2).join("/")} did not meet the ${schemaName} schema before this run either (${warn}); written as it was`);
  await writeFile(path, JSON.stringify(doc, null, 2) + "\n");
}

// An expected outcome: the student is not on the roster, the window has closed,
// the cap is full. Exits 0 deliberately - a red workflow run for a rejection the
// system handled correctly teaches people to ignore red workflow runs, and
// buries the real failures next to it. The outcome string still gates every
// downstream step, and acceptance-handler.yml notifies the lecturer, which is
// where a rejection actually needs to surface.
async function reject(category, note) {
  log(category, { ok: false, note });
  await setOutput("outcome", category);
  await setOutput("reject_reason", note ?? "");
  await summary(`### Acceptance rejected: \`${category}\`\n\n${note ?? ""}`);
  process.exit(0);
}

/**
 * This account's own acceptance record, or null: absent, unreadable, or naming
 * another account under this login (lib/login-rename.mjs: the login is a
 * label, the id is the student). A Retry has set the record aside
 * (acceptance/reserve.mjs) and passes that copy as PRIOR_ACCEPTANCE_FILE; it
 * is still this account's acceptance, so it is read where `file` is absent.
 * The id check is a second line: a record under this login that names another
 * account has already been refused by name at step 3.8 (`rejected:login-reused`),
 * so no test reaches it, and none should have to.
 *
 * @param {string} file
 * @param {string} githubId
 * @returns {Promise<Record<string, unknown>|null>}
 */
async function ownAcceptanceRecord(file, githubId) {
  for (const path of [file, env("PRIOR_ACCEPTANCE_FILE", "")]) {
    if (!path || !existsSync(path)) continue;
    try {
      const record = JSON.parse(await readFile(path, "utf-8"));
      return record && String(record.github_id) === String(githubId) ? record : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a team attempt by an account that already accepted is that same
 * acceptance again: the team its record names, and no switch out of the team
 * whose manifest lists it now. Asked once the team is resolved (step 5).
 *
 * @param {Record<string, unknown>|null} prior
 * @param {{ teamSlug: string, switching: boolean }} attempt
 * @returns {boolean}
 */
function sameTeamAgain(prior, { teamSlug, switching }) {
  if (switching || !prior) return false;
  return typeof prior.team_slug === "string" && prior.team_slug.toLowerCase() === teamSlug.toLowerCase();
}

// --- Strict input validation -------------------------------------------------
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

function validate(assignmentId, login, id) {
  if (!assignmentId) return "assignment_id is missing from dispatch payload";
  if (!SLUG.test(assignmentId))
    return `assignment_id="${assignmentId}" is not a valid slug`;
  if (!login) return "github_login is missing from dispatch payload";
  if (!LOGIN.test(login))
    return `github_login="${login}" is not a valid GitHub login`;
  if (!id || isNaN(Number(id)))
    return `github_id="${id}" is missing or not a number`;
  return null;
}

// --- a team's join code ------------------------------------------------------
//
// The code this acceptance carried for `teamSlug`, normalised, or null when it
// carried none or one that does not open: sealed for another account, another
// assignment or another team is a ciphertext copied out of the public archive,
// and reads as no code at all (lib/team-join-code.mjs).
//
// NOT COUNTED against the student's attempts, unlike every other refusal that
// depends on a secret (AGENTS.md). The secret here is 28,629,151 codes guessed
// one public issue and one hub run at a time, under GitHub's limit on creating
// content; the claim counter is the only counter, it is org-wide, and spending
// it here would lock a student out of every assignment for a code a teammate
// read out wrong. Typos never get this far: the page checks the code's check
// character first.
async function sealedTeamCode({ teamSlug, assignmentId, githubId }) {
  const payload = env("TEAM_CODE_PAYLOAD", "").trim();
  if (!payload) return null;
  const privateKeys = claimPrivateKeys(env("CLAIM_PRIVATE_KEY", ""), env("CLAIM_PRIVATE_KEYS_RETIRED", ""));
  if (privateKeys.length === 0) {
    // The page seals to the public half, so a code arrived and the hub cannot
    // read it: a deployment fault, never the student's.
    await fail(
      "fail:config",
      `this assignment needs team join codes and PXL_CLAIM_PRIVATE_KEY is not set on the hub - no code can be read. See INSTALL.md §3.2.`,
    );
  }
  let opened;
  try {
    opened = await decryptTeamCodeWithAnyKey({ privateKeys, payload });
  } catch {
    return null;
  }
  if (opened.githubId !== githubId) return null;
  if (opened.assignmentId !== assignmentId) return null;
  if (opened.teamSlug.toLowerCase() !== teamSlug.toLowerCase()) return null;
  return normalizeJoinCode(opened.code) || null;
}

// --- the claim gate ----------------------------------------------------------
//
// ORDERING IS WHERE THE COST IS SAVED. Under `claim` this step is a guessing
// oracle: whoever holds the link can submit addresses, and
// firstname.lastname@student.pxl.be is enumerable. Every attempt is an issue
// and a hub workflow run, on a system whose design goal is billing zero when
// idle - so the bill from a bored student with a loop bites well before the
// identity risk does.
//
// The checks are therefore ordered cheapest-refusal-first, and the two that
// cost nothing at all come before anything is decrypted or read:
//
//   1. attempts spent   - refuse before anything, the reuse below included
//   2. already claimed  - reused through the roster, cohort and first-holder
//                         checks; a refusal counts only on a binding the claim
//                         gate did not write (`claimed_through`), and so does
//                         falling through past an unchecked binding the roster
//                         does not hold, payload or not; a reuse clears the
//                         counter like any success, except for a probe on
//                         another address, and upgrades the binding to `claim`
//   3. no payload       - does NOT count; an absent claim is a stale link or a
//                         client that did not prompt, not a guess
//   4. decrypt          - counts
//   5. author mismatch  - counts; this is the replay check
//   6. domain           - counts
//   7. roster match     - counts
//   8. address taken    - counts
//
// Nothing here touches a repository. A rejected claim must never reach
// provisioning, which is the expensive half.
async function runClaimGate({ assignment, assignmentId, roster, login, githubId, dataDir, now }) {
  const claimFile = join(dataDir, claimPath(githubId));
  const attemptsFile = join(dataDir, claimAttemptsPath(githubId));
  const iso = now.toISOString();

  const readJson = async (path) => {
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      // A corrupt record is not evidence. Treated as absent everywhere here:
      // an unreadable counter must never lock a student out, and an unreadable
      // binding is re-established by the claim they are making right now.
      return null;
    }
  };

  // 1. Already bound. Org-scoped, so a second assignment never re-prompts.
  //    ONLY WHILE IT STILL MEETS THE RULES. A binding made before this
  //    assignment's domains or deployment.yml's address form - a `12345678@`
  //    address once `firstname.lastname@` is required - is not "done": the
  //    student confirms again, and the new record replaces it (`replaces`).
  //
  //    AND ONLY THROUGH THE SAME GATES A NEW CLAIM PASSES. The binding is
  //    org-scoped and written by three paths - this gate, open enrolment and
  //    the confirm link - and only this one checks the roster and the cohort.
  //    Reusing one unchecked admitted a student outside this assignment's
  //    cohort, and anyone who had confirmed ANY address by the link. So: on
  //    the roster (the roster is the gate here), in the cohort, and not an
  //    address an earlier binding holds. An address the roster registers
  //    passes the address form whatever it looks like: the roster already
  //    says who it is, and refusing it left a student whose registered
  //    address is `12345678@` with no address that could ever get in.
  const existing = await readJson(claimFile);
  const rules = {
    domains: resolveClaimDomains(assignment, CLAIM_DOMAINS),
    format: resolveAddressFormat(assignment, CLAIM_ADDRESS_FORMAT),
  };
  // 2. THE COUNTER, BEFORE THE REUSE BELOW TOO. A binding can be written by
  //    the confirm link, which checks no roster and costs nothing - so
  //    "confirm X, then accept" is a guess at X, and a refusal on the reuse
  //    path answers it (on the roster? in this cohort? taken?). Unchecked and
  //    uncounted, that was a free roster oracle, and an account that had spent
  //    its attempts got in by the same loop (review 2026-09-26). A student who
  //    ever claimed successfully has no counter: a success deletes it.
  let attempts = await readJson(attemptsFile);
  if (claimAttemptsExhausted(attempts)) {
    await reject(
      CLAIM_REJECTIONS.BLOCKED,
      `too many failed attempts to confirm an email address. Ask your lecturer to reset it.`,
    );
  }

  // Accumulates within the run: the reuse fall-through below can count, and
  // the payload after it can count again.
  const countFailure = async (options) => {
    attempts = recordFailedAttempt(attempts, iso, options);
    await mkdir(join(dataDir, "students", "claim-attempts"), { recursive: true });
    await writeFile(attemptsFile, JSON.stringify(attempts, null, 2) + "\n");
  };
  // A SUCCESS FORGIVES only what was not a probe on another address
  // (attemptsAfterSuccess): a failure this run counted on a confirmed address
  // survives a success on the address the student really holds, or "confirm
  // X, accept with my own" is an unlimited roster oracle again.
  const clearOnSuccess = async (email) => {
    const left = attemptsAfterSuccess(attempts, email);
    if (left) await writeFile(attemptsFile, JSON.stringify(left, null, 2) + "\n");
    else if (existsSync(attemptsFile)) await rm(attemptsFile);
  };

  // COUNT GUESSES ONLY. A binding the claim gate admitted (roster and cohort
  // checked) is the student's own - refusing it on the wrong section's link
  // five times used to lock them out of every assignment, including ones they
  // had accepted (third review, 2026-09-26). A binding the confirm link or open
  // enrolment wrote was never checked, so a refusal on it answers a guess and
  // counts - as a PROBE on that address, which only a success on the same
  // address forgives. Absent `claimed_through` is a binding from before the
  // field.
  const gateAdmitted = existing?.claimed_through === undefined || existing?.claimed_through === "claim";
  const countIfGuess = async () => {
    if (!gateAdmitted) await countFailure({ probe: existing.email });
  };

  const existingEntry = existing?.email ? rosterEntryForEmail(roster, existing.email) : null;
  if (existingEntry && domainAllowed(existing.email, rules.domains)) {
    if (!assignmentAdmitsStudent(assignment, existingEntry)) {
      await countIfGuess();
      await reject(
        CLAIM_REJECTIONS.NOT_IN_COHORT,
        `${existing.email} is registered for this course, but this assignment is not for them. ` +
          `Ask your lecturer which assignment you should use.`,
      );
    }
    // FIRST HOLDER wins, among every binding of this address (holdersOf).
    const first = (await holdersOf(dataDir, existing.email))[0];
    const rowIsAnother = Number.isInteger(existingEntry.github_id) && existingEntry.github_id !== Number(githubId);
    if ((first && Number(first.github_id) !== Number(githubId)) || rowIsAnother) {
      await countIfGuess();
      await reject(
        CLAIM_REJECTIONS.TAKEN,
        `${existing.email} has already been claimed by another GitHub account. If that was not you, tell your lecturer - they can unlink it.`,
      );
    }
    log("claim", { ok: true, note: `@${login} is already claimed as ${existing.email}` });
    // A SUCCESS CLEARS THE COUNTER, this path too: kept, four old typos left a
    // student one event from being blocked in every assignment.
    await clearOnSuccess(existing.email);
    // The login is REFRESHED (the schema says so): a renamed account kept its
    // old login in the binding, which `unlink --login` and the report key on.
    //
    // AND THE MARKER IS UPGRADED. This reuse just ran every check the gate
    // runs - roster, cohort, domain, first holder - so a binding the confirm
    // link or open enrolment wrote is now gate-admitted. Left at `confirm`,
    // each later wrong-section refusal of the student's own address was
    // counted as a guess, and five blocked them in every assignment. Merged
    // into the record, never rebuilt; committed with `students/` like the
    // login refresh.
    const refreshed = {
      ...existing,
      github_login: login,
      ...(gateAdmitted ? {} : { claimed_through: "claim" }),
    };
    if (existing.github_login !== login || !gateAdmitted) {
      await writeDocument(claimFile, "claim", refreshed);
    }
    // domainAllowed is true by construction on this path. Stated rather than
    // left undefined so both gates return the same shape.
    return { email: existing.email, verified: Boolean(existing.claim_verified), domainAllowed: true, reused: true };
  }
  const replacing = existing?.email ? existing : null;
  // NOT REUSED BECAUSE THE ROSTER DOES NOT HOLD IT - the domain is public, the
  // roster is not - is an answer about the confirmed address, whatever comes
  // next. It is COUNTED HERE, before the payload, as a probe on that address:
  // counted only when no payload followed, "confirm X, accept with my own
  // address" read the answer and the acceptance went through uncounted, as
  // often as anyone liked (review 2026-09-27). A success below on the payload's
  // address does not forgive it (attemptsAfterSuccess).
  if (replacing && domainAllowed(replacing.email, rules.domains)) await countIfGuess();
  // The PUBLIC run log says neither which address nor why: naming the address
  // beside "not registered" was the oracle's read-out.
  if (replacing) log("claim", { ok: true, note: `@${login} has a confirmed address that is not reused here - asking again` });

  // 3. No payload at all. Deliberately does NOT count against the limit: this
  //    is a link issued before the assignment moved to `claim`, or a client
  //    that never showed the prompt, and burning a student's attempts for a
  //    deployment fault is the `no-nonce` mistake in a new place. (A binding
  //    the roster does not hold was counted above, payload or not.)
  const payload = env("CLAIM_PAYLOAD", "").trim();
  if (!payload) {
    await reject(
      CLAIM_REJECTIONS.NO_CLAIM,
      `this assignment needs your ${INSTITUTION} email address, and the acceptance did not carry one. Open the invitation link again and confirm your address.`,
    );
  }

  // The current key plus any being phased out, so a rotation does not break
  // ciphertexts already sealed to the old one - see claimPrivateKeys().
  const privateKeys = claimPrivateKeys(env("CLAIM_PRIVATE_KEY", ""), env("CLAIM_PRIVATE_KEYS_RETIRED", ""));
  if (privateKeys.length === 0) {
    // A deployment fault, never the student's. Fail (red) rather than reject,
    // and do not count it: without the key NOBODY can claim, and silently
    // spending every student's attempts would turn a missing secret into a
    // cohort locked out for good.
    await fail(
      "fail:config",
      `roster_mode is claim but PXL_CLAIM_PRIVATE_KEY is not set on the hub - no claim can be decrypted. See INSTALL.md §3.2.`,
    );
  }

  // 4. Decrypt, against every key the hub holds. Every kind of failure is one
  //    failure on purpose - including "none of the keys matched", which must
  //    not be distinguishable from a bad ciphertext or it leaks whether a
  //    rotation has happened.
  let opened = null;
  try {
    opened = await decryptClaimWithAnyKey({ privateKeys, payload });
  } catch {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.NO_CLAIM,
      `the email address could not be read from your acceptance. Open the invitation link again and confirm your address.`,
    );
  }

  // 5. The anti-replay check. A ciphertext copied out of the public event
  //    archive still decrypts - the hub holds the key - but it names the
  //    account it was minted for.
  if (opened.githubId !== githubId) {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.NO_CLAIM,
      `the confirmation did not come from this GitHub account. Open the invitation link again while signed in as @${login}.`,
    );
  }

  // 5b. An address no acceptance record can store (lib/normalize-email.mjs
  //     `emailStorable`): refused before anything is created for it. The rule
  //     is public and asks nothing of the roster, so it is not counted.
  if (!emailStorable(opened.email)) {
    await reject(CLAIM_REJECTIONS.FORMAT, unstorableAddressMessage(opened.email));
  }

  // 6. Domain. Absent claim_domains means the deployment default; an explicit
  //    [] means the lecturer opted out.
  const { domains, format } = rules;
  if (!domainAllowed(opened.email, domains)) {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.DOMAIN,
      `${opened.email} is not an accepted address for this assignment. Use your ${domains.join(" or ")} address.`,
    );
  }

  // 6b. Form. Right domain, but an address that does not name the student -
  //     `12345678@student.pxl.be` where deployment.yml asks for
  //     `firstname.lastname@`. NOT for an address the roster registers: the
  //     roster says who that is, and refusing the one address a lecturer
  //     registered leaves the student nothing that can get in (the name form
  //     is not on the roster). Whether an address reaches this refusal
  //     depends on the roster, so it is counted like the roster miss below.
  const entry = rosterEntryForEmail(roster, opened.email);
  if (!entry && !addressFormatAllowed(opened.email, format)) {
    // COUNTED. Uncounted, a miss cost nothing while a registered number-form
    // address passed on - so number-form addresses (sequential student
    // numbers) could be guessed for free until one bound (review 2026-09-26).
    // A registered address never reaches this, so no student pays for it.
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.FORMAT,
      `${opened.email} does not say who you are. Use the ${format.example}@ form of your address - the one with your name in it.`,
    );
  }

  // 7. The roster IS the gate here - a fabricated address matches nothing.
  if (!entry) {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.NO_MATCH,
      `${opened.email} is not on the roster for this course. Check the address, or ask your lecturer which one they registered.`,
    );
  }

  // 7b. On the roster, but is it this assignment's cohort? The roster is
  // org-wide, so under `claim` a student from another section holds a perfectly
  // valid registered address - matching it is not the same as being admitted.
  if (!assignmentAdmitsStudent(assignment, entry)) {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.NOT_IN_COHORT,
      `${opened.email} is registered for this course, but this assignment is not for them. ` +
        `Ask your lecturer which assignment you should use.`,
    );
  }

  // 8. First come wins, and the real student complaining is the detector.
  // The roster row may already name its account, through a CSV import or an
  // `enforced` assignment, with no claim file yet. That row is that account's,
  // and the nightly fold would refuse this binding anyway, after the repository
  // was made. Counted like a claim taken: it answers a guess at an address.
  const taken = await findClaimForEmail(dataDir, opened.email, githubId) ??
    (Number.isInteger(entry.github_id) && entry.github_id !== Number(githubId) ? entry : null);
  if (taken) {
    await countFailure();
    await reject(
      CLAIM_REJECTIONS.TAKEN,
      `${opened.email} has already been claimed by another GitHub account. If that was not you, tell your lecturer - they can unlink it.`,
    );
  }

  // Bound. The counter is deleted rather than zeroed when nothing is left: an
  // absent file and a zeroed one read identically, and one fewer file is one
  // fewer thing to explain in the control repo. What is left is a probe on
  // another address (clearOnSuccess).
  const record = buildClaimRecord({
    githubLogin: login,
    githubId,
    email: opened.email,
    // Client-supplied and NOT verifiable here - the hub cannot read a user's
    // email addresses, the same wall that killed org_member. Recorded as
    // evidence: the ordinary path sets it truthfully because the page lists
    // the student's own GitHub-verified addresses, and anyone crafting an
    // issue by hand can assert it. What it buys is that a cohort review can
    // see which bindings GitHub had already vouched for.
    claimVerified: env("CLAIM_VERIFIED", "") === "true",
    studentNumber: entry.student_number ?? null,
    assignmentId,
    now: iso,
    replaces: replacing ? { email: replacing.email, claimed_at: replacing.claimed_at } : null,
    previous: replacing,
    through: "claim",
  });
  await mkdir(join(dataDir, "students", "claims"), { recursive: true });
  await writeDocument(claimFile, "claim", record);
  await clearOnSuccess(opened.email);

  log("claim", {
    ok: true,
    note: `@${login} claimed ${opened.email}${entry.student_number ? ` (${entry.student_number})` : ""}, verified=${record.claim_verified}`,
  });
  return { email: opened.email, verified: record.claim_verified, domainAllowed: true, reused: false };
}

// --- the claim under `open` --------------------------------------------------
//
// OBSERVATION, NOT A GATE. Nothing in here refuses an acceptance and nothing
// counts against the attempt limit. `open` means anyone with the link and a
// seat inside the window gets a repository, and that does not change because
// they also told us an address.
//
// It has to work that way rather than as a matter of taste: the claim is
// OPTIONAL here. A link handed out before the assignment moved to `open`, a
// browser without WebCrypto, a student who dismissed the prompt - all must
// still get a repository. So anyone determined to take a second one simply
// omits the claim, which means the uniqueness check cannot be prevention. What
// it can be, and is, is ACCOUNTING: two accounts holding one address show up as
// a duplicate, and acceptances with no claim at all show up as a count. Both
// are review signals for a lecturer reading an exam cohort afterwards.
//
// ARCHITECTURE §16 overstated this while it was still a plan - it said the
// uniqueness check "would stop one person quietly taking several exam
// repositories". Writing it showed that it cannot, for the reason above, and
// the entry has been corrected rather than the code bent to match it.
//
// There is also no guessing oracle to defend here, which is why no attempt is
// counted: under `claim` a refusal tells the guesser whether an address is on
// the roster, and under `open` nothing is refused, so nothing is revealed.
// CONFIRMATION IS THIS FUNCTION WITH `required` FORCED ON, and that is the
// whole implementation of it - not a second copy with the acceptance taken out.
// A confirmation asks exactly the question `open` asks as an aside ("who is
// this account?") and writes exactly the record `open` writes; what differs is
// that there is no repository behind it to shrug and carry on to, so every
// branch that shrugs here must refuse there. `voice` picks the wording, because
// "this assignment asks you to confirm before accepting" is a lie on a link
// that never offered to accept anything.
async function recordClaim({ assignment, assignmentId, roster, login, githubId, dataDir, now, required, voice = "open" }) {
  const claimFile = join(dataDir, claimPath(githubId));
  const iso = now.toISOString();
  const say = (openText, confirmText) => (voice === "confirm" ? confirmText : openText);

  const readJson = async (path) => {
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      return null;
    }
  };

  // Org-scoped, exactly as under `claim`: a student who bound on an earlier
  // assignment is not asked again - WHILE THAT BINDING MEETS THE RULES. One
  // that does not (a `12345678@` address once `firstname.lastname@` is asked
  // for) is replaced by a new confirmation when one arrives; when none does,
  // it is kept, because a stale binding is still more than no binding - unless
  // one is REQUIRED, where "you confirmed something that no longer counts" is
  // the refusal below.
  const existing = await readJson(claimFile);
  const rules = {
    domains: resolveClaimDomains(assignment, CLAIM_DOMAINS),
    format: resolveAddressFormat(assignment, CLAIM_ADDRESS_FORMAT),
  };
  const reuse = () => {
    log("claim", { ok: true, note: `@${login} is already bound to ${existing.email}` });
    return {
      email: existing.email,
      verified: Boolean(existing.claim_verified),
      domainAllowed: existing.domain_allowed !== false,
      reused: true,
    };
  };
  // A CONFIRMATION of a DIFFERENT address is the student correcting who they
  // said they were (a wrong but well-formed address, one the roster does not
  // hold): it replaces the binding. Reused, the link could never fix it.
  const correcting = voice === "confirm" && env("CLAIM_PAYLOAD", "").trim() !== "";
  // An address the ROSTER registers meets the form whatever it looks like, as
  // at the claim gate and in the confirm refusal below: re-asking a student
  // registered as `12345678@` for an address they do not have is a loop.
  // An address the acceptance record cannot store meets nothing, roster or not:
  // reused, it is written as `claimed_email` and the record is refused after the
  // repository exists (lib/normalize-email.mjs `emailStorable`).
  const meetsRules = (b) =>
    bindingMeetsRules(b, rules) ||
    Boolean(b?.email && emailStorable(b.email) && domainAllowed(b.email, rules.domains) && rosterEntryForEmail(roster, b.email));
  if (existing?.email && meetsRules(existing) && !correcting) return reuse();
  const replacing = existing?.email ? existing : null;
  if (replacing && !env("CLAIM_PAYLOAD", "").trim() && !required) {
    if (emailStorable(replacing.email)) return reuse();
    // Not required, and not storable: the acceptance goes ahead without one,
    // as it would for a student who confirmed nothing. PUBLIC LOG: no address.
    log("claim", { ok: true, note: `@${login}'s confirmed address cannot be stored - not recorded` });
    return null;
  }
  if (replacing) {
    // PUBLIC LOG: no address, and the wording decided by the PUBLIC rules only
    // (domain and form). `meetsRules` also asks the roster, so wording chosen
    // by it said whether a number-form address is registered.
    log("claim", {
      ok: true,
      note: bindingMeetsRules(existing, rules)
        ? `@${login} is confirming an address again - a correction`
        : `@${login} has a confirmed address that no longer meets the rules - asking again`,
    });
  }

  // `required` is `require_claim` under `open` - off by default, because `open`
  // exists for a cohort nobody listed up front and making an exam identify
  // itself by accident is the opposite of the point - and unconditionally true
  // for a confirmation, where the address IS the outcome. Either way, every
  // branch below that shrugs has to refuse instead: a requirement that quietly
  // passes when the machinery fails is not a requirement.
  const payload = env("CLAIM_PAYLOAD", "").trim();
  if (!payload) {
    // THE HUB DOES NOT ASK AGAIN WHAT IT CAN SHOW IT ALREADY DECIDED
    // (lib/earlier-admission.mjs, 2026-11-13). A lecturer's Retry for a
    // student whose records were lost in the last push of their acceptance
    // carries no address, and the one they confirmed was lost with the
    // records - so the remedy the notice offers was refused here for ever.
    // Only where NOTHING is stored for the account (`replacing` is a binding
    // that no longer counts, which is the student's to correct), only for an
    // acceptance, and only on the Retry's own proof. No address is written:
    // the report shows it missing, which is true.
    //
    // A binding NO RECORD CAN STORE is not the student's to correct in that
    // sense: the hub admitted it, made the repository, and then could not write
    // the record (`kenan.sönmez@`, 2026-12-10). That is a record lost to our own
    // check, so the same proof covers it; the binding stays, and is asked again
    // wherever an address is next required.
    const admittedBefore = env("EARLIER_ADMISSION_AT", "").trim();
    const nothingUsable = !replacing || !emailStorable(replacing.email);
    if (required && nothingUsable && voice !== "confirm" && admittedBefore && !Number.isNaN(Date.parse(admittedBefore))) {
      log("claim", {
        ok: true,
        note: `no address asked again - the hub admitted @${login} on ${admittedBefore} and their records were lost; none is stored for them`,
      });
      return null;
    }
    if (required) {
      await reject(
        CLAIM_REJECTIONS.NO_CLAIM,
        replacing
          ? !emailStorable(replacing.email)
            ? `${unstorableAddressMessage(replacing.email)} Open the link again and confirm it that way.`
            : !domainAllowed(replacing.email, rules.domains)
            ? `you confirmed ${replacing.email}, which is not an accepted address here. Open the link again and confirm your ${rules.domains.join(" or ")} address.`
            : `you confirmed ${replacing.email}, which no longer counts - the ${rules.format?.example}@ form is required. Open the link again and confirm the address with your name in it.`
          : say(
            `this assignment asks you to confirm your institutional email address before accepting.`,
            `no address was sent, so there was nothing to confirm. Open the link again and pick an address.`,
          ),
      );
    }
    log("claim", { ok: true, note: "no address confirmed - open enrolment does not require one" });
    return null;
  }

  // A missing key is a deployment fault, never the student's. Where the address
  // is only a review aid, losing it is not worth refusing anyone their
  // repository - so this shrugs. Where it is REQUIRED, shrugging would admit
  // everybody unidentified while reporting success, so it fails red exactly as
  // `claim` does, and the lecturer is told rather than the cohort silently
  // becoming anonymous.
  const privateKeys = claimPrivateKeys(env("CLAIM_PRIVATE_KEY", ""), env("CLAIM_PRIVATE_KEYS_RETIRED", ""));
  if (privateKeys.length === 0) {
    if (required) {
      await fail(
        "fail:no-claim-key",
        say(
          `require_claim is set but PXL_CLAIM_PRIVATE_KEY is not - no address can be read, so nobody can accept. See INSTALL.md §3.2.`,
          `PXL_CLAIM_PRIVATE_KEY is not set on the hub, so no address can be read and nobody can confirm one. See INSTALL.md §3.2.`,
        ),
      );
    }
    log("claim", { ok: true, note: "PXL_CLAIM_PRIVATE_KEY is not set - address not recorded (see INSTALL.md §3.2)" });
    return null;
  }

  let opened = null;
  try {
    opened = await decryptClaimWithAnyKey({ privateKeys, payload });
  } catch {
    if (required) {
      await reject(
        CLAIM_REJECTIONS.NO_CLAIM,
        `the address you confirmed could not be read. Try again, or ask your lecturer.`,
      );
    }
    log("claim", { ok: true, note: "the confirmed address could not be read - not recorded" });
    return null;
  }

  // The anti-replay check is kept even though nothing is being gated, because
  // the OUTPUT is a record saying "this account is this person". Binding an
  // account to an address it did not sign for would write a false one, and a
  // false record is worse than no record.
  if (opened.githubId !== githubId) {
    if (required) {
      await reject(
        CLAIM_REJECTIONS.NO_CLAIM,
        `the address you confirmed was signed for a different GitHub account. Confirm it again from this account.`,
      );
    }
    log("claim", { ok: true, note: `the confirmation names another account - not recorded` });
    return null;
  }

  // An address no record can store is refused here, before anything is created
  // for it, wherever one is required; elsewhere it is simply not recorded. The
  // page refuses it too (ClaimAddressCard.vue), so this is a stale page or a
  // hand-made issue. The rule is public, so the refusal is not counted.
  if (!emailStorable(opened.email)) {
    if (required) await reject(CLAIM_REJECTIONS.FORMAT, unstorableAddressMessage(opened.email));
    log("claim", { ok: true, note: "the confirmed address cannot be stored - not recorded" });
    return null;
  }

  // Under `open`, detection, not prevention: recorded either way, and the
  // report is where a lecturer sees it - the FORM too (report.mjs
  // `claim_format_allowed`). A confirmation refuses both (below).
  //
  // The SAME address confirmed again is idempotent, not a replacement - unless
  // it now arrives VERIFIED where the record says it was typed: then it is
  // rewritten, or `claim_verified: false` would stay for ever and the
  // unattended nightly (verifiedOnly) would keep holding that roster row.
  const sameAddress = existing?.email && normalizeEmail(opened.email) === normalizeEmail(existing.email);
  const nowVerified = env("CLAIM_VERIFIED", "") === "true" && existing?.claim_verified !== true;
  if (sameAddress && meetsRules(existing) && !nowVerified) {
    return reuse();
  }

  const domainOk = domainAllowed(opened.email, rules.domains);
  // The roster, when it holds this address: it supplies the student number,
  // and it exempts the address from the FORM, as it does at the claim gate -
  // under `claim` the page offers a registered `12345678@` address, and the
  // hub refusing it here disagreed with the page and with acceptance.
  const entry = rosterEntryForEmail(roster, opened.email);

  // A CONFIRMATION has no repository behind it: the address is the whole
  // outcome, so one outside the rules is refused rather than recorded and
  // reported as "confirmed" - the page refuses it too, but a stale page or a
  // hand-made issue would otherwise write a binding that is asked again at the
  // next acceptance. The domain is public, so its refusal is not counted.
  //
  // THE FORM IS NOT PUBLIC WHEN IT FAILS: a number-form address is refused
  // unless the roster registers it, so the outcome says whether it does -
  // free and uncounted, sequential student numbers were a roster oracle
  // (review 2026-09-27). So a number-form address the student does not already
  // hold is COUNTED, hit or miss, as a probe on that address: a hit is
  // forgiven by the acceptance that reuses it (attemptsAfterSuccess), which is
  // the honest student's next step. A spent account is not asked the roster at
  // all - the form refuses, whatever the roster says - and a name-form address
  // still records, so the link keeps identifying a blocked student.
  if (voice === "confirm") {
    if (!domainOk) {
      await reject(
        CLAIM_REJECTIONS.DOMAIN,
        `${opened.email} is not an accepted address here. Confirm your ${rules.domains.join(" or ")} address.`,
      );
    }
    const formOk = addressFormatAllowed(opened.email, rules.format);
    if (!formOk && !sameAddress) {
      const attemptsFile = join(dataDir, claimAttemptsPath(githubId));
      const attempts = await readJson(attemptsFile);
      const spent = claimAttemptsExhausted(attempts);
      if (!spent) {
        await mkdir(join(dataDir, "students", "claim-attempts"), { recursive: true });
        await writeFile(attemptsFile, JSON.stringify(recordFailedAttempt(attempts, iso, { probe: opened.email }), null, 2) + "\n");
      }
      if (spent || !entry) {
        await reject(
          CLAIM_REJECTIONS.FORMAT,
          `${opened.email} does not say who you are. Confirm the ${rules.format.example}@ form of your address - the one with your name in it.`,
        );
      }
    }
    if (!entry && !formOk) {
      await reject(
        CLAIM_REJECTIONS.FORMAT,
        `${opened.email} does not say who you are. Confirm the ${rules.format.example}@ form of your address - the one with your name in it.`,
      );
    }
  }

  // A roster is optional under `open` but often present - it stops deciding who
  // may accept without stopping being a roster. When the address is on it, the
  // student number comes along (`entry`, above); when it is not, that is not
  // an error here.

  // Deliberately NOT refused when another account already holds this address.
  // The second record is written under its own github_id, so both survive and
  // lib/claim-bindings.mjs reports them as a duplicate - which is the accounting
  // this exists for. Refusing would be a gate, and a bypassable one.
  const taken = await findClaimForEmail(dataDir, opened.email, githubId);

  const record = buildClaimRecord({
    githubLogin: login,
    githubId,
    email: opened.email,
    claimVerified: env("CLAIM_VERIFIED", "") === "true",
    studentNumber: entry?.student_number ?? null,
    assignmentId,
    // The same address re-confirmed (now verified) keeps WHEN it was first
    // claimed: that time is who-was-first for a duplicated address (holdersOf).
    now: sameAddress ? (existing.claimed_at || iso) : iso,
    domainAllowed: domainOk,
    replaces: replacing && !sameAddress ? { email: replacing.email, claimed_at: replacing.claimed_at } : null,
    previous: replacing,
    // The same address upgraded to verified keeps which path checked it: the
    // gate's roster check still stands. A new address is this path's own.
    // Absent stays absent (a binding from before the field).
    through: sameAddress ? (existing.claimed_through ?? null) : voice === "confirm" ? "confirm" : "open",
  });
  await mkdir(join(dataDir, "students", "claims"), { recursive: true });
  await writeDocument(claimFile, "claim", record);

  log("claim", {
    ok: true,
    note:
      `@${login} confirmed ${opened.email}` +
      `${domainOk ? "" : " (OUTSIDE the allowed domains)"}` +
      `${taken ? ` (ALSO held by @${taken.github_login})` : ""}` +
      // NO STUDENT NUMBER. This path takes any address and refuses nothing on
      // roster grounds, so a number in the PUBLIC run log was a free answer to
      // "is this address registered" (review 2026-09-27). It is in the record.
      `, verified=${record.claim_verified}`,
  });
  return { email: opened.email, verified: record.claim_verified, domainAllowed: domainOk, reused: false };
}

/** Is this address already bound to a DIFFERENT account? */
async function findClaimForEmail(dataDir, email, exceptGithubId) {
  return (await holdersOf(dataDir, email)).find((rec) => rec.github_id !== exceptGithubId) ?? null;
}

/**
 * Every binding holding `email`, FIRST HOLDER FIRST: earliest `claimed_at`, a
 * missing one last, and the lower github_id on a tie - so exactly one account
 * is first. Duplicates exist by design (open enrolment and the confirm link
 * record them rather than refuse), so "is it taken" asks who was first among
 * ALL of them: comparing against whichever file readdir listed first admitted
 * a later holder whenever an even later one sorted ahead of the real one, and
 * `<=` on equal timestamps refused both accounts (review 2026-09-26).
 */
async function holdersOf(dataDir, email) {
  const dir = join(dataDir, "students", "claims");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of await readdir(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(await readFile(join(dir, name), "utf8"));
      if (normalizeEmail(rec?.email) === normalizeEmail(email)) out.push(rec);
    } catch {
      // A record we cannot read cannot be shown to hold this address. It is
      // reported by the orphan diagnostic rather than silently blocking a
      // student who has done nothing wrong.
    }
  }
  return out.sort(byFirstHolder(email));
}

/**
 * What the student's signed title asked for.
 *
 * ABSENT IS `accept`, and it has to be: every dispatch made before
 * confirmation existed carries no kind, and a broker published before it never
 * sends one. Anything else FAILS rather than falling back - an unrecognised
 * value read as `accept` would provision off a title nobody has verified says
 * so, and read as `confirm` would silently stop provisioning a whole cohort.
 * Neither guess is survivable, so it refuses and says which value it got.
 */
const KINDS = new Set(["accept", "confirm"]);

async function main() {
  const assignmentId = env("ASSIGNMENT_ID");
  const login = env("GITHUB_LOGIN");
  const githubId = env("GITHUB_ID");
  const workflowRunUrl = env("WORKFLOW_RUN_URL", "");
  const org = env("ORG");
  const dataDir = env("DATA_DIR", ".");
  const kind = env("KIND", "").trim() || "accept";

  // 1. Validate inputs
  const bad = validate(assignmentId, login, githubId);
  if (bad) await fail("fail:validation", bad);
  if (!KINDS.has(kind)) {
    await fail("fail:validation", `unknown kind ${JSON.stringify(kind)} - expected "accept" or "confirm"`);
  }
  log("validate", { ok: true, note: `${assignmentId} / ${login} / ${githubId} / kind=${kind}` });

  // 2. Load assignment definition
  const assignmentPath = join(dataDir, "assignments", `${assignmentId}.yml`);
  if (!existsSync(assignmentPath))
    await reject("rejected:no-assignment", `assignment file not found: ${assignmentPath}`);

  const assignment = await loadYaml(assignmentPath);
  log("assignment", { ok: true, note: `state=${assignment.state} title="${assignment.title}"` });

  // 3. Check assignment state
  if (assignment.state !== "published")
    await reject("rejected:not-published", `assignment state is "${assignment.state}", not "published"`);

  // 3.5 A CONFIRMATION STOPS HERE. It binds this account to an institutional
  // address and does nothing else: no window, no cap, no roster gate, no
  // repository, no team.
  //
  // The window is deliberately NOT checked, and that is the one surprising
  // line. `opens_at`..`deadline_at` govern who gets a repository and when; a
  // confirmation hands out nothing, so there is nothing for a deadline to
  // protect - while the fortnight AFTER a deadline is exactly when a lecturer
  // reads their roster and finds rows with a login and nothing else. The
  // lifetime that does bound this is the broker's `INVITE_ENABLED`, flipped to
  // false when the nightly finalizes, and rotating the nonce retires every link
  // before that. `state: published` still gates it: a draft assignment has no
  // business having a live link of any kind.
  //
  // roster_mode is not consulted either. The record is org-scoped - it says who
  // an account is, not what they may accept - so an `enforced` assignment
  // carrying the link is as good a carrier as any other, which matters when the
  // only live assignment is the wrong mode.
  if (kind === "confirm") {
    // Read tolerantly and carry on without it. The roster only supplies a
    // student number when the address happens to be on it; being unable to read
    // it is not grounds to refuse somebody telling us who they are.
    let confirmRoster = null;
    const confirmRosterPath = join(dataDir, ROSTER_PATH);
    if (existsSync(confirmRosterPath)) {
      try {
        confirmRoster = await loadYaml(confirmRosterPath);
      } catch (err) {
        log("roster", { ok: true, note: `roster unreadable (${err.message}) - confirming without it` });
      }
    }

    const confirmed = await recordClaim({
      assignment,
      assignmentId,
      roster: confirmRoster,
      login,
      githubId: Number(githubId),
      dataDir,
      now: new Date(),
      required: true,
      voice: "confirm",
    });

    await setOutput("assignment_id", assignmentId);
    await setOutput("github_login", login);
    await setOutput("github_id", githubId);
    // `confirmed` and `already-confirmed` are distinct for the same reason
    // `accepted` and `already-accepted` are: the second is idempotent success,
    // and a lecturer reading a run log should not have to guess which happened.
    // Neither is `accepted`, so no provisioning step can fire on either.
    await setOutput("outcome", confirmed?.reused ? "already-confirmed" : "confirmed");
    // The address itself is deliberately NOT an output. It is written to
    // students/claims/<id>.json, which is the record; a second copy on a step
    // output would be a field with no reader, and the next person to need one
    // would add a writer somewhere else.
    return;
  }

  // 3.8 A NEWER ATTEMPT ALREADY DECIDED. Nothing serialises acceptances any
  // more (lib/acceptance-reservation.mjs), so GitHub can start this run after a
  // later attempt by the same student has been decided - in an outage, hours
  // after. Acting on it would undo what they did since: rejoin a team they
  // left. Before every gate below, because the claim gate writes an attempt
  // counter and a superseded run must write nothing at all.
  const acceptDir = join(dataDir, "acceptances", assignmentId);
  const acceptFile = join(acceptDir, `${login}.json`);
  const issueNumber = parseIssueNumber(env("ISSUE_NUMBER", ""));
  const runId = /^[0-9]{1,20}$/.test(env("GITHUB_RUN_ID", "")) ? env("GITHUB_RUN_ID", "") : null;
  // A LOGIN THAT CHANGED HANDS. GitHub frees a name when its owner renames, and
  // anyone may register it. A record names its account by id, so a record under
  // this login with another id is somebody else's acceptance - and the shortcut
  // below would hand this person that student's repository. The owner's own
  // attempt never reaches here: acceptance/reserve.mjs moved their records first.
  // Not counted: it answers nothing the holder of this name could not read off
  // the repository's name. Found whatever its case, because the name is the
  // thing in question and this file system tells spellings apart; and a Retry
  // has set the record aside, which is still that account's.
  const refuseReusedLogin = () =>
    reject(
      "rejected:login-reused",
      `This GitHub username accepted ${assignmentId} under a different account. If you took this username over from someone else, ask your lecturer.`,
    );
  {
    const onFile = (await readdir(acceptDir).catch(() => [])).find((f) => f.endsWith(".json") && sameLogin(f.slice(0, -".json".length), login));
    const setAside = env("PRIOR_ACCEPTANCE_FILE", "");
    for (const path of [onFile ? join(acceptDir, onFile) : null, setAside]) {
      if (!path || !existsSync(path)) continue;
      let holder = null;
      try {
        holder = JSON.parse(await readFile(path, "utf-8"))?.github_id;
      } catch {
        // Unreadable: the checks below say what they say about a broken record.
      }
      if (Number.isInteger(holder) && holder !== Number(githubId)) await refuseReusedLogin();
    }
    // Not only this assignment's records say whose a login is. A student who
    // renamed before accepting THIS assignment still has the roster row, the
    // claim, a team seat and other assignments' records under the old name, and
    // the roster gate and the team lookup below match by name. Asked of every
    // record but the ledger, as acceptance/reserve.mjs asks: the ledger says only
    // that a name was once held, and the record holder's own attempt has had its
    // records moved by reserve.mjs before this runs.
    const others = [...accountsOnRecord(dataDir, { ledger: false })]
      .filter(([id, held]) => id !== Number(githubId) && [...held].some((h) => sameLogin(h, login)));
    if (others.length > 0) {
      await reject(
        "rejected:login-reused",
        "This GitHub username belongs to a different account in this course's records. If you took this username over from someone else, ask your lecturer.",
      );
    }
  }
  if (issueNumber && existsSync(acceptFile)) {
    let stored = null;
    try {
      stored = JSON.parse(await readFile(acceptFile, "utf-8"));
    } catch {
      // Unreadable: not evidence that anything newer was decided.
    }
    const newer = supersededBy(stored, issueNumber);
    if (newer) {
      log(SUPERSEDED, { ok: true, note: `attempt #${issueNumber} is older than #${newer}, which was already decided - nothing to do` });
      await setOutput("assignment_id", assignmentId);
      await setOutput("github_login", login);
      await setOutput("github_id", githubId);
      await setOutput("outcome", "superseded");
      await summary(`### Acceptance: \`superseded\`\n\n${login}'s attempt #${issueNumber} was overtaken by #${newer}.`);
      process.exit(0);
    }
  }

  // 4. Check open window (guardrail)
  const now = new Date();
  // When the student made the request: GitHub's own `created_at` on their
  // issue, read by the hub (scripts/read-team-payload.mjs), never the dispatch.
  // Absent on a Retry, which has no issue and bypasses the window anyway.
  const actedAt = parseActedAt(env("ACTED_AT", ""));
  const bypassWindow = env("BYPASS_WINDOW") === "true";
  // Set when the acceptance deadline has passed for an account that already
  // accepted here, with the record it accepted under. On an individual
  // assignment every attempt by that account is that acceptance again; on a
  // team one, whether it is THAT team again (admitted) or a new acceptance
  // (refused) is known only once step 5 has resolved the team, so the
  // refusal waits there.
  let closedToNewcomers = null;
  let closedPrior = null;
  if (bypassWindow) {
    log("window", { ok: true, note: `bypassing open window checks (BYPASS_WINDOW=true)` });
  } else {
    // THE WINDOW IS ONE JUDGE (lib/acceptance-window.mjs), the same function
    // every page that offers a student Accept asks, so the page and this gate
    // cannot disagree about a date. What the hub adds is the hour of grace for
    // a request GitHub started late, and the lock question, which only the
    // deadline has.
    const gate = acceptanceWindow(assignment, now);
    if (gate.phase === "not-open")
      await reject("rejected:not-open", `assignment opens at ${assignment.opens_at}, current time is ${now.toISOString()}`);
    if (gate.phase === "deadline-passed") {
      const deadline = new Date(assignment.deadline_at);
      // THE STUDENT WAS ON TIME; GITHUB WAS NOT. A request made before the
      // deadline whose run started after it is decided as of the request,
      // for an hour and only until the deadline's lock has run - after that
      // a new repository would be one nothing locks or archives. The
      // Deadline Sentinel's stop IS that lock, and it writes no lockdown
      // record: it locked the repositories it knew at the instant, so one
      // made after it was in no lock until a finalize happened to see its
      // record (review 2026-10-14). A stop that may have held counts.
      // ...THE LOCK OF THE DEADLINE IN FORCE (R7-18): one for a deadline
      // since moved later does not close this one's grace.
      const recordFile = join(dataDir, lockdownRecordPath(assignmentId));
      let lockRecord = null;
      if (existsSync(recordFile)) {
        try {
          lockRecord = JSON.parse(await readFile(recordFile, "utf-8"));
        } catch {
          lockRecord = "unreadable";
        }
      }
      const lockRan = lockRanFor({
        deadline,
        lockRecord,
        timelines: await readSentinelTimelines(join(dataDir, lockdownsDir(assignmentId))),
      });
      // ...AND FROM THE MOMENT ACCEPTANCE CLOSED FOR THIS REQUEST (review
      // 2026-11-03): with an acceptance deadline before the deadline, a
      // NEWCOMER's request made between the two was never in time, and a run
      // GitHub started after the deadline must not admit it on the deadline's
      // hour. An account that accepted here before is not closed out by the
      // acceptance deadline (step 4 below), so its grace runs from the
      // deadline - and unless the request was in time for the acceptance
      // deadline as well, only the same acceptance again is taken, decided at
      // step 5 as below. "In time for it" is the question the acceptance-closed
      // branch below asks, so a run GitHub started later never admits more
      // than one it started earlier (third review, 2026-11-04). Where there is
      // no acceptance deadline, or it is the deadline itself, nothing changes:
      // the deadline is the answer (lib/acceptance-window.mjs asks it first).
      const prior = await ownAcceptanceRecord(acceptFile, githubId);
      const inForce = acceptsUntilInForce(assignment);
      const acceptsUntil = inForce && new Date(inForce) < deadline ? new Date(inForce) : null;
      const closesForThem = prior || !acceptsUntil ? deadline : acceptsUntil;
      if (actedInTime({ deadline: closesForThem, now, actedAt, lockRan })) {
        if (prior && acceptsUntil && !actedInTime({ deadline: acceptsUntil, now, actedAt, lockRan: false })) {
          closedToNewcomers = inForce;
          closedPrior = prior;
        }
        log("window", {
          ok: true,
          note: `requested at ${actedAt.toISOString()}, before acceptance closed for them at ${closesForThem.toISOString()}; GitHub started this run at ${now.toISOString()}`,
        });
      } else if (!prior && acceptsUntil && actedAt && actedAt <= deadline) {
        // Asked before the deadline, after (or too long after) acceptance
        // closed: the date that turned them away is the acceptance deadline,
        // and the lecturer's notice should say so.
        await reject(
          "rejected:acceptance-closed",
          `acceptance closed at ${inForce}, requested at ${actedAt.toISOString()}, current time is ${now.toISOString()}`,
        );
      } else {
        await reject(
          "rejected:past-deadline",
          `assignment deadline was ${assignment.deadline_at}, current time is ${now.toISOString()}` +
            (actedAt ? `, requested at ${actedAt.toISOString()}` : ""),
        );
      }
    }
    if (gate.phase === "acceptance-closed") {
      // The acceptance deadline (`accepts_until`): the invitation closed, the
      // work is still due at the deadline.
      //
      // NOBODY NEW, exactly (review 2026-11-03): an account whose own record
      // is here already accepted, and pressing Accept again is how a lapsed
      // repository invitation is re-sent - GitHub's expire after seven days,
      // and "closes a week in" is what this date is for. The record is the one
      // step 6 reads, matched on the account and never the login alone (a
      // stored login under another id is somebody else, lib/login-rename.mjs).
      //
      // WHETHER THIS IS THAT ACCEPTANCE AGAIN is step 5's answer, not this
      // step's: on a team assignment the team is resolved there - from the
      // roster when teams are pre-assigned, where the request names none,
      // and through `renamed_from` when the page still names an old slug. A
      // second spelling here refused a pre-assigned member's Accept again and
      // would have admitted anything with a matching slug (second review,
      // 2026-11-03). So an account with a record goes on, and step 5 refuses
      // it, as soon as the team is known, unless it is that team again; the
      // gates between write nothing a refusal commits but the attempt
      // counters every refusal commits. A Retry has set the record aside and
      // is still that acceptance (`ownAcceptanceRecord`).
      //
      // Otherwise the same hour of grace as the deadline, and no lock to ask
      // about - nothing locks at this instant, and a repository given now is
      // an ordinary one the deadline's lock reaches like the rest.
      const prior = await ownAcceptanceRecord(acceptFile, githubId);
      const closes = new Date(gate.at);
      if (actedInTime({ deadline: closes, now, actedAt, lockRan: false })) {
        log("window", {
          ok: true,
          note: `requested at ${actedAt.toISOString()}, before acceptance closed at ${gate.at}; GitHub started this run at ${now.toISOString()}`,
        });
      } else if (prior) {
        closedToNewcomers = gate.at;
        closedPrior = prior;
        log("window",{ ok: true, note: `already accepted at ${prior.accepted_at}; the acceptance deadline (${gate.at}) admits only that acceptance again` });
      } else {
        await reject(
          "rejected:acceptance-closed",
          `acceptance closed at ${gate.at}, current time is ${now.toISOString()}` +
            (actedAt ? `, requested at ${actedAt.toISOString()}` : ""),
        );
      }
    }
    log("window", { ok: true, note: `within open window` });
  }

  // 4.5 Check roster registration.
  //
  // roster_mode: "open" restores the v1 behaviour for assignments (typically
  // exams) whose cohort isn't known up front: any GitHub account may accept,
  // and the lecturer reconciles github_login -> student afterward. The window
  // and max_acceptances remain the guardrails. Absent/unknown values are
  // treated as "enforced" so existing assignments stay roster-gated.
  const rosterMode = normalizeRosterMode(assignment.roster_mode);
  let claimResult = null;
  let roster = null;
  const rosterPath = join(dataDir, ROSTER_PATH);
  if (existsSync(rosterPath)) {
    try {
      roster = await loadYaml(rosterPath);
    } catch (err) {
      // Only `enforced` is stopped by an unreadable roster, because only there
      // is the roster the gate. Under `open` the file is read for team
      // pre-assignment columns; losing that is a degraded group resolution, not
      // grounds to refuse every student in the cohort.
      if (rosterGatesAcceptance(rosterMode)) {
        await fail("fail:exception", `roster YAML parsing failed: ${err.message}`);
      }
    }
  }

  if (rosterMode === "open") {
    if (!assignment.max_acceptances) {
      await fail(
        "fail:config",
        `assignment has roster_mode: open without max_acceptances - open enrollment requires a cap, since it is the only remaining limit. Set max_acceptances in the assignment YAML.`
      );
    }
    log("roster", {
      ok: true,
      note: `roster_mode=open - roster gate skipped (window + cap of ${assignment.max_acceptances} still enforced)`,
    });
    // The claim runs here too, but only to WRITE DOWN what it learns. See
    // recordClaim: unless `require_claim` is ticked it never refuses and never
    // counts an attempt, because the claim is optional under `open` and a check
    // anyone can skip is not a gate.
    claimResult = await recordClaim({
      assignment, assignmentId, roster, login, githubId: Number(githubId), dataDir, now,
      // The pages ask the same function whether to show the address field,
      // so what they ask for and what this refuses cannot drift apart.
      required: claimRequired(assignment),
    });
  } else if (rosterMode === "claim") {
    if (!roster) {
      await reject("rejected:no-roster", `roster file not found: ${rosterPath}`);
    }
    claimResult = await runClaimGate({
      assignment, assignmentId, roster, login, githubId: Number(githubId), dataDir, now,
    });
  } else {
    if (!roster) {
      await reject("rejected:no-roster", `roster file not found: ${rosterPath}`);
    }
    const rosterEntry = (roster?.students || []).find(
      (s) => s.github_login?.toLowerCase() === login.toLowerCase()
    );
    if (!rosterEntry) {
      await reject("rejected:not-on-roster", `student @${login} is not registered in the roster`);
    }

    // THE COHORT GATE. The roster is org-wide, so without this a course running
    // two sections has one gate for both. An assignment names the students it is
    // for; naming none admits everyone on the roster, which is what every
    // assignment written before this field existed means.
    //
    // The cohort is a list, not a rule - the lecturer picked these people, so
    // there is no ambiguity to fail closed about. What replaced the old
    // class-group rule is not a relaxation: a student is admitted when they are
    // on the list and refused when they are not, whatever their class_group is.
    if (!assignmentAdmitsStudent(assignment, rosterEntry)) {
      await reject(
        "rejected:not-in-cohort",
        `student @${login} is on the roster but not in this assignment's cohort ` +
          `(${assignmentCohort(assignment).size} student(s) selected)`,
      );
    }

    log("roster", { ok: true, note: `@${login} is on the roster` });
  }

  // 4.6 Check the per-assignment cap.
  //
  // BEFORE THE TEAM RESOLUTION, and that ordering is the point. This ran at
  // step 7, after step 5 had already appended the student to
  // `teams/<id>/<slug>.json` and removed them from the team they were leaving.
  // `rejected:cap-reached` then exits 0 without an acceptance record, so the
  // manifest was left naming somebody who never accepted - counted against
  // `max_team_size` for the next student through the door, listed on the
  // dashboard, and seeded forward into the next assignment. Nothing here
  // touches a repository or a manifest, so nothing has to be undone.
  // (`acceptDir` and `acceptFile` are read at 3.8.)
  //
  // A student who already holds an acceptance is not taking a second seat -
  // they are returning, or switching team. This was spelled `!previousTeamSlug`
  // when the check sat after the team resolution; the two admit exactly the
  // same students, because a returning student who is NOT switching exits at
  // the idempotency check below before any cap could apply.
  const alreadyAccepted = existsSync(acceptFile);

  // A GUARDRAIL, NOT A HARD LIMIT, AND DELIBERATELY SO. Read this before
  // "fixing" it.
  //
  // The count below is read, compared, and then written to - a textbook
  // check-then-act. A decision is saved by a push that GitHub refuses when
  // somebody pushed first, and the run then decides again only when what that
  // somebody changed was one of ITS inputs (lib/acceptance-reservation.mjs
  // `decisionInputsChanged`). Other students' acceptance records are
  // deliberately not inputs, so two students arriving together both read 49,
  // both see 49 < 50, and both write. The cap can therefore overshoot by
  // roughly the number of acceptances in flight at once.
  //
  // Closing it means making every other student's record an input, so that
  // every acceptance for the assignment re-decides against every other. A
  // 200-student cohort accepting in the first minutes of a lecture would then
  // spend its time re-deciding against itself - effectively one at a time,
  // roughly 30s each - on a system whose whole design goal is billing zero
  // minutes when idle (Wave 8). The overshoot is a handful of repositories; the
  // cure is an hour of runners and a room full of students watching a spinner.
  //
  // Decided 2026-08-24: leave it. The cap exists to stop an unbounded link
  // being farmed, and it does that. It is not an exam-seat allocator. Nothing
  // in the UI may describe it as exact (C4) - see ARCHITECTURE §5.4.
  const maxAcceptances = assignment.max_acceptances;
  if (maxAcceptances && !alreadyAccepted) {
    let currentCount = 0;
    if (existsSync(acceptDir)) {
      const files = await readdir(acceptDir);
      currentCount = files.filter((f) => f.endsWith(".json")).length;
    }
    if (currentCount >= maxAcceptances)
      await reject(
        "rejected:cap-reached",
        // NOT "queued for lecturer review". Nothing queues a rejected
        // acceptance and nothing retries one: Wave 8 removed the queue entirely
        // in favour of synchronous provisioning, and no code anywhere reads a
        // cap-reached rejection afterwards. This string is what lands in the
        // org's instructor tracking issue, so promising a queue leaves a
        // lecturer waiting for something that will never happen instead of
        // raising the cap.
        `per-assignment cap reached (${currentCount}/${maxAcceptances}). Nothing is held or retried automatically - raise the cap on the assignment, then the student can accept again.`
      );
    log("cap", { ok: true, note: `${currentCount + 1}/${maxAcceptances}` });
  }

  // 4.9 The repository name the pattern makes for this student, asked before
  //     anything is saved: GitHub refuses one over 100 characters or with a
  //     character it does not allow, and that refusal came at provisioning.
  //     The editor refuses such a pattern (lib/assignment-collision.mjs
  //     `patternProblem`), so this is a pattern saved before it did.
  if (assignment.assignment_type !== "group") {
    const own = repositoryNameFor(assignment.repository_name_pattern, { login });
    const problem = repositoryNameProblem(own);
    if (problem) {
      await fail(
        "fail:config",
        `the repository name this assignment's pattern makes for @${login} ${problem}. The lecturer has to shorten the repository name pattern.`,
      );
    }
  }

  // 5. Group assignment team resolution & checks
  const isGroup = assignment.assignment_type === "group";
  let teamSlug = env("TEAM_SLUG", "");
  let teamName = env("TEAM_NAME", "");
  let previousTeamSlug = null;
  let previousRepo = null;
  // The team this student left is removed, and its repository with it - set
  // only when that repository held nothing anybody pushed (step 5).
  let previousRepoRemove = false;
  // Its `repo_id`, where a record holds one: provisioning removes only that
  // repository, never whatever has its name by then (R6-42).
  let previousRepoId = null;
  // The team it was left with: provisioning asks again, at the delete, whether
  // somebody has made that team again since (R6-44).
  let leftTeamSlug = null;
  let isFirstMember = true;
  // Set by step 7. Recorded on the acceptance so the lecturer's report can say
  // this student did not start from the template - `outcome: "reused"` already
  // existed in provision.mjs and reached nothing but the run log.
  let reusedExistingRepo = false;

  if (isGroup) {
    const teamsDir = join(dataDir, "teams", assignmentId);
    await mkdir(teamsDir, { recursive: true });

    // Which team already lists this student? Scanned before anything else,
    // because a manifest that names them - a team seeded from last assignment,
    // one a lecturer created, or one they joined earlier - is the strongest
    // statement of where they belong.
    let oldTeam = null;
    let oldTeamFile = null;
    if (existsSync(teamsDir)) {
      const teamFiles = (await readdir(teamsDir)).filter((f) => f.endsWith(".json")).sort();
      for (const tf of teamFiles) {
        try {
          const tdata = JSON.parse(await readFile(join(teamsDir, tf), "utf-8"));
          // `String(m)`, as the target-team read below already does. A member
          // list is `items: {type: string}` in team.schema.json and nothing
          // validates a manifest on the way IN, so one hand-edited entry that
          // is not a string threw a TypeError here - swallowed by the catch,
          // which silently hid the team this student is actually in. They then
          // joined another without being removed from it, and two manifests
          // named them.
          if (tdata.members?.some((m) => String(m).toLowerCase() === login.toLowerCase())) {
            oldTeam = tdata;
            oldTeamFile = join(teamsDir, tf);
            break;
          }
        } catch {}
      }
    }

    // THE TEAM MANIFEST IS THE ONLY PRE-ASSIGNMENT. One question, one answer.
    //
    // This used to fall back to the roster when no manifest existed, reading
    // `rosterStudent.teams?.[assignmentId] || rosterStudent.team_slug`. Both
    // halves were wrong in different ways.
    //
    // `teams` was a per-assignment map that NOTHING EVER WROTE: not the CSV
    // import (it is not in KNOWN_COLUMNS), not quick add, not promotion, not
    // seeding. It could only appear by hand-editing students/roster.yml, so the
    // read was dead - a schema field with a reader and no writer, which is the
    // shape that invites the next person to add a writer in the wrong place.
    //
    // `team_slug` was worse, because it works. It carries NO ASSIGNMENT: one
    // slug per student, applied to every group assignment in the organization.
    // Seed a student into `team-alpha` in September and December's assignment
    // silently pre-assigned them to `team-alpha` too - and RUNBOOK said all
    // along that the column was "only used to seed a first group assignment",
    // which was true of what it was for and false of what the code did.
    //
    // So a pre-assigned assignment must be seeded before students accept. The
    // "Seed teams from…" button does that and the Teams tab shows the result;
    // a student with no team is `rejected:no-assigned-team` or falls through to
    // self-service, per `unassigned_fallback` - which is the lecturer's choice
    // rather than a stale column's.
    const assignedSlug = oldTeam?.team_slug || null;
    const assignedName = oldTeam?.team_name || null;

    const formationMode =
      assignment.group_config?.formation_mode === "pre-assigned" ? "pre-assigned" : "self-service";
    const unassignedFallback =
      assignment.group_config?.unassigned_fallback === "self-service" ? "self-service" : "block";

    // A TEAM RENAMED SINCE THE STUDENT'S PAGE LOADED (review 2026-10-14). A
    // lecturer renames a team only while nobody in it has accepted
    // (lib/team-rename.mjs), and the page a member opened before that still
    // names the old slug: pre-assigned refused them as not their team, and
    // self-service made a new team under the old name with them alone in it.
    // For a member of the renamed team, where no team holds the old slug now,
    // the old slug is that team.
    {
      const requestedSlug = teamSlug || (teamName ? slugifyTeamName(teamName) : "");
      const renamedFrom = Array.isArray(oldTeam?.renamed_from) ? oldTeam.renamed_from.map((s) => String(s).toLowerCase()) : [];
      if (
        oldTeam && requestedSlug &&
        requestedSlug.toLowerCase() !== String(oldTeam.team_slug).toLowerCase() &&
        renamedFrom.includes(requestedSlug.toLowerCase()) &&
        !existsSync(join(teamsDir, `${requestedSlug.toLowerCase()}.json`))
      ) {
        log("team-renamed", { ok: true, note: `${requestedSlug} was renamed to ${oldTeam.team_slug}` });
        teamSlug = oldTeam.team_slug;
        teamName = oldTeam.team_name || oldTeam.team_slug;
      }
    }

    if (formationMode === "pre-assigned" && assignedSlug) {
      // The grouping is the lecturer's. A payload naming a different team is a
      // stale tab or a hand-crafted request, never a legitimate switch - honour
      // the assignment rather than silently redirecting, so the student is told.
      const requested = teamSlug || slugifyTeamName(teamName);
      if (requested && requested.toLowerCase() !== assignedSlug.toLowerCase()) {
        await reject(
          "rejected:team-not-assigned",
          `@${login} is assigned to team "${assignedSlug}"; teams are pre-assigned for this assignment and students cannot change them`
        );
      }
      teamSlug = assignedSlug;
      teamName = assignedName || assignedSlug;
    } else if (formationMode === "pre-assigned" && unassignedFallback === "block") {
      await reject("rejected:no-assigned-team", `student @${login} has no pre-assigned team in the roster`);
    } else if (!teamSlug && !teamName && assignedSlug) {
      // Self-service (or pre-assigned falling back): the assigned team is the
      // default only when the student named none. Naming a different one is a
      // switch, taken while acceptance is open (step 4) and refused after it
      // below.
      teamSlug = assignedSlug;
      teamName = assignedName || assignedSlug;
    }

    if (assignedSlug && teamSlug === assignedSlug) {
      log("assigned-team", { ok: true, note: `resolved assigned team ${assignedSlug}` });
    }

    if (formationMode === "pre-assigned" && !assignedSlug) {
      log("unassigned-fallback", {
        ok: true,
        note: `@${login} has no pre-assigned team - unassigned_fallback: self-service`,
      });
    }

    if (!teamSlug && teamName) {
      teamSlug = slugifyTeamName(teamName);
    }
    if (!teamSlug) {
      await reject("rejected:no-team", "team_slug or team_name is required for group assignments");
    }
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(teamSlug)) {
      await reject("rejected:invalid-team-slug", `team_slug "${teamSlug}" is not a valid slug`);
    }
    // A repository name GitHub refuses fails at provisioning, after this
    // decision is saved and a place counted. Asked before any team file is
    // written (lib/repo-name.mjs); the page asks the same of the typed name.
    const teamRepoProblem = repositoryNameProblem(repositoryNameFor(assignment.repository_name_pattern, { teamSlug, login }));
    if (teamRepoProblem) {
      await reject(
        "rejected:invalid-team-slug",
        `the repository for team "${teamName || teamSlug}" ${teamRepoProblem}. Choose a shorter team name, or ask your lecturer.`,
      );
    }
    // Named as soon as it is known, refusals included. acceptance/reserve.mjs
    // asks which team a decision was about to tell whether another run's save
    // touched what it read - and a refusal that never said so could not be
    // recognised as stale: the first saver of a NEW team writes a manifest that
    // names neither this student nor, without this, a slug anyone asked about.
    // The last value written is the one that stands, so the accepted path's own
    // write later changes nothing.
    await setOutput("team_slug", teamSlug);

    // The acceptance deadline's refusal for an account that accepted before
    // (step 4), asked the moment the team is known and before anything is
    // read from GitHub or written: anything but that team again - a switch,
    // another team, a new one - is a new acceptance, and is refused for that
    // reason rather than whatever a later gate would say about the team it
    // named (a full team, creation switched off; third review, 2026-11-04).
    if (closedToNewcomers && !sameTeamAgain(closedPrior, { teamSlug, switching: Boolean(oldTeam && oldTeam.team_slug !== teamSlug) })) {
      await reject(
        "rejected:acceptance-closed",
        `acceptance closed at ${closedToNewcomers}, current time is ${now.toISOString()}; ${login} already accepted, and this attempt is not that acceptance again` +
          (actedAt ? ` (requested at ${actedAt.toISOString()})` : ""),
      );
    }

    const teamFile = join(teamsDir, `${teamSlug}.json`);
    const maxTeamSize = teamMaxSize(assignment.group_config);

    if (oldTeam) {
      if (oldTeam.team_slug === teamSlug) {
        log("team-idempotent", { ok: true, note: `already in team ${teamSlug}` });
      } else {
        log("team-switch", { ok: true, note: `switching from ${oldTeam.team_slug} to ${teamSlug}` });
        previousTeamSlug = oldTeam.team_slug;
        leftTeamSlug = oldTeam.team_slug;
        // The repository the team's record names, where it names one: that is
        // the repository the student loses and, emptied, the one removed. The
        // pattern's name only where the record has none (review 2026-10-14).
        const patternRepo = repositoryNameFor(assignment.repository_name_pattern, { teamSlug: oldTeam.team_slug, login });
        // Or, where the record names none yet, the one this student's own
        // decision into that team asked GitHub about: a switch made straight
        // after the first acceptance can beat that run's record push (review
        // 2026-10-14, lib/existing-repo.mjs `ownDecisionMadeTeamRepo`).
        let ownRecord = null;
        try {
          ownRecord = existsSync(acceptFile) ? JSON.parse(await readFile(acceptFile, "utf-8")) : null;
        } catch {
          ownRecord = null;
        }
        const recordedRepo = manifestRepoName(oldTeam.repo_name, org) ||
          (ownDecisionMadeTeamRepo(ownRecord, {
            teamSlug: oldTeam.team_slug,
            policy: normalizeExistingRepoPolicy(assignment.existing_repo_policy, { assignmentType: assignment.assignment_type }),
          }) ? patternRepo : null);
        previousRepo = recordedRepo || patternRepo;
        if (manifestRepoName(oldTeam.repo_name, org) && Number.isInteger(oldTeam.repo_id)) previousRepoId = oldTeam.repo_id;
        // Same coercion, and this one mattered more: `.some()` above stops at
        // the first match, so a non-string sitting AFTER the student was never
        // evaluated there and reached this filter, which evaluates every entry.
        // It threw out of main() into fail:exception - a red run and no
        // repository for a student doing nothing but switching team, which is
        // the failure the target-team read below was hardened against.
        oldTeam.members = oldTeam.members.filter((m) => String(m).toLowerCase() !== login.toLowerCase());
        // A TEAM LEFT EMPTY WITH NOTHING IN IT IS REMOVED (asked 2026-10-08).
        // A typo in a team's name, or the wrong team joined: the student
        // switches, and the team they left stayed listed with its name taken
        // and its repository kept, until a lecturer deleted it. Nobody is in it
        // and nobody wrote anything in its repository, so there is nothing to
        // keep: the manifest goes in this decision's commit, and provisioning
        // deletes the repository after asking again (`previous_repo_remove`).
        // Anything pushed, or a repository that cannot be read, keeps the team
        // vacant as before - its repository is the work, and a former member
        // gets back in with its code.
        let removed = false;
        if (oldTeam.members.length === 0) {
          // ONLY A REPOSITORY THE TEAM'S RECORD NAMES (review 2026-10-14). The
          // name the pattern makes was probed when the record named none, and
          // whatever sat there - another assignment's, or an empty one made by
          // hand - could be judged untouched and deleted. A team whose record
          // names no repository is kept vacant: a seeded team is the
          // lecturer's plan, and whoever enters it makes the repository.
          const state = recordedRepo ? await repoTouched((path) => gh("GET", path), `${org}/${recordedRepo}`, { appLogin: `${APP_SLUG}[bot]`, expectedId: previousRepoId }) : "unrecorded";
          // ONLY a repository that is there and holds nothing. A 404 is not
          // "there is none": it is also what an App that cannot see the
          // repository is told (an owner's "Only select repositories",
          // PXL-Java-Essentials 2026-09-30).
          if (state === "untouched") {
            await rm(oldTeamFile, { force: true });
            removed = true;
            previousRepoRemove = true;
            log("team-removed", { ok: true, note: `${oldTeam.team_slug} is empty and its repository holds nothing anybody pushed - removed` });
          } else {
            oldTeam.vacant = true;
            const why = {
              // What repoTouched established, and no more (review 2026-10-14,
              // S6): a second branch - provisioning's own feedback baseline is
              // one - or commits it cannot vouch for as GitHub's or PXL
              // Classroom's, which is not the same as somebody's work.
              touched: "its repository holds more than GitHub's copy and PXL Classroom's own commits, so it may be somebody's work",
              absent: "GitHub shows no repository for it",
              unknown: "its repository could not be read",
              unrecorded: "its record names no repository of this assignment",
              replaced: "a different repository has its repository's name now",
            }[state];
            log("team-vacant", { ok: true, note: `${oldTeam.team_slug} is empty and kept: ${why}` });
          }
        }
        if (!removed) await writeDocument(oldTeamFile, "team", oldTeam);
      }
    }

    if (existsSync(teamFile)) {
      // Read defensively, exactly as the oldTeam scan above it does. This was a
      // bare JSON.parse plus `teamData.members.some(...)`, so one corrupt or
      // half-written manifest threw a SyntaxError or a TypeError out of main()
      // and into `fail:exception` - a red run and no repository, for a student
      // whose only mistake was accepting after somebody hand-edited a file.
      let teamData;
      try {
        teamData = JSON.parse(await readFile(teamFile, "utf-8"));
      } catch (e) {
        await fail("fail:team-manifest", `teams/${assignmentId}/${teamSlug}.json cannot be read: ${e.message}`);
      }
      if (!Array.isArray(teamData?.members)) {
        // Not an exception and not a silent repair: a manifest with no member
        // list cannot say whether this team is full, and guessing "empty" would
        // admit a student past a cap the file is simply unable to report.
        await fail("fail:team-manifest", `teams/${assignmentId}/${teamSlug}.json has no members array`);
      }
      if (!teamData.members.some((m) => String(m).toLowerCase() === login.toLowerCase())) {
        // A TEAM EVERYBODY LEFT IS STILL ITS REPOSITORY. Joining it is joining
        // that repository - the manifest names it, so step 7 hands it over with
        // the former members' work in it - so it keeps its code: a former member
        // gets back in with the code their browser kept (or the lecturer moves
        // them), and anyone else is refused and picks another name (the page
        // lists the name as taken, pages/generate.mjs). Only a team that never
        // got a repository has nothing to hand over, and is made again by
        // whoever enters: with their fresh code under codes, with none
        // without, so a code nobody holds cannot come back into force later.
        // A team that never had a code - the lecturer's, seeded, from before
        // the setting - stays open whatever happened to it.
        const madeAgain =
          teamData.vacant === true &&
          teamData.members.length === 0 &&
          !teamData.repo_name &&
          Object.prototype.hasOwnProperty.call(teamData, "join_code");
        if (madeAgain && requiresJoinCode(assignment.group_config)) {
          const fresh = await sealedTeamCode({ teamSlug, assignmentId, githubId: Number(githubId) });
          if (!fresh || !isWellFormedJoinCode(fresh)) {
            await reject(
              "rejected:team-code-not-made",
              `team "${teamSlug}" is empty, has no repository, and is made again by whoever enters it with a new join code - this acceptance carried none. Reload the invitation page and create the team again.`
            );
          }
          teamData.join_code = fresh;
          log("team-code", { ok: true, note: `${teamSlug} had nobody and no repository - made again with a new join code` });
        } else if (madeAgain) {
          delete teamData.join_code;
        } else if (teamNeedsJoinCode(assignment.group_config, teamData)) {
          // A team a student made under require_join_code is joined with its
          // code. Asked before the size, and of joins and switches alike - and
          // of a "create" that met a team made a moment earlier under the same
          // name, whose fresh code opens nothing here.
          const offered = await sealedTeamCode({ teamSlug, assignmentId, githubId: Number(githubId) });
          if (!offered || !joinCodeMatches(teamData.join_code, offered)) {
            await reject(
              "rejected:team-code",
              `team "${teamSlug}" needs its join code, and the acceptance ${offered ? "carried a different code" : "carried no code that opens it"}. Someone in the team has the code; the lecturer can see it on the Teams tab.`
            );
          }
          log("team-code", { ok: true, note: `joined ${teamSlug} with its code` });
        }
        // The assignment's maximum AS IT IS NOW, never the manifest's
        // `max_members`. That field is a snapshot taken when the team was
        // created and nothing ever updates it, so a lecturer who raised the size
        // from 3 to 4 saw 3/4 in the Teams tab while every existing team kept
        // refusing its fourth student as full.
        if (teamData.members.length >= maxTeamSize) {
          await reject(
            "rejected:team-full",
            `team "${teamSlug}" has reached its capacity (${teamData.members.length}/${maxTeamSize})`
          );
        }
        teamData.members.push(login);
        teamData.vacant = false;
        await writeDocument(teamFile, "team", teamData);
      }
      teamName = teamData.team_name || teamName || teamSlug;
      // Members, not acceptances, was the wrong question. A lecturer-seeded
      // team is listed with all of its members before anybody has accepted, so
      // the FIRST student through this door saw members.length === 3 and was
      // told they were not the first - and a team of one that was seeded and
      // then joined by somebody else got `true` twice.
      //
      // Nothing consumes the output today (provisioning is idempotent on repo
      // existence, which is why this never showed up), so it is advisory - but
      // it is declared on the action, and a wrong advisory value is a trap for
      // whoever wires it up next.
      isFirstMember = await isFirstAcceptanceInTeam(dataDir, assignmentId, teamData.members, login);
    } else {
      if (assignment.group_config?.allow_team_creation === false) {
        await reject("rejected:team-creation-disabled", "creating new teams is disabled for this assignment");
      }
      // A RENAMED TEAM'S OLD NAME STAYS WITH IT (review 2026-10-14, T5b). Its
      // members' pages loaded before the rename still send it, and the mapping
      // above takes it as the renamed team only while no file holds the old
      // slug: a new team there, made by anyone else, switched those members
      // into it (self-service) or refused them (pre-assigned). The member case
      // was mapped above, so a create that reaches here is not a member's.
      const renamedTo = await renamedTeamHolding(teamsDir, teamSlug);
      if (renamedTo) {
        await reject(
          "rejected:team-name-renamed",
          `"${teamSlug}" is the old name of the team now called "${renamedTo}"; a new team cannot take it`,
        );
      }
      // A JOIN OF A TEAM WITH NO FILE MAKES IT, as a create does (decided
      // 2026-10-14, AC9). The page offers a team from its creator's request
      // before the hub has saved it, so "no file" is as often "not saved yet"
      // as "removed since", and nothing here tells them apart: refusing the
      // join turned away the teammate of every team made in a rush
      // (tests/acceptance-race.test.mjs). A renamed team's old slug is refused
      // above; a removed one made again shows on the Teams tab.
      // The code the creator's page made and showed them. Fails closed: a team
      // created without one under require_join_code would be open to anyone,
      // which is what the setting exists to stop - so a stale page, or a
      // request made by hand, is refused rather than served an open team.
      let joinCode = null;
      if (requiresJoinCode(assignment.group_config)) {
        joinCode = await sealedTeamCode({ teamSlug, assignmentId, githubId: Number(githubId) });
        if (!joinCode || !isWellFormedJoinCode(joinCode)) {
          await reject(
            "rejected:team-code-not-made",
            "this assignment gives every new team a join code, and the acceptance did not carry one. Reload the invitation page and create the team again."
          );
        }
        log("team-code", { ok: true, note: `${teamSlug} created with a join code` });
      }
      const newTeam = {
        schema_version: 1,
        assignment_id: assignmentId,
        team_slug: teamSlug,
        team_name: teamName || teamSlug,
        members: [login],
        max_members: maxTeamSize,
        created_at: now.toISOString(),
        created_by: login,
        ...(joinCode ? { join_code: joinCode } : {}),
      };
      await writeDocument(teamFile, "team", newTeam);
      teamName = newTeam.team_name;
      isFirstMember = true;
    }
  }

  // What provisioning grants. The Admin Panel has offered this setting all
  // along and nothing passed it on, so provisioning fell back to its own
  // default and every student got `admin` whatever the lecturer chose. Absent
  // is `admin`, the schema's default and what every assignment without the
  // field was provisioned with; an invalid value is passed through so
  // provisioning refuses it rather than silently granting admin.
  const studentPermission = assignment.student_permission || "admin";

  // 6. Check idempotency - already accepted?
  let targetRepo = isGroup
    ? repositoryNameFor(assignment.repository_name_pattern, { teamSlug, login })
    : repositoryNameFor(assignment.repository_name_pattern, { login });

  // A RENAMED STUDENT'S REPOSITORY KEEPS ITS NAME (lib/login-rename.mjs), so the
  // pattern and today's login no longer make it. Their record names it, and only
  // for a login the ledger says was this account's: a recorded name that merely
  // differs is an assignment whose pattern was edited, which this is not about.
  // The repository record decides, not the acceptance: a lecturer's Retry has set
  // that aside, and without this it made a second repository and pointed their
  // record at it.
  if (!isGroup) {
    try {
      const recorded = JSON.parse(await readFile(join(dataDir, "repositories", assignmentId, `${login}.json`), "utf-8"));
      const ledger = JSON.parse(await readFile(join(dataDir, renamesPath(Number(githubId))), "utf-8"));
      const name = manifestRepoName(recorded?.repo_name, org);
      const namedFor = name ? loginFromRepoName(assignment.repository_name_pattern, name) : null;
      if (namedFor && !sameLogin(namedFor, login) && ledger?.previous_logins?.some((p) => sameLogin(p, namedFor))) {
        log("renamed", { ok: true, note: `their repository is still ${name}, named for @${namedFor}` });
        targetRepo = name;
      }
    } catch {
      // No record, no ledger, or an unreadable one: the name the pattern makes.
    }

    // AND THE OTHER DIRECTION: a repository another student's record names. Once
    // their records have moved, nothing here is under this login any more, while
    // the repository still has the old name: whoever registered that name comes
    // through as new, the pattern makes exactly that repository, and step 7 reuses
    // it with the student's work in it. A `{github_login}` repository is one
    // student's, so a record under any other login settles it.
    const repoRecords = join(dataDir, "repositories", assignmentId);
    for (const file of await readdir(repoRecords).catch(() => [])) {
      if (!file.endsWith(".json") || sameLogin(file.slice(0, -".json".length), login)) continue;
      let name = null;
      try {
        name = manifestRepoName(JSON.parse(await readFile(join(repoRecords, file), "utf-8"))?.repo_name, org);
      } catch {
        continue;
      }
      if (name && name.toLowerCase() === targetRepo.toLowerCase()) await refuseReusedLogin();
    }
  }

  // A SWITCH WHOSE PROVISIONING FAILED BEFORE IT LEFT THE OLD REPOSITORY
  // (review 2026-10-14, AC3). The decision moved the student into the new team
  // and removed the old one if it was empty; provisioning then failed before
  // it took their access to the old repository away and removed it, and the
  // retry - theirs, or a lecturer's - found them already in the new team, so
  // it was no switch and nothing ever finished it. Their repository record
  // still names the old repository (only provisioning's success rewrites it):
  // a repository of another team of this assignment is the one left, and it
  // goes too where that team's file is gone. Provisioning asks again whether
  // anything was pushed before it removes anything.
  if (isGroup && teamSlug && !previousRepo) {
    try {
      const recPath = join(dataDir, "repositories", assignmentId, `${login}.json`);
      const rec = existsSync(recPath) ? JSON.parse(await readFile(recPath, "utf-8")) : null;
      const leftSlug = typeof rec?.team_slug === "string" ? rec.team_slug.toLowerCase() : "";
      const leftRepo = manifestRepoName(rec?.repo_name, org);
      if (leftRepo && leftSlug && leftSlug !== teamSlug.toLowerCase() && leftRepo.toLowerCase() !== targetRepo.toLowerCase()) {
        previousRepo = leftRepo;
        previousRepoId = Number.isInteger(rec?.repo_id) ? rec.repo_id : null;
        leftTeamSlug = leftSlug;
        previousRepoRemove = !existsSync(join(dataDir, "teams", assignmentId, `${leftSlug}.json`));
        log("team-switch-unfinished", { ok: true, note: `still to leave ${leftRepo} from the earlier switch${previousRepoRemove ? " (its team is gone)" : ""}` });
      }
    } catch {
      // An unreadable record leaves nothing to finish that can be named.
    }
  }

  // For a TEAM, an acceptance is "already accepted" only into the team it
  // names. A lecturer can remove a student from their team (the Teams tab
  // clears the record's team) or move them, and without this a stored
  // acceptance sent them down this shortcut into ANY team - skipping step 7,
  // so a repository at the new name that this assignment never made was handed
  // over. Anything else falls through as a switch does; step 8 keeps the
  // original `accepted_at`.
  let sameAcceptance = existsSync(acceptFile) && !previousTeamSlug;
  if (sameAcceptance && isGroup) {
    try {
      const prior = JSON.parse(await readFile(acceptFile, "utf-8"));
      sameAcceptance = typeof prior.team_slug === "string" && prior.team_slug.toLowerCase() === teamSlug.toLowerCase();
    } catch {
      sameAcceptance = false;
    }
  }
  if (sameAcceptance) {
    const existing = JSON.parse(await readFile(acceptFile, "utf-8"));
    log("idempotent", { ok: true, note: `already accepted at ${existing.accepted_at}` });

    // STAMPED, so this attempt is the decided one. An older attempt that GitHub
    // starts later is superseded by it (3.8), and the provisioning that follows
    // writes the repository record only while this run is still the one that
    // decided. Merged onto the record, never rebuilt.
    const stamped = {
      ...existing,
      ...(issueNumber ? { issue_number: issueNumber } : {}),
      ...(runId ? { decided_by_run_id: runId } : {}),
    };
    if (stamped.issue_number !== existing.issue_number || stamped.decided_by_run_id !== existing.decided_by_run_id) {
      await writeDocument(acceptFile, "acceptance", stamped);
    }

    await setOutput("assignment_id", assignmentId);
    await setOutput("github_login", login);
    await setOutput("github_id", githubId);
    await setOutput("outcome", "already-accepted");
    await setOutput("target_repo", targetRepo);
    await setOutput("team_slug", teamSlug);
    await setOutput("team_name", teamName);
    await setOutput("is_first_member", isFirstMember ? "true" : "false");
    await setOutput("previous_repo", previousRepo || "");
    await setOutput("previous_repo_remove", previousRepoRemove ? "true" : "false");
    await setOutput("previous_repo_id", previousRepoId === null ? "" : String(previousRepoId));
    await setOutput("previous_team_slug", leftTeamSlug || "");
    // Whether an EMPTY repository at this name may be removed and created
    // again by provisioning (lib/existing-repo.mjs `leftoverOfOwnAttempt`): an
    // earlier attempt of this student's that failed after GitHub created it.
    await setOutput("own_earlier_attempt", leftoverOfOwnAttempt(existing) ? "true" : "false");
    await setOutput("student_permission", studentPermission);
    await setOutput("template_owner", assignment.template.owner);
    await setOutput("template_repo", assignment.template.repository);
    // The pin, or "" when this assignment predates one. Empty means "not
    // pinned" downstream and must not be read as an id of 0.
    await setOutput("template_repository_id", assignment.template.repository_id ?? "");
    await setOutput("feedback_pr", assignment.feedback_pr === true ? "true" : "false");
    await setOutput("feedback_pr_baseline_branch", assignment.feedback_pr_baseline_branch || "pxl-baseline");
    await setOutput("template_full_history", assignment.template_full_history === true ? "true" : "false");
    await summary(`### Acceptance: \`already-accepted\`\n\n${login} already accepted ${assignmentId}.`);
    process.exit(0);
  }

  log("repo-name", { ok: true, note: targetRepo });

  // 7. Is something already at that name?
  //
  // HERE, AND NOT AT CREATION. The form knows the pattern and the organization's
  // repository listing and cannot know who will accept, so it refused
  // `portfolio-{github_login}` over 300 portfolios from previous years of which
  // perhaps two belonged to a student in this cohort. This line knows both
  // halves: this student, this name.
  //
  // AND HERE, NOT IN provision.mjs, which makes the same GET a moment later.
  // Refusing there would be after the acceptance record was written and after a
  // slot of `max_acceptances` was spent - the same failure the publish
  // pre-flight exists to have ended, where the check that could have said no
  // ran once the student had already paid for the answer.
  //
  // Everything above has already excluded the cases where an existing
  // repository is ours:
  //
  //   * A student who has accepted before left through the `already-accepted`
  //     branch above and never reaches this - except on a lecturer's Retry,
  //     which set their record aside and is answered from that copy below.
  //   * A group repository is one object shared by the team, so it exists for
  //     everyone after the first member - which is the assignment working.
  //
  // So a 200 here is a repository this assignment did not make.
  //
  // THE GROUP TEST IS THE TEAM'S OWN `repo_name`, NOT `isFirstMember`. That
  // flag counts MEMBERS, and a team whose members all left is marked `vacant`
  // while its repository stays where it is - so the next student to join reads
  // as the first member and would meet their own cohort's repository as a
  // stranger's, blocked under `refuse`. `write-repository-record.mjs` stamps
  // `repo_name` onto the team manifest once the repository exists, so the
  // manifest answers "did this assignment already make this one" exactly;
  // a seeded team nobody has accepted into carries no `repo_name` and is
  // still probed, which is right. (Same shape as sweep F12, where
  // `isFirstMember` counted members and a seeded team had those before
  // anybody accepted.)
  let ownGroupRepo = false;
  if (isGroup && teamSlug) {
    try {
      const teamPath = join(dataDir, "teams", assignmentId, `${teamSlug}.json`);
      if (existsSync(teamPath)) {
        const manifest = JSON.parse(await readFile(teamPath, "utf-8"));
        // `owner/name` on disk against a bare `targetRepo`: compared with `===`
        // this was never true, and every second member of a team was refused.
        ownGroupRepo =
          teamManifestNamesRepo(manifest?.repo_name, org, targetRepo) ||
          // A teammate already admitted into this team: their run created (or
          // was allowed to reuse) the repository at this name and has not
          // written it onto the manifest yet. Asking GitHub here refused the
          // second of two students creating a team at the same moment.
          teammateAlreadyAdmitted({
            members: manifest?.members,
            login,
            teamSlug,
            acceptanceOf: (member) => {
              try {
                return JSON.parse(readFileSync(join(acceptDir, `${member}.json`), "utf-8"));
              } catch {
                return null;
              }
            },
          });
      }
    } catch {
      // Unreadable manifest: fall through and ask GitHub, which is the
      // authority anyway.
    }
  }
  // A lecturer's Retry set the student's record aside (reserve.mjs), so the
  // `already-accepted` branch above did not run: whether a repository at this
  // name is the one the attempt being redone made is read from that copy
  // (lib/existing-repo.mjs `retriedOwnRepo`, review 2026-10-14). Still asked of
  // GitHub, because a frozen one is refused whoever made it.
  let retriedOwn = false;
  const setAsideFile = env("PRIOR_ACCEPTANCE_FILE", "");
  if (!existsSync(acceptFile) && setAsideFile && existsSync(setAsideFile)) {
    try {
      retriedOwn = retriedOwnRepo(JSON.parse(await readFile(setAsideFile, "utf-8")), {
        isGroup,
        teamSlug,
        policy: normalizeExistingRepoPolicy(assignment.existing_repo_policy, { assignmentType: assignment.assignment_type }),
      });
    } catch {
      retriedOwn = false;
    }
  }
  if (!ownGroupRepo) {
    const probe = await gh("GET", `/repos/${org}/${targetRepo}`);
    // `exists` is deliberately a tri-state: 404 is an answer, 200 is an answer,
    // and anything else is not one. lib/gh.mjs has already retried a 5xx six
    // times by the time we see it.
    const exists = probe.status === 200 ? true : probe.status === 404 ? false : null;

    // Only asked when there is something to ask about, so the ordinary
    // acceptance costs one request and this one costs two.
    let frozen = false;
    if (exists === true) {
      // Organization rulesets come back from this endpoint too, and one of
      // those freezes the repository exactly as a repository-scoped one does -
      // so unlike `findSubmissionLock`, whose job is releasing, we want both.
      // The status reading (a 403 is the plan gate, not a failure) is in
      // lib/existing-repo.mjs, where a test can run it. Walked, because a lock
      // on the second page reads as "not frozen" and hands the student a
      // repository they cannot push to.
      frozen = frozenFromRulesets(
        await listRulesets(gh, `/repos/${org}/${targetRepo}/rulesets`),
        isSubmissionLockName,
      );
    }

    const verdict = existingRepoVerdict({
      exists,
      frozen,
      policy: assignment.existing_repo_policy,
      // Decides what an ABSENT policy means. A `{github_login}` name can only
      // be its own student's; a `{team_slug}` one names a team, and the
      // repository name carries the slug WITHOUT the assignment id - so a
      // previous assignment's `team-a` produces the same name, and its members
      // were different people.
      assignmentType: assignment.assignment_type,
      ours: retriedOwn,
    });
    log("existing-repo", { ok: verdict.reject === null, note: `${targetRepo} ${verdict.note}` });
    if (verdict.reject) await reject(verdict.reject, `${org}/${targetRepo} ${verdict.note}`);
    reusedExistingRepo = verdict.outcome === "reuse";
  }

  // 8. Record acceptance
  await mkdir(acceptDir, { recursive: true });
  // A team switch falls through the idempotency check above (it has work to do),
  // so it reaches here with an existing record - and rewriting accepted_at with
  // `now` moved a student's acceptance time forward every time they changed
  // team. That timestamp is what says whether they accepted before the
  // deadline, so it is the original or nothing.
  //
  // A RETRY SETS THE RECORD ASIDE rather than leaving it here, so every gate
  // above runs again instead of the `already-accepted` shortcut - and reading
  // only `acceptFile` stamped a retried student as accepting at the moment the
  // lecturer pressed Retry, possibly after the deadline. retry-acceptance.yml
  // passes the set-aside copy as PRIOR_ACCEPTANCE_FILE; it is read for this
  // one field and nothing else.
  //
  // A FIRST acceptance is dated when the student asked, not when GitHub got
  // round to it: the two differ by however long the run waited, and in an
  // outage near a deadline that is the difference between on time and late.
  let acceptedAt = (actedAt && actedAt <= now ? actedAt : now).toISOString();
  const priorFile = existsSync(acceptFile) ? acceptFile : env("PRIOR_ACCEPTANCE_FILE", "");
  let priorAcceptance = null;
  if (priorFile && existsSync(priorFile)) {
    try {
      const prior = JSON.parse(await readFile(priorFile, "utf-8"));
      priorAcceptance = prior;
      if (typeof prior.accepted_at === "string" && prior.accepted_at) acceptedAt = prior.accepted_at;
    } catch {
      // Unreadable prior record - `now` is the best we have, and it is not
      // evidence of an earlier attempt either.
    }
  }
  // Is a repository at this name this assignment's own earlier work? Decides
  // whether provisioning may remove it when it is EMPTY, and so whether this
  // acceptance "reused an existing repository": one a failed attempt of ours
  // left behind is not a repository the assignment did not make.
  // Into THIS team (AC8): on a switch the record still names the team left.
  const ownEarlierAttempt = leftoverOfOwnAttempt(priorAcceptance, { ownGroupRepo, teamSlug: isGroup ? teamSlug : null });
  if (ownEarlierAttempt) reusedExistingRepo = false;
  const record = {
    schema_version: 1,
    assignment_id: assignmentId,
    github_login: login,
    github_id: Number(githubId),
    accepted_at: acceptedAt,
    // ABSENT, never null: the schema types it a string, and a null made every
    // later write through `update-json-field --schema acceptance` - the
    // record step's status update - refuse the document. Every broker sends
    // the run URL, so only a dispatch without one ever wrote it.
    ...(workflowRunUrl ? { star_event_ref: workflowRunUrl } : {}),
    status: "accepted",
    ...(isGroup ? { team_slug: teamSlug, team_name: teamName } : {}),
    // Which attempt and which run decided this (lib/acceptance-reservation.mjs).
    // A Retry has no issue of its own and keeps the attempt it is redoing, so a
    // stale run for an even older attempt is still recognised as one.
    ...(issueNumber
      ? { issue_number: issueNumber }
      : Number.isInteger(priorAcceptance?.issue_number)
        ? { issue_number: priorAcceptance.issue_number }
        : {}),
    ...(runId ? { decided_by_run_id: runId } : {}),
    // Written only when true. A `false` on every other record would be a field
    // claiming to have been evaluated on acceptances that predate it, and the
    // question this answers - "did this student start from the template" - has
    // no stored answer for them at all.
    ...(reusedExistingRepo ? { reused_existing_repo: true } : {}),
    // Only under `claim`. Written here as well as in students/claims/<id>.json
    // because the two answer different questions: the claim file is the
    // ORG-SCOPED binding ("who is this account"), and this is what THIS
    // acceptance was admitted on. They can legitimately differ later - a
    // lecturer unlinks and the student rebinds - and a report that silently
    // rewrote history would lose which address let them in at the time.
    //
    // The address is not secret from the lecturer; it is the thing they asked
    // for. It must never reach Pages, which pages/scan.mjs already enforces:
    // PUBLIC_TEXT_RULES carries an email-address rule that matches content
    // anywhere in a generated artefact.
    ...(claimResult
      ? {
          claimed_email: claimResult.email,
          claim_verified: claimResult.verified,
          // Under `claim` this is always true - a failing domain never gets
          // this far. Under `open` it is the detection half of the feature, and
          // the only place a lecturer can see that somebody enrolled with an
          // address the assignment does not recognise.
          claim_domain_allowed: claimResult.domainAllowed !== false,
        }
      : {}),
  };
  await writeDocument(acceptFile, "acceptance", record);
  log("record", { ok: true, note: `wrote ${acceptFile}` });

  // 9. Set outputs
  await setOutput("assignment_id", assignmentId);
  await setOutput("github_login", login);
  await setOutput("github_id", githubId);
  await setOutput("outcome", "accepted");
  await setOutput("target_repo", targetRepo);
  await setOutput("team_slug", teamSlug);
  await setOutput("team_name", teamName);
  await setOutput("is_first_member", isFirstMember ? "true" : "false");
  await setOutput("previous_repo", previousRepo || "");
  await setOutput("previous_repo_remove", previousRepoRemove ? "true" : "false");
  await setOutput("previous_repo_id", previousRepoId === null ? "" : String(previousRepoId));
  await setOutput("previous_team_slug", leftTeamSlug || "");
  await setOutput("own_earlier_attempt", ownEarlierAttempt ? "true" : "false");
  await setOutput("student_permission", studentPermission);
  await setOutput("template_owner", assignment.template.owner);
  await setOutput("template_repo", assignment.template.repository);
  await setOutput("template_repository_id", assignment.template.repository_id ?? "");
  await setOutput("feedback_pr", assignment.feedback_pr === true ? "true" : "false");
  await setOutput("feedback_pr_baseline_branch", assignment.feedback_pr_baseline_branch || "pxl-baseline");
  // Every branch and its history instead of GitHub's one-commit copy
  // (provisioning/provision.mjs `createWithFullHistory`).
  await setOutput("template_full_history", assignment.template_full_history === true ? "true" : "false");

  await summary(
    `### Acceptance: \`accepted\`\n\n` +
      `| field | value |\n|---|---|\n` +
      `| assignment | ${assignmentId} |\n| student | ${login} (id ${githubId}) |\n` +
      `| repo | ${org}/${targetRepo} |\n` +
      (isGroup ? `| team | ${teamName} (${teamSlug}) |\n` : "") +
      `| time | ${now.toISOString()} |\n`
  );
  log("done", { ok: true, note: "accepted" });
}

// True when nobody in this team has an acceptance record yet - i.e. this
// acceptance is the one that brings the team into existence, and the one
// provisioning will create the repository for.
// The team (its slug) whose `renamed_from` holds this slug, or null. An
// unreadable manifest is skipped: it is not evidence of a rename.
async function renamedTeamHolding(teamsDir, slug) {
  const want = String(slug || "").toLowerCase();
  if (!want) return null;
  for (const name of (await readdir(teamsDir).catch(() => [])).filter((n) => n.endsWith(".json"))) {
    try {
      const doc = JSON.parse(await readFile(join(teamsDir, name), "utf-8"));
      if (Array.isArray(doc?.renamed_from) && doc.renamed_from.some((s) => String(s).toLowerCase() === want)) {
        return doc.team_slug || name.slice(0, -5);
      }
    } catch {
      // Unreadable: skipped.
    }
  }
  return null;
}

async function isFirstAcceptanceInTeam(dataDir, assignmentId, members, login) {
  const acceptDir = join(dataDir, "acceptances", assignmentId);
  if (!existsSync(acceptDir)) return true;
  const me = login.toLowerCase();
  for (const member of members || []) {
    if (String(member).toLowerCase() === me) continue;
    if (existsSync(join(acceptDir, `${member}.json`))) return false;
  }
  return true;
}

main().catch(async (e) => {
  await fail("fail:exception", e.message);
});
