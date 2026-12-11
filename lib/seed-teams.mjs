// PXL Classroom - team seeding planner.
//
// Carries group membership forward: turns the teams of an earlier group
// assignment (or the roster's team columns) into ready-to-write team manifests
// for a target assignment. Pure and dependency-free - no fs, no fetch, no Node
// builtins - so the SPA, the CLI and workflow scripts all plan the same way and
// only differ in how they read the inputs and write the result.
//
// The planner never mutates its inputs and never writes anything. Callers pass
// `plan.changes` to a multi-file commit (lib/gittree.mjs).
//
// Two invariants the planner exists to protect:
//
//   1. A login may appear in at most ONE team file per assignment. acceptance/
//      accept.mjs finds "the team I am already in" by scanning the directory and
//      taking the first match, so a duplicated member silently makes one of the
//      two team files authoritative at random.
//   2. Two assignments must never share a repository_name_pattern. Provisioning
//      is idempotent on repo *existence*, so a colliding pattern makes the second
//      assignment hand students the first assignment's repository - already
//      locked down, already preserved - instead of a fresh one.

import { rosterGatesAcceptance } from "./roster-mode.mjs";
import { assignmentAdmitsStudent, cohortStudents, rosterEntryForLogin } from "./cohort.mjs";
import { teamPath } from "./control-layout.mjs";
import { teamRepositoryNameProblem } from "./team-rename.mjs";
import { DEFAULT_MAX_TEAM_SIZE, maxTeamSize as teamMax, minTeamSize as teamMin } from "./group-config.mjs";

// `SEED_SOURCES = ["assignment", "roster"]` was exported here and read nowhere.
// The `source` parameter of planSeed() is the actual contract, and it is
// compared against the literal "roster" inside this file - so the constant
// documented a rule it did not enforce. Removed rather than wired up: a name
// nobody imports cannot be the source of truth for anything.

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
// team.schema.json `team_name.maxLength` and `members.items.pattern`, held
// equal to the schema by tests/seed-teams.test.mjs.
export const MAX_TEAM_NAME = 100;
export const MEMBER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

// Re-exported from lib/group-config.mjs, which the acceptance gate and the
// student page read too - this used to be declared here and read only here.
export { DEFAULT_MAX_TEAM_SIZE };

function lower(s) {
  return String(s ?? "").toLowerCase();
}

