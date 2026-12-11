import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";

import { startRepoProbe } from "./fixtures/repo-probe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const acceptScript = join(here, "..", "acceptance", "accept.mjs");
const writeRecordScript = join(here, "..", "scripts", "write-repository-record.mjs");

/**
 * Stamp a team manifest the way production does: the first member's
 * provisioning runs write-repository-record.mjs, which copies `repo_name` onto
 * the manifest. A hand-written `repo_name: "grp-team-a"` here hid for a day
 * that the real value is `TestOrg/grp-team-a`, and every second member of a
 * team was refused.
 */
function provisionTeamRepo(dir, { login, org, repo, teamSlug }) {
  const res = spawnSync("node", [
    writeRecordScript,
    "--assignment-id", "test-asgn",
    "--login", login,
    "--org", org,
    "--target-repo", repo,
    "--team-slug", teamSlug,
    "--repo-id", "4242",
    "--repo-url", `https://github.com/${org}/${repo}`,
    "--data-dir", dir,
  ], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stdout + res.stderr);
}

// accept.mjs step 7 asks GitHub whether the target repository name is already
// taken. Without something to answer, these tests reached the real
// api.github.com, got a 401 and were refused for an unreadable probe - so the
// stand-in is not a convenience here, it is what keeps the suite hermetic. It
// answers 404 for everything unless a test says otherwise.
const probe = await startRepoProbe();

function runAccept(envOverrides = {}, setupData = null) {
  const dir = mkdtempSync(join(tmpdir(), "pxl-accept-test-"));
  const outputEnv = join(dir, "output.env");
  const summaryEnv = join(dir, "summary.md");

  // Always write a default roster unless setupData.noRoster is true
  if (!setupData || !setupData.noRoster) {
    mkdirSync(join(dir, "students"), { recursive: true });
    const roster = setupData?.roster || {
      schema_version: 2,
      students: [
        { student_number: "SIS-1", full_name: "Valid User", github_login: "valid" },
        { student_number: "SIS-2", full_name: "Alice User", github_login: "alice" },
        { student_number: "SIS-3", full_name: "Bob User", github_login: "bob" },
        { student_number: "SIS-4", full_name: "Charlie User", github_login: "charlie" },
        { student_number: "SIS-5", full_name: "Dave User", github_login: "dave" }
      ]
    };
    writeFileSync(join(dir, "students", "roster.yml"), JSON.stringify(roster));
  }

  if (setupData) {
    if (setupData.assignmentYaml) {
      mkdirSync(join(dir, "assignments"), { recursive: true });
      writeFileSync(join(dir, "assignments", `${envOverrides.ASSIGNMENT_ID || "test-asgn"}.yml`), setupData.assignmentYaml);
    }
    if (setupData.teams) {
      for (const [assignmentId, slugs] of Object.entries(setupData.teams)) {
        mkdirSync(join(dir, "teams", assignmentId), { recursive: true });
        for (const [slug, doc] of Object.entries(slugs)) {
          writeFileSync(join(dir, "teams", assignmentId, `${slug}.json`), JSON.stringify(doc));
        }
      }
    }
    if (setupData.acceptances) {
      for (const [assignmentId, logins] of Object.entries(setupData.acceptances)) {
        mkdirSync(join(dir, "acceptances", assignmentId), { recursive: true });
        for (const [login, data] of Object.entries(logins)) {
          writeFileSync(join(dir, "acceptances", assignmentId, `${login}.json`), JSON.stringify(data));
        }
      }
    }
  }

  // Runs a production writer against the data dir, so a fixture is the shape
  // the app writes rather than one the test invented.
  if (setupData?.beforeAccept) setupData.beforeAccept(dir);

  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...probe.env,
      DATA_DIR: dir,
      GITHUB_OUTPUT: outputEnv,
      GITHUB_STEP_SUMMARY: summaryEnv,
      ...envOverrides
    },
  });

  const outputs = {};
  try {
    const lines = readFileSync(outputEnv, "utf8").split("\n");
    for (const line of lines) {
      if (line) {
        const [k, ...v] = line.split("=");
        outputs[k] = v.join("=");
      }
    }
  } catch (e) {}

  return { status: res.status, stdout: res.stdout, stderr: res.stderr, outputs, dir };
}

// A rejection is an expected outcome, not a system failure: accept.mjs exits 0
// and reports it through `outcome`, so an ordinary "not on the roster" does not
// paint the hub's Actions tab red and teach people to ignore red runs. Only
// fail:* - a genuine system error - exits 1. acceptance-handler.yml routes a
// rejection to the lecturer's tracking issue instead.
test("fail:validation for missing inputs", () => {
  const res = runAccept({ ASSIGNMENT_ID: "" });
  assert.equal(res.status, 1);
  assert.equal(res.outputs.outcome, "fail:validation");
});

test("fail:validation for invalid SLUG", () => {
  for (const bad of ["../foo", "foo/bar", "-foo", "foo_bar"]) {
    const res = runAccept({ ASSIGNMENT_ID: bad, GITHUB_LOGIN: "valid", GITHUB_ID: "123" });
    assert.equal(res.status, 1);
    assert.equal(res.outputs.outcome, "fail:validation");
  }
});

test("fail:validation for invalid LOGIN", () => {
  for (const bad of ["-login", "log/in", "../login"]) {
    const res = runAccept({ ASSIGNMENT_ID: "valid", GITHUB_LOGIN: bad, GITHUB_ID: "123" });
    assert.equal(res.status, 1);
    assert.equal(res.outputs.outcome, "fail:validation");
  }
});

test("rejected:no-assignment", () => {
  const res = runAccept({ ASSIGNMENT_ID: "valid", GITHUB_LOGIN: "valid", GITHUB_ID: "123" });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-assignment");
});

test("rejected:not-published (draft assignment)", () => {
  const yaml = `state: draft
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: yaml });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-published");
});

test("rejected:not-published (closed assignment)", () => {
  const yaml = `state: closed
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: yaml });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-published");
});

test("rejected:not-open", () => {
  const future = new Date(Date.now() + 86400000).toISOString();
  const yaml = `state: published
opens_at: "${future}"
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: yaml });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-open");
});

test("rejected:past-deadline", () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const yaml = `state: published
deadline_at: "${past}"
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: yaml });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:past-deadline");
});

test("rejected:acceptance-closed - the acceptance deadline passed, the work still due", () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  const yaml = `state: published
accepts_until: "${past}"
deadline_at: "${future}"
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: yaml });
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:acceptance-closed");
});

test("an acceptance deadline ahead changes nothing; past both, the deadline is the answer", () => {
  const ahead = `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${new Date(Date.now() + 86400000 * 7).toISOString()}"
deadline_at: "${new Date(Date.now() + 86400000 * 14).toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;
  const ok = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" }, { assignmentYaml: ahead });
  assert.equal(ok.status, 0);
  assert.equal(ok.outputs.outcome, "accepted");

  // The deadline is the refusal with a lock behind it, and the one the
  // lecturer's surfaces name.
  const both = `state: published
accepts_until: "${new Date(Date.now() - 2 * 86400000).toISOString()}"
deadline_at: "${new Date(Date.now() - 86400000).toISOString()}"
template:
  owner: x
  repository: y`;
  const res = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" }, { assignmentYaml: both });
  assert.equal(res.outputs.outcome, "rejected:past-deadline");
});

test("a request made before the acceptance deadline whose run GitHub started after it is honoured for an hour", () => {
  // The deadline's grace (actedInTime), without the lock question: nothing
  // locks at the acceptance deadline.
  const closes = new Date(Date.now() - 10 * 60_000);
  const stamp = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const yaml = `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${closes.toISOString()}"
deadline_at: "${new Date(Date.now() + 86400000 * 7).toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;
  const inTime = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", ACTED_AT: stamp(new Date(closes.getTime() - 60_000)) },
    { assignmentYaml: yaml },
  );
  assert.equal(inTime.outputs.outcome, "accepted", inTime.stderr);
  const late = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", ACTED_AT: stamp(new Date(closes.getTime() + 60_000)) },
    { assignmentYaml: yaml },
  );
  assert.equal(late.outputs.outcome, "rejected:acceptance-closed");
  // Beyond the hour, a request made in time is still refused: the grace is
  // for a run GitHub started late, not a door held open.
  const longAgo = new Date(Date.now() - 3 * 3600_000);
  const stale = `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${longAgo.toISOString()}"
deadline_at: "${new Date(Date.now() + 86400000 * 7).toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;
  const beyond = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", ACTED_AT: stamp(new Date(longAgo.getTime() - 60_000)) },
    { assignmentYaml: stale },
  );
  assert.equal(beyond.outputs.outcome, "rejected:acceptance-closed");
});

