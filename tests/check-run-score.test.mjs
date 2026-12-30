// PXL Classroom - lib/check-run-score.mjs + lib/check-run-annotations.mjs
//
// The fixtures below are not invented. They are the shapes a live
// `classroom-resources/autograding-grading-reporter@v1` run returned on
// 2026-08-25, which is the whole point: every existing test in the repo fed
// the parser a `output.summary` full of markdown that GitHub Actions never
// produces, so all of them passed while the feature returned the wrong grade
// for every partially-correct submission.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIONS_ANNOTATIONS_PER_JOB, parseCheckRunScore, pickAutogradeCheckRun, unscoredRun } from "../lib/check-run-score.mjs";
import { fetchCheckRunAnnotations } from "../lib/check-run-annotations.mjs";
import { repoFiles } from "./repo-files.mjs";

// What GitHub actually returns for an Actions-created check run.
const LIVE_RUN = {
  name: "run-autograding-tests",
  conclusion: "failure",
  html_url: "https://github.com/Org/repo/runs/71487050244",
  output: { title: null, summary: null, text: null, annotations_count: 4 },
};

const LIVE_ANNOTATIONS = [
  {
    annotation_level: "warning",
    title: "",
    message: "Node.js 20 actions are deprecated. …",
    path: ".github",
  },
  { annotation_level: "failure", title: "", message: "Some tests errored.", path: ".github" },
  {
    annotation_level: "notice",
    title: "Autograding report",
    message: '{"totalPoints":12,"maxPoints":20}',
    path: ".github",
  },
  {
    annotation_level: "notice",
    title: "Autograding complete",
    message: "Points 12/20",
    path: ".github",
  },
];

// -----------------------------------------------------------------------------
// The bug this module exists for
// -----------------------------------------------------------------------------

test("the score is read from the annotations, where GitHub Actions actually puts it", () => {
  const parsed = parseCheckRunScore(LIVE_RUN, LIVE_ANNOTATIONS, 20);
  assert.equal(parsed.earned, 12);
  assert.equal(parsed.total, 20);
  assert.equal(parsed.matched, true);
  assert.equal(parsed.passed, false);
  assert.equal(parsed.source, "annotation-json");
});

test("without the annotations the same run grades 0/20 - the bug, pinned", () => {
  // This is what shipped: output.* is empty, nothing matches, and the parser
  // falls back to "not green, therefore zero". A 12/20 was recorded as 0, and
  // a green 20/20 as full marks, so nobody noticed until a partial score
  // mattered. The assertion documents WHY the annotation fetch is not optional.
  const parsed = parseCheckRunScore(LIVE_RUN, [], 20);
  assert.equal(parsed.earned, 0);
  assert.equal(parsed.matched, false);
  assert.equal(parsed.source, "conclusion");
});

// -----------------------------------------------------------------------------
// A run that never ran is not a zero
// -----------------------------------------------------------------------------

// Measured live 2026-09-04 on PXL-2TIN-CloudEssentials-2627/proef-pe1-d-ries,
// whose template gates its whole grading job on
// `if: github.event.head_commit.message == 'einde examen'`:
//
//   9c4e1867 "Initial commit"  run-autograding-tests  skipped  annotations=0
//   44fbe7f0 "einde examen"    run-autograding-tests  success  annotations=3
//
// The skipped one is a real check run at a real commit, and `pickAutogradeCheckRun`
// picks it - "autograding" contains "grad". Everything downstream then read a
// 0/10 that nobody measured.
const SKIPPED_RUN = {
  name: "run-autograding-tests",
  conclusion: "skipped",
  html_url: "https://github.com/Org/repo/runs/100168506864",
  output: { title: null, summary: null, text: null, annotations_count: 0 },
};

test("a skipped grading job is not a grade", () => {
  const parsed = parseCheckRunScore(SKIPPED_RUN, [], 10);
  assert.equal(parsed.graded, false, "a job that never ran cannot have produced a score");
  assert.equal(parsed.source, "not-run");
  assert.equal(parsed.conclusion, "skipped");
  // The 0 is still there for a caller that ignores `graded` - it is not a
  // number anybody may record, and the callers check the flag.
  assert.equal(parsed.earned, 0);
  assert.equal(parsed.matched, false);
});

