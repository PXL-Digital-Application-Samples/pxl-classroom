// What a lecturer types is refused where it is typed, by the rule of every
// place it will be stored - read out of the schemas here, never copied.
//
// Audit 2026-12-11 (after a typed `ö` left a student with a repository and no
// record): a student number the roster took became a cohort entry
// `num:<number>` the assignment schema refused, so the assignment's save failed
// on a raw regex; a roster `github_login` or `team_name` was copied into team
// files nothing checked; Fill in emails refused a whole batch over one commit
// address with an `ö`; and the import committed a merged roster nothing
// validated.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { coerceCell, rosterFieldProblem, rowsToRoster } from "../lib/roster-csv.mjs";
import { emailStorable } from "../lib/normalize-email.mjs";
import { rosterSchemaErrors } from "../lib/roster-entries.mjs";
import { harvestPlan } from "../lib/roster-harvest.mjs";
import { MAX_TEAM_NAME, MEMBER_RE, planSeed, SEED_SKIP_REASONS } from "../lib/seed-teams.mjs";
import { describeSchemaErrors, writeVerdict } from "../lib/write-verdict.mjs";
import { validateAgainst } from "../lib/validate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const schema = (name) => JSON.parse(readFileSync(join(here, "..", "schemas", `${name}.schema.json`), "utf8"));
const team = schema("team").properties;
const cohortPattern = new RegExp(schema("assignment").properties.cohort.items.pattern);

const corpus = [
  "12345678", "r0123456", "s.123_4-5", "a".repeat(64), "a".repeat(65), "123 456", "12/34", "nr#1", "ö123",
  "alice", "Alice-Dev", "-alice", "alice-", "a".repeat(39), "a".repeat(40), "@alice", "al ice",
  "team-a", "Team-A", "-team", "t".repeat(64), "t".repeat(65), "team_a", "",
];

test("a student number is what a cohort entry `num:` can hold", () => {
  for (const v of corpus.filter(Boolean)) {
    assert.equal(rosterFieldProblem("student_number", v) === "", cohortPattern.test(`num:${v}`), v);
  }
});

test("a GitHub username is what a team file's members can hold", () => {
  const members = new RegExp(team.members.items.pattern);
  assert.equal(MEMBER_RE.source, members.source);
  for (const v of corpus.filter(Boolean)) {
    assert.equal(rosterFieldProblem("github_login", v) === "", members.test(v), v);
  }
});

test("a team slug and a team name are what a team file can hold", () => {
  const slug = new RegExp(team.team_slug.pattern);
  for (const v of corpus.filter(Boolean)) {
    assert.equal(rosterFieldProblem("team_slug", v) === "", slug.test(v), v);
  }
  assert.equal(MAX_TEAM_NAME, team.team_name.maxLength);
  assert.equal(rosterFieldProblem("team_name", "n".repeat(100)), "");
  assert.match(rosterFieldProblem("team_name", "n".repeat(101)), /at most 100/);
});

test("an address is the acceptance record's", () => {
  for (const v of ["kenan.sönmez@student.pxl.be", "Kenan.Sonmez@student.pxl.be"]) {
    assert.equal(rosterFieldProblem("email", v) === "", emailStorable(v), v);
  }
});

test("the CSV import refuses each by its line and field, and lowercases a team slug", () => {
  const rows = (cells) => [Object.assign({ full_name: "Ann Peeters", student_number: "12345678" }, cells)];
  const headers = ["student_number", "full_name", "github_login", "team_slug"];
  assert.throws(() => rowsToRoster(rows({ student_number: "12 345" }), headers), /line 2 \(student_number\): A student number can hold only/);
  assert.throws(() => rowsToRoster(rows({ github_login: "@ann" }), headers), /line 2 \(github_login\): "@ann" is not a GitHub username/);
  assert.throws(() => rowsToRoster(rows({ team_slug: "team a" }), headers), /line 2 \(team_slug\)/);
  assert.equal(coerceCell("team_slug", "Team-A"), "team-a");
  const ok = rowsToRoster(rows({ team_slug: "Team-A" }), headers);
  assert.equal(ok.students[0].team_slug, "team-a");
});

test("a schema error on a roster names the student and the field", () => {
  const doc = { schema_version: 2, students: [{ full_name: "Ann Peeters", student_number: "1", email: "x" }] };
  const { valid, errors } = validateAgainst("roster", structuredClone(doc));
  assert.equal(valid, false);
  assert.match(rosterSchemaErrors(errors, doc), /^1 {2}Ann Peeters: email must match format "email"/);
  const many = Array.from({ length: 5 }, () => ({ instancePath: "/students/0/email", message: "is bad" }));
  assert.match(rosterSchemaErrors(many, doc), /; and 2 more$/);
});