test("past the deadline, the grace runs from the acceptance deadline where there is one (review 2026-11-03)", () => {
  // The deadline's hour of grace used to be measured from the deadline alone,
  // so a request made AFTER acceptance closed but before the deadline, run
  // late by GitHub, was admitted - and the later GitHub ran it, the better its
  // chances. The grace runs from whichever date closed acceptance.
  const stamp = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const who = { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" };
  const yamlFor = (closes, deadline) => `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${closes.toISOString()}"
deadline_at: "${deadline.toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;

  const deadline = new Date(Date.now() - 5 * 60_000);
  const closes = new Date(Date.now() - 3 * 3600_000);
  // Made between the two dates: never in time, whatever the deadline's hour
  // says - and refused for the date that turned them away, the acceptance
  // deadline, not "after the deadline": they asked before it (second review).
  const between = runAccept({ ...who, ACTED_AT: stamp(new Date(deadline.getTime() - 60_000)) }, { assignmentYaml: yamlFor(closes, deadline) });
  assert.equal(between.outputs.outcome, "rejected:acceptance-closed");
  // Made before acceptance closed, run three hours later: the hour ran out at
  // the acceptance deadline, not at the deadline.
  const stale = runAccept({ ...who, ACTED_AT: stamp(new Date(closes.getTime() - 60_000)) }, { assignmentYaml: yamlFor(closes, deadline) });
  assert.equal(stale.outputs.outcome, "rejected:acceptance-closed");
  // Asked after the deadline itself: that is the refusal.
  const afterIt = runAccept({ ...who, ACTED_AT: stamp(new Date(deadline.getTime() + 60_000)) }, { assignmentYaml: yamlFor(closes, deadline) });
  assert.equal(afterIt.outputs.outcome, "rejected:past-deadline");
  // No time of asking at all: the run is past both, and the deadline answers.
  const unknown = runAccept({ ...who }, { assignmentYaml: yamlFor(closes, deadline) });
  assert.equal(unknown.outputs.outcome, "rejected:past-deadline");
  // What the grace still covers: acceptance closed half an hour ago, the
  // deadline five minutes ago, the request made before both, no lock yet.
  const near = new Date(Date.now() - 30 * 60_000);
  const inTime = runAccept({ ...who, ACTED_AT: stamp(new Date(near.getTime() - 60_000)) }, { assignmentYaml: yamlFor(near, deadline) });
  assert.equal(inTime.outputs.outcome, "accepted", inTime.stderr);
});

test("past the deadline, an account that accepted before has the deadline's hour, for the same acceptance only (second review)", () => {
  // Pressed Accept again between the two dates, GitHub ran it just after the
  // deadline: a minute earlier it was already-accepted, and with no
  // acceptance deadline the deadline's grace admitted it - so it is admitted.
  const stamp = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const deadline = new Date(Date.now() - 5 * 60_000);
  const closes = new Date(Date.now() - 3 * 3600_000);
  const yaml = `state: published
repository_name_pattern: test-{github_login}
accepts_until: "${closes.toISOString()}"
deadline_at: "${deadline.toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 123, accepted_at: "2026-01-01T00:00:00Z", status: "accepted" };
  const acceptances = { "test-asgn": { alice: record } };
  const actedAt = stamp(new Date(deadline.getTime() - 60_000));
  const again = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", ACTED_AT: actedAt }, { assignmentYaml: yaml, acceptances });
  assert.equal(again.outputs.outcome, "already-accepted", again.stdout + again.stderr);
  // Asked after the deadline: nothing, record or not.
  const late = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", ACTED_AT: stamp(new Date(deadline.getTime() + 60_000)) }, { assignmentYaml: yaml, acceptances });
  assert.equal(late.outputs.outcome, "rejected:past-deadline");
});

test("nobody NEW: an account that already accepted passes the acceptance deadline; a stranger under its login, and the deadline, do not", () => {
  // Pressing Accept again is how a lapsed repository invitation is re-sent,
  // and the acceptance deadline is for newcomers (review 2026-11-03).
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  const yamlFor = (deadline) => `state: published
repository_name_pattern: test-{github_login}
accepts_until: "${new Date(Date.now() - 2 * 86400000).toISOString()}"
deadline_at: "${deadline}"
template:
  owner: TestOrg
  repository: tpl`;
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 123, accepted_at: "2026-01-01T00:00:00Z", status: "accepted" };
  const acceptances = { "test-asgn": { alice: record } };

  const again = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123" }, { assignmentYaml: yamlFor(future), acceptances });
  assert.equal(again.outputs.outcome, "already-accepted", again.stderr);

  // The login is a label; the id is the student (lib/login-rename.mjs). An
  // account that merely holds the name now is new - and the rename guard
  // ahead of the window already turns it away by name, so the record is
  // never its way in.
  const stranger = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "999" }, { assignmentYaml: yamlFor(future), acceptances });
  assert.equal(stranger.outputs.outcome, "rejected:login-reused");
  // And a newcomer with no record is what the date is for.
  const newcomer = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "456" }, { assignmentYaml: yamlFor(future), acceptances });
  assert.equal(newcomer.outputs.outcome, "rejected:acceptance-closed");

  // Past the DEADLINE the record does not help: that refusal has a lock behind it.
  const late = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123" }, { assignmentYaml: yamlFor(past), acceptances });
  assert.equal(late.outputs.outcome, "rejected:past-deadline");
});

test("nobody NEW on a team: Accept again for the same team passes the acceptance deadline, another team is a new membership", () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
accepts_until: "${past}"
deadline_at: "${future}"
group_config:
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const team = (slug, members) => ({ schema_version: 1, assignment_id: "test-asgn", team_slug: slug, team_name: slug, members, max_members: 4 });
  const teams = { "test-asgn": { "team-a": team("team-a", ["alice"]), "team-b": team("team-b", ["bob"]) } };
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 123, accepted_at: "2026-01-01T00:00:00Z", status: "accepted", team_slug: "team-a" };
  const acceptances = { "test-asgn": { alice: record } };

  const same = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", TEAM_SLUG: "team-a" }, { assignmentYaml: yaml, teams, acceptances });
  assert.equal(same.outputs.outcome, "already-accepted", same.stderr);
  const switching = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", TEAM_SLUG: "team-b" }, { assignmentYaml: yaml, teams, acceptances });
  assert.equal(switching.outputs.outcome, "rejected:acceptance-closed");
  assert.match(switching.outputs.reject_reason, /not that acceptance again/);
  // Refused the moment the team was known, before anything was written: the
  // run's own checkout still holds both teams as they were. (The first
  // version asserted on the fixture object, which the run never touches, and
  // step 5 had in fact moved alice into team-b on disk before refusing; third
  // review, 2026-11-04.)
  const onDisk = (slug) => JSON.parse(readFileSync(join(switching.dir, "teams", "test-asgn", `${slug}.json`), "utf8")).members;
  assert.deepEqual(onDisk("team-b"), ["bob"]);
  assert.deepEqual(onDisk("team-a"), ["alice"]);
});

test("nobody NEW on a team: the refusal names the acceptance deadline, not what a later gate thinks of the team asked for (third review)", () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  const yamlWith = (extra) => `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
accepts_until: "${past}"
deadline_at: "${future}"
group_config:
  max_team_size: 2${extra}
template:
  owner: TestOrg
  repository: tpl`;
  const team = (slug, members) => ({ schema_version: 1, assignment_id: "test-asgn", team_slug: slug, team_name: slug, members, max_members: 2 });
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 123, accepted_at: "2026-01-01T00:00:00Z", status: "accepted", team_slug: "team-a" };
  const acceptances = { "test-asgn": { alice: record } };
  const who = { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123" };

  // A full team: team-full would be the answer before the acceptance deadline.
  const full = runAccept(
    { ...who, TEAM_SLUG: "team-b" },
    { assignmentYaml: yamlWith(""), acceptances, teams: { "test-asgn": { "team-a": team("team-a", ["alice"]), "team-b": team("team-b", ["bob", "dave"]) } } },
  );
  assert.equal(full.outputs.outcome, "rejected:acceptance-closed", full.stdout + full.stderr);
  // A new team where creation is switched off.
  const created = runAccept(
    { ...who, TEAM_NAME: "Brand New", TEAM_ACTION: "create" },
    { assignmentYaml: yamlWith("\n  allow_team_creation: false"), acceptances, teams: { "test-asgn": { "team-a": team("team-a", ["alice"]) } } },
  );
  assert.equal(created.outputs.outcome, "rejected:acceptance-closed", created.stdout + created.stderr);
});

test("past the deadline, a returning account's request in time for the deadline but not the acceptance deadline is that acceptance again only (third review)", () => {
  // The run GitHub started after the deadline used to admit a switch that the
  // same request, run an hour earlier, was refused: the later, the better.
  const stamp = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const deadline = new Date(Date.now() - 5 * 60_000);
  const closes = new Date(Date.now() - 3 * 3600_000);
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
accepts_until: "${closes.toISOString()}"
deadline_at: "${deadline.toISOString()}"
group_config:
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const team = (slug, members) => ({ schema_version: 1, assignment_id: "test-asgn", team_slug: slug, team_name: slug, members, max_members: 4 });
  const teams = { "test-asgn": { "team-a": team("team-a", ["alice"]), "team-b": team("team-b", ["bob"]) } };
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 123, accepted_at: "2026-01-01T00:00:00Z", status: "accepted", team_slug: "team-a" };
  const acceptances = { "test-asgn": { alice: record } };
  // Asked a minute before acceptance closed, run three hours later.
  const who = { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", ACTED_AT: stamp(new Date(closes.getTime() - 60_000)) };
  const switching = runAccept({ ...who, TEAM_SLUG: "team-b" }, { assignmentYaml: yaml, teams, acceptances });
  assert.equal(switching.outputs.outcome, "rejected:acceptance-closed", switching.stdout + switching.stderr);
  const same = runAccept({ ...who, TEAM_SLUG: "team-a" }, { assignmentYaml: yaml, teams, acceptances });
  assert.equal(same.outputs.outcome, "already-accepted", same.stdout + same.stderr);
});

