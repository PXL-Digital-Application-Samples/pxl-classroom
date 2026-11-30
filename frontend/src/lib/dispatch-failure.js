// Why GitHub refused to start a workflow, said in terms the person can act on.
//
// The SPA starts every hub workflow (publish, setup, retry, lockdown, the
// student page rebuild) with the signed-in person's GitHub App user token. That
// token reaches only what the account can reach AND what the App may do, so
// GitHub's one refusal, `Resource not accessible by integration`, has two
// opposite causes: the App lacks `actions: write`, or the ACCOUNT has no write
// on the hub. The toast used to name only the App. On 2026-11-30 a lecturer
// signed in with a second GitHub account was told the App needed a permission
// it already had, and an administrator had nothing to change (LESSONS.md).
//
// So a refused dispatch asks GitHub two more questions - who is signed in, and
// may that account write to the repository it dispatched to - and the message
// says whichever is true. An answer that could not be read names both causes:
// unreadable is not evidence.
//
// Takes `request` rather than importing api.js, so a Node test can run it.

import { readRepoPush } from './control-repo-access.js'

/**
 * Read who is signed in and whether that account may write to `owner/repo`.
 * Called on a refused dispatch only, so an ordinary click costs nothing.
 *
 * @param {(method: string, path: string) => Promise<{ ok: boolean, status: number, data: any }>} request
 * @returns {Promise<{ login: string|null, canWrite: boolean|null, repo: string }>}
 */
export async function readDispatchAccount(request, owner, repo) {
  const [login, canWrite] = await Promise.all([
    request('GET', '/user')
      .then((res) => (res?.ok && typeof res.data?.login === 'string' && res.data.login ? res.data.login : null))
      .catch(() => null),
    readRepoPush(request, owner, repo),
  ])
  return { login, canWrite, repo: `${owner}/${repo}` }
}

/** Whether a dispatch response is worth asking about the account. */
export function dispatchRefused(res) {
  return Boolean(res && !res.ok && (res.status === 403 || res.status === 404))
}

/**
 * The toast text for a failed dispatch. `res.account` is what
 * `readDispatchAccount` found, when the transport attached it.
 */
export function explainDispatchFailure(res, fallback) {
  const msg = res?.data?.message
  const account = res?.account || null
  const repo = account?.repo || 'the hub repository'
  const login = account?.login || null
  const who = login ? `the GitHub account you are signed in with, ${login},` : 'the GitHub account you are signed in with'

  if (dispatchRefused(res) && account?.canWrite === false) {
    return `${fallback}: ${who} cannot start workflows in ${repo}, because it has no write access there. Sign out and sign in with the account that has it, or ask a hub admin to give ${login || 'this account'} write access.`
  }
  if (msg === 'Resource not accessible by integration') {
    if (account?.canWrite === true) {
      return `${fallback}: ${login || 'your account'} may write to ${repo}, so it is the GitHub App that was refused: its installation there does not have actions:write. A hub admin needs to add that permission to the App and have each participating org approve it.`
    }
    return `${fallback}: GitHub refused to start the workflow in ${repo}. Either ${who} has no write access there, or the GitHub App is missing actions:write. Check which account is shown at the top right first.`
  }
  if (res?.status === 404) {
    return `${fallback}: workflow not found. Check that the workflow file exists on the default branch of the hub repo, and that you can see the repo.`
  }
  if (res?.status === 403) {
    return `${fallback} (403): ${msg || 'forbidden'}. Most often: the account you are signed in with has no write access to ${repo}, or the App needs actions:write.`
  }
  return `${fallback}: ${msg || `HTTP ${res?.status}`}`
}
