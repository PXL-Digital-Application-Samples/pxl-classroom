# Autograding

For lecturers. How to get a score per student, and what to do when there isn't one.

Everything here is behind one field in the assignment editor: **Autograding** → **Set up**.

---

## Which case are you in

| Your situation | Pick |
| :--- | :--- |
| Template came from GitHub Classroom and already has `classroom.yml` | They come with my template → On every push |
| Exam. The checks talk to the student's own cloud account | They come with my template → Only on a hand-in commit |
| Template has no grading workflow and you want one | They come with my template → **Add a starter workflow** |
| You want checks students cannot read, or a score per check | I define them here |
| No automatic scoring | Leave it Off |

---

## 1. Template already grades

The usual case. Your template has a workflow with `classroom-resources/autograding-grading-reporter` in it, and PXL Classroom leaves it alone.

1. **Autograding → Set up**.
2. **They come with my template**, then **On every push**.
3. Save.

Nothing else to configure. You do not re-enter the exercises or their points; the workflow reports both.

After the deadline, read the scores (below).

## 2. Exam: grade only the hand-in commit

Use this when the checks cannot be re-run later - they read the student's own AWS or Azure account, and that account is gone when the lab session ends. The score has to be taken while the student is still working.

Your template's workflow needs the gate:

```yaml
if: github.event.head_commit.message == 'einde examen'
```

Then:

1. **They come with my template** → **Only on a hand-in commit**.
2. Type the same words in **Commit message**. The whole message is compared, ignoring case, because that is how GitHub compares it: `Einde Examen` counts, `einde examen!` and ` einde examen` (a leading space) do not.
3. **They may hand in more than once** is on. The last hand-in before the deadline is graded, so a student who fixes something and hands in again is graded on the fix. Turn it off and the first one counts.
4. Optional: **Maximum hand-ins per student**. Empty is no limit. With 5, only a student's first 5 hand-ins before the deadline count and the 5th is graded. Every hand-in costs a full run of your workflow - on a cloud exam, a deploy in the student's lab and about 25 Actions minutes - so a limit keeps that in check.

Tell students the exact words to type, and the limit if you set one.

What this changes: the score is read from the hand-in commit, not from their last commit. Pushing something afterwards does not lose the score and does not replace it.

A hand-in after the deadline is never graded. That student appears by name with the time they did it, so you can decide what to do.

### The hand-in limit

The limit decides what is **graded**, not what a student can do: pushes and workflow runs are never blocked, so hand-in 6 of 5 still runs and still costs its minutes. It is simply not the one that counts.

- Hand-ins are counted on or before **that student's** deadline, extensions included, in the order they were pushed. A late one does not use up a place. **On time means pushed on time**: where GitHub recorded the push, that time decides (less two minutes for the run to start), not the date on the commit, which is whatever the student's computer said.
- **A grading run the student starts themselves counts as a hand-in.** The grading workflow can be started from the repository's Actions tab, and a student is usually admin of their own repository. Each such run uses a place and is never the one graded, and it is listed as *a grading run the student started*. Runs you start with **Grade this commit now** are yours and count for nothing.
- Every hand-in that does not count is listed under the Autograder results by name, with the reason: *hand-in 6 of 5 at 11:42 (a1b2c3d) ignored: over the limit*, or *after the deadline*. Nothing is dropped silently.
- The results table and **Export CSV** show each student's count: **6 / 5** means six on-time hand-ins were made and the limit is five, so the sixth was not counted. Late ones are not in the first number.
- **A hand-in is a commit a push ended on.** GitHub runs the workflow only for the last commit of a push, so a hand-in message on an earlier commit of the same push was never graded and does not use a place.
- A student cannot reset the count. Hand-ins are counted from GitHub's record of the pushes and of the runs, neither of which rewriting the branch changes: one removed from the branch still counts and is listed as *no longer on the branch*, and deleting a hand-in's runs does not hide it either, because the push record stays.

**One student may hand in more.** Open their row → **Hand-ins**:

1. **Extra hand-ins for this student**: how many on top of the limit. It replaces an earlier grant rather than adding to it.
2. Optionally **Also extend their deadline to**, for a hand-in made after the deadline that should count too.
3. A **Reason**. It is stored with your name and the time, and appears in the CSV export.
4. **Allow extra hand-ins**. Their score is read again straight away, so a hand-in that was over the limit counts now.