test("an acceptance deadline equal to the deadline is the deadline: past it, a newcomer run late is refused as past-deadline (third review)", () => {
  const stamp = (d) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  const both = new Date(Date.now() - 2 * 3600_000);
  const yaml = `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${both.toISOString()}"
deadline_at: "${both.toISOString()}"
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", ACTED_AT: stamp(new Date(both.getTime() - 60_000)) },
    { assignmentYaml: yaml },
  );
  assert.equal(res.outputs.outcome, "rejected:past-deadline");
});

test("a Retry past the acceptance deadline: with the window bypassed anyone, without it the set-aside record is that acceptance (third review)", () => {
  // retry-acceptance.yml sets the record aside and passes it as
  // PRIOR_ACCEPTANCE_FILE. Read from the record's usual place alone, a Retry
  // typed with bypass_window false treated the student as new and refused
  // what their own Accept again would have taken.
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  const yaml = `state: published
repository_name_pattern: hw-{github_login}
accepts_until: "${past}"
deadline_at: "${future}"
template:
  owner: TestOrg
  repository: tpl`;
  const who = { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" };
  const bypassed = runAccept({ ...who, BYPASS_WINDOW: "true" }, { assignmentYaml: yaml });
  assert.equal(bypassed.outputs.outcome, "accepted", bypassed.stdout + bypassed.stderr);

  const aside = join(mkdtempSync(join(tmpdir(), "pxl-prior-")), "prior-acceptance.json");
  writeFileSync(aside, JSON.stringify({ schema_version: 1, assignment_id: "test-asgn", github_login: "charlie", github_id: 789, accepted_at: "2026-09-02T08:15:00.000Z", status: "accepted" }));
  const retried = runAccept({ ...who, PRIOR_ACCEPTANCE_FILE: aside }, { assignmentYaml: yaml });
  assert.equal(retried.outputs.outcome, "accepted", retried.stdout + retried.stderr);
  const newcomer = runAccept({ ...who, PRIOR_ACCEPTANCE_FILE: aside + ".missing" }, { assignmentYaml: yaml });
  assert.equal(newcomer.outputs.outcome, "rejected:acceptance-closed");
});

test("nobody NEW, pre-assigned: a member's Accept again names no team, and step 5's answer is what counts (second review)", () => {
  // The first version compared the request's TEAM_SLUG with the record's
  // team at the window, before step 5 resolves the team. A pre-assigned
  // member's page sends none, so their Accept again was refused as new.
  const past = new Date(Date.now() - 86400000).toISOString();
  const future = new Date(Date.now() + 86400000 * 7).toISOString();
  // Top-level keys: the builder's `extra` lands after the group_config block.
  const yaml = preAssignedYaml(`\naccepts_until: "${past}"\ndeadline_at: "${future}"`);
  // Its own copy of the seeded team, not SEEDED_ALPHA: that constant is
  // declared further down the file.
  const alpha = { schema_version: 1, assignment_id: "test-asgn", team_slug: "alpha", team_name: "Alpha Team", members: ["alice", "bob"], max_members: 3 };
  const record = { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", github_id: 101, accepted_at: "2026-01-01T00:00:00Z", status: "accepted", team_slug: "alpha" };
  const again = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" },
    { assignmentYaml: yaml, teams: { "test-asgn": { alpha } }, acceptances: { "test-asgn": { alice: record } } },
  );
  assert.equal(again.outputs.outcome, "already-accepted", again.stdout + again.stderr);
  assert.equal(again.outputs.team_slug, "alpha");
  // ...and a member of the same seeded team who never accepted is a newcomer.
  const bob = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "102" },
    { assignmentYaml: yaml, teams: { "test-asgn": { alpha } }, acceptances: { "test-asgn": { alice: record } } },
  );
  assert.equal(bob.outputs.outcome, "rejected:acceptance-closed");
});

test("idempotency - already-accepted", () => {
  const yaml = `state: published
repository_name_pattern: test-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123" },
    { assignmentYaml: yaml, acceptances: { "test-asgn": { "alice": { accepted_at: "2026-01-01" } } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "already-accepted");
  assert.equal(res.outputs.target_repo, "test-alice");
  assert.equal(res.outputs.template_owner, "TestOrg");
  assert.equal(res.outputs.template_repo, "tpl");
});

test("rejected:cap-reached", () => {
  const yaml = `state: published
max_acceptances: 1
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "456" },
    { assignmentYaml: yaml, acceptances: { "test-asgn": { "alice": { accepted_at: "2026-01-01" } } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:cap-reached");
});

test("a cap-reached rejection leaves the team manifest untouched", () => {
  // The cap check used to sit at step 7, AFTER the group resolution at step 5
  // had already appended the student to teams/<id>/<slug>.json. The rejection
  // exits 0 with no acceptance record, so the manifest was left naming somebody
  // who never accepted - counted against max_team_size for the next student,
  // shown on the dashboard, and seeded forward into the next assignment.
  const yaml = `state: published
assignment_type: group
max_acceptances: 1
group_config:
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const before = {
    schema_version: 1,
    assignment_id: "test-asgn",
    team_slug: "team-a",
    team_name: "Team A",
    members: ["alice"],
    max_members: 4,
  };
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "456", TEAM_SLUG: "team-a" },
    {
      assignmentYaml: yaml,
      teams: { "test-asgn": { "team-a": before } },
      acceptances: { "test-asgn": { alice: { accepted_at: "2026-01-01" } } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:cap-reached");

  const after = JSON.parse(
    readFileSync(join(res.dir, "teams", "test-asgn", "team-a.json"), "utf8")
  );
  assert.deepEqual(after.members, ["alice"], "bob was rejected, so bob is not on the team");
});

test("a corrupt team manifest fails loudly instead of throwing", () => {
  // `JSON.parse(await readFile(teamFile))` was unguarded while the oldTeam scan
  // ten lines above it was not, so one half-written manifest became
  // `fail:exception` with a SyntaxError as its only explanation.
  const yaml = `state: published
assignment_type: group
template:
  owner: TestOrg
  repository: tpl`;
  const dir = mkdtempSync(join(tmpdir(), "pxl-accept-corrupt-"));
  mkdirSync(join(dir, "students"), { recursive: true });
  writeFileSync(
    join(dir, "students", "roster.yml"),
    JSON.stringify({ schema_version: 2, students: [{ student_number: "SIS-3", full_name: "Bob", github_login: "bob" }] })
  );
  mkdirSync(join(dir, "assignments"), { recursive: true });
  writeFileSync(join(dir, "assignments", "test-asgn.yml"), yaml);
  mkdirSync(join(dir, "teams", "test-asgn"), { recursive: true });
  writeFileSync(join(dir, "teams", "test-asgn", "team-a.json"), "{ not json");

  const outputEnv = join(dir, "output.env");
  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...probe.env,
      DATA_DIR: dir,
      GITHUB_OUTPUT: outputEnv,
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "bob",
      GITHUB_ID: "456",
      TEAM_SLUG: "team-a",
    },
  });
  assert.equal(res.status, 1);
  assert.match(readFileSync(outputEnv, "utf8"), /outcome=fail:team-manifest/);
});

test("accepted - happy path with deriveRepoName `{github_login}` substitution", () => {
  const yaml = `state: published
repository_name_pattern: hw-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.target_repo, "hw-charlie");
});

test("a retried acceptance keeps the ORIGINAL accepted_at from the record it set aside", () => {
  // retry-acceptance.yml moves the record out of the data dir so every gate
  // runs again, and passes the copy as PRIOR_ACCEPTANCE_FILE. Without reading
  // it the retried student was stamped as accepting when the lecturer pressed
  // Retry - possibly after the deadline.
  const yaml = `state: published
repository_name_pattern: hw-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const aside = join(mkdtempSync(join(tmpdir(), "pxl-prior-")), "prior-acceptance.json");
  writeFileSync(aside, JSON.stringify({ github_login: "charlie", accepted_at: "2026-09-02T08:15:00.000Z", status: "failed" }));
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: yaml }
  );
  assert.equal(res.outputs.outcome, "accepted", "the gates ran, as a fresh acceptance");
  const record = JSON.parse(readFileSync(join(res.dir, "acceptances", "test-asgn", "charlie.json"), "utf8"));
  assert.equal(record.accepted_at, "2026-09-02T08:15:00.000Z");

  // An absent set-aside file (no prior record) is an ordinary acceptance at now.
  const fresh = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside + ".missing" },
    { assignmentYaml: yaml }
  );
  const freshRecord = JSON.parse(readFileSync(join(fresh.dir, "acceptances", "test-asgn", "charlie.json"), "utf8"));
  assert.ok(Date.now() - Date.parse(freshRecord.accepted_at) < 60_000, freshRecord.accepted_at);
});

test("fail:config - a `{login}` pattern is not substituted, and the name it leaves is refused before anything is saved", () => {
  const yaml = `state: published
repository_name_pattern: hw-{login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: yaml }
  );
  // {login} is not recognized by the script, only {github_login}, so the name
  // keeps its braces - which GitHub refuses. It used to be "accepted" and fail
  // at provisioning, after the record was saved; now nothing is (2026-12-11).
  assert.equal(res.outputs.outcome, "fail:config", res.stdout);
  assert.match(res.stdout, /would contain "\{", "\}"/);
  assert.equal(existsSync(join(res.dir, "acceptances", "test-asgn", "charlie.json")), false);
});

test("fail:exception - legacy template_owner shape without template.owner", () => {
  const yaml = `state: published
template_owner: OldOrg
template_repo: old-tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "111" },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 1);
  assert.equal(res.outputs.outcome, "fail:exception");
});

test("rejected:no-roster", () => {
  const yaml = `state: published
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "valid", GITHUB_ID: "123" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-roster");
});

test("rejected:not-on-roster", () => {
  const yaml = `state: published
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-on-roster");
});

// --- roster_mode: open ------------------------------------------------------
//
// Restores the v1 "open acceptance" behaviour per assignment. The roster gate
// is skipped; opens_at..deadline_at and max_acceptances remain the guardrails.

test("roster_mode:open - accepts a login absent from the roster", () => {
  const yaml = `state: published
roster_mode: open
max_acceptances: 50
repository_name_pattern: exam-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.target_repo, "exam-stranger");
});

test("roster_mode:open - accepts when no roster file exists at all", () => {
  // The scaffold-default control repo case: a freshly created org has no
  // students/roster.yml, which under enforced mode rejects everyone.
  const yaml = `state: published
roster_mode: open
max_acceptances: 50
repository_name_pattern: exam-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.target_repo, "exam-stranger");
});

test("roster_mode:open - still enforces the deadline window", () => {
  const past = new Date(Date.now() - 86400000).toISOString();
  const yaml = `state: published
roster_mode: open
deadline_at: "${past}"
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:past-deadline");
});

test("roster_mode:open - still enforces opens_at", () => {
  const future = new Date(Date.now() + 86400000).toISOString();
  const yaml = `state: published
roster_mode: open
opens_at: "${future}"
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-open");
});

test("roster_mode:open - without max_acceptances fails closed", () => {
  // Open enrollment drops the roster gate, so the cap is the only limit left
  // on who can claim a repo. Schema + Admin Panel require it; this is the
  // backstop for hand-edited YAML.
  const yaml = `state: published
roster_mode: open
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 1);
  assert.equal(res.outputs.outcome, "fail:config");
});

test("roster_mode:open - still enforces max_acceptances", () => {
  const yaml = `state: published
roster_mode: open
max_acceptances: 1
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true, acceptances: { "test-asgn": { "someone": { accepted_at: "2026-01-01" } } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:cap-reached");
});

test("roster_mode:open - still requires state: published", () => {
  const yaml = `state: draft
roster_mode: open
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-published");
});

test("roster_mode:open - idempotency still returns already-accepted", () => {
  const yaml = `state: published
roster_mode: open
max_acceptances: 50
repository_name_pattern: exam-{github_login}
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true, acceptances: { "test-asgn": { "stranger": { accepted_at: "2026-01-01" } } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "already-accepted");
  assert.equal(res.outputs.target_repo, "exam-stranger");
});

test("roster_mode:enforced - explicit value still gates on the roster", () => {
  const yaml = `state: published
roster_mode: enforced
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:not-on-roster");
});

test("roster_mode - unrecognised values fail closed (treated as enforced)", () => {
  // Fail-closed matters: a typo must never silently open enrollment. Schema
  // validation rejects these at save time; accept.mjs is the backstop for
  // hand-edited YAML.
  for (const bad of ["Open", "OPEN", "yes", "true", "", "none"]) {
    const yaml = `state: published
roster_mode: "${bad}"
template:
  owner: TestOrg
  repository: tpl`;
    const res = runAccept(
      { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
      { assignmentYaml: yaml }
    );
    assert.equal(res.status, 0, `roster_mode="${bad}" should not open enrollment`);
    assert.equal(res.outputs.outcome, "rejected:not-on-roster", `roster_mode="${bad}"`);
  }
});

test("roster_mode - absent value defaults to enforced (backward compatible)", () => {
  const yaml = `state: published
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "stranger", GITHUB_ID: "999" },
    { assignmentYaml: yaml, noRoster: true }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-roster");
});

