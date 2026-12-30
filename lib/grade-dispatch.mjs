// "Grade this commit now": a lecturer starts the student repository's grading
// workflow for a commit they choose, with the tests on the student's main
// branch (2026-09-26).
//
// WHY A DISPATCH, AND WHAT IT CAN AND CANNOT DO. GitHub's re-run replays the
// original push (lib/grading-rerun.mjs): the tests as they were, only for a
// commit that was the head of its push, only within 30 days, and a hand-in gate
// skips again. A `workflow_dispatch` entry in the grading workflow has none of
// those limits - it runs the workflow file on the dispatched branch (the
// student's `main`) and checks out the commit named in `grade_sha`. So:
//
//   * tests written IN the workflow are the current ones (what the last starter
//     sync delivered to main); test FILES kept in the repository are the ones
//     at the chosen commit, because that is what is checked out. Said on the
//     button.
//   * the run belongs to main's tip, not to the chosen commit - GitHub attaches
//     a dispatched run to the ref it ran on - so "read the result at commit X"
//     does not find it. The chosen-commit decision therefore records the RUN
//     (`run_id` on the `submission_sha` override) and every grader reads that
//     run's result (`readRunScore`), never a result planted on the old commit.
//   * the run-name carries the commit, and a run whose title does not name the
//     chosen commit is not accepted as having graded it.
//
// The entry exists only in workflows PXL Classroom generates
// (lib/starter-workflow.mjs, provisioning's buildAutogradingWorkflow) and in
// the templates this repository ships; existing repositories get it through
// Sync Starter Code. A template's own workflow needs the same three lines.
//
// ISOMORPHIC: `request(method, path, body)` resolves `{ ok, status, data }`.

import { parse as parseYaml } from "yaml";
import { parseCheckRunScore, unscoredRun } from "./check-run-score.mjs";
import { fetchCheckRunAnnotations } from "./check-run-annotations.mjs";
import { countedGradingRun, getAllCheckRuns, rerunOnlyReason } from "./grading-attempt.mjs";

/** The input's name - spelled once; the workflows, the page and the tests read it here. */
export const GRADE_DISPATCH_INPUT = "grade_sha";

/** The `workflow_dispatch` trigger to merge into a grading workflow's `on:`. */
export function gradeDispatchTrigger() {
  return {
    workflow_dispatch: {
      inputs: {
        [GRADE_DISPATCH_INPUT]: {
          description: "Commit to grade (started by a lecturer from PXL Classroom)",
          required: true,
          type: "string",
        },
      },
    },
  };
}

/**
 * The run's title. A dispatch names the commit it grades, which is what
 * `readRunScore` checks before trusting the run; a push keeps GitHub's own
 * title (the commit message).
 */
export const GRADE_RUN_NAME =
  `\${{ github.event_name == 'workflow_dispatch' && format('Grade {0} (PXL Classroom)', inputs.${GRADE_DISPATCH_INPUT}) || github.event.head_commit.message }}`;

/** The checkout that grades the chosen commit on a dispatch, and the pushed one otherwise. */
export function gradeCheckoutStep() {
  return {
    name: "Checkout code",
    uses: "actions/checkout@v7",
    // `with:`, never a script: the value is an input a person typed.
    with: { ref: `\${{ inputs.${GRADE_DISPATCH_INPUT} || github.sha }}` },
  };
}

/** A hand-in gate that still lets a lecturer's dispatch through. */
export function gateAllowingDispatch(gateExpr) {
  return `github.event_name == 'workflow_dispatch' || ${gateExpr}`;
}

/**
 * Does this workflow file carry the WHOLE entry? A text check, the same kind
 * `isGradingWorkflow` is - but of all three parts, because a half-done one
 * burns a run: without the checkout it grades the tip, without the title
 * `readRunScore` refuses the run it produced.
 */