test("only success and failure are grading attempts that happened", () => {
  // `failure` IS a zero: the run ran and the student's code broke it. The rest
  // are the run not happening, and a caller that records them writes a mark
  // nobody measured.
  for (const conclusion of ["success", "failure"]) {
    const parsed = parseCheckRunScore({ ...SKIPPED_RUN, conclusion }, [], 10);
    assert.equal(parsed.graded, true, `${conclusion} is a completed grading attempt`);
    assert.equal(parsed.source, "conclusion");
  }
  for (const conclusion of ["skipped", "cancelled", "timed_out", "stale", "neutral", "action_required", null]) {
    const parsed = parseCheckRunScore({ ...SKIPPED_RUN, conclusion }, [], 10);
    assert.equal(parsed.graded, false, `${conclusion} is not a grade`);
    assert.equal(parsed.earned, 0);
  }
});

test("a skipped run that somehow carries a score annotation is still read", () => {
  // The flag guards the FALLBACK, not the parse. If a reporter did leave
  // `Points 7/10` behind, that is a measurement and it counts - `graded` is
  // about "the conclusion is all we have", never about overruling a number.
  const parsed = parseCheckRunScore(
    { ...SKIPPED_RUN, output: { ...SKIPPED_RUN.output, annotations_count: 1 } },
    [{ annotation_level: "notice", title: "Autograding complete", message: "Points 7/10" }],
    10,
  );
  assert.equal(parsed.graded, true);
  assert.equal(parsed.earned, 7);
  assert.equal(parsed.matched, true);
});

test("the runner's deprecation warning is not the student's grading summary", () => {
  // Live, the first annotation on every one of these runs is a multi-line Node
  // deprecation notice. With no output body to fall back on it became the whole
  // summaryText - which the CLI writes into the student's grading result as the
  // test's stdout. It is still parsed for a score, just not displayed as one.
  const parsed = parseCheckRunScore(LIVE_RUN, LIVE_ANNOTATIONS, 20);
  assert.doesNotMatch(parsed.summaryText, /Node\.js 20 is deprecated/);
  assert.match(parsed.summaryText, /Points 12\/20/);

  // A reporter that emits its score at `warning` level is still read.
  const warned = parseCheckRunScore(
    LIVE_RUN,
    [{ annotation_level: "warning", title: "", message: "Points 9/20" }],
    20,
  );
  assert.equal(warned.earned, 9);
  assert.equal(warned.matched, true);
});

test("a `Points X/Y` annotation is read when the JSON report one is absent", () => {
  const annotations = LIVE_ANNOTATIONS.filter((a) => a.title !== "Autograding report");
  const parsed = parseCheckRunScore(LIVE_RUN, annotations, 20);
  assert.equal(parsed.earned, 12);
  assert.equal(parsed.total, 20);
  assert.equal(parsed.source, "points");
});

test("a full-marks run is passed, a zero-total one is not", () => {
  const full = parseCheckRunScore(
    { ...LIVE_RUN, conclusion: "success" },
    [{ title: "Autograding complete", message: "Points 20/20" }],
    20,
  );
  assert.equal(full.passed, true);

  // `Points 0/0` is a grader that scored nothing out of nothing. Reporting it
  // as "passed" would put a green badge on an assignment nobody was graded on.
  const empty = parseCheckRunScore(LIVE_RUN, [{ message: "Points 0/0" }], 0);
  assert.equal(empty.passed, false);
  assert.equal(empty.matched, true);
});

test("a malformed report annotation falls through to the human-readable line", () => {
  const annotations = [
    { title: "Autograding report", message: '{"totalPoints":oops,"maxPoints":20}' },
    { title: "Autograding complete", message: "Points 7/20" },
  ];
  const parsed = parseCheckRunScore(LIVE_RUN, annotations, 20);
  assert.equal(parsed.earned, 7);
  assert.equal(parsed.source, "points");
});