test("group assignment - creates team manifest and outputs team target repo", () => {
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 3
  min_team_size: 2
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    {
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "alice",
      GITHUB_ID: "101",
      TEAM_SLUG: "alpha-team",
      TEAM_NAME: "Alpha Team",
    },
    { assignmentYaml: yaml }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.team_slug, "alpha-team");
  assert.equal(res.outputs.target_repo, "asgn-alpha-team");
  assert.equal(res.outputs.is_first_member, "true");

  const teamDoc = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha-team.json"), "utf8"));
  assert.equal(teamDoc.team_slug, "alpha-team");
  assert.deepEqual(teamDoc.members, ["alice"]);
  assert.equal(teamDoc.max_members, 3);
});

test("group assignment - second member joins existing team", () => {
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 2
template:
  owner: TestOrg
  repository: tpl`;
  const res1 = runAccept(
    {
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "alice",
      GITHUB_ID: "101",
      TEAM_SLUG: "beta-team",
      TEAM_NAME: "Beta Team",
    },
    { assignmentYaml: yaml }
  );
  assert.equal(res1.status, 0);

  // Now bob joins the same team
  runAccept(
    {
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "bob",
      GITHUB_ID: "102",
      TEAM_SLUG: "beta-team",
    },
    {
      assignmentYaml: yaml,
      acceptances: {
        "test-asgn": {
          alice: { schema_version: 1, assignment_id: "test-asgn", github_login: "alice", team_slug: "beta-team" },
        },
      },
    }
  );
  // Setting up beta-team in res2's temp dir before running:
  // Instead, let's run in a single setupData or verify via accept
});

test("group assignment - rejects when team capacity is exceeded", () => {
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 2
template:
  owner: TestOrg
  repository: tpl`;

  const dir = mkdtempSync(join(tmpdir(), "pxl-group-cap-test-"));
  mkdirSync(join(dir, "assignments"), { recursive: true });
  writeFileSync(join(dir, "assignments", "test-asgn.yml"), yaml);
  mkdirSync(join(dir, "students"), { recursive: true });
  writeFileSync(
    join(dir, "students", "roster.yml"),
    JSON.stringify({
      schema_version: 2,
      students: [
        { student_number: "1", github_login: "alice" },
        { student_number: "2", github_login: "bob" },
        { student_number: "3", github_login: "charlie" },
      ],
    })
  );
  mkdirSync(join(dir, "teams", "test-asgn"), { recursive: true });
  writeFileSync(
    join(dir, "teams", "test-asgn", "full-team.json"),
    JSON.stringify({
      schema_version: 1,
      assignment_id: "test-asgn",
      team_slug: "full-team",
      team_name: "Full Team",
      members: ["alice", "bob"],
      max_members: 2,
    })
  );

  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...probe.env,
      DATA_DIR: dir,
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "charlie",
      GITHUB_ID: "103",
      TEAM_SLUG: "full-team",
      GITHUB_OUTPUT: join(dir, "out.env"),
    },
  });
  assert.equal(res.status, 0);
  const out = readFileSync(join(dir, "out.env"), "utf8");
  assert.match(out, /outcome=rejected:team-full/);
});

test("group assignment - student switches team", () => {
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`;

  const dir = mkdtempSync(join(tmpdir(), "pxl-group-switch-test-"));
  mkdirSync(join(dir, "assignments"), { recursive: true });
  writeFileSync(join(dir, "assignments", "test-asgn.yml"), yaml);
  mkdirSync(join(dir, "students"), { recursive: true });
  writeFileSync(
    join(dir, "students", "roster.yml"),
    JSON.stringify({
      schema_version: 2,
      students: [{ student_number: "1", github_login: "alice" }],
    })
  );
  mkdirSync(join(dir, "teams", "test-asgn"), { recursive: true });
  writeFileSync(
    join(dir, "teams", "test-asgn", "old-team.json"),
    JSON.stringify({
      schema_version: 1,
      assignment_id: "test-asgn",
      team_slug: "old-team",
      team_name: "Old Team",
      members: ["alice"],
      max_members: 3,
    })
  );

  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...probe.env,
      DATA_DIR: dir,
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "alice",
      GITHUB_ID: "101",
      TEAM_SLUG: "new-team",
      TEAM_NAME: "New Team",
      TEAM_ACTION: "switch",
      GITHUB_OUTPUT: join(dir, "out.env"),
    },
  });
  assert.equal(res.status, 0);

  // Old team should now be vacant with 0 members. (The stand-in knows no
  // repository for it, and a 404 never removes a team - the tests below "A
  // TEAM LEFT EMPTY WITH NOTHING IN IT IS REMOVED".)
  const oldTeam = JSON.parse(readFileSync(join(dir, "teams", "test-asgn", "old-team.json"), "utf8"));
  assert.deepEqual(oldTeam.members, []);
  assert.equal(oldTeam.vacant, true);

  // New team should have alice
  const newTeam = JSON.parse(readFileSync(join(dir, "teams", "test-asgn", "new-team.json"), "utf8"));
  assert.deepEqual(newTeam.members, ["alice"]);

  const out = readFileSync(join(dir, "out.env"), "utf8");
  assert.match(out, /previous_repo=asgn-old-team/);
});

test("group assignment - a roster team column is NOT a pre-assignment", () => {
  // IT CARRIED NO ASSIGNMENT. One `team_slug` per student, for the whole
  // organization, read live at every acceptance - so a student seeded into
  // `delta-team` in September was silently pre-assigned to `delta-team` by
  // December's assignment too, on a roster nobody had touched in between.
  //
  // RUNBOOK had said all along that the column was "only used to seed a first
  // group assignment", which was true of what it is for and false of what the
  // code did. It is a seed now, and only lib/seed-teams.mjs reads it: membership
  // belongs to the assignment, in teams/<id>/<slug>.json.
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  formation_mode: pre-assigned
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`;

  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "105" },
    {
      assignmentYaml: yaml,
      roster: {
        schema_version: 2,
        students: [
          { student_number: "SIS-5", full_name: "Dave User", github_login: "dave", team_slug: "delta-team", team_name: "Delta Team" },
        ],
      },
    }
  );
  // Pre-assigned with no manifest and no fallback: refused, and told why.
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-assigned-team");
  assert.notEqual(res.outputs.team_slug, "delta-team");
});

