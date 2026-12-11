// A repository name GitHub refuses is refused where it is typed, before any
// student accepts - and the hub refuses it before anything is saved.
//
// Audit 2026-12-11 (after a typed `ö` left a student with a repository and no
// record): the editor checked a pattern's placeholders and not its length or
// characters, the student page and the Teams tab let any team name through,
// and the hub's first check of the name was GitHub's refusal at provisioning,
// after the acceptance was saved and a place counted. The page and the hub had
// a slugify each.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  REPO_NAME_MAX, patternNameProblem, repositoryNameFor, repositoryNameProblem, slugifyTeamName,
} from "../lib/repo-name.mjs";
import { patternProblem } from "../lib/assignment-collision.mjs";
import { planTeamRename, teamRepositoryNameProblem, teamSlug } from "../lib/team-rename.mjs";
import { startRepoProbe } from "./fixtures/repo-probe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, "..", p), "utf8");

// ------------------------------------------------------------------ the judge

test("a name GitHub takes: up to 100 of letters, digits, '.', '_' and '-'", () => {
  assert.equal(REPO_NAME_MAX, 100);
  assert.equal(repositoryNameProblem("a".repeat(100)), "");
  assert.equal(repositoryNameProblem("lab-3_v2.final-Alice"), "");
  assert.match(repositoryNameProblem("a".repeat(101)), /101 characters long, and GitHub allows 100/);
  assert.match(repositoryNameProblem("lab 3"), /a space/);
  assert.match(repositoryNameProblem("labö-3"), /"ö"/);
  assert.match(repositoryNameProblem(""), /empty/);
});

test("the editor's judge: characters, and the longest a login can make", () => {
  assert.equal(patternNameProblem("lab-3-{github_login}"), "");
  // 61 + 39 = 100 fits; 62 + 39 does not.
  assert.equal(patternNameProblem(`${"a".repeat(61)}{github_login}`), "");
  assert.match(patternNameProblem(`${"a".repeat(62)}{github_login}`), /101 characters long, and GitHub allows 100/);
  assert.match(patternNameProblem("lab 3-{github_login}"), /a space/);
  assert.match(patternNameProblem("labö-{github_login}"), /"ö"/);
  // A team pattern must leave the slug room; this one leaves 15.
  assert.equal(patternNameProblem("grp-{team_slug}"), "");
  assert.match(patternNameProblem(`${"g".repeat(85)}{team_slug}`), /leaves 15 characters for the team's name/);
  // A team pattern naming the login too counts it at the longest.
  assert.match(patternNameProblem(`${"g".repeat(45)}{team_slug}-{github_login}`), /leaves 15/);
});

test("patternProblem asks it, so the form refuses such a pattern before saving", () => {
  assert.equal(patternProblem("lab-3-{github_login}", { assignmentType: "individual" }), null);
  assert.match(patternProblem(`${"a".repeat(70)}-{github_login}`, { assignmentType: "individual" }), /GitHub allows 100/);
  assert.match(patternProblem("lab #3-{github_login}", { assignmentType: "individual" }), /"#"/);
});

test("one slugify for the hub, the student page and the Teams tab", () => {
  assert.equal(teamSlug, slugifyTeamName);
  assert.equal(slugifyTeamName("  Team Phoenix! "), "team-phoenix");
  assert.equal(slugifyTeamName("Équipe"), "quipe");
  assert.equal(slugifyTeamName("🚀🚀"), "");
  // Neither the page nor the hub spells it again.
  for (const file of ["acceptance/accept.mjs", "frontend/src/components/GroupAcceptanceCard.vue", "lib/team-rename.mjs"]) {
    assert.doesNotMatch(read(file), /\.replace\(\/\[\^a-z0-9\]\+\/g, ["']-["']\)/, file);
  }
});

test("a rename whose repository GitHub would refuse is refused, with the pattern", () => {
  const team = { team_slug: "red", team_name: "Red", members: [], repo_name: null };
  const longName = "x".repeat(64);
  const pattern = `${"a".repeat(40)}-{team_slug}`;
  assert.match(teamRepositoryNameProblem(pattern, slugifyTeamName(longName)), /GitHub allows 100/);
  const refused = planTeamRename({ team, newName: longName, assignmentId: "lab", accepted: () => false, pattern });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /GitHub allows 100; choose a shorter name/);
  // Without a pattern there is no answer, and nothing else changes.
  assert.equal(planTeamRename({ team, newName: longName, assignmentId: "lab", accepted: () => false }).ok, true);
});

// ------------------------------------------------------------------ the hub, run

const probe = await startRepoProbe();
const ID = "lab";
const acceptScript = join(here, "..", "acceptance", "accept.mjs");

function makeDir(over) {
  const dir = mkdtempSync(join(tmpdir(), "pxl-reponame-"));
  mkdirSync(join(dir, "assignments"), { recursive: true });
  const doc = {
    schema_version: 1, id: ID, title: "Lab", organization: "TestOrg", state: "published",
    assignment_type: "individual", roster_mode: "open", opens_at: "2026-01-01T00:00:00Z",
    deadline_at: "2099-01-01T00:00:00Z", template: { owner: "TestOrg", repository: "tpl" },
    repository_name_pattern: "lab-{github_login}", max_acceptances: 50, ...over,
  };
  writeFileSync(join(dir, "assignments", `${ID}.yml`), Object.entries(doc).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n");
  return dir;
}

function run(dir, env = {}) {
  const outFile = join(dir, "out.env");
  writeFileSync(outFile, "");
  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env, ...probe.env, ASSIGNMENT_ID: ID, GITHUB_LOGIN: "alice", GITHUB_ID: "1001", ORG: "TestOrg",
      DATA_DIR: dir, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), ...env,
    },
  });
  const outputs = Object.fromEntries(readFileSync(outFile, "utf8").split("\n").filter(Boolean).map((l) => {
    const [k, ...v] = l.split("=");
    return [k, v.join("=")];
  }));
  return { stdout: res.stdout ?? "", outputs };
}