test("Fill in emails shows a commit address with an `ö` and does not write it", () => {
  const roster = { schema_version: 2, students: [{ github_login: "kenan" }, { github_login: "ann" }] };
  const reports = [{ assignment_id: "lab", students: [
    { github_login: "kenan", author_email: "kenan.sönmez@student.pxl.be", commit_count: 3 },
    { github_login: "ann", author_email: "ann.peeters@student.pxl.be", commit_count: 3 },
  ] }];
  const plan = harvestPlan({ roster, reports, emailAllowed: () => true });
  const kenan = plan.hints.find((h) => h.login === "kenan");
  assert.equal(kenan.email, "kenan.sönmez@student.pxl.be");
  assert.equal(kenan.emailAllowed, false);
  assert.deepEqual(plan.fillable.map((f) => f.login), ["ann"]);
});

test("Copy teams skips a team its file cannot hold, and says why", () => {
  const target = {
    id: "lab-2", assignment_type: "group", repository_name_pattern: "lab-2-{team_slug}",
    group_config: { max_team_size: 4 }, roster_mode: "open",
  };
  const source = {
    id: "lab-1", assignment_type: "group", repository_name_pattern: "lab-1-{team_slug}",
    group_config: { max_team_size: 4 }, roster_mode: "open",
  };
  const plan = planSeed({
    sourceTeams: [
      { team_slug: "red", team_name: "Red", members: ["alice", "bob"] },
      { team_slug: "blue", team_name: "B".repeat(101), members: ["carol"] },
      { team_slug: "green", team_name: "Green", members: ["dave", "not a login"] },
    ],
    existingTeams: [], targetAssignment: target, sourceAssignment: source,
    now: "2026-12-11T10:00:00Z", actor: "test", source: "assignment",
  });
  assert.deepEqual(plan.teams.map((t) => t.team_slug), ["red"]);
  const reasons = Object.fromEntries(plan.skipped.map((s) => [s.team_slug, s.reason]));
  assert.equal(reasons.blue, "invalid-name");
  assert.equal(reasons.green, "invalid-member");
  for (const r of Object.values(reasons)) assert.ok(SEED_SKIP_REASONS[r], r);
  // What it writes is a valid team file.
  for (const change of plan.changes.filter((c) => c.content !== null)) {
    const { valid, errors } = validateAgainst("team", JSON.parse(change.content));
    assert.ok(valid, JSON.stringify(errors));
  }
});

test("the verdict: never valid into invalid; an invalid file on disk is written with a warning", () => {
  assert.deepEqual(writeVerdict("", ""), { refuse: "", warn: "" });
  assert.deepEqual(writeVerdict("x bad", null), { refuse: "x bad", warn: "" });
  assert.deepEqual(writeVerdict("x bad", ""), { refuse: "x bad", warn: "" });
  assert.deepEqual(writeVerdict("x bad", "y bad"), { refuse: "", warn: "x bad" });
  assert.deepEqual(writeVerdict("x bad", undefined), { refuse: "", warn: "x bad" });
  assert.equal(describeSchemaErrors([{ instancePath: "", message: "must be object" }]), "(the document) must be object");
});

test("every SPA write this audit found asks the verdict before it writes", () => {
  const src = (p) => readFileSync(join(here, "..", p), "utf8");
  const admin = src("frontend/src/views/AdminView.vue");
  const detail = src("frontend/src/views/AssignmentDetailView.vue");
  assert.match(admin, /schemaRefusal\('assignment', doc\)/);
  assert.match(admin, /schemaRefusal\('dashboard', dashboard, JSON\.parse\(existing\)\)/);
  for (const name of ["'assignment', doc, parseYaml(content)", "'claim', claimRecord, prevRecord", "'unlock-record', doc", "'dashboard', dashboard", "'repository-record', recDoc"]) {
    assert.ok(detail.includes(`schemaRefusal(${name}`), name);
  }
  assert.match(src("frontend/src/components/SeedTeamsModal.vue"), /validateAgainst\('team'/);
  assert.match(src("cli/src/commands/teams.mjs"), /validateAgainst\("team"/);
  assert.match(src("frontend/src/components/RosterTab.vue"), /validateAgainst\('roster', diff\.value\.merged\)/);
});