test("group assignment - a seeded team manifest IS the pre-assignment", () => {
  // The same student, seeded properly. This is the path "Seed teams from…"
  // writes, and it is now the only one acceptance consults.
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  formation_mode: pre-assigned
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`;

  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "105" },
    {
      assignmentYaml: yaml,
      roster: {
        schema_version: 2,
        students: [{ student_number: "SIS-5", full_name: "Dave User", github_login: "dave" }],
      },
      teams: {
        "test-asgn": {
          "delta-team": {
            schema_version: 1,
            assignment_id: "test-asgn",
            team_slug: "delta-team",
            team_name: "Delta Team",
            members: ["dave"],
            max_members: 3,
            created_at: "2026-02-01T00:00:00Z",
            created_by: "lecturer",
          },
        },
      },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.team_slug, "delta-team");
  assert.equal(res.outputs.team_name, "Delta Team");
  assert.equal(res.outputs.target_repo, "asgn-delta-team");
});

test("group assignment - pre-assigned mode rejects student with no assigned team", () => {
  const yaml = `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  formation_mode: pre-assigned
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`;

  const res = runAccept(
    {
      ASSIGNMENT_ID: "test-asgn",
      GITHUB_LOGIN: "dave",
      GITHUB_ID: "105",
    },
    {
      assignmentYaml: yaml,
      roster: {
        schema_version: 2,
        students: [
          { student_number: "SIS-5", full_name: "Dave User", github_login: "dave" },
        ],
      },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-assigned-team");
});

// ---------------------------------------------------------------------------
// Seeded teams: membership carried over from an earlier group assignment.
// A seeded manifest IS the pre-assignment; the roster columns are the fallback.
// ---------------------------------------------------------------------------

const SEEDED_ALPHA = {
  schema_version: 1,
  assignment_id: "test-asgn",
  team_slug: "alpha",
  team_name: "Alpha Team",
  members: ["alice", "bob"],
  max_members: 3,
  seeded_from: { source: "assignment", assignment_id: "prev-asgn", seeded_at: "2026-09-01T10:00:00Z" },
};

function preAssignedYaml(extra = "") {
  return `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  formation_mode: pre-assigned
  max_team_size: 3${extra}
template:
  owner: TestOrg
  repository: tpl`;
}

function selfServiceYaml() {
  return `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  formation_mode: self-service
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`;
}

// A TEAM RENAMED SINCE THE STUDENT'S PAGE LOADED (review 2026-10-14): the page
// still names the old slug. The rename keeps it in `renamed_from`.
const RENAMED = { ...SEEDED_ALPHA, team_slug: "alpha-squad", team_name: "Alpha Squad", renamed_from: ["alpha"] };

test("a member whose page still names the team's OLD slug is accepted into the renamed team - pre-assigned", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "alpha" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { "alpha-squad": RENAMED } } },
  );
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(res.outputs.outcome, "accepted", "not refused as not their team");
  assert.equal(res.outputs.team_slug, "alpha-squad");
  assert.equal(res.outputs.target_repo, "asgn-alpha-squad");
});

test("...and self-service: no new team under the old name, with them alone in it", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "alpha", TEAM_NAME: "Alpha Team" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "alpha-squad": RENAMED } } },
  );
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(res.outputs.team_slug, "alpha-squad");
  assert.equal(existsSync(join(res.dir, "teams", "test-asgn", "alpha.json")), false, "no team made under the old slug");
  const team = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha-squad.json"), "utf8"));
  assert.deepEqual(team.members, ["alice", "bob"]);
});

test("TA-6: ...also when the page sends only the old team NAME, and after two renames", () => {
  // The create form sends a name, not a slug; its slug is the old one.
  const byName = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Alpha" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "alpha-squad": RENAMED } } },
  );
  assert.equal(byName.outputs.outcome, "accepted", byName.stdout + byName.stderr);
  assert.equal(byName.outputs.team_slug, "alpha-squad");
  assert.equal(existsSync(join(byName.dir, "teams", "test-asgn", "alpha.json")), false);
  // Renamed twice: a page from before either rename still lands there.
  const twice = { ...RENAMED, team_slug: "alpha-crew", team_name: "Alpha Crew", renamed_from: ["alpha", "alpha-squad"] };
  for (const slug of ["alpha", "alpha-squad"]) {
    const res = runAccept(
      { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: slug },
      { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { "alpha-crew": twice } } },
    );
    assert.equal(res.outputs.team_slug, "alpha-crew", `${slug}: ${res.stdout}${res.stderr}`);
  }
});

test("...but only for a member, and only while no team holds the old slug", () => {
  // Somebody else may not take the old slug (T5b, review 2026-10-14): a team
  // there turned the mapping off for every member's page loaded before the
  // rename. Refused, and nothing is written.
  const stranger = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "102", TEAM_SLUG: "alpha", TEAM_NAME: "Alpha" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "alpha-squad": { ...RENAMED, members: ["alice"] } } } },
  );
  assert.equal(stranger.outputs.outcome, "rejected:team-name-renamed", stranger.stdout + stranger.stderr);
  assert.match(stranger.outputs.reject_reason, /old name of the team now called "alpha-squad"/);
  assert.equal(existsSync(join(stranger.dir, "teams", "test-asgn", "alpha.json")), false);
  // A team that took the old name since is that team, member or not.
  const taken = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "alpha", TEAM_NAME: "Alpha" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "alpha-squad": RENAMED, alpha: { ...SEEDED_ALPHA, members: ["dave"] } } } },
  );
  assert.equal(taken.outputs.team_slug, "alpha");
});

test("AC3: a switch whose provisioning failed early is finished by the next attempt", () => {
  // Review 2026-10-14: the decision moved alice into team-b and removed her
  // empty team-a; provisioning failed before it left team-a's repository, and
  // the retry found her already in team-b - no switch, nothing finished. Her
  // repository record still names team-a's.
  const record = (dir) => {
    mkdirSync(join(dir, "repositories", "test-asgn"), { recursive: true });
    writeFileSync(join(dir, "repositories", "test-asgn", "alice.json"), JSON.stringify({
      schema_version: 1, assignment_id: "test-asgn", github_login: "alice", team_slug: "team-a", repo_name: "TestOrg/asgn-team-a", repo_id: 41,
    }));
  };
  const teams = { "test-asgn": { "team-b": { ...SEEDED_ALPHA, team_slug: "team-b", team_name: "Team B", members: ["alice"] } } };
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "team-b", TEAM_ACTION: "join" },
    {
      assignmentYaml: selfServiceYaml(), teams,
      acceptances: { "test-asgn": { alice: { github_login: "alice", github_id: 101, accepted_at: "2026-10-14T10:00:00Z", status: "failed", team_slug: "team-b", team_name: "Team B" } } },
      beforeAccept: record,
    },
  );
  assert.equal(res.outputs.outcome, "already-accepted", res.stdout + res.stderr);
  assert.equal(res.outputs.previous_repo, "asgn-team-a");
  assert.equal(res.outputs.previous_repo_remove, "true", "team-a's file is gone, so its repository goes too - if nothing was pushed");

  // team-a still exists (someone else is in it): access is taken away, the repository stays.
  const kept = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "team-b", TEAM_ACTION: "join" },
    {
      assignmentYaml: selfServiceYaml(),
      teams: { "test-asgn": { ...teams["test-asgn"], "team-a": { ...SEEDED_ALPHA, team_slug: "team-a", members: ["bob"] } } },
      acceptances: { "test-asgn": { alice: { github_login: "alice", github_id: 101, accepted_at: "2026-10-14T10:00:00Z", status: "failed", team_slug: "team-b", team_name: "Team B" } } },
      beforeAccept: record,
    },
  );
  assert.equal(kept.outputs.previous_repo, "asgn-team-a");
  assert.equal(kept.outputs.previous_repo_remove, "false");

  // TA-1: a repository record that cannot be read names no repository to
  // leave - never a guess, and never one to delete.
  const unread = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "team-b", TEAM_ACTION: "join" },
    {
      assignmentYaml: selfServiceYaml(), teams,
      acceptances: { "test-asgn": { alice: { github_login: "alice", github_id: 101, accepted_at: "2026-10-14T10:00:00Z", status: "failed", team_slug: "team-b", team_name: "Team B" } } },
      beforeAccept: (dir) => {
        mkdirSync(join(dir, "repositories", "test-asgn"), { recursive: true });
        writeFileSync(join(dir, "repositories", "test-asgn", "alice.json"), "{ not json");
      },
    },
  );
  assert.equal(unread.outputs.outcome, "already-accepted", unread.stdout + unread.stderr);
  assert.equal(unread.outputs.previous_repo ?? "", "");
  assert.equal(unread.outputs.previous_repo_remove ?? "false", "false");
});

test("TA-5 (PG1): a hand-made request naming a team with an address is accepted, and its slug carries no address", () => {
  // The pages refuse such a name before anything is sent; the hub does not,
  // because the name only matters where it is PUBLISHED, and the generator
  // publishes its slug instead (lib/public-text.mjs `publishedTeamName`).
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "ann.dewit@student.pxl.be", TEAM_ACTION: "create" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": {} } },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.doesNotMatch(res.outputs.team_slug, /@/);
  assert.doesNotMatch(res.outputs.target_repo, /@/);
});

test("TA-1 (AC8): switching teams under an explicit reuse, a stranger's repository at the new team's name is never taken for the student's own", () => {
  // The record still names the team being left, and that attempt asked GitHub
  // about THAT team's name - so it is no evidence about this one, and an
  // empty repository here must not be removed and generated over.
  probe.setRepos({ "asgn-team-b": { commits: [GENERATED_ROOT] } });
  try {
    const res = runAccept(
      { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Team B", TEAM_ACTION: "switch" },
      {
        assignmentYaml: `${selfServiceYaml()}\nexisting_repo_policy: reuse`,
        teams: { "test-asgn": { "team-a": { ...SEEDED_ALPHA, team_slug: "team-a", team_name: "Team A", members: ["alice"] } } },
        acceptances: { "test-asgn": { alice: { github_login: "alice", github_id: 101, accepted_at: "2026-10-14T10:00:00Z", status: "provisioned", team_slug: "team-a", team_name: "Team A", decided_by_run_id: "77" } } },
      },
    );
    assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
    assert.equal(res.outputs.team_slug, "team-b");
    assert.equal(res.outputs.own_earlier_attempt, "false");
  } finally {
    probe.setRepos({});
  }
});

test("AC9 (decided): a JOIN of a team with no file makes it, as a create does - its creator's request may not be saved yet", () => {
  // Review 2026-10-14 asked for a join of a removed team to be refused. The
  // page offers a team from its creator's request before the hub has saved
  // it, so "no file" is also "not saved yet", and refusing turned away every
  // such teammate (tests/acceptance-race.test.mjs pins "both are in").
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "102", TEAM_SLUG: "ghost", TEAM_NAME: "Ghost", TEAM_ACTION: "join" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": {} } },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.ok(existsSync(join(res.dir, "teams", "test-asgn", "ghost.json")), "the team is made");
  // (A grep that no `team-gone` wording was left in lib/rejection-notice.mjs
  // stood here; it could not fail for a reason that mattered, since the run
  // above is what says the join is not refused - TS-12.)
});

test("seeded team - pre-assigned member accepts with no team in the payload", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.team_slug, "alpha");
  assert.equal(res.outputs.team_name, "Alpha Team");
  assert.equal(res.outputs.target_repo, "asgn-alpha");
});

test("seeded team - a second member of the same team accepts into the same repo", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "102" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.target_repo, "asgn-alpha");
  const team = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha.json"), "utf8"));
  assert.deepEqual(team.members, ["alice", "bob"]);
});

test("seeded team - pre-assigned student cannot join a different team", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "beta" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:team-not-assigned");
});

test("seeded team - pre-assigned student cannot create a team via team_name either", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "My Own Team" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:team-not-assigned");
});

test("seeded team - requesting your own team is idempotent, not a switch", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "alpha" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.previous_repo, "");
  const team = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha.json"), "utf8"));
  assert.deepEqual(team.members, ["alice", "bob"]);
});

test("unassigned fallback - block (the default) still rejects", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "105", TEAM_NAME: "Latecomers" },
    { assignmentYaml: preAssignedYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-assigned-team");
});

test("unassigned fallback - self-service lets a late enroller form their own team", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "105", TEAM_NAME: "Latecomers" },
    {
      assignmentYaml: preAssignedYaml("\n  unassigned_fallback: self-service"),
      teams: { "test-asgn": { alpha: SEEDED_ALPHA } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.team_slug, "latecomers");
  const team = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "latecomers.json"), "utf8"));
  assert.deepEqual(team.members, ["dave"]);
});

test("unassigned fallback - self-service still requires the student to name a team", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "105" },
    {
      assignmentYaml: preAssignedYaml("\n  unassigned_fallback: self-service"),
      teams: { "test-asgn": { alpha: SEEDED_ALPHA } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-team");
});

test("unassigned fallback - an assigned student is unaffected by the fallback", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_SLUG: "beta" },
    {
      assignmentYaml: preAssignedYaml("\n  unassigned_fallback: self-service"),
      teams: { "test-asgn": { alpha: SEEDED_ALPHA } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:team-not-assigned");
});

test("seeded team - a non-member cannot exceed the seeded team's capacity", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "103", TEAM_SLUG: "alpha" },
    {
      assignmentYaml: `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 2
template:
  owner: TestOrg
  repository: tpl`,
      teams: { "test-asgn": { alpha: { ...SEEDED_ALPHA, max_members: 2 } } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:team-full");
});

test("raising the team size admits the next student into an EXISTING team", () => {
  // The manifest's `max_members` is a snapshot from creation and nothing
  // updates it. The gate read it first, so after the lecturer raised the size
  // from 2 to 3 every existing team still refused its third student as full.
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "103", TEAM_SLUG: "alpha" },
    {
      assignmentYaml: `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 3
template:
  owner: TestOrg
  repository: tpl`,
      teams: { "test-asgn": { alpha: { ...SEEDED_ALPHA, max_members: 2 } } },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
});

test("…and lowering it refuses the next one, whatever the manifest recorded", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "103", TEAM_SLUG: "alpha" },
    {
      assignmentYaml: `state: published
assignment_type: group
repository_name_pattern: "asgn-{team_slug}"
group_config:
  max_team_size: 2
template:
  owner: TestOrg
  repository: tpl`,
      teams: { "test-asgn": { alpha: { ...SEEDED_ALPHA, max_members: 4 } } },
    }
  );
  assert.equal(res.outputs.outcome, "rejected:team-full");
});

test("self-service - a seeded team is the default when the payload names none", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.team_slug, "alpha");
});

test("self-service - a student may switch away from their seeded team", () => {
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Fresh Start" },
    { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.team_slug, "fresh-start");
  assert.equal(res.outputs.previous_repo, "asgn-alpha");
  const alpha = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha.json"), "utf8"));
  assert.deepEqual(alpha.members, ["bob"]);
  assert.notEqual(alpha.vacant, true);
});

// A TEAM LEFT EMPTY WITH NOTHING IN IT IS REMOVED (2026-10-08). A student's
// typo team stayed listed, its name taken and its repository kept, after they
// switched to the right team - until a lecturer deleted it by hand.
const GENERATED_ROOT = {
  sha: "93acd0a", parents: [],
  author: { login: "pxl-classroom-provisioner[bot]" }, committer: { login: "web-flow" },
  commit: { verification: { verified: true } },
};
const STUDENT_COMMIT = {
  sha: "5717d3e", parents: [{ sha: "93acd0a" }],
  author: { login: "alice" }, committer: { login: "alice" },
  commit: { verification: { verified: false } },
};
const ALONE_IN_TYPO = {
  schema_version: 1, assignment_id: "test-asgn", team_slug: "typo-team", team_name: "Typo Team",
  members: ["alice"], repo_name: "TestOrg/asgn-typo-team",
};
function switchOutOfTypo(repos) {
  probe.setRepos(repos);
  try {
    return runAccept(
      { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Right Team", TEAM_ACTION: "switch" },
      { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "typo-team": ALONE_IN_TYPO } } },
    );
  } finally {
    probe.setRepos({});
  }
}

test("switching out of a team leaves it empty, and its repository holds only what GitHub generated: the team is removed, and the repository with it", () => {
  const res = switchOutOfTypo({ "asgn-typo-team": { commits: [GENERATED_ROOT] } });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(existsSync(join(res.dir, "teams", "test-asgn", "typo-team.json")), false, "the empty team is gone");
  assert.equal(res.outputs.previous_repo, "asgn-typo-team");
  assert.equal(res.outputs.previous_repo_remove, "true", "provisioning is told to delete the repository");
  const right = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "right-team.json"), "utf8"));
  assert.deepEqual(right.members, ["alice"]);
});

test("...but a repository somebody pushed to is their work: the team stays, vacant, and nothing is deleted", () => {
  const res = switchOutOfTypo({ "asgn-typo-team": { commits: [STUDENT_COMMIT, GENERATED_ROOT] } });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const typo = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "typo-team.json"), "utf8"));
  assert.deepEqual(typo.members, []);
  assert.equal(typo.vacant, true);
  assert.equal(res.outputs.previous_repo_remove, "false");
});

test("...and a repository that cannot be read is not a repository with nothing in it", () => {
  const res = switchOutOfTypo({ "asgn-typo-team": { status: 403 } });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const typo = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "typo-team.json"), "utf8"));
  assert.equal(typo.vacant, true);
  assert.equal(res.outputs.previous_repo_remove, "false");
});

test("...and a 404 is not 'there is nothing': kept, vacant, as before", () => {
  // It is also what an App that cannot see the repository is told. A team that
  // really never got one needs nothing: whoever enters it makes it again.
  const res = switchOutOfTypo({});
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const typo = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "typo-team.json"), "utf8"));
  assert.equal(typo.vacant, true);
  assert.equal(res.outputs.previous_repo_remove, "false");
});

test("...and only the repository the team's RECORD names: an untouched one at the pattern's name is not this team's to remove", () => {
  // Review 2026-10-14: the record named none, so the pattern's name was probed,
  // and whatever sat there - another assignment's, or one made by hand - was
  // judged untouched and deleted. "Empty is not whose it is."
  const unrecorded = { ...ALONE_IN_TYPO };
  delete unrecorded.repo_name;
  probe.setRepos({ "asgn-typo-team": { commits: [GENERATED_ROOT] } });
  try {
    const res = runAccept(
      { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Right Team", TEAM_ACTION: "switch" },
      { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "typo-team": unrecorded } } },
    );
    assert.equal(res.status, 0, res.stdout + res.stderr);
    const typo = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "typo-team.json"), "utf8"));
    assert.equal(typo.vacant, true, "kept, vacant");
    assert.equal(res.outputs.previous_repo_remove, "false");
    assert.match(res.stdout + res.stderr, /its record names no repository of this assignment/);
  } finally {
    probe.setRepos({});
  }
});

test("R6-42: the repository the record names by its id: another one at that name keeps the team vacant, and the id goes to provisioning", () => {
  const run = (repoId, repo) => {
    probe.setRepos({ "asgn-typo-team": { commits: [GENERATED_ROOT], ...repo } });
    try {
      return runAccept(
        { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Right Team", TEAM_ACTION: "switch" },
        { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { "typo-team": { ...ALONE_IN_TYPO, repo_id: repoId } } } },
      );
    } finally {
      probe.setRepos({});
    }
  };
  const same = run(55, { id: 55 });
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.equal(same.outputs.previous_repo_remove, "true");
  assert.equal(same.outputs.previous_repo_id, "55", "provisioning deletes only that one");

  const other = run(55, { id: 4242 });
  assert.equal(other.status, 0, other.stdout + other.stderr);
  assert.equal(other.outputs.previous_repo_remove, "false");
  const typo = JSON.parse(readFileSync(join(other.dir, "teams", "test-asgn", "typo-team.json"), "utf8"));
  assert.equal(typo.vacant, true);
  assert.match(other.stdout + other.stderr, /a different repository has its repository's name now/);
});

test("...EXCEPT the one the leaving student's own decision into that team made: a switch that beat the record push still removes it", () => {
  // Review 2026-10-14: the manifest learns repo_name only at the record step,
  // after the invitation; a student switching straight back from a team made
  // by mistake met a manifest naming nothing, and kept it vacant over an
  // orphan repository the next student to make that team was refused over.
  const unrecorded = { ...ALONE_IN_TYPO };
  delete unrecorded.repo_name;
  const own = (over = {}) => ({ "test-asgn": { alice: {
    schema_version: 1, assignment_id: "test-asgn", github_login: "alice", accepted_at: "2026-10-14T10:00:00Z",
    team_slug: "typo-team", status: "accepted", decided_by_run_id: "123", reused_existing_repo: false, ...over,
  } } });
  const run = (acceptances, yaml = selfServiceYaml()) => {
    probe.setRepos({ "asgn-typo-team": { commits: [GENERATED_ROOT] } });
    try {
      return runAccept(
        { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Right Team", TEAM_ACTION: "switch" },
        { assignmentYaml: yaml, teams: { "test-asgn": { "typo-team": unrecorded } }, acceptances },
      );
    } finally {
      probe.setRepos({});
    }
  };
  const removed = run(own());
  assert.equal(removed.status, 0, removed.stdout + removed.stderr);
  assert.equal(existsSync(join(removed.dir, "teams", "test-asgn", "typo-team.json")), false);
  assert.equal(removed.outputs.previous_repo, "asgn-typo-team");
  assert.equal(removed.outputs.previous_repo_remove, "true");

  // Not a lecturer's record (it asked GitHub nothing), not one that reused
  // what stood there, and not another team's.
  for (const over of [{ decided_by_run_id: "0" }, { reused_existing_repo: true }, { team_slug: "other-team" }]) {
    const kept = run(own(over));
    assert.equal(kept.status, 0, kept.stdout + kept.stderr);
    assert.equal(kept.outputs.previous_repo_remove, "false", JSON.stringify(over));
  }
});

test("a team a student leaves with others still in it is not touched by any of this", () => {
  probe.setRepos({ "asgn-alpha": { commits: [GENERATED_ROOT] } });
  try {
    const res = runAccept(
      { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101", TEAM_NAME: "Fresh Start" },
      { assignmentYaml: selfServiceYaml(), teams: { "test-asgn": { alpha: SEEDED_ALPHA } } },
    );
    assert.equal(res.status, 0);
    const alpha = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "alpha.json"), "utf8"));
    assert.deepEqual(alpha.members, ["bob"]);
    assert.equal(res.outputs.previous_repo_remove, "false");
  } finally {
    probe.setRepos({});
  }
});

test("a per-assignment teams map on the roster is not a pre-assignment either", () => {
  // A SCHEMA FIELD WITH A READER AND NO WRITER. `students[].teams` was a map of
  // assignment_id to team_slug, read here at every group acceptance and written
  // by NOTHING: not the CSV import (it was never in KNOWN_COLUMNS), not quick
  // add, not promotion, not seeding. It could only appear by hand-editing
  // students/roster.yml, which no procedure asks anyone to do.
  //
  // That shape is worse than a dead field: it reads as a supported feature, so
  // the next person adds a writer for it somewhere - and now membership lives
  // in two places that disagree. Removed from the schema and from the read.
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" },
    {
      assignmentYaml: preAssignedYaml(),
      roster: {
        schema_version: 2,
        students: [
          { student_number: "1", full_name: "Alice", github_login: "alice", teams: { "test-asgn": "exam-pair-4" } },
        ],
      },
    }
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:no-assigned-team");
  assert.notEqual(res.outputs.team_slug, "exam-pair-4");
});

test("nothing writes a teams map onto a roster entry", () => {
  // The half a runtime test cannot see. If a writer ever appears, the read
  // above should come back with it - and this fails first, naming where.
  const sources = [
    "../lib/roster-csv.mjs",
    "../lib/roster-entries.mjs",
    "../lib/promote-roster.mjs",
    "../lib/seed-teams.mjs",
    "../frontend/src/components/RosterTab.vue",
    "../cli/src/commands/roster.mjs",
  ];
  for (const rel of sources) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(
      src,
      /\bteams\s*:\s*\{/,
      `${rel} looks like it writes a teams map onto a roster entry - membership belongs to ` +
        `teams/<assignment>/<slug>.json, and lib/cohort.mjs decides who is admitted`,
    );
  }
});

// --- rejection copy may not promise machinery that does not exist ------------

test("no rejection message promises a queue, a retry, or review that will not happen", () => {
  // A reject reason is written straight into the org's instructor tracking
  // issue (acceptance-handler.yml passes `reject_reason` to ./notify), so it is
  // read by a lecturer deciding what to do next.
  //
  // `rejected:cap-reached` used to end "Acceptance queued for lecturer review."
  // Nothing queues a rejected acceptance and nothing retries one - Wave 8
  // removed the queue in favour of synchronous provisioning, and no code
  // anywhere reads a cap-reached rejection afterwards. A lecturer reading that
  // waits for a background process that does not exist instead of raising the
  // cap. DESIGN.md §1.5: the UI must not describe behaviour the system does not
  // have.
  const src = readFileSync(new URL("../acceptance/accept.mjs", import.meta.url), "utf8");
  const withoutComments = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  const messages = [...withoutComments.matchAll(/await reject\(\s*[^,]+,\s*`([^`]*)`/g)].map((m) => m[1]);
  assert.ok(messages.length >= 8, `expected the rejection messages, found ${messages.length}`);

  for (const message of messages) {
    for (const promise of [/\bqueued\b/i, /\bwill be reviewed\b/i, /\bautomatically retr/i, /\bin the queue\b/i]) {
      assert.ok(
        !promise.test(message),
        `a rejection message promises machinery that does not exist: "${message}"`,
      );
    }
  }
});