export function hasGradeDispatch(text) {
  // PARSED, not grepped: a serialiser or an editor folds a long `run-name`
  // across lines - valid YAML the text check did not recognise, measured on
  // the live probe (tests/live/grade-dispatch.mjs).
  let doc;
  try {
    doc = parseYaml(String(text ?? ""));
  } catch {
    return false;
  }
  const squash = (v) => String(v ?? "").replace(/\s+/g, " ");
  const inputs = doc?.on?.workflow_dispatch?.inputs;
  // Declared, whatever its body - `grade_sha:` alone is a declaration.
  const declared = inputs != null && typeof inputs === "object" && Object.hasOwn(inputs, GRADE_DISPATCH_INPUT);
  const titled = new RegExp(`format\\('Grade \\{0\\} \\(PXL Classroom\\)',\\s*inputs\\.${GRADE_DISPATCH_INPUT}\\)`)
    .test(squash(doc?.["run-name"]));
  // ONE JOB that both checks out the chosen commit and lets a dispatch run:
  // a checkout in another job grades the tip in this one, and a hand-in gate
  // without the dispatch clause skips the run it was started for (review
  // 2026-09-26 - a lecturer adding "the three lines" by hand gets both wrong).
  const refUsesInput = new RegExp(`inputs\\.${GRADE_DISPATCH_INPUT}\\b`);
  // The GRADING jobs: those running a GitHub Classroom grader or reporter,
  // or every job when none does (a workflow that grades its own way).
  const jobs = Object.values(doc?.jobs || {});
  const classroom = jobs.filter((job) => (job?.steps || []).some((s) => /classroom-resources\/autograding-/.test(String(s?.uses ?? ""))));
  const grades = (classroom.length ? classroom : jobs).some((job) => {
    const checksOut = (job?.steps || []).some((s) => /actions\/checkout@/.test(String(s?.uses ?? "")) && refUsesInput.test(squash(s?.with?.ref)));
    const gate = job?.if;
    const letsDispatchThrough = gate === undefined || gate === null || gate === true || /workflow_dispatch/.test(String(gate));
    return checksOut && letsDispatchThrough;
  });
  return declared && titled && grades;
}

/**
 * The check-run names a workflow's jobs produce: a job's `name:`, else its id -
 * what GitHub names the check run of that job. Unparseable is none.
 */
export function workflowCheckRunNames(text) {
  let doc;
  try {
    doc = parseYaml(String(text ?? ""));
  } catch {
    return [];
  }
  const jobs = doc?.jobs;
  if (!jobs || typeof jobs !== "object") return [];
  return Object.entries(jobs).map(([id, job]) => String(job?.name ?? id));
}

/**
 * What to do when a repository's grading workflow has no dispatch entry.
 * Sync Starter Code sends the TEMPLATE's workflow, so it helps only once the
 * template carries the entry - saying "sync" alone sent a lecturer whose
 * template has its own workflow round a loop that changes nothing (third
 * review, 2026-09-26). Spelled once: the dispatch and the dialog both say it.
 */
export const GRADE_ENTRY_MISSING =
  // Plain text: the dialog shows it as it is, so no Markdown.
  "this repository's grading workflow cannot start a grading run for a chosen commit yet. Its template's grading workflow needs a " +
  `workflow_dispatch input named ${GRADE_DISPATCH_INPUT}, a run name that includes it, and a checkout of that commit; ` +
  "once the template has them, Sync Starter Code sends the workflow to this repository";

/**
 * GRADE_ENTRY_MISSING for an assignment Sync Starter Code refuses
 * (`syncRefusal`, a full-history copy): naming the sync there pointed at a
 * fix that can never run (review 2026-10-14, GR7). The repository's own
 * grading workflow is what needs the entry.
 */
export const GRADE_ENTRY_MISSING_NO_SYNC =
  "this repository's grading workflow cannot start a grading run for a chosen commit. It needs a " +
  `workflow_dispatch input named ${GRADE_DISPATCH_INPUT}, a run name that includes it, and a checkout of that commit, ` +
  "and starter sync does not run on this assignment, so the workflow has to be changed in this repository itself";

/** The sentence for a missing dispatch entry, for an assignment that can or cannot sync. */
export const gradeEntryMissing = ({ canSync = true } = {}) => (canSync ? GRADE_ENTRY_MISSING : GRADE_ENTRY_MISSING_NO_SYNC);

/** The run title a dispatch for `sha` produces - what `readRunScore` checks. */
export const gradeRunTitle = (sha) => `Grade ${sha} (PXL Classroom)`;

/**
 * Find the repository's grading workflow and whether it can grade a chosen
 * commit. Never throws.
 *
 * @returns {Promise<{ ok: boolean, workflowId?: number, path?: string, available?: boolean, reason?: string }>}
 */