/** "@a, @b, @c and 4 more" - long cohorts must stay readable in a toast/CLI. */
function formatLogins(logins, max = 8) {
  const shown = logins.slice(0, max).map((l) => `@${l}`);
  const rest = logins.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

function uniqueLogins(logins) {
  const seen = new Set();
  const out = [];
  for (const raw of logins || []) {
    const login = String(raw ?? "").trim();
    if (!login) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(login);
  }
  return out;
}

/**
 * Group roster entries into pseudo-teams using the roster's `team_slug` column.
 *
 * IT USED TO PREFER `s.teams?.[assignmentId]`, A FIELD THAT CANNOT EXIST.
 * `students[].teams` was a per-assignment map with a reader and no writer, and
 * `acceptance/accept.mjs` deleted its copy of this read with a paragraph
 * explaining why - the roster schema has never declared it and its rows are
 * `additionalProperties: false`, so no document this system writes or accepts
 * can carry one. This copy survived that sweep, and with it the `assignmentId`
 * argument, whose only use was that lookup. The type checker found it on
 * 2026-09-17; the test that covered it was passing a row the schema forbids.
 *
 * `team_slug` carries no assignment - one slug per student, applied to every
 * group assignment in the organization - which is why it is a SEED a lecturer
 * reviews before anything is written, and never a rule.
 *
 * @param {import("./types.mjs").RosterStudent[]|null} rosterStudents
 */
export function teamsFromRoster(rosterStudents) {
  const bySlug = new Map();
  for (const s of rosterStudents || []) {
    if (!s || s.active === false) continue;
    const login = s.github_login;
    if (!login) continue;
    const slug = s.team_slug;
    if (!slug) continue;
    const key = lower(slug);
    if (!bySlug.has(key)) {
      bySlug.set(key, { team_slug: key, team_name: s.team_name || slug, members: [] });
    }
    const entry = bySlug.get(key);
    if (!entry.team_name && s.team_name) entry.team_name = s.team_name;
    entry.members.push(login);
  }
  return [...bySlug.values()]
    .map((t) => ({ ...t, members: uniqueLogins(t.members) }))
    .sort((a, b) => a.team_slug.localeCompare(b.team_slug));
}

/**
 * Why a team was skipped, in words, for every `skipped[].reason` planSeed
 * writes. Beside the planner, so a reason it learns has its words in the same
 * file: the Copy teams dialog had its own map, which `renamed-away` never
 * reached, and printed it raw (review 2026-10-14, P2-19).
 */
export const SEED_SKIP_REASONS = Object.freeze({
  vacant: "already empty in the source",
  "no-members": "had no members",
  "invalid-slug": "had an unusable slug",
  // With members, or with a repository a team everybody left still has.
  "already-populated": "already exist here, with members or a repository",
  "all-members-already-teamed": "every member is already in another team here",
  "renamed-away": "the old name of a team renamed here, which stays with it",
  "invalid-name": "had a name longer than 100 characters",
  "invalid-member": "had a member who is not a GitHub username",
  "repository-name": "would get a repository name GitHub refuses",
});

/**
 * Plan a seed. Returns { ok, errors, warnings, teams, changes, skipped, stats }.
 *
 * `ok === false` means nothing may be written: the errors describe configuration
 * that would corrupt the target assignment, not per-team hiccups. Warnings are
 * informational - the plan is still safe to apply.
 *
 * @param {object} [opts]
 * @param {import("./types.mjs").Team[]} [opts.sourceTeams]
 * @param {import("./types.mjs").Team[]} [opts.existingTeams]
 * @param {import("./types.mjs").Assignment|null} [opts.targetAssignment] the assignment
 *   being seeded INTO
 * @param {import("./types.mjs").Assignment|null} [opts.sourceAssignment]
 * @param {import("./types.mjs").Roster|null} [opts.roster]
 * @param {Map<string, import("./types.mjs").RosterStudent>|null} [opts.extraLogins]
 * @param {string} [opts.now]
 * @param {string} [opts.actor]
 * @param {string} [opts.source]
 * @param {boolean} [opts.forScreen]  word messages for the SPA: assignments by
 *   their title, because the lecturer knows them by what they called them, and
 *   "copy" for what the screen calls Copy teams (DESIGN.md §1.6). The CLI's
 *   reader types ids and runs `teams seed`, so it keeps both words.
 */
export function planSeed({
  sourceTeams = [],
  existingTeams = [],
  targetAssignment,
  sourceAssignment = null,
  roster = null,
  // Lowercased login -> roster entry, for students whose login is not in the
  // roster's own column yet. Under `claim` that is most of them until the
  // nightly folds their claim in; without it, seeding warns that properly
  // enrolled students are about to be rejected. Optional so a caller with no
  // claims to hand still plans, just less precisely.
  extraLogins = null,
  now = new Date().toISOString(),
  actor = "lecturer",
  source = "assignment",
  forScreen = false,
} = {}) {
  const errors = [];
  const warnings = [];
  const skipped = [];

  if (!targetAssignment?.id) {
    return {
      ok: false,
      errors: [{ code: "no-target", message: "no target assignment given" }],
      warnings, teams: [], changes: [], skipped, unplaced: [], stats: emptyStats(),
    };
  }

  const targetId = targetAssignment.id;
  const nameOf = (a) => (forScreen && typeof a?.title === "string" && a.title.trim() ? a.title.trim() : a?.id);
  const target = nameOf(targetAssignment);
  const cfg = targetAssignment.group_config || {};
  const maxTeamSize = teamMax(cfg);
  const minTeamSize = teamMin(cfg);
  const pattern = targetAssignment.repository_name_pattern || "";

  // --- Configuration errors: these block the whole seed -------------------

  if (targetAssignment.assignment_type !== "group") {
    errors.push({
      code: "not-group",
      message: `${target} is not a group assignment - set Assignment type to Group before ${forScreen ? "copying" : "seeding"} teams.`,
    });
  }

  if (!pattern.includes("{team_slug}")) {
    errors.push({
      code: "pattern-missing-team-slug",
      message: `repository name pattern "${pattern}" has no {team_slug} - every team would provision the same repository.`,
    });
  }

  if (
    sourceAssignment?.repository_name_pattern &&
    pattern &&
    sourceAssignment.repository_name_pattern === pattern
  ) {
    errors.push({
      code: "pattern-collision",
      message:
        `${target} and ${nameOf(sourceAssignment)} share the repository name pattern "${pattern}". ` +
        `${forScreen ? "Copying the same teams" : "Seeding the same team slugs"} would hand students ${nameOf(sourceAssignment)}'s repositories instead of new ones. ` +
        `Give ${target} a distinct pattern first.`,
    });
  }

  // --- Normalise the source ----------------------------------------------

  const candidates = [];
  for (const t of sourceTeams || []) {
    if (!t) continue;
    if (t.vacant === true) {
      skipped.push({ team_slug: t.team_slug, reason: "vacant" });
      continue;
    }
    const slug = lower(t.team_slug);
    if (!SLUG_RE.test(slug)) {
      skipped.push({ team_slug: t.team_slug, reason: "invalid-slug" });
      warnings.push({
        code: "invalid-slug",
        message: `team "${t.team_slug}" has a slug that is not URL-safe and was skipped.`,
        teams: [t.team_slug],
      });
      continue;
    }
    const members = uniqueLogins(t.members);
    if (members.length === 0) {
      skipped.push({ team_slug: slug, reason: "no-members" });
      continue;
    }
    // WHAT THE TEAM FILE CAN HOLD, AND THE REPOSITORY GITHUB WILL MAKE. A
    // roster's team_name and github_login columns have no such limits, and
    // nothing checked the files a copy wrote: one that broke team.schema.json
    // was committed as it was (audit 2026-12-11).
    const teamName = t.team_name || slug;
    const problem =
      teamName.length > MAX_TEAM_NAME ? { reason: "invalid-name", says: `has a name longer than ${MAX_TEAM_NAME} characters` }
      : members.find((m) => !MEMBER_RE.test(m)) ? { reason: "invalid-member", says: `has a member "${members.find((m) => !MEMBER_RE.test(m))}" that is not a GitHub username` }
      : teamRepositoryNameProblem(targetAssignment?.repository_name_pattern, slug) ? { reason: "repository-name", says: teamRepositoryNameProblem(targetAssignment?.repository_name_pattern, slug) }
      : null;
    if (problem) {
      skipped.push({ team_slug: slug, reason: problem.reason });
      warnings.push({ code: problem.reason, message: `team "${slug}" ${problem.says}, and was skipped.`, teams: [slug] });
      continue;
    }
    candidates.push({ team_slug: slug, team_name: teamName, members });
  }

  if (candidates.length === 0 && errors.length === 0) {
    errors.push({
      code: "no-source-teams",
      message:
        source === "roster"
          ? "no roster entries carry a team_slug - fill the team_slug / team_name columns first."
          : `${sourceAssignment?.id ?? "the source assignment"} has no teams with members to carry over.`,
    });
  }

  // Over-capacity is an error, not a truncation: dropping a member silently
  // is worse than telling the lecturer to raise max_team_size.
  const overCapacity = candidates.filter((t) => t.members.length > maxTeamSize);
  if (overCapacity.length > 0) {
    errors.push({
      code: "over-capacity",
      message:
        `${overCapacity.length} team(s) have more members than ${target}'s maximum team size (${maxTeamSize}): ` +
        overCapacity.map((t) => `${t.team_slug} (${t.members.length})`).join(", ") +
        `. Raise the maximum team size or split the teams.`,
      teams: overCapacity.map((t) => t.team_slug),
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings, teams: [], changes: [], skipped, unplaced: [], stats: emptyStats() };
  }

  // --- Reconcile against what the target already has ----------------------

  const existingBySlug = new Map();
  const claimedBy = new Map(); // login (lowercased) -> slug that already holds them
  // An old slug of a renamed team -> the team it is now (lib/team-rename.mjs).
  // A page loaded before the rename still sends the old one, and acceptance
  // maps it to the renamed team only while no file has that slug - so a seed
  // that created one turned that mapping off (review 2026-10-14, S5).
  const renamedTo = new Map();
  for (const t of existingTeams || []) {
    if (!t?.team_slug) continue;
    const slug = lower(t.team_slug);
    existingBySlug.set(slug, t);
    for (const m of t.members || []) claimedBy.set(lower(m), slug);
    for (const old of Array.isArray(t.renamed_from) ? t.renamed_from : []) renamedTo.set(lower(old), slug);
  }

  const teams = [];
  const droppedMembers = [];
  const keptExisting = [];
  const strandedByKept = [];
  const reservedByRename = [];

  for (const cand of candidates) {
    const existing = existingBySlug.get(cand.team_slug);

    if (!existing && renamedTo.has(cand.team_slug)) {
      reservedByRename.push({ team_slug: cand.team_slug, now: renamedTo.get(cand.team_slug) });
      skipped.push({ team_slug: cand.team_slug, reason: "renamed-away" });
      for (const m of cand.members) {
        if (!claimedBy.has(lower(m))) strandedByKept.push(m);
      }
      continue;
    }

    // A target team that students already joined is authoritative. Overwriting
    // it would revoke real membership on the strength of last term's grouping.
    // So is one everybody left that kept its repository (`vacant`, with the
    // repository fields): somebody's work is in it, and overwriting it dropped
    // the fields that name the repository (review 2026-10-14, S4). A vacant
    // team that names no repository holds nothing, and is seeded over.
    if (existing && ((existing.members || []).length > 0 || existing.repo_name || existing.repo_id)) {
      keptExisting.push(cand.team_slug);
      skipped.push({ team_slug: cand.team_slug, reason: "already-populated" });
      // Their team survived, but the rest of the source team lands nowhere -
      // silently, unless we say so here.
      for (const m of cand.members) {
        if (!claimedBy.has(lower(m))) strandedByKept.push(m);
      }
      continue;
    }

    // Invariant 1: never list a login in two team files of one assignment.
    const members = [];
    for (const m of cand.members) {
      const holder = claimedBy.get(lower(m));
      if (holder && holder !== cand.team_slug) {
        droppedMembers.push({ login: m, team_slug: cand.team_slug, held_by: holder });
        continue;
      }
      members.push(m);
    }

    if (members.length === 0) {
      skipped.push({ team_slug: cand.team_slug, reason: "all-members-already-teamed" });
      continue;
    }

    for (const m of members) claimedBy.set(lower(m), cand.team_slug);

    teams.push({
      schema_version: 1,
      assignment_id: targetId,
      team_slug: cand.team_slug,
      team_name: cand.team_name,
      members,
      max_members: maxTeamSize,
      created_at: now,
      created_by: actor,
      seeded_from: {
        source,
        ...(sourceAssignment?.id ? { assignment_id: sourceAssignment.id } : {}),
        ...(sourceAssignment?.title ? { assignment_title: sourceAssignment.title } : {}),
        seeded_at: now,
        seeded_by: actor,
      },
    });
  }

  teams.sort((a, b) => a.team_slug.localeCompare(b.team_slug));

  // --- Warnings -----------------------------------------------------------

  if (keptExisting.length > 0 || reservedByRename.length > 0) {
    const stranded = uniqueLogins(strandedByKept);
    const parts = [];
    if (keptExisting.length > 0) {
      parts.push(`${keptExisting.length} team(s) already exist, with members or with a repository, and were left untouched: ${keptExisting.join(", ")}.`);
    }
    if (reservedByRename.length > 0) {
      parts.push(
        `${reservedByRename.length} team name(s) belonged to a team that was renamed, and stay with it: ` +
          reservedByRename.map((r) => `${r.team_slug} (now ${r.now})`).join(", ") + ".",
      );
    }
    warnings.push({
      code: "existing-team-kept",
      message:
        parts.join(" ") +
        (stranded.length
          ? ` ${stranded.length} student(s) from those teams were therefore not placed: ${formatLogins(stranded)}.`
          : ""),
      teams: [...keptExisting, ...reservedByRename.map((r) => r.team_slug)],
      logins: stranded,
    });
  }

  if (droppedMembers.length > 0) {
    warnings.push({
      code: "member-already-teamed",
      message:
        `${droppedMembers.length} student(s) already belong to another team in ${target} and were not ${forScreen ? "copied" : "re-seeded"}: ` +
        droppedMembers.map((d) => `@${d.login} (in ${d.held_by})`).join(", ") + ".",
      logins: droppedMembers.map((d) => d.login),
    });
  }

  const seededLogins = teams.flatMap((t) => t.members);

  // A carried-over student who will be refused, and WHICH refusal it is.
  //
  // Only predicts anything where the ROSTER is the gate; under `open` it
  // predicts nothing, and telling a lecturer their students will be rejected
  // when they will not is worse than silence.
  //
  // TWO DIFFERENT ANSWERS, because they send a lecturer to do different things:
  // not on the roster at all means import them, and on the roster but outside
  // this assignment's cohort means add them to it. The second case did not
  // exist while a cohort was a rule over class groups - it does now, and the
  // roster-only check was blind to exactly it.
  //
  // Resolution, not string comparison: under `claim` a student's login lives in
  // their claim record until the nightly folds it into the roster, so a check
  // reading only the roster column reported a properly enrolled student as
  // about to be rejected. `extraLogins` carries the bindings in.
  if (roster && rosterGatesAcceptance(targetAssignment.roster_mode)) {
    const offRoster = [];
    const offCohort = [];
    for (const l of seededLogins) {
      const entry = rosterEntryForLogin(l, roster, extraLogins);
      if (!entry) offRoster.push(l);
      else if (!assignmentAdmitsStudent(targetAssignment, entry)) offCohort.push(l);
    }
    if (offRoster.length > 0) {
      warnings.push({
        code: "not-on-roster",
        message:
          `${offRoster.length} carried-over student(s) are not on the roster and will be rejected when they accept: ` +
          offRoster.map((l) => `@${l}`).join(", ") + ".",
        logins: offRoster,
      });
    }
    if (offCohort.length > 0) {
      warnings.push({
        code: "not-in-cohort",
        message:
          `${offCohort.length} carried-over student(s) are on the roster but not in this assignment and ` +
          `will be rejected when they accept: ` + offCohort.map((l) => `@${l}`).join(", ") +
          ". Add them under “Who is this assignment for”.",
        logins: offCohort,
      });
    }
  }

  if (minTeamSize > 0) {
    const under = teams.filter((t) => t.members.length < minTeamSize);
    if (under.length > 0) {
      warnings.push({
        code: "under-capacity",
        message:
          `${under.length} team(s) are below the minimum team size (${minTeamSize}): ` +
          under.map((t) => `${t.team_slug} (${t.members.length})`).join(", ") + ".",
        teams: under.map((t) => t.team_slug),
      });
    }
  }

  const cap = Number(targetAssignment.max_acceptances) || 0;
  if (cap > 0 && seededLogins.length > cap) {
    warnings.push({
      code: "cap-exceeded",
      message:
        `${seededLogins.length} carried-over students exceed the acceptance cap of ${cap} - ` +
        `students past the cap will be rejected. Raise max_acceptances.`,
    });
  }

  // Who has no team at all once this is applied? After carrying a grouping
  // forward, this list IS the remaining manual work - the late enrollers, the
  // students whose whole group left, the ones nobody paired with.
  //
  // COUNTED AGAINST THE COHORT, not the organization. It used to be roster
  // relative, and this file said so: "it means nothing unless the roster IS the
  // cohort - which is `enforced` only". That was true and it was still wrong -
  // seeding a 22-person cohort in a 200-student org reported 178 unplaced
  // students, none of whom the assignment was for. An explicit cohort makes it
  // correct for the first time, under every gated mode.
  let unplaced = [];
  if (roster && rosterGatesAcceptance(targetAssignment.roster_mode)) {
    unplaced = cohortStudents(targetAssignment, roster)
      .filter((s) => s.github_login && s.active !== false && !claimedBy.has(lower(s.github_login)))
      .map((s) => ({ github_login: s.github_login, full_name: s.full_name || null }));
    if (unplaced.length > 0) {
      warnings.push({
        code: "unplaced",
        message:
          `${unplaced.length} student(s) on the roster will still have no team: ` +
          `${formatLogins(unplaced.map((u) => u.github_login))}. ` +
          `They can form their own team unless the assignment pre-assigns groups.`,
        logins: unplaced.map((u) => u.github_login),
      });
    }
  }

  const changes = teams.map((t) => ({
    path: teamPath(targetId, t.team_slug),
    content: JSON.stringify(t, null, 2) + "\n",
  }));

  return {
    ok: true,
    errors,
    warnings,
    teams,
    changes,
    skipped,
    unplaced,
    stats: {
      teams: teams.length,
      students: seededLogins.length,
      skipped: skipped.length,
      source_teams: candidates.length,
      unplaced: unplaced.length,
    },
  };
}

function emptyStats() {
  return { teams: 0, students: 0, skipped: 0, source_teams: 0, unplaced: 0 };
}

/**
 * Plan the undo of a seed.
 *
 * Removable is deliberately narrow: a team only qualifies when it came from a
 * seed, owns no repository, and has no member who has accepted. Anything a
 * student has actually joined is their work now, and a team somebody created by
 * hand was never part of the seed - both are reported as kept rather than
 * quietly deleted. `acceptedLogins` is a Set/array of logins known to have
 * accepted; pass an empty one for a draft, where acceptance is impossible.
 *
 * @param {object} [opts]
 * @param {import("./types.mjs").Team[]} [opts.teams]
 * @param {Set<string>|string[]} [opts.acceptedLogins]
 * @param {string} [opts.assignmentId]
 */
export function planUnseed({ teams = [], acceptedLogins = [], assignmentId } = {}) {
  const accepted = new Set([...acceptedLogins].map(lower));
  const removable = [];
  const kept = [];

  for (const t of teams) {
    if (!t?.team_slug) continue;
    if (!t.seeded_from) continue;
    const claimed = !!t.repo_url || !!t.repo_id || (t.members || []).some((m) => accepted.has(lower(m)));
    (claimed ? kept : removable).push(t);
  }

  removable.sort((a, b) => String(a.team_slug).localeCompare(String(b.team_slug)));

  return {
    removable,
    kept,
    changes: removable.map((t) => ({
      path: teamPath(assignmentId, t.team_slug),
      content: null,
    })),
  };
}

/**
 * What a plan will actually do, ignoring timestamps: the same for two plans
 * that write the same teams with the same members. Both appliers plan again
 * just before writing and compare (SeedTeamsModal.vue, `pxl-classroom teams
 * seed`).
 */
export function seedSignature(plan) {
  return (plan?.teams || [])
    .map((t) => `${t.team_slug}:${[...t.members].sort().join(",")}`)
    .join("|");
}

/** One-line commit message for a plan. */
export function seedCommitMessage(plan, { targetId, sourceLabel }) {
  return `Seed ${plan.stats.teams} team(s) into ${targetId} from ${sourceLabel}`;
}
