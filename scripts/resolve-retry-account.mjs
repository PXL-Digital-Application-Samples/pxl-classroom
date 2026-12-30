#!/usr/bin/env node
// Which account a lecturer's Retry is for.
//
// The row they pressed it on names a login, and a login can have changed hands:
// asked by name, a student who renamed got a red "no GitHub account named", and
// one whose old name somebody else has since registered had that person's id
// taken for theirs, their record replaced and the stranger invited. What this
// repository has on record says which account the row is, so that account's
// login today is who the retry is for. Only a login nothing here has on record is
// looked up by name.
//
// Env: DATA_DIR, ASSIGNMENT_ID, GITHUB_LOGIN, GITHUB_TOKEN, GITHUB_OUTPUT
// Outputs: id, login

import { appendFileSync } from "node:fs";
import { gh } from "../lib/gh.mjs";
import { accountIdOnRecord, currentLogin } from "../lib/login-rename.mjs";

const dataDir = process.env.DATA_DIR || "control";
const assignmentId = process.env.ASSIGNMENT_ID || "";
const login = process.env.GITHUB_LOGIN || "";

function give(id, name) {
  if (name !== login) console.log(`[ok] this account goes by @${name} now, not @${login}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `id=${id}\nlogin=${name}\n`);
  process.exit(0);
}

function stop(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

// This assignment's own record first, then the organization's
// (lib/login-rename.mjs, which the nightly asks too).
const id = accountIdOnRecord(dataDir, assignmentId, login);
if (id !== null) {
  const now = await currentLogin(gh, id);
  if (now) give(id, now);
  stop(`The account ${login} accepted under (id ${id}) could not be read: it may have been deleted. Nothing was changed.`);
}

const res = await gh("GET", `/users/${encodeURIComponent(login)}`);
if (!res.ok) stop(`No GitHub account named ${login}, or it could not be looked up (HTTP ${res.status}). Check the spelling.`);
if (!Number.isInteger(res.data?.id)) stop(`GitHub returned no numeric account id for ${login}.`);
give(res.data.id, typeof res.data.login === "string" ? res.data.login : login);