export async function findGradingWorkflow(request, { repo, branch = "main" }) {
  const list = await request("GET", `/repos/${repo}/actions/workflows?per_page=100`);
  if (!list?.ok) return { ok: false, reason: `could not list this repository's workflows (HTTP ${list?.status ?? 0})` };
  const workflows = (list.data?.workflows || []).filter((w) => w?.state === "active");
  // One carrying the entry wins; then one with GitHub Classroom's reporter;
  // then anything that merely mentions grading. A lint workflow that says
  // "grading" in a comment must not stand in for the real one and report
  // "sync the updated workflow" when the grading workflow is fine.
  let best = null;
  for (const w of workflows) {
    const file = await request("GET", `/repos/${repo}/contents/${w.path}?ref=${encodeURIComponent(branch)}`);
    if (!file?.ok || !file.data?.content) continue;
    const text = decodeBase64(file.data.content);
    const rank = hasGradeDispatch(text) ? 3
      : /classroom-resources\/autograding-grading-reporter/.test(text) ? 2
        : /autograd|grading/i.test(text) ? 1 : 0;
    if (rank > (best?.rank ?? 0)) best = { rank, workflowId: w.id, path: w.path };
    if (rank === 3) break;
  }
  if (best) return { ok: true, workflowId: best.workflowId, path: best.path, available: best.rank === 3 };
  return { ok: true, available: false, reason: "no grading workflow was found in this repository" };
}

/** A Contents API `content` field, as text. Exported for lib/submission-marker.mjs. */
export const decodeBase64 = (b64) => {
  const clean = String(b64).replace(/\s/g, "");
  if (typeof Buffer !== "undefined") return Buffer.from(clean, "base64").toString("utf8");
  return new TextDecoder().decode(Uint8Array.from(atob(clean), (c) => c.charCodeAt(0)));
};

/**
 * Start grading `sha` now. Resolves the run id GitHub names, or a reason.
 *
 * @returns {Promise<{ ok: boolean, runId?: number, status?: number, reason?: string }>}
 */
export async function dispatchGrading(request, { repo, workflowId, sha, branch = "main" }) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) return { ok: false, reason: "not a full commit id" };
  const res = await request("POST", `/repos/${repo}/actions/workflows/${workflowId}/dispatches`, {
    ref: branch,
    inputs: { [GRADE_DISPATCH_INPUT]: sha },
    return_run_details: true,
  });
  if (res?.ok && Number.isInteger(res.data?.workflow_run_id)) return { ok: true, runId: res.data.workflow_run_id };
  if (res?.ok) return { ok: false, status: res.status, reason: "GitHub started the run but did not say which one, so its result could not be tied to this commit" };
  const msg = res?.data?.message || "";
  if (res?.status === 422 && /workflow_dispatch|Unexpected inputs/i.test(msg)) {
    return { ok: false, status: 422, reason: GRADE_ENTRY_MISSING };
  }
  return {
    ok: false,
    status: res?.status ?? 0,
    reason: res?.status === 403
      ? "GitHub refused to start the run (HTTP 403): the PXL Classroom app needs permission to run Actions in this organization, and you need admin access to this repository"
      : `GitHub refused to start the run (HTTP ${res?.status ?? 0}${msg ? `: ${msg}` : ""})`,
  };
}

/**
 * A commit's check runs WITHOUT those of dispatched runs - what "the result at
 * this commit" means to everything that grades by the rules.
 *
 * Measured 2026-09-26 (tests/live/grade-dispatch.mjs): a run dispatched to
 * grade an OLD commit belongs to the branch tip, so its check run is listed on
 * the tip's commit - newest first - and the tip, graded 0/10 by its push, read
 * 10/10: the old commit's result. The same holds for a student who dispatches
 * the workflow themselves. A dispatched run's score is read only through a
 * decision that names it (`readRunScore`).
 *
 * Asked whenever there is a check run with a suite - a tip whose ONLY suite is
 * a dispatched run (`[skip ci]`, the push run deleted) would otherwise read the
 * old commit's score. `onlyWhenAmbiguous` (the page's cheap Refresh column,
 * display only) asks only when the check runs span two or more suites.
 *
 * A 403 keeps every check run. Without Actions (read) the App's token cannot
 * list runs - and a lecturer's page token, capped by the App, cannot have
 * dispatched one either, so what remains is a run the student started
 * themselves, which is no more than editing their own workflow (the trust this
 * reader always had). Failing closed there stopped every assignment in an
 * installation without Actions from grading. Any other failure is a failed
 * read, never "no dispatches".
 *
 * @returns {Promise<{ ok: boolean, checkRuns?: object[], status?: number }>}
 */