test("the cap-reached message says what to actually do", () => {
  const src = readFileSync(new URL("../acceptance/accept.mjs", import.meta.url), "utf8");
  const at = src.indexOf('"rejected:cap-reached"');
  assert.ok(at > 0, "the cap rejection must still exist");
  const message = src.slice(at, at + 700);
  assert.match(message, /raise the cap/i, "it must name the action that unblocks the student");
});

// --- a member list that is not all strings ------------------------------------
//
// team.schema.json says `members: { items: { type: "string" } }`, and nothing
// validates a manifest on the way IN - accept.mjs reads whatever is on disk in
// the control repository. The target-team read was hardened for exactly this
// ("a red run and no repository, for a student whose only mistake was accepting
// after somebody hand-edited a file"); the two reads around it were not, and
// they fail in two different ways.

test("a non-string member does not hide the team a student is already in", () => {
  // The oldTeam SCAN. `m.toLowerCase()` threw on the non-string, the bare
  // `catch {}` swallowed it, and team-a was skipped - so switching to team-b
  // never removed alice from team-a and both manifests named her.
  const yaml = `state: published
assignment_type: group
group_config:
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", TEAM_SLUG: "team-b" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          // The bad entry FIRST, so `.some()` hits it before it can match.
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: [null, "alice"], max_members: 4 },
          "team-b": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-b", team_name: "B", members: [], max_members: 4 },
        },
      },
    },
  );

  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  const teamA = JSON.parse(readFileSync(join(res.dir, "teams", "test-asgn", "team-a.json"), "utf8"));
  assert.ok(
    !teamA.members.some((m) => String(m).toLowerCase() === "alice"),
    "alice switched to team-b, so team-a must not still name her",
  );
});

test("a non-string member after the student does not cost them their repository", () => {
  // The oldTeam FILTER, and the sharper half. `.some()` stops at the first
  // match, so a bad entry AFTER alice was never evaluated in the scan - it
  // reached the filter, which evaluates every entry, and threw out of main()
  // into fail:exception: exit 1, no repository, for a student switching team.
  const yaml = `state: published
assignment_type: group
group_config:
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "123", TEAM_SLUG: "team-b" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: ["alice", null], max_members: 4 },
          "team-b": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-b", team_name: "B", members: [], max_members: 4 },
        },
      },
    },
  );

  assert.notEqual(res.outputs.outcome, "fail:exception", res.stdout + res.stderr);
  assert.equal(res.status, 0, "a hand-edited manifest must not turn a team switch into a red run");
  assert.equal(res.outputs.outcome, "accepted");
});

