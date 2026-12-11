// An address the acceptance record cannot store is refused where it is typed,
// before anything is created - and one already bound is asked again.
//
// 2026-12-10, pxl-grpro-wpl1-2627: KenanSonmezPXL typed
// `kenan.sönmez@student.pxl.be`. The claim gate took it (normalizeEmail is loose
// on purpose), the repository was created and the student invited, and then the
// acceptance record was refused by `schemas/acceptance.schema.json`
// (`claimed_email`, `format: email`). The student had a repository and was on no
// list, and every nightly Retry reused the bound address and failed the same
// way. The mailbox is `Kenan.Sonmez@`.
//
// The pipeline tests run the real acceptance/accept.mjs against a control
// directory, and the record it writes is validated against the real schema -
// the check that failed in production, not a copy of it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { fullFormats } from "ajv-formats/dist/formats.js";

import { STORABLE_EMAIL_SOURCE, emailStorable, unstorableAddressMessage } from "../lib/normalize-email.mjs";
import { bindingMeetsRules, buildClaimRecord, encryptClaim, generateClaimKeypair } from "../lib/claim.mjs";
import { rowsToRoster } from "../lib/roster-csv.mjs";
import { validateAgainst } from "../lib/validate.mjs";
import { startRepoProbe } from "./fixtures/repo-probe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const acceptScript = join(here, "..", "acceptance", "accept.mjs");
const readSchema = (name) => JSON.parse(readFileSync(join(here, "..", "schemas", `${name}.schema.json`), "utf8"));

// ------------------------------------------------------ the judge and its source

test("the pattern is ajv-formats' own `email` (full mode), which every validator here loads", () => {
  assert.equal(STORABLE_EMAIL_SOURCE, fullFormats.email.source);
  // And the fields the judge stands in for are that format.
  assert.equal(readSchema("acceptance").properties.claimed_email.format, "email");
  assert.equal(readSchema("roster").properties.students.items.properties.email.format, "email");
});

test("emailStorable agrees with the library on every address, by asking the library", () => {
  const ajv = addFormats(new Ajv());
  const check = ajv.compile({ type: "string", format: "email" });
  const corpus = [
    "kenan.sönmez@student.pxl.be", "Kenan.Sonmez@student.pxl.be", "kenan.sonmez@student.pxl.be",
    "éloïse.dupont@student.pxl.be", "jan.de.smet@student.pxl.be", "a+b@student.pxl.be",
    "o'brien@student.pxl.be", "user@sübdomain.pxl.be", "x@pxl", "plain", "", "  alice.peeters@student.pxl.be  ",
    "alice..peeters@student.pxl.be", ".alice@student.pxl.be", "alice@-pxl.be", "ALICE@STUDENT.PXL.BE",
  ];
  for (const raw of corpus) {
    const lowered = raw.trim().toLowerCase();
    // normalizeEmail's own refusals (no dot in the domain, empty) are refusals here too.
    const expected = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowered) && check(lowered);
    assert.equal(emailStorable(raw), expected, raw);
  }
  assert.equal(emailStorable("kenan.sönmez@student.pxl.be"), false);
  assert.equal(emailStorable("Kenan.Sonmez@student.pxl.be"), true);
});

test("the sentence names the address when it has one, and says what to do", () => {
  assert.equal(
    unstorableAddressMessage("kenan.sönmez@student.pxl.be"),
    "kenan.sönmez@student.pxl.be has a letter an email address cannot have here, such as ö or é. Type it the way your mailbox spells it, with plain letters only.",
  );
  assert.match(unstorableAddressMessage(), /^That address has a letter/);
});

test("a binding holding such an address meets no rules, so it is asked again", () => {
  const rules = { domains: ["student.pxl.be"], format: null };
  assert.equal(bindingMeetsRules({ email: "kenan.sönmez@student.pxl.be" }, rules), false);
  assert.equal(bindingMeetsRules({ email: "kenan.sonmez@student.pxl.be" }, rules), true);
});