export async function withoutDispatchedRuns(request, { repoFullName, sha, checkRuns, onlyWhenAmbiguous = false }) {
  const runs = Array.isArray(checkRuns) ? checkRuns : [];
  const suites = new Set(runs.map((c) => c?.check_suite?.id).filter((id) => id != null));
  if (suites.size === 0 || (onlyWhenAmbiguous && suites.size < 2)) return { ok: true, checkRuns: runs };
  const res = await request("GET", `/repos/${repoFullName}/actions/runs?head_sha=${sha}&event=workflow_dispatch&per_page=100`);
  // A PERMISSION 403 only. GitHub answers a rate limit (primary or secondary)
  // with 403 too, and reading that as "no Actions permission" kept the
  // dispatched run - whose check suite is newest - so the old commit's score
  // was written for the tip (review 2026-09-26). A rate limit is a failed read.
  if (res?.status === 403 && !isRateLimited(res)) return { ok: true, checkRuns: runs };
  if (!res?.ok) return { ok: false, status: res?.status ?? 0 };
  const dispatched = new Set((res.data?.workflow_runs || []).map((w) => w.check_suite_id));
  return { ok: true, checkRuns: runs.filter((c) => !dispatched.has(c?.check_suite?.id)) };
}

/**
 * The grading check run that counts at one commit, for a surface that SHOWS it
 * rather than scores it (the Refresh's CI column, the score breakdown): every
 * attempt read, dispatched runs left out, a student's re-run not counted - the
 * steps `readScoreAtCommit` (lib/grade-cohort.mjs) takes, so the run shown is
 * the run scored.
 *
 * @returns {Promise<{ ok: true, run: object|null } | { ok: false, status: number }>}
 */
export async function countedRunAtCommit(request, { repoFullName, sha, students = [], onlyWhenAmbiguous = false }) {
  const res = await getAllCheckRuns(request, `/repos/${repoFullName}/commits/${sha}/check-runs?filter=all&per_page=100`);
  if (!res?.ok || !Array.isArray(res.data?.check_runs)) return { ok: false, status: res?.status ?? 0 };
  const own = await withoutDispatchedRuns(request, { repoFullName, sha, checkRuns: res.data.check_runs, onlyWhenAmbiguous });
  if (!own.ok) return { ok: false, status: own.status };
  const counted = await countedGradingRun(request, { repoFullName, checkRuns: own.checkRuns, students });
  if (!counted.ok) return { ok: false, status: counted.status };
  return { ok: true, run: counted.run };
}

/** A permission refusal: a 403 that is not the rate limit (P2-5). */
function deniedBy(res) {
  return res?.status === 403 && !isRateLimited(res);
}

/** Is this 403 a rate limit rather than a missing permission? */
export function isRateLimited(res) {
  const h = res?.headers;
  const header = (name) => (typeof h?.get === "function" ? h.get(name) : h?.[name]);
  return /rate limit/i.test(String(res?.data?.message ?? "")) || String(header("x-ratelimit-remaining") ?? "") === "0" || header("retry-after") != null;
}

/**
 * The score one dispatched run produced for `sha` - the same verdicts as
 * `readScoreAtCommit` (lib/grade-cohort.mjs), read from that RUN's check runs
 * rather than from whatever is attached to a commit. Never a guessed score.
 *
 * @returns {Promise<{ verdict: string, reason?: string, run?: object, parsed?: object, sha?: string, permissionDenied?: boolean }>}
 */
