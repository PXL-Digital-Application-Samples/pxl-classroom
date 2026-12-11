// ONE-OFF, deleted in the commit after its run. Sets one student's confirmed
// address, as the lecturer's address cell in Progress would
// (AssignmentDetailView.vue `saveInlineClaim`), for a course whose control
// repository the hub administrator cannot reach with their own account.
//
// pxl-grpro-wpl1-2627, labo-pxl-twist: KenanSonmezPXL confirmed
// `kenan.sönmez@student.pxl.be`, which no record can store (lib/normalize-email.mjs
// `emailStorable`). His mailbox, checked by the administrator, is
// Kenan.Sonmez@student.pxl.be. Every value is fixed here and nothing is read
// from an input, so this can write this one file and no other.
//
// Writes only while the binding still holds the address it replaces: if he has
// confirmed anything since, that is his answer and this changes nothing.

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildClaimRecord, claimPath, domainAllowed, emailStorable, normalizeEmail, resolveClaimDomains } from "../lib/claim.mjs";
import { CLAIM_DOMAINS } from "../lib/deployment.mjs";
import { loadYaml } from "../lib/yaml.mjs";
import { validateAgainst } from "../lib/validate.mjs";

const GITHUB_ID = 333388212;
const LOGIN = "KenanSonmezPXL";
const ASSIGNMENT_ID = "labo-pxl-twist";
const REPLACES = "kenan.sönmez@student.pxl.be";
const EMAIL = "kenan.sonmez@student.pxl.be";

const dataDir = process.env.DATA_DIR || "control";
const file = join(dataDir, claimPath(GITHUB_ID));

if (!emailStorable(EMAIL)) throw new Error("the address to write is not storable");
if (!existsSync(file)) {
  console.log(`[skip] no binding for ${LOGIN} at ${file} - nothing to replace`);
  process.exit(0);
}
const previous = JSON.parse(await readFile(file, "utf8"));
if (previous.github_id !== GITHUB_ID) throw new Error(`the binding at ${file} names another account`);
if (normalizeEmail(previous.email) === EMAIL) {
  console.log(`[skip] ${LOGIN} is already bound to ${EMAIL}`);
  process.exit(0);
}
if (normalizeEmail(previous.email) !== normalizeEmail(REPLACES)) {
  console.log(`[skip] ${LOGIN}'s binding has changed since (not the address this replaces) - left as it is`);
  process.exit(0);
}

const assignment = await loadYaml(join(dataDir, "assignments", `${ASSIGNMENT_ID}.yml`));
const record = buildClaimRecord({
  githubLogin: LOGIN,
  githubId: GITHUB_ID,
  email: EMAIL,
  claimVerified: true,
  studentNumber: previous.student_number ?? null,
  assignmentId: ASSIGNMENT_ID,
  now: new Date().toISOString(),
  domainAllowed: domainAllowed(EMAIL, resolveClaimDomains(assignment, CLAIM_DOMAINS)),
  previous,
  replaces: previous.email && previous.claimed_at ? { email: previous.email, claimed_at: previous.claimed_at } : null,
  through: "claim",
});
const { valid, errors } = validateAgainst("claim", structuredClone(record));
if (!valid) throw new Error(`the record does not validate: ${JSON.stringify(errors)}`);
await writeFile(file, JSON.stringify(record, null, 2) + "\n");
console.log(`[ok] ${LOGIN} bound to ${EMAIL} (replaces ${REPLACES})`);
