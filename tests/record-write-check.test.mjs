// Every document acceptance/accept.mjs saves is judged against its schema
// BEFORE it is saved (lib/record-write-check.mjs). 2026-12-10: the acceptance
// record was first checked after the repository existed, and a field the schema
// refused left a student with a repository and no record.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { judgeWrite, schemaProblems } from "../lib/record-write-check.mjs";
import { startRepoProbe } from "./fixtures/repo-probe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const acceptScript = join(here, "..", "acceptance", "accept.mjs");

const ACCEPTANCE = {
  schema_version: 1, assignment_id: "lab", github_login: "alice", github_id: 7,
  accepted_at: "2026-12-11T10:00:00.000Z", status: "accepted",
};

test("a valid document is written with nothing said", () => {
  assert.deepEqual(judgeWrite("acceptance", ACCEPTANCE, null), { refuse: "", warn: "" });
});

test("a NEW invalid document is refused, naming the field and the rule, never the value", () => {
  const { refuse, warn } = judgeWrite("acceptance", { ...ACCEPTANCE, claimed_email: "kenan.sönmez@student.pxl.be" }, null);
  assert.equal(warn, "");
  assert.match(refuse, /^\/claimed_email must match format "email"$/);
  assert.doesNotMatch(refuse, /sönmez/);
});

test("a write may not turn a VALID document into an invalid one", () => {
  const { refuse } = judgeWrite("acceptance", { ...ACCEPTANCE, status: "nonsense" }, ACCEPTANCE);
  assert.match(refuse, /\/status must be equal to one of the allowed values/);
});

test("a document that was ALREADY invalid on disk is written with a warning, not refused", () => {
  const legacy = { ...ACCEPTANCE, status: "nonsense" };
  assert.deepEqual(judgeWrite("acceptance", { ...legacy, decided_by_run_id: 5 }, legacy).refuse, "");
  assert.match(judgeWrite("acceptance", legacy, legacy).warn, /\/status/);
  // A file there and unreadable is not a valid document either.
  assert.equal(judgeWrite("acceptance", legacy, undefined).refuse, "");
});

test("judging fills in no schema default: the document is not touched", () => {
  const doc = structuredClone(ACCEPTANCE);
  judgeWrite("acceptance", doc, null);
  assert.deepEqual(doc, ACCEPTANCE);
  assert.equal(schemaProblems("acceptance", doc), "");
});

// --------------------------------------------------- through accept.mjs, run

const probe = await startRepoProbe();

test("a student joining a team whose file predates the schema is admitted, with a warning", () => {
  const dir = mkdtempSync(join(tmpdir(), "pxl-write-check-"));
  mkdirSync(join(dir, "assignments"), { recursive: true });
  writeFileSync(join(dir, "assignments", "lab.yml"), [
    "state: published", "assignment_type: group", 'repository_name_pattern: "lab-{team_slug}"',
    "group_config:", "  max_team_size: 3", "template:", "  owner: TestOrg", "  repository: tpl", "",
  ].join("\n"));
  mkdirSync(join(dir, "students"), { recursive: true });
  writeFileSync(join(dir, "students", "roster.yml"), JSON.stringify({ schema_version: 2, students: [
    { student_number: "1", full_name: "A", github_login: "alice" }, { student_number: "2", full_name: "B", github_login: "bob" },
  ] }));
  mkdirSync(join(dir, "teams", "lab"), { recursive: true });
  // No created_at / created_by: required since, written before.
  const legacy = { schema_version: 1, assignment_id: "lab", team_slug: "red", team_name: "Red", members: ["alice"] };
  writeFileSync(join(dir, "teams", "lab", "red.json"), JSON.stringify(legacy));
  const out = join(dir, "out.env");
  writeFileSync(out, "");
  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: { ...process.env, ...probe.env, DATA_DIR: dir, ASSIGNMENT_ID: "lab", GITHUB_LOGIN: "bob", GITHUB_ID: "2", TEAM_SLUG: "red", GITHUB_OUTPUT: out, ORG: "TestOrg" },
  });
  assert.match(readFileSync(out, "utf8"), /^outcome=accepted$/m, res.stdout + res.stderr);
  assert.match(res.stdout, /::warning::lab\/red\.json did not meet the team schema before this run either/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "teams", "lab", "red.json"), "utf8")).members, ["alice", "bob"]);
  assert.ok(existsSync(join(dir, "acceptances", "lab", "bob.json")));
});