test("HUB, individual: a pattern saved before the editor refused it fails the run as configuration, saving nothing", () => {
  const dir = makeDir({ repository_name_pattern: `${"a".repeat(98)}-{github_login}` });
  const res = run(dir);
  assert.equal(res.outputs.outcome, "fail:config", res.stdout);
  assert.match(res.stdout, /GitHub allows 100\. The lecturer has to shorten the repository name pattern/);
  assert.equal(existsSync(join(dir, "acceptances", ID, "alice.json")), false);
});

test("HUB, team: a team name too long for the repository is refused before any team file is written", () => {
  const dir = makeDir({
    assignment_type: "group", repository_name_pattern: `${"g".repeat(60)}-{team_slug}`,
    group_config: { max_team_size: 4 },
  });
  const name = "The Very Long Team Name Of People Who Like Long Names";
  assert.ok(repositoryNameProblem(repositoryNameFor(`${"g".repeat(60)}-{team_slug}`, { teamSlug: slugifyTeamName(name) })));
  const res = run(dir, { TEAM_NAME: name });
  assert.equal(res.outputs.outcome, "rejected:invalid-team-slug", res.stdout);
  assert.match(res.stdout, /Choose a shorter team name/);
  assert.equal(existsSync(join(dir, "teams", ID, `${slugifyTeamName(name)}.json`)), false);
  assert.equal(existsSync(join(dir, "acceptances", ID, "alice.json")), false);
});

test("HUB, team: a name that fits goes through", () => {
  const dir = makeDir({
    assignment_type: "group", repository_name_pattern: `${"g".repeat(60)}-{team_slug}`,
    group_config: { max_team_size: 4 },
  });
  const res = run(dir, { TEAM_NAME: "Red" });
  assert.equal(res.outputs.outcome, "accepted", res.stdout);
});
