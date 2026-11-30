// frontend/src/lib/dispatch-failure.js - which of two causes a refused
// workflow start was, said with the account's name.
//
// 2026-11-30, cloud-for-ai-2627: a lecturer's Publish was refused with
// `Resource not accessible by integration` and the toast blamed the App's
// permissions, which were in order. The account signed in to PXL Classroom had
// no write on the hub. GitHub uses the same words for both causes, so the
// message has to ask the account.
//
// Run, not grepped: the decision is a function and these call it.

import { test } from "node:test";
import assert from "node:assert/strict";

import { dispatchRefused, explainDispatchFailure, readDispatchAccount } from "../frontend/src/lib/dispatch-failure.js";
import { readHubWritable, readRepoPush } from "../frontend/src/lib/control-repo-access.js";

const OWNER = "PXL-Digital-Application-Samples";
const REPO = "pxl-classroom";
const HUB = `${OWNER}/${REPO}`;
const INTEGRATION = { ok: false, status: 403, data: { message: "Resource not accessible by integration" } };

function stub({ login = "sander-other", push = false, noPermissions = false, userStatus = 200, repoStatus = 200, throws = [] } = {}) {
  const asked = [];
  const request = async (method, path) => {
    asked.push(`${method} ${path}`);
    if (throws.includes(path)) throw new Error("network");
    if (path === "/user") return userStatus === 200 ? { ok: true, status: 200, data: { login } } : { ok: false, status: userStatus, data: {} };
    if (path === `/repos/${HUB}`) {
      if (repoStatus !== 200) return { ok: false, status: repoStatus, data: {} };
      return { ok: true, status: 200, data: { full_name: HUB, ...(noPermissions ? {} :{ permissions: { pull: true, push } }) } };
    }
    throw new Error(`unexpected ${path}`);
  };
  return { request, asked };
}

test("an account without write on the hub is named, and the App is not blamed", async () => {
  const { request } = stub({ push: false });
  const account = await readDispatchAccount(request, OWNER, REPO);
  assert.deepEqual(account, { login: "sander-other", canWrite: false, repo: HUB });
  const text = explainDispatchFailure({ ...INTEGRATION, account }, "Publish failed");
  assert.match(text, /^Publish failed: the GitHub account you are signed in with, sander-other, cannot start workflows in PXL-Digital-Application-Samples\/pxl-classroom, because it has no write access there\./);
  assert.match(text, /Sign out and sign in with the account that has it, or ask a hub admin to give sander-other write access\.$/);
  assert.doesNotMatch(text, /actions:write/);
});

test("an account that may write leaves the App as the cause, and says so", async () => {
  const { request } = stub({ login: "SanderDePuydt", push: true });
  const account = await readDispatchAccount(request, OWNER, REPO);
  const text = explainDispatchFailure({ ...INTEGRATION, account }, "Publish failed");
  assert.match(text, /^Publish failed: SanderDePuydt may write to PXL-Digital-Application-Samples\/pxl-classroom, so it is the GitHub App that was refused: its installation there does not have actions:write\./);
});

test("an answer that could not be read names both causes, never one of them", async () => {
  for (const s of [stub({ repoStatus: 500 }), stub({ throws: [`/repos/${HUB}`] }), stub({ noPermissions: true })]) {
    const account = await readDispatchAccount(s.request, OWNER, REPO);
    assert.equal(account.canWrite, null);
    const text = explainDispatchFailure({ ...INTEGRATION, account }, "Publish failed");
    assert.match(text, /Either the GitHub account you are signed in with, sander-other, has no write access there, or the GitHub App is missing actions:write\./);
  }
  // Without a login either, the sentence still reads.
  const account = await readDispatchAccount(stub({ userStatus: 500, repoStatus: 500 }).request, OWNER, REPO);
  assert.deepEqual(account, { login: null, canWrite: null, repo: HUB });
  assert.match(explainDispatchFailure({ ...INTEGRATION, account }, "Retry failed"), /^Retry failed: GitHub refused to start the workflow in PXL-Digital-Application-Samples\/pxl-classroom\. Either the GitHub account you are signed in with has no write access there,/);
  // And with nothing attached at all (an older caller).
  assert.match(explainDispatchFailure(INTEGRATION, "Trigger failed"), /in the hub repository\. Either the GitHub account you are signed in with has no write/);
});

test("a 404 from an account without write is the account too; from one with write it is the workflow", async () => {
  const notFound = { ok: false, status: 404, data: { message: "Not Found" } };
  const no = await readDispatchAccount(stub({ push: false }).request, OWNER, REPO);
  assert.match(explainDispatchFailure({ ...notFound, account: no }, "Trigger failed"), /sander-other, cannot start workflows/);
  const yes = await readDispatchAccount(stub({ push: true }).request, OWNER, REPO);
  assert.match(explainDispatchFailure({ ...notFound, account: yes }, "Trigger failed"), /^Trigger failed: workflow not found\./);
});

test("only a 403 or 404 asks, and any other failure keeps GitHub's words", () => {
  assert.equal(dispatchRefused({ ok: true, status: 204 }), false);
  assert.equal(dispatchRefused({ ok: false, status: 422 }), false);
  assert.equal(dispatchRefused({ ok: false, status: 500 }), false);
  assert.equal(dispatchRefused({ ok: false, status: 403 }), true);
  assert.equal(dispatchRefused({ ok: false, status: 404 }), true);
  assert.equal(
    explainDispatchFailure({ ok: false, status: 422, data: { message: "Unexpected inputs provided" } }, "Publish failed"),
    "Publish failed: Unexpected inputs provided",
  );
});

test("readHubWritable stays a positive signal over the tri-state read", async () => {
  assert.equal(await readRepoPush(stub({ push: true }).request, OWNER, REPO), true);
  assert.equal(await readRepoPush(stub({ push: false }).request, OWNER, REPO), false);
  assert.equal(await readRepoPush(stub({ repoStatus: 404 }).request, OWNER, REPO), null);
  assert.equal(await readHubWritable(stub({ push: true }).request, OWNER, REPO), true);
  assert.equal(await readHubWritable(stub({ push: false }).request, OWNER, REPO), false);
  assert.equal(await readHubWritable(stub({ repoStatus: 404 }).request, OWNER, REPO), false);
  assert.equal(await readHubWritable(stub({ throws: [`/repos/${HUB}`] }).request, OWNER, REPO), false);
});