// Security review, 2026-12-30. The grading step runs the student's own code with
// its output on the log, and the runner turns a printed `::notice::` line into an
// annotation. The first score in the joined text won, and the student's line is
// written before the reporter's.
test("a score the student's program printed next to the reporter's is no grade at all", () => {
  const forged = [
    { annotation_level: "notice", title: "Autograding complete", message: "Points 20/20" },
    { annotation_level: "notice", title: "", message: '{"totalPoints":20,"maxPoints":20}' },
    ...LIVE_ANNOTATIONS,
  ];
  const parsed = parseCheckRunScore(LIVE_RUN, forged, 20);
  assert.equal(parsed.graded, false);
  assert.equal(parsed.matched, false);
  assert.equal(parsed.source, "conflicting");
  assert.deepEqual(parsed.conflict, ["20/20", "12/20"]);

  const said = unscoredRun({ short: "abc1234", status: "completed", conclusion: parsed.conclusion, conflict: parsed.conflict });
  assert.equal(said.kind, "no-result");
  assert.match(said.reason, /2 different scores \(20\/20, 12\/20\)/);
});

test("the reporter's own two annotations agree, so a printed copy of the real score changes nothing", () => {
  const echoed = [{ annotation_level: "notice", title: "", message: "Points 12/20" }, ...LIVE_ANNOTATIONS];
  const parsed = parseCheckRunScore(LIVE_RUN, echoed, 20);
  assert.equal(parsed.graded, true);
  assert.equal(parsed.earned, 12);
  assert.equal(parsed.total, 20);
});

// Independent review, 2026-12-30. An Actions job keeps 50 annotations and drops
// the rest, so code that prints enough of its own leaves its forged score the
// only one. The flood here never says a score; the forged line alone does.
test("a grading job at GitHub's annotation cap has no score, even when only one score survived", () => {
  const flood = Array.from({ length: ACTIONS_ANNOTATIONS_PER_JOB - 1 }, (_, i) => ({ annotation_level: "notice", title: "", message: `line ${i}` }));
  const capped = [{ annotation_level: "notice", title: "Autograding complete", message: "Points 20/20" }, ...flood];
  const parsed = parseCheckRunScore({ ...LIVE_RUN, app: { slug: "github-actions" } }, capped, 20);
  assert.equal(parsed.graded, false);
  assert.equal(parsed.matched, false);
  assert.equal(parsed.capped, true);

  const said = unscoredRun({ short: "abc1234", status: "completed", conclusion: parsed.conclusion, capped: parsed.capped });
  assert.equal(said.kind, "no-result");
  assert.match(said.reason, /limit of 50 annotations/);
});

test("one annotation under the cap still grades, and a run another app made has no cap", () => {
  const flood = Array.from({ length: ACTIONS_ANNOTATIONS_PER_JOB - 1 - LIVE_ANNOTATIONS.length }, (_, i) => ({ annotation_level: "error", title: "", message: `test ${i} failed` }));
  const under = [...flood, ...LIVE_ANNOTATIONS];
  assert.equal(under.length, ACTIONS_ANNOTATIONS_PER_JOB - 1);
  assert.equal(parseCheckRunScore(LIVE_RUN, under, 20).earned, 12);

  const many = [...flood, ...flood, ...LIVE_ANNOTATIONS];
  const other = parseCheckRunScore({ ...LIVE_RUN, app: { slug: "some-ci" } }, many, 20);
  assert.equal(other.graded, true);
  assert.equal(other.earned, 12);
});

test("annotations must be an array - a stale positional call fails loudly", () => {
  // The old signature was (run, defaultTotal). A caller left un-updated would
  // otherwise grade a whole cohort against no annotations and silently record
  // conclusion-based marks.
  assert.throws(() => parseCheckRunScore(LIVE_RUN, 20), TypeError);
});

// -----------------------------------------------------------------------------
// Picking the right check run
// -----------------------------------------------------------------------------

test("pickAutogradeCheckRun finds the grading run among unrelated checks", () => {
  const runs = [
    { name: "CodeQL Analysis", conclusion: "success" },
    { name: "run-autograding-tests", conclusion: "failure" },
  ];
  assert.equal(pickAutogradeCheckRun(runs).name, "run-autograding-tests");

  // GitHub Classroom names the job differently again.
  assert.equal(
    pickAutogradeCheckRun([{ name: "build" }, { name: "GitHub Classroom Workflow" }]).name,
    "GitHub Classroom Workflow",
  );

  assert.equal(pickAutogradeCheckRun([]), null);
  assert.equal(pickAutogradeCheckRun(undefined), null);
});