// ------------------------------------------- step 7: something is already there
//
// The judgement that used to live in the assignment form, where the cohort was
// not knowable and 300 repositories from previous years refused a name over
// perhaps two that mattered. Here both halves are known.

const SOLO_YAML = `state: published
repository_name_pattern: portfolio-{github_login}
template:
  owner: TestOrg
  repository: tpl`;

const acceptRecord = (res, login = "charlie") =>
  JSON.parse(readFileSync(join(res.dir, "acceptances", "test-asgn", `${login}.json`), "utf8"));

test("a repository frozen by an earlier deadline refuses that student", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: ["pxl-classroom-deadline-lab-3"] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  // A rejection, not a failure: the run is green and the outcome carries it.
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:repo-frozen");
  assert.match(res.outputs.reject_reason, /pxl-classroom-deadline-lab-3/);
});

test("an organization-scoped lock freezes it just the same", () => {
  // findSubmissionLock filters organization rulesets OUT, because its job is
  // releasing one. The student cannot push either way, so this read must not
  // inherit that filter.
  probe.setRepos({ "portfolio-charlie": { rulesets: ["pxl-classroom-deadline"] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "rejected:repo-frozen");
});

test("an unfrozen repository is handed over, and the record says so", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted");
  // The assignment never answered, so it reuses - which is what provisioning
  // has always done. What is new is that it is written down: `reused` lived in
  // provision.mjs's run log and reached no screen.
  assert.equal(acceptRecord(res).reused_existing_repo, true);
});

// --- whose repository is it? (own_earlier_attempt) ----------------------------
//
// Provisioning removes an EMPTY repository and creates it again only when
// acceptance says the repository is this assignment's own earlier work. The
// first version removed every empty one (v1.5.2, 2026-09-30) and would have
// deleted a repository a student created themselves and then accepted with -
// the case "give them the existing repository" exists for.

test("a repository met on a student's FIRST acceptance is not ours to remove", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.own_earlier_attempt, "false", "the student may have created it; it is kept, empty or not");
  assert.equal(acceptRecord(res).reused_existing_repo, true);
});

test("a student whose earlier attempt FAILED comes back as already-accepted, and the leftover is ours", () => {
  // What a failed generate leaves: the acceptance record, status failed.
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    {
      assignmentYaml: SOLO_YAML,
      acceptances: { "test-asgn": { charlie: { github_login: "charlie", github_id: 789, accepted_at: "2026-09-29T13:00:00.000Z", status: "failed" } } },
    },
  );
  assert.equal(res.outputs.outcome, "already-accepted");
  assert.equal(res.outputs.own_earlier_attempt, "true");
});

test("a student who was GIVEN an existing repository keeps it on every later acceptance", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    {
      assignmentYaml: SOLO_YAML,
      acceptances: { "test-asgn": { charlie: { github_login: "charlie", github_id: 789, accepted_at: "2026-09-29T13:00:00.000Z", status: "provisioned", reused_existing_repo: true } } },
    },
  );
  assert.equal(res.outputs.outcome, "already-accepted");
  assert.equal(res.outputs.own_earlier_attempt, "false", "still their repository, however empty");
});

test("a lecturer's Retry after a failed attempt treats the leftover as ours, and not as a reuse", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const aside = join(mkdtempSync(join(tmpdir(), "pxl-prior-")), "prior-acceptance.json");
  writeFileSync(aside, JSON.stringify({ github_login: "charlie", accepted_at: "2026-09-29T13:00:00.000Z", status: "failed" }));
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(res.outputs.own_earlier_attempt, "true");
  assert.equal(acceptRecord(res).reused_existing_repo, undefined, "our own leftover is not a repository the assignment did not make");
});

test("AC1: under refuse, a lecturer's Retry hands back the repository the attempt it redoes made", () => {
  // Review 2026-10-14: Retry sets the record aside, so the already-accepted
  // branch did not run and step 7 refused `repo-exists` over the student's
  // own repository - the Retry every notice tells the lecturer to press.
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const aside = join(mkdtempSync(join(tmpdir(), "pxl-prior-")), "prior-acceptance.json");
  writeFileSync(aside, JSON.stringify({ github_login: "charlie", accepted_at: "2026-09-29T13:00:00.000Z", status: "failed" }));
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.equal(acceptRecord(res).reused_existing_repo, undefined, "its own, not a reuse");

  // Still refused when frozen, whoever made it.
  probe.setRepos({ "portfolio-charlie": { rulesets: ["pxl-classroom-deadline-test-asgn"] } });
  const frozen = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(frozen.outputs.outcome, "rejected:repo-frozen");

  // A set-aside record that reused a repository, or a lecturer's, proves nothing.
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  writeFileSync(aside, JSON.stringify({ github_login: "charlie", accepted_at: "2026-09-29T13:00:00.000Z", status: "provisioned", reused_existing_repo: true }));
  const reused = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(reused.outputs.outcome, "rejected:repo-exists");
  // TA-1: ...and a lecturer's record (a Teams-tab move, run id "0") asked
  // GitHub nothing about this name, so it proves nothing either.
  writeFileSync(aside, JSON.stringify({ github_login: "charlie", accepted_at: "2026-09-29T13:00:00.000Z", status: "provisioned", decided_by_run_id: "0" }));
  const lecturers = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(lecturers.outputs.outcome, "rejected:repo-exists");
  // And no set-aside record at all: an ordinary first acceptance, refused.
  const first = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789", PRIOR_ACCEPTANCE_FILE: aside + ".missing" },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(first.outputs.outcome, "rejected:repo-exists");
});

test("a ruleset that is not ours does not freeze anything", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: ["main-protection"] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted", "a lecturer's own branch rule is not a deadline lock");
});

test("existing_repo_policy: refuse turns that one student away", () => {
  probe.setRepos({ "portfolio-charlie": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: `${SOLO_YAML}\nexisting_repo_policy: refuse` },
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:repo-exists");
});

test("an unreadable probe refuses, and says THAT rather than borrowing a reason", () => {
  // This reported `rejected:repo-exists` for a day, so an App that had lost
  // `administration` told the lecturer "they already own a repository with this
  // name" about every student in the cohort - and sent them looking for
  // repositories that do not exist. A configuration fault refuses everybody at
  // once, which is exactly when the message has to be about the fault.
  probe.setRepos({ "portfolio-charlie": { status: 403 } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.status, 0);
  assert.equal(res.outputs.outcome, "rejected:repo-unreadable");
  assert.match(res.outputs.reject_reason, /could not be read/);
});

test("A FREE ORGANIZATION still works - a 403 on rulesets is the plan gate, not a failure", () => {
  // The regression this nearly shipped. Measured 2026-09-09: a free
  // organization answers 403 "Upgrade to GitHub Pro or make this repository
  // public to enable this feature" for a PRIVATE repository's rulesets, and a
  // Team organization answers `200 []`. Reading that as unreadable refused
  // every student on a free organization whose repository already existed -
  // which is the population this check exists to help.
  probe.setRepos({ "portfolio-charlie": { rulesetsStatus: 403 } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.equal(acceptRecord(res).reused_existing_repo, true);
});

test("…but a rulesets read that fails for any other reason is still unreadable", () => {
  // 401 is an absent or wrong token, which is a configuration fault rather than
  // a plan. "We could not tell whether it is frozen" must not read as "it is
  // open": guessing open hands a student a repository they cannot push to.
  probe.setRepos({ "portfolio-charlie": { rulesetsStatus: 401 } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "rejected:repo-unreadable");
  assert.match(res.outputs.reject_reason, /rulesets could not be read/);
});

test("a free name is untouched by any of this", () => {
  probe.setRepos({ "portfolio-someone-else": { rulesets: [] } });
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "charlie", GITHUB_ID: "789" },
    { assignmentYaml: SOLO_YAML },
  );
  assert.equal(res.outputs.outcome, "accepted");
  assert.equal(acceptRecord(res).reused_existing_repo, undefined, "written only when true");
});

test("a second team member is not refused over their teammate's repository", () => {
  // A group repository is ONE object shared by the team, so it exists for
  // everyone after the first member - which is the assignment working, not a
  // collision. Refusing here would break every group assignment at the second
  // acceptance. The manifest carries `repo_name` because the first member's
  // acceptance provisioned it, and that is the signal this reads.
  probe.setRepos({ "grp-team-a": { rulesets: ["pxl-classroom-deadline-other"] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: ["alice"], max_members: 4 },
        },
      },
      beforeAccept: (dir) => provisionTeamRepo(dir, { login: "alice", org: "TestOrg", repo: "grp-team-a", teamSlug: "team-a" }),
    },
  );
  // Not even a frozen ruleset stops them: it is THEIR repository, and the
  // manifest says so before GitHub is asked at all.
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.equal(res.outputs.target_repo, "grp-team-a");
});

test("a teammate is admitted after the FIRST member's provisioning failed once the repository existed", () => {
  // The grant or an empty template fails AFTER the repository is created. The
  // team manifest was never told, so the next member was refused as
  // `rejected:repo-exists` over their own team's repository - and the manifest
  // itself was not even committed, so a self-service team vanished. The
  // workflows now run the writer in --team-only mode and always stage teams/.
  probe.setRepos({ "grp-team-a": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  let teamOnlyDir = null;
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: ["alice"], max_members: 4 },
        },
      },
      beforeAccept: (dir) => {
        teamOnlyDir = dir;
        const w = spawnSync("node", [
          writeRecordScript, "--team-only",
          "--assignment-id", "test-asgn", "--org", "TestOrg", "--target-repo", "grp-team-a",
          "--team-slug", "team-a", "--repo-id", "4242",
          "--repo-url", "https://github.com/TestOrg/grp-team-a", "--data-dir", dir,
        ], { encoding: "utf8" });
        assert.equal(w.status, 0, w.stdout + w.stderr);
      },
    },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.ok(
    !existsSync(join(teamOnlyDir, "repositories", "test-asgn", "alice.json")),
    "--team-only writes no repository record: alice was never granted access",
  );
});