test("a roster CSV row with one is refused by its line, not by a schema error naming no line", () => {
  const headers = ["student_number", "full_name", "email"];
  assert.throws(
    () => rowsToRoster([{ student_number: "123", full_name: "Kenan", email: "kenan.sönmez@student.pxl.be" }], headers),
    /^Error: line 2 \(email\): kenan\.sönmez@student\.pxl\.be has a letter an email address cannot have here/,
  );
  assert.equal(rowsToRoster([{ student_number: "123", full_name: "Kenan", email: "Kenan.Sonmez@student.pxl.be" }], headers).students.length, 1);
});

// --------------------------------------------------------------- the hub, run

const probe = await startRepoProbe();
const ID = "labo-pxl-twist";
const LOGIN = "KenanSonmezPXL";
const GITHUB_ID = 252525;
const BAD = "kenan.sönmez@student.pxl.be";
const GOOD = "kenan.sonmez@student.pxl.be";

const assignment = (over) => Object.entries({
  schema_version: 1, id: ID, title: "Labo PXL Twist", organization: "TestOrg", state: "published",
  assignment_type: "individual", roster_mode: "open", max_acceptances: 50,
  opens_at: "2026-01-01T00:00:00Z", deadline_at: "2099-01-01T00:00:00Z",
  template: { owner: "TestOrg", repository: "tpl" }, repository_name_pattern: `${ID}-{github_login}`,
  claim_domains: ["student.pxl.be"], ...over,
}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n") + "\n";

function makeDir({ over = {}, binding = null, roster = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pxl-storable-"));
  mkdirSync(join(dir, "assignments"), { recursive: true });
  writeFileSync(join(dir, "assignments", `${ID}.yml`), assignment(over));
  if (roster) {
    mkdirSync(join(dir, "students"), { recursive: true });
    writeFileSync(join(dir, "students", "roster.yml"), JSON.stringify(roster));
  }
  if (binding) {
    mkdirSync(join(dir, "students", "claims"), { recursive: true });
    writeFileSync(join(dir, "students", "claims", `${GITHUB_ID}.json`), JSON.stringify(binding, null, 2));
  }
  return dir;
}

function run(dir, env = {}) {
  const outFile = join(dir, "out.env");
  writeFileSync(outFile, "");
  const res = spawnSync("node", [acceptScript], {
    encoding: "utf8",
    env: {
      ...process.env, ...probe.env, ASSIGNMENT_ID: ID, GITHUB_LOGIN: LOGIN, GITHUB_ID: String(GITHUB_ID), ORG: "TestOrg",
      DATA_DIR: dir, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), ...env,
    },
  });
  const outputs = Object.fromEntries(readFileSync(outFile, "utf8").split("\n").filter(Boolean).map((l) => {
    const [k, ...v] = l.split("=");
    return [k, v.join("=")];
  }));
  return { status: res.status, stdout: res.stdout ?? "", outputs };
}

const claimFile = (dir) => join(dir, "students", "claims", `${GITHUB_ID}.json`);
const acceptanceFile = (dir) => join(dir, "acceptances", ID, `${LOGIN}.json`);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const keys = await generateClaimKeypair();
const seal = (email) => encryptClaim({ publicKey: keys.publicKey, email, githubId: GITHUB_ID, assignmentId: ID });
const SEALED = { bad: await seal(BAD), good: await seal("Kenan.Sonmez@student.pxl.be") };
const withKey = (extra = {}) => ({ CLAIM_PRIVATE_KEY: keys.privateKey, ...extra });
const badBinding = () => buildClaimRecord({
  githubLogin: LOGIN, githubId: GITHUB_ID, email: BAD, claimVerified: false, studentNumber: null,
  assignmentId: ID, now: "2026-12-10T07:42:09.000Z", domainAllowed: true, through: "open",
});

/** The record accept.mjs wrote, validated by the schema that refused it in production. */
function storedRecord(dir) {
  const rec = readJson(acceptanceFile(dir));
  const { valid, errors } = validateAgainst("acceptance", structuredClone(rec));
  assert.ok(valid, JSON.stringify(errors));
  return rec;
}

test("REQUIRED: the address is refused before anything is created, uncounted", () => {
  const dir = makeDir({ over: { require_claim: true } });
  const res = run(dir, withKey({ CLAIM_PAYLOAD: SEALED.bad }));
  assert.equal(res.status, 0, res.stdout);
  assert.equal(res.outputs.outcome, "rejected:claim-format");
  assert.equal(res.outputs.reject_reason, unstorableAddressMessage(BAD));
  assert.equal(res.outputs.target_repo, undefined, "nothing to provision");
  assert.ok(!existsSync(claimFile(dir)), "no binding written");
  assert.ok(!existsSync(acceptanceFile(dir)), "no acceptance written");
  assert.ok(!existsSync(join(dir, "students", "claim-attempts")), "not counted: the rule is public");
});

test("NOT REQUIRED: the acceptance goes ahead without the address, and its record stores", () => {
  const dir = makeDir();
  const res = run(dir, withKey({ CLAIM_PAYLOAD: SEALED.bad }));
  assert.equal(res.outputs.outcome, "accepted", res.stdout);
  assert.ok(!existsSync(claimFile(dir)), "no binding written");
  assert.equal(storedRecord(dir).claimed_email, undefined);
});

test("THE CASE: the student's Retry, under an address that is required, is refused and says what to do; nothing is written", () => {
  const dir = makeDir({ over: { require_claim: true }, binding: badBinding() });
  const before = readFileSync(claimFile(dir), "utf8");
  const res = run(dir, withKey());
  assert.equal(res.outputs.outcome, "rejected:no-claim", res.stdout);
  assert.equal(res.outputs.reject_reason, `${unstorableAddressMessage(BAD)} Open the link again and confirm it that way.`);
  assert.equal(readFileSync(claimFile(dir), "utf8"), before);
  assert.ok(!existsSync(acceptanceFile(dir)));
});

test("…and under an address that is optional, it goes through without one, so the nightly Retry recovers the student", () => {
  const dir = makeDir({ binding: badBinding() });
  const res = run(dir, withKey());
  assert.equal(res.outputs.outcome, "accepted", res.stdout);
  assert.equal(storedRecord(dir).claimed_email, undefined);
});

test("THE REMEDY: the student confirms the plain spelling, which replaces the binding, and the Retry then records it", () => {
  const dir = makeDir({ over: { require_claim: true }, binding: badBinding() });
  const confirmed = run(dir, withKey({ KIND: "confirm", CLAIM_PAYLOAD: SEALED.good }));
  assert.equal(confirmed.outputs.outcome, "confirmed", confirmed.stdout);
  const binding = readJson(claimFile(dir));
  assert.equal(binding.email, GOOD);
  assert.equal(binding.replaces.email, BAD, "what it replaced is kept, as written");

  const retried = run(dir, withKey());
  assert.equal(retried.outputs.outcome, "accepted", retried.stdout);
  assert.equal(storedRecord(dir).claimed_email, GOOD);
});

test("a confirmation of such an address is refused too: it is the whole outcome", () => {
  const dir = makeDir();
  const res = run(dir, withKey({ KIND: "confirm", CLAIM_PAYLOAD: SEALED.bad }));
  assert.equal(res.outputs.outcome, "rejected:claim-format", res.stdout);
  assert.ok(!existsSync(claimFile(dir)));
});

test("ROSTER MODE claim: refused at the gate, before the roster is asked, and uncounted", () => {
  const roster = { schema_version: 2, students: [{ student_number: "123", full_name: "Kenan", email: GOOD }] };
  const dir = makeDir({ over: { roster_mode: "claim" }, roster });
  const res = run(dir, withKey({ CLAIM_PAYLOAD: SEALED.bad }));
  assert.equal(res.outputs.outcome, "rejected:claim-format", res.stdout);
  assert.ok(!existsSync(join(dir, "students", "claim-attempts")), "not counted");
  // The plain spelling is the roster's, and gets in.
  const ok = run(dir, withKey({ CLAIM_PAYLOAD: SEALED.good }));
  assert.equal(ok.outputs.outcome, "accepted", ok.stdout);
  assert.equal(storedRecord(dir).claimed_email, GOOD);
});