test("an unrelated check run is never graded from", () => {
  // This returned `runs[0]` when nothing matched, on the reasoning that "a
  // single-job repo with an oddly named workflow still gets read". A student is
  // ADMIN on their own repository: delete the autograding workflow, add a
  // workflow of your own that goes green, and parseCheckRunScore found no
  // annotations, reported `matched: false`, and awarded the full fallback total
  // off `conclusion: "success"`. Full marks from a check the lecturer never
  // wrote. "There is a green check run here" is not evidence that grading ran.
  const studentsOwn = [
    { name: "build", conclusion: "success", output: { annotations_count: 0 } },
    { name: "lint", conclusion: "success", output: { annotations_count: 0 } },
  ];
  assert.equal(pickAutogradeCheckRun(studentsOwn), null);

  // And the shape of the damage, so the reasoning stays visible: had one been
  // picked, this is the grade it would have produced.
  const wouldHaveBeen = parseCheckRunScore(studentsOwn[0], [], 100);
  assert.equal(wouldHaveBeen.matched, false);
  assert.equal(wouldHaveBeen.earned, 100, "which is why the picker must not hand this run over");
});

// -----------------------------------------------------------------------------
// One page is not the list
// -----------------------------------------------------------------------------

test("fetchCheckRunAnnotations walks pages until a short one", async () => {
  const paths = [];
  const page1 = Array.from({ length: 100 }, (_, i) => ({ message: `filler ${i}` }));
  const request = async (path) => {
    paths.push(path);
    // `&page=`, not `page=` - `per_page=100` contains "page=1" too.
    if (path.includes("&page=1")) return { status: 200, data: page1 };
    return { status: 200, data: [{ title: "Autograding complete", message: "Points 5/5" }] };
  };

  const res = await fetchCheckRunAnnotations(request, {
    repoFullName: "Org/repo",
    checkRunId: 42,
  });

  assert.equal(res.complete, true);
  assert.equal(res.annotations.length, 101);
  assert.equal(paths.length, 2);
  assert.match(paths[0], /^\/repos\/Org\/repo\/check-runs\/42\/annotations\?per_page=100&page=1$/);

  // And the score on page two is found, which is the reason for the walk. A run
  // from another app: an Actions job never holds 101 (ACTIONS_ANNOTATIONS_PER_JOB).
  const parsed = parseCheckRunScore({ ...LIVE_RUN, app: { slug: "some-ci" } }, res.annotations, 5);
  assert.equal(parsed.earned, 5);
});

test("a failed page is reported incomplete, never as an empty answer", async () => {
  const request = async () => ({ status: 403, data: { message: "Forbidden" } });
  const res = await fetchCheckRunAnnotations(request, { repoFullName: "Org/repo", checkRunId: 1 });
  assert.equal(res.complete, false);
  assert.equal(res.annotations.length, 0);
  assert.equal(res.status, 403);
});

// -----------------------------------------------------------------------------
// No second implementation
// -----------------------------------------------------------------------------

test("nothing outside the module parses a points string of its own", () => {
  // Same guard tests/effective-deadline.test.mjs puts on the extension rule and
  // tests/deadline-countdown.test.mjs puts on the duration string. Two
  // byte-identical copies of this parser existed - AssignmentDetailView.vue and
  // cli/src/commands/grade.mjs - and both were wrong in the same way, which is
  // exactly what a fork costs.
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const allowed = new Set([
    join(root, "lib", "check-run-score.mjs"),
    join(root, "tests", "check-run-score.test.mjs"),
  ]);
  const offenders = [];

  for (const full of repoFiles({ exts: [".mjs", ".js", ".vue"] })) {
    if (allowed.has(full)) continue;
    const src = readFileSync(full, "utf8");
    // The literal `Points` followed by a capture of two numbers is the shape
    // of the parse; a test fixture that merely CONTAINS "Points 12/20" is not.
    if (/\/[^\n]*Points\\s\*[^\n]*\//.test(src) || /match\([^)]*Points\\s/.test(src)) {
      offenders.push(relative(root, full));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `import parseCheckRunScore from lib/check-run-score.mjs instead of re-implementing it: ${offenders.join(", ")}`,
  );
});