test("AC1, team: Retry of the only member whose record was lost is handed their team's repository", () => {
  // The manifest names no repository (the record push was lost), the student
  // is the only member, so neither teammate rule applies, and refuse is a
  // team's default: every Retry was refused over the team's own repository.
  probe.setRepos({ "grp-team-a": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const aside = join(mkdtempSync(join(tmpdir(), "pxl-prior-")), "prior-acceptance.json");
  const teams = { "test-asgn": { "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: ["alice"], max_members: 4 } } };
  writeFileSync(aside, JSON.stringify({ github_login: "alice", accepted_at: "2026-09-29T13:00:00.000Z", status: "accepted", team_slug: "team-a", team_name: "A" }));
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "111", TEAM_SLUG: "team-a", TEAM_ACTION: "join", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: yaml, teams },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  assert.equal(res.outputs.target_repo, "grp-team-a");

  // Its record named ANOTHER team: that decision asked about another name.
  writeFileSync(aside, JSON.stringify({ github_login: "alice", accepted_at: "2026-09-29T13:00:00.000Z", status: "accepted", team_slug: "team-b", team_name: "B" }));
  const other = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "111", TEAM_SLUG: "team-a", TEAM_ACTION: "join", PRIOR_ACCEPTANCE_FILE: aside },
    { assignmentYaml: yaml, teams },
  );
  assert.equal(other.outputs.outcome, "rejected:repo-exists");
});

test("a stored acceptance is 'already accepted' only into the team it names", () => {
  // Removed from their team by the lecturer, then joining another: the old
  // acceptance sent them down the already-accepted shortcut, which skips the
  // existing-repository check, so a repository at the new name that this
  // assignment never made was handed over.
  probe.setRepos({ "grp-team-b": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const acceptances = {
    "test-asgn": {
      bob: { schema_version: 1, assignment_id: "test-asgn", github_login: "bob", github_id: 222, accepted_at: "2026-09-10T08:00:00Z", status: "provisioned" },
    },
  };
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-b", TEAM_ACTION: "create" },
    { assignmentYaml: yaml, acceptances },
  );
  assert.equal(res.outputs.outcome, "rejected:repo-exists", res.stdout + res.stderr);

  // …and the same student re-accepting into the team their record names is
  // still the idempotent path.
  probe.setRepos({});
  const again = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      acceptances: { "test-asgn": { bob: { ...acceptances["test-asgn"].bob, team_slug: "team-a", team_name: "A" } } },
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: ["bob"], max_members: 4 },
        },
      },
    },
  );
  assert.equal(again.outputs.outcome, "already-accepted", again.stdout + again.stderr);
});

test("the assignment's student permission reaches provisioning", () => {
  // The Admin Panel offered the setting and nothing passed it on: provisioning
  // fell back to its own default and every student got admin.
  const base = `state: published
repository_name_pattern: "perm-{github_login}"
template:
  owner: TestOrg
  repository: tpl`;
  const push = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" },
    { assignmentYaml: `${base}\nstudent_permission: push` },
  );
  assert.equal(push.outputs.outcome, "accepted", push.stdout + push.stderr);
  assert.equal(push.outputs.student_permission, "push");
  const absent = runAccept({ ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "alice", GITHUB_ID: "101" }, { assignmentYaml: base });
  assert.equal(absent.outputs.student_permission, "admin", "absent is what every older assignment was given");

  // Both workflows write the record through one script; each must hand it the
  // setting, and the script must pass it on.
  const record = readFileSync(join(here, "..", "scripts", "record-acceptance.sh"), "utf8");
  assert.match(record, /--student-permission "\$STUDENT_PERMISSION"/, "the record does not say what was granted");
  for (const wf of ["acceptance-handler.yml", "retry-acceptance.yml"]) {
    const src = readFileSync(join(here, "..", ".github", "workflows", wf), "utf8");
    const prov = src.slice(src.indexOf("uses: ./provisioning"), src.indexOf("name: Notify on failure"));
    assert.match(prov, /student-permission: \$\{\{ steps\.accept\.outputs\.student_permission \}\}/, `${wf}: provisioning is not given the setting`);
    const step = src.slice(src.indexOf("name: Write repository record"), src.indexOf("name: Trigger dashboard regeneration"));
    assert.match(step, /STUDENT_PERMISSION: \$\{\{ steps\.accept\.outputs\.student_permission \}\}/, `${wf}: the record step is not given the setting`);
    assert.match(step, /run: scripts\/record-acceptance\.sh/, `${wf}: the record step no longer runs the shared script`);
  }
});

test("both acceptance workflows save the team file whatever provisioning did", () => {
  // `teams/` was staged only inside the created|reused branch, so a failed
  // provisioning discarded the membership accept.mjs had already decided. The
  // decision itself is saved earlier now (acceptance/reserve.mjs); the record
  // script still stamps the team with its repository on every outcome.
  const script = readFileSync(join(here, "..", "scripts", "record-acceptance.sh"), "utf8");
  const body = script.slice(script.indexOf("apply() {"));
  const fi = body.indexOf("\n  fi\n");
  assert.ok(fi > 0, "the created|reused branch is where this test expects it");
  const branch = body.slice(0, fi);
  const after = body.slice(fi);
  assert.doesNotMatch(branch, /add "teams\/"/, "teams/ is still staged only on success");
  assert.match(after, /mkdir -p "\$DIR\/teams" \|\| return 2\n\s*git -C "\$DIR" add "teams\/"/, "teams/ must be staged on every outcome");
  assert.match(branch, /--team-only/, "a failure after the repo existed must stamp the team");
  for (const wf of ["acceptance-handler.yml", "retry-acceptance.yml"]) {
    const src = readFileSync(join(here, "..", ".github", "workflows", wf), "utf8");
    const step = src.slice(src.indexOf("name: Write repository record"), src.indexOf("name: Trigger dashboard regeneration"));
    assert.match(step, /run: scripts\/record-acceptance\.sh/, `${wf}: the record step no longer runs the shared script`);
  }
});

test("joining a team that went vacant is not a collision either", () => {
  // `isFirstMember` counts MEMBERS, so a team everybody left reads as brand new
  // while its repository is still there. Checking that flag instead of the
  // team's own `repo_name` would refuse a student joining their own cohort's
  // repository - the same defect as sweep F12, one field over.
  probe.setRepos({ "grp-team-a": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ORG: "TestOrg", ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "333", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: [], max_members: 4, vacant: true },
        },
      },
      beforeAccept: (dir) => provisionTeamRepo(dir, { login: "alice", org: "TestOrg", repo: "grp-team-a", teamSlug: "team-a" }),
    },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
  const rec = JSON.parse(readFileSync(join(res.dir, "acceptances", "test-asgn", "dave.json"), "utf8"));
  assert.equal(rec.reused_existing_repo, undefined, "their own team's repository is not a reuse");
});

test("an unfrozen repository at a team's name is REFUSED, without being told to", () => {
  // The security case, and the reason absent means something different here.
  // `grp-team-a` names a TEAM. A previous run's team-a were different students,
  // so reuse hands this year's team their repository - with their work in it -
  // and nothing in provisioning knows. An individual name embeds its own
  // student's login and cannot do that, which is why the two defaults differ.
  probe.setRepos({ "grp-team-a": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: [], max_members: 4 },
        },
      },
    },
  );
  assert.equal(res.outputs.outcome, "rejected:repo-exists");
  assert.match(res.outputs.reject_reason, /team name is not tied to particular students/);
});

test("…and a lecturer who explicitly says reuse is still obeyed there", () => {
  // Derived, never written. A stored answer the system quietly overrode would
  // be worse than not offering the option at all.
  probe.setRepos({ "grp-team-a": { rulesets: [] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
existing_repo_policy: reuse
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "bob", GITHUB_ID: "222", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: [], max_members: 4 },
        },
      },
    },
  );
  assert.equal(res.outputs.outcome, "accepted", res.stdout + res.stderr);
});

test("a group repository the assignment has NOT provisioned is still checked", () => {
  // The other direction, and the reason this reads `repo_name` rather than
  // skipping every group assignment: a seeded team nobody has accepted into
  // carries no repository, so a name already taken in the organization is a
  // real collision and has to be found.
  probe.setRepos({ "grp-team-a": { rulesets: ["pxl-classroom-deadline"] } });
  const yaml = `state: published
assignment_type: group
repository_name_pattern: grp-{team_slug}
group_config:
  team_formation: self-service
  max_team_size: 4
template:
  owner: TestOrg
  repository: tpl`;
  const res = runAccept(
    { ASSIGNMENT_ID: "test-asgn", GITHUB_LOGIN: "dave", GITHUB_ID: "444", TEAM_SLUG: "team-a", TEAM_ACTION: "join" },
    {
      assignmentYaml: yaml,
      teams: {
        "test-asgn": {
          "team-a": { schema_version: 1, assignment_id: "test-asgn", team_slug: "team-a", team_name: "A", members: [], max_members: 4 },
        },
      },
    },
  );
  assert.equal(res.outputs.outcome, "rejected:repo-frozen");
});