export async function readRunScore(request, { repoFullName, runId, sha, fallbackTotal = 0, students = [] }) {
  const short = String(sha).slice(0, 7);
  const runRes = await request("GET", `/repos/${repoFullName}/actions/runs/${runId}`);
  // Gone - deleted by someone with write access, or aged out. A named refusal
  // for this one student ("no-run"), never an API failure: that would block
  // the whole cohort, for ever, without saying who.
  if (runRes?.status === 404 || runRes?.status === 410) {
    // ...but only if the REPOSITORY is still there: a deleted or transferred
    // repository, or one this token's installation does not include, answers
    // 404 for the run too - and that is a failed read, not the student's
    // decided score replaced by "the run no longer exists" (review 2026-09-26).
    const repo = await request("GET", `/repos/${repoFullName}`);
    // A REPOSITORY THAT IS GONE is this student's fact, named, as
    // readScoreAtCommit names it - never an API failure, which refused the
    // whole cohort's summary over one deleted repository with a decision on
    // it (review 2026-10-15, R6-20). Unreadable rather than "no run": GitHub
    // answers the same 404 for a repository outside this token's reach, and
    // the stored row is kept.
    if (repo?.status === 404) {
      return {
        verdict: "unreadable",
        reason: `GitHub answers that the repository ${repoFullName} does not exist (deleted, or out of PXL Classroom's reach), so the grading run you started cannot be read`,
      };
    }
    if (!repo?.ok) return { verdict: "api-failed", permissionDenied: deniedBy(repo), reason: `could not read the repository ${repoFullName} (HTTP ${repo?.status ?? 0})` };
    return { verdict: "no-run", reason: `the grading run you started for commit ${short} (run ${runId}) no longer exists - grade that commit again, or go back to the rules` };
  }
  if (!runRes?.ok) return { verdict: "api-failed", permissionDenied: deniedBy(runRes), reason: `could not read the grading run ${runId} (HTTP ${runRes?.status ?? 0})` };
  const wf = runRes.data;
  if (wf?.event !== "workflow_dispatch" || !String(wf?.display_title || wf?.name || "").includes(sha)) {
    return { verdict: "no-run", reason: `run ${runId} is not a grading run for commit ${short}` };
  }
  // Still going is the answer only for the lecturer's own attempt: a later one
  // somebody started again does not hold up the result it does not replace.
  if (wf.status !== "completed" && (Number(wf.run_attempt) || 1) === 1) return unscoredRun({ short, status: wf.status });
  // Every attempt, and the one that counts: a student can re-run the run a
  // lecturer dispatched, too (R6-6, lib/grading-attempt.mjs).
  const checks = await getAllCheckRuns(request, `/repos/${repoFullName}/check-suites/${wf.check_suite_id}/check-runs?filter=all&per_page=100`);
  if (!checks?.ok) return { verdict: "api-failed", permissionDenied: deniedBy(checks), reason: `could not read the grading run's checks (HTTP ${checks?.status ?? 0})` };
  const counted = await countedGradingRun(request, { repoFullName, checkRuns: checks.data?.check_runs || [], students });
  if (!counted.ok) {
    return {
      verdict: "api-failed",
      permissionDenied: deniedBy(counted.response) || counted.status === 401,
      reason: isRateLimited(counted.response)
        ? "GitHub's rate limit stopped the read - try again in a few minutes"
        : `could not read who started the grading run ${runId} again (HTTP ${counted.status})`,
    };
  }
  const run = counted.run;
  if (!run && counted.ignored.length) return { verdict: "no-run", reason: rerunOnlyReason(short, counted.ignored) };
  if (!run) return { verdict: "no-run", reason: `the run that graded commit ${short} has no grading check in it` };
  let annotations = [];
  let complete = true;
  if (run?.output?.annotations_count) {
    const res = await fetchCheckRunAnnotations((path) => request("GET", path), { repoFullName, checkRunId: run.id });
    annotations = res.annotations;
    complete = res.complete;
  }
  const parsed = parseCheckRunScore(run, annotations, fallbackTotal);
  if (!parsed.matched && !complete) return { verdict: "unreadable", reason: `could not read the score annotations of the run that graded ${short}` };
  if (!parsed.graded) return unscoredRun({ short, status: run.status ?? null, conclusion: parsed.conclusion ?? null, conflict: parsed.conflict ?? null, capped: parsed.capped === true });
  // The run the score came from, for the summary's link - the dispatched run,
  // not a check run on another commit.
  return { verdict: "graded", run: { ...run, html_url: wf.html_url || run.html_url }, parsed, sha };
}