**Revoke the extra hand-ins** takes a grant back (again with a reason) and reads the score again. The grant stays on record beside its revocation. A deadline extension given with it is not taken back.

On a group assignment the team shares one repository and so one count, and the most generous extra that any member was given applies to the whole team.

## 3. Template does not grade yet

The panel reads your template and says what it grades on. If it finds no grading workflow:

1. Type the hand-in message first, if you want one - it is written into the file.
2. **Add a starter workflow**. This commits `.github/workflows/classroom.yml` to your template repository.
3. Open that file and replace the `example` step with your own checks.

The example check **fails on purpose** until you replace it. A placeholder that passed would hand out full marks for work nobody measured.

Each check needs three things that must match, or its points go missing with no error:

* the step's `id`
* `<ID>_RESULTS` in the reporter's `env:`
* the same `id` in the reporter's `runners:`

**Students who already accepted do not get the file.** Writing to the template does not touch their repositories. Run **··· More → Sync Starter Code** on the assignment; the new file lands on their `main` without a pull request.

If your template already has a `classroom.yml` that does not grade, the button refuses rather than overwriting it.

## 4. You write the checks in PXL Classroom

For checks students must not see, or grading you run yourself after the deadline against the archived submission. This is also the only way to get a score per check instead of one total.

1. **I define them here**.
2. **Where do they run?**
   * *On your machine* - no Actions minutes, checks never reach the student repository, you run the CLI after the deadline.
   * *In each student's repo* - runs on every push on the organisation's Actions minutes, student sees a pass/fail each time, and **the checks are committed to their repository where they can read them**. If that is not acceptable, the answer is *on your machine*; there is no third option.
3. Add checks. Three starting points, each pre-filled: a command that must succeed, compare output for given input, a Python script.

A blank points box is not zero. If a check is worth nothing, type `0`.

For *on your machine*, grade after the deadline:

```bash
pxl-classroom grade --org <org> --assignment <assignment-id> --runner docker
```

## 5. No autograding

Leave it Off. Everything else about the assignment works normally.

---

## What the grading workflow actually is

Not something PXL Classroom invented. It is **GitHub Classroom's own autograding workflow** - an ordinary Actions workflow, usually `.github/workflows/classroom.yml`, living in your template and copied into every student repository. PXL Classroom reads what it produces and never rewrites it.

It has two kinds of step, and they are always in this order:

| Step | Action | What it does |
| :--- | :--- | :--- |
| One per check | [`autograding-command-grader`](https://github.com/classroom-resources/autograding-command-grader) | Runs a shell command. Passes if it exits 0 |
| | [`autograding-io-grader`](https://github.com/classroom-resources/autograding-io-grader) | Feeds input, compares the output against what you expect |
| | [`autograding-python-grader`](https://github.com/classroom-resources/autograding-python-grader) | Runs a Python script |
| Once, at the end | [`autograding-grading-reporter`](https://github.com/classroom-resources/autograding-grading-reporter) | Adds up every grader's result and publishes the total |

Each grader takes a `max-score` and a `timeout` - **in minutes**, which every one of them documents that way. Each writes its verdict to `outputs.result`, and the reporter collects them.

**The wiring between them is the part that breaks.** A grader's step `id` has to appear twice more: once as an environment variable named `<ID>_RESULTS` on the reporter, and once in the reporter's `runners:` list. Miss either and that check contributes nothing, silently - no error, just a lower total.

```yaml
- name: example
  id: example                                        # (1)
  uses: classroom-resources/autograding-command-grader@v1
  with:
    test-name: example
    command: ./run-tests.sh
    timeout: 1                                       # minutes
    max-score: 10

- name: Autograding Reporter
  uses: classroom-resources/autograding-grading-reporter@v1
  env:
    EXAMPLE_RESULTS: "${{ steps.example.outputs.result }}"   # (1) again
  with:
    runners: example                                          # (1) once more
```

**Add a starter workflow** (case 3) writes exactly this shape, with one failing example check for you to replace.

**How the score gets back here.** The reporter publishes a GitHub *check run* named after the workflow's job, and puts the score in that run's **annotations** rather than its summary. PXL Classroom finds the run by name and reads the annotations - which is why the job is called `run-autograding-tests` and why changing that name loses the score.

### Grading a commit you choose

The **Grade this commit now** button (the student's **⋯** → *Re-grade a commit…*) starts this workflow for one commit the student made earlier. Workflows PXL Classroom writes can do it already; a template's own workflow needs three changes:

```yaml
run-name: ${{ github.event_name == 'workflow_dispatch' && format('Grade {0} (PXL Classroom)', inputs.grade_sha) || github.event.head_commit.message }}
on:
  push:
  workflow_dispatch:
    inputs:
      grade_sha:
        required: true
        type: string
jobs:
  run-autograding-tests:
    # only with a hand-in message: let the button through the gate
    if: github.event_name == 'workflow_dispatch' || github.event.head_commit.message == 'einde examen'
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ inputs.grade_sha || github.sha }}
```

The title matters: the result is only accepted from a run whose title names the commit it graded. Tests written in the workflow are the current ones; test files in the repository are the ones at that commit.

GitHub's own documentation: [autograding with GitHub Classroom](https://docs.github.com/en/education/manage-coursework-with-github-classroom/teach-with-github-classroom/use-autograding).

## Reading the scores

**··· More → Read scores from GitHub Actions**. Once grades are on screen, the same action sits in the Autograder panel.

The Score and CI columns fill in, and the CSV export carries them.

Scores are advisory. Nothing is graded for you.

There is no per-check breakdown on this path. The workflow reports one total, and the drill-down links to the run. For a breakdown, use case 4 with `--runner docker`.

## When a student has no score

They are listed by name in the Autograder panel with the reason. They are **not** scored zero - nothing ran, so nothing was measured.

| What it says | What happened |
| :--- | :--- |
| the grading workflow was skipped at `abc1234` | The workflow did not run on that commit. With a hand-in message set, that commit's message is not the hand-in message (case aside). |
| commit `abc1234` no longer exists in this repository | The branch was rewritten and GitHub no longer has that commit, so there is nothing to read. Choose another commit, or set a score by hand. |
| the only "einde examen" commit is after the deadline | They handed in late. The time is in the message. |
| no commit says "einde examen" | They never handed in. |
| could not read this repository's Actions run history | With a hand-in limit, hand-ins are also counted from GitHub's record of the pushes, and that could not be read. Nobody is graded on a count that might be short; read the scores again later. |
| could not read this repository's push history | With a hand-in limit, hand-ins are also counted from GitHub's record of the pushes, and that could not be read. Nobody is graded on a count that might be short; read the scores again later. |
| Could not read the students' overrides | On ANY assignment: one of the files holding extra hand-ins and your grading decisions (a chosen commit, a score by hand) could not be read, so no score was read at all - a grant that was not read would count against that student, and a decision that was not read would be overwritten. Reload the page. |
| no autograding run at commit `abc1234` | No workflow produced a grading check run there. Check the template still has one, and that the student did not delete it. |
| could not read the score annotations | The run exists, its results could not be read. Try again; if it persists, open the run. |
| reports 2 different scores (20/20, 12/20) | The run carries more than one score. The student's own code can print a score line onto the grading log, so neither is recorded. Open the run's log to see which one the grader wrote, and set the score by hand. |
| hit GitHub's limit of 50 annotations | The run made so many annotations that GitHub dropped the rest, and the grader's score may be among them, so none is recorded. Open the run's log to read the score, and set it by hand. |

## Things that go wrong

**Every student reads 0.** Check the reporter's `runners:` and `env:` against the step ids. A step missing from either contributes nothing and reports no error.

**The panel warns that your template grades on different words.** Your workflow and the assignment disagree. The workflow's wording is the one that decides, because it is what the runner compares. **Use the template's wording** copies it into the assignment. The file is never rewritten for you.

**A Node 20 warning on every result.** Your workflow uses `actions/checkout@v4`. Change it to `@v7`.

**The `setup env` step fails on a re-run.** `mkdir ~/.aws` fails when the directory exists. Use `mkdir -p ~/.aws`.

**GitHub refuses to show CI results.** The PXL Classroom App needs the *Checks* permission. An owner of the organisation approves it under Settings → GitHub Apps.

**A `python` check runs but tests nothing.** A python check is its `script`, and the interpreter runs it. A file that only defines `def test_x()` passes without testing. Write the assertions directly, or use a command check with `pytest`.
