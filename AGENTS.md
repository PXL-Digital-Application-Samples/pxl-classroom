# AGENTS.md

Working conventions for `PXL-Digital-Application-Samples/pxl-classroom`, for every AI tool. `CLAUDE.md` only points here.

Rules only, a line or two each. What the system is: [ARCHITECTURE.md](ARCHITECTURE.md). Operating it: [RUNBOOK.md](RUNBOOK.md) (lecturer), [ADMIN.md](ADMIN.md) (administrator), [INSTALL.md](INSTALL.md) (one-time setup). How it looks: [DESIGN.md](DESIGN.md). **Why a rule exists**, with the incident, the measurements and the tests that hold it: [LESSONS.md](LESSONS.md), searchable by the rule's own wording. Read the lesson before changing or arguing with a rule; nearly every one is here because it already went wrong.

## Git

- **No pull requests.** Commit and push directly to `main`. Never branch "to be safe".
- **Dependabot's pull requests are the one exception.** `ci.yml` runs on them and nobody else's (the same `if:` on every job, never `pull_request_target`); its branches exist through a bypass for that app, never an excluded branch pattern. Merging one is ADMIN.md §8.
- **`beta` is the other exception: the SPA's channel in production** (ARCHITECTURE.md §10.8, ADMIN.md §9), off unless the repository variable `BETA_CHANNEL` is `on`, merged into `main` and deleted after. Same data: nothing written there is a test. Its code never runs in a job holding a credential, its `schemas/` equal `main`'s, its links point at production. No CI: lint and test locally before pushing.
- **End commit messages with the standard `Co-Authored-By` trailer, and its address is an identity claim**: GitHub resolves it by email, so a vendor's noreply address or an `@users.noreply.github.com` one, never a plausible mailbox at a real domain.
- **A commit pushed to someone else's pull request becomes a `Co-authored-by` trailer when it is squash-merged**, so anything pushed to a Dependabot branch is authored with a `@users.noreply.github.com` address (`git -c user.email=...`, ADMIN.md §8).
- **A `GITHUB_TOKEN` in the environment wins over the saved login, so a push fails if it holds a dummy token**: empty it for the push (`$env:GITHUB_TOKEN=""; git push origin main` in PowerShell).
- **Read CI after every push.** CI runs on Linux; a green run on Windows, whose filesystem ignores case, is not it.
- **Write the commit message to a file and commit with `git commit -F <file>`**: in a double-quoted `-m` the shell eats backticks, `$` and `!`, and `main` cannot be force-pushed to repair the message.
- **A commit subject is an input to the release, and `.husky/commit-msg` enforces it.** The allowed types are read out of `.releaserc.json`, never listed twice.
- **A feature gets its own `feat:` commit, with a scope, and never rides inside a batch.** A removal is a commit of its own; a batch of fixes may be one `fix:`; a corrected message is a `fix:`.
- **A `#<number>` anywhere in a commit message is this repository's issue to the release notes.** Write `pull request 9` or `owner/repo#9`.
- **A `prepare` script must survive `npm ci --omit=dev`**: `husky || exit 0` (`exit 0`, not `true`, which `cmd.exe` lacks).

## Working style

- Don't ask for command approval: permissions bypass is in `.claude/settings.local.json`.
- **A scripted transform must be verified by something that does not share its logic.**

## Linting

- **`npm run lint` is the only lint command, and CI runs exactly it.** `scripts/lint.mjs` owns eslint, the typecheck, `scripts/workflow-lint.mjs`, actionlint and shellcheck.
- **The typecheck is a gate, and it knows the schema field names.** `lib/types.d.mts` is generated from `schemas/` by `npm run types`, never hand-written; a parameter that takes a document is typed from it (`import("./types.mjs").Assignment`).
- **actionlint and shellcheck are pinned identically**: a release asset fetched into gitignored `.tools/` and verified against a SHA-256 in `scripts/lint.mjs`. A tool that cannot be obtained fails the run; there is no skip flag.
- **Keep every `run:` block under 3500 bytes** (over ~4 KB actionlint deadlocks on Windows). Split the step; do not raise the cap.
- A genuine shellcheck false positive gets `# shellcheck disable=SC<code>` with a comment saying why.

## Documentation

- **ARCHITECTURE.md, RUNBOOK.md, ADMIN.md and INSTALL.md describe the system as it IS**; a past incident belongs in LESSONS.md.
- **A procedure goes where its reader is**: RUNBOOK the lecturer's, ADMIN the administrator's, INSTALL the one-time institutional setup.
- **When architecture or procedure changes, update ARCHITECTURE.md, RUNBOOK.md and this file in the same commit**, and a new rule here gets its story in LESSONS.md in that commit.
- **A reference table lives in exactly one section; everywhere else links to it.**
- **Section numbers are a public API**: count the references before renumbering one.
- **No em dashes, and no en dashes either**, numeric ranges included: a spaced hyphen, a comma, a colon or parentheses. Inline code is exempt, and so is the SPA's no-value glyph (DESIGN.md §1.7).
- **No top-level planning, progress or review documents**, except: `OPEN-ITEMS.md`, a register of known infrastructure gaps, each with the command that says whether it is still open; `BETA-UX.md`, only on `beta`, deleted when `beta` merges; `REVIEW-TRACKER.md`, a running review's findings, deleted once every row is closed and its decisions are written where they stay (the last one: `git show d35cd6c:REVIEW-TRACKER.md`).

## Credentials and workflow safety

Breaking one of these has cost this project a real incident.

- **No value is composed into a script, anywhere.** `${{ }}` is substituted into the script text: anything that is not a literal you wrote goes through `env:`, in composite `action.yml` too.
- **No attacker-controlled text may reach a shell on a broker.** The issue body is never read there.
- **The student authored the acceptance issue, so a comment or a close emails them.** The outcome is a label (`lib/acceptance-labels.mjs`), two labels and no more; the broker redacts and locks but does not close.
- **A `client_payload` address is validated on the write path too**, through `lib/broker-issue-target.mjs`.
- **Hub credentials only run from `main`.** Every job reading `PXL_APP_PRIVATE_KEY`, `PXL_INVITE_SIGNING_KEY`, `PXL_CLAIM_PRIVATE_KEY` or `PXL_BROKER_PRIVATE_KEY` declares `environment: provisioning`; never in workflow- or job-level `env:`; no repository-level copy.
- **Every dispatchable workflow that reads a hub credential rejects a `[bot]` actor as its first step**, unless another workflow legitimately dispatches it or a guarded job is upstream in `needs:`.
- **The provisioning App's key never reaches a broker.** Brokers hold the broker App's key; publishing fails closed if it is unset.
- **What a signed request asks for must be inside the signature**: the purpose goes in the signed subject, never a new payload byte; absent means `accept`, unknown fails (`lib/acceptance-signature.mjs`).
- **A check that runs on the credential holder's side does not bind the credential holder.** Ask who runs the gate and whether the attacker is upstream of it (OPEN-ITEMS §10).
- **A second door on one credential inherits that credential's lifetime, or it needs its own, and its own is the one nobody closes.**
- **An App installation token lives for an hour**: a job that waits longer re-mints in phases, and the key never goes into a script (`deadline-sentinel.yml`, `sync-starter-code.yml`).
- **A workflow every acceptance dispatches lets a running run finish; anything else that can wait sets `cancel-in-progress: true`.** A run stuck behind one is the watchdog's, and a screen never waits on either.
- **Every action is pinned to a SHA**, never a tag. App tokens are minted with `client-id`, never `app-id`.
- **Every job names `RUNNER_IMAGE` (`lib/runner-image.mjs`), never `ubuntu-latest`.** Move after `runner-probe.yml` is green on the next image.
- **Every App token asks for exactly its row in `lib/app-token-scopes.mjs`**, never every permission. Prove a changed token with `tests/live/drill.mjs` on `pxl-classroom-testbed` (kept on Team) the moment it lands, and revert if it fails.
- **Every `npm ci` runs after `setup-node`, on the major `engines` names.**
- **The broker template's action pins must equal the hub's** (`acceptance/broker-workflow.yml`).
- **Credentials never appear in a git command line or a remote URL**: `http.<host>/.extraheader`, unset in a `trap … EXIT`, and a git command run with a token asks nobody (`gitAuthEnv`, `lib/git-auth.mjs`).
- **`.tools/`, `.claude/` and `.env*` stay gitignored.**
- **Two entry points run with NO `npm ci`**: `scripts/verify-invite-token.mjs` and `scripts/scaffold-control-repo.mjs`. A bare specifier in either import graph is a total outage; `#deployment` is the trap.
- **Every git command that writes a commit names its identity**, `rebase`, `cherry-pick`, `merge` and `pull --rebase` included. A fixture that sets up what production lacks tests a different program.
- **A value written to two places is set in the second from what the first ended up holding.** A workflow that saves to the control repository is tested with two runs at once.
- **`git add <dir>/` is fatal when the directory is absent**: `mkdir -p` within four lines before it, never `|| true`. `git add -A` is safe.
- **`gh` writes API errors to stdout.** Guard on the exit code, then validate the shape.
- **Narrowing a GitHub App permission is instant; restoring one needs every org owner to approve.**

## Rules that keep being rediscovered

### Time, retries and concurrency

- **Anything that can run twice, or late, is idempotent, and a retry is a policy, not a loop**: only what a retry can fix, capped jittered backoff, a time limit per try, a hard stop tied to what it serves, every try logged.
- **One page is not the list.** Where a walk is capped, the capped case may not report `ok`.
- **A list read when a job was queued is not the list at the moment it acts, and a concurrency group is not a queue.** Anything that waits then acts asks again when it acts (`sentinelInstant`, `readAssignmentNow`), a decision is written the moment it is made, and the deadline itself is read again (`releaseStop`).
- **Correctness never waits on a GitHub concurrency group, and a run GitHub never starts must block nobody.** Acceptance saves its decision by a refusable push and decides again on changed inputs (`acceptance/reserve.mjs`).
- **A job that loops over students costs students x whatever it does per student**: time it at the real size, stop at a budget and say where (`COLLECT_BUDGET_MS`), and keep each request well under GitHub's ten seconds (`lib/gittree.mjs`).
- **`max_acceptances` can overshoot, and that is a decision.**
- **A limit is written in its unit, and measures what costs something.**

### Identity and logins

- **A GitHub login is compared and indexed lowercased**, through `lib/github-login.mjs`.
- **A login is a label on an account; `github_id` is the account.** `lib/login-rename.mjs` moves an account's records; a 404 about a name says nothing about access.
- **The roster is org-wide; the cohort is per assignment, and it is a list, not a rule**: references (`num:` / `login:`), never copies, decided by `lib/cohort.mjs`. `students/roster.yml` is `ROSTER_PATH`.
- **When a rule says "match on ANY of these", every surface obeys it, and a new identity form goes into `rosterIdentities` and every reader in the same commit**, with a derived guard.
- **An identity a person types can change under the row it names, and an edit that changes one is a removal everywhere else** (`lib/cohort-reidentify.mjs`).
- **A join has two sides, and the one you did not write is the one that matters.** Match on the id first, the login second.
- **`class_group` gates nothing. It is a filter.**
- **Two writers of different trust on one field need the field to say which** (`email_source`).
- **Showing a value and storing it are different decisions** (`lib/roster-harvest.mjs`).
- **A suggestion is not an answer until a person accepts it**: Enter commits a pre-filled draft, blur never does.
- **A control that saves on blur and cancels on escape must make the cancel win.**

### Acceptance and the student's side

- **What a student page asks for is what the hub requires, through the same function** (`claimRequired`, `lib/roster-mode.mjs`).
- **Whether a new acceptance is taken now is one judge, `lib/acceptance-window.mjs`**: nothing else compares a clock with `opens_at`, `accepts_until` or `deadline_at`. Drill `tests/live/acceptance-deadline.mjs` the day a change lands there.
- **A rejection is an outcome, not a failure**: `rejected:*` exits 0, only `fail:*` goes red. It is shown where the lecturer is (`lib/rejection-notice.mjs`) and writes nothing.
- **An "already done" shortcut re-runs every gate the original passed**, and a refusal whose happening depends on secret data is counted.
- **A record that satisfied a rule is not satisfied for ever: "already done" asks "done by today's rules?"** (`bindingMeetsRules`).
- **A counter that guards against guessing counts guesses, and every lock-out a student can reach has an override a lecturer can reach without a record to click on.**
- **Unreadable is not evidence, and a 200 can be unreadable.**
- **A student surface reads only what a student's token can read, and only a live run proves which that is**: test screens live with `tests/live/ui/`.
- **What is created first and recorded last can be lost in between**, so the failed record is reported and something looks for the orphan from the other side (`lib/unrecorded-repos.mjs`). A button that starts a run shows that run's answer.
- **A value is admitted by the rule of every place it will be stored, asked before anything is created for it**, and a document is checked against its schema before anything is done on its strength (`judgeWrite`, `schemaRefusal`).

### Publishing and settings

- **Whatever `publish` switches on, something has to switch off, and not back on by accident** (`scripts/close-acceptance.mjs`: close the door, then delete the key; `close_only`).
- **What a failure will restore is recorded before anything can fail, and an unknown is not a default.**
- **The hub reads the document when it is committed; the student reads the card the last regeneration wrote**, so every write a student's page shows dispatches `regenerate-dashboard.yml` (`frontend/src/lib/student-pages.js`), and a save that reopens publishes.
- **A setting that breaks every acceptance is asked about where a lecturer acts** (`checkRepositoryAccess`), **and what exists at a name is not a reuse unless something is in it, and empty is not whose it is.**
- **Whether GitHub Actions can run on a broker is one judge, `actionsAllowedFinding`, and the symptom is asked too** (`brokerNeverRan`).
- **A pre-flight asks with the credential that will do the work, or it is decoration** (`lib/template-source.mjs`).
- **The template is pinned by `repository_id`, and a rename is not a replacement** (`resolveTemplatePin`).
- **The submission branch is the template's default branch**, read off the repository after the copy; unreadable is `unknown`, never `main`.
- **The assignment id is not the collision key; `repository_name_pattern` is, and the question is what still exists** (`lib/assignment-collision.mjs`).
- **A gate belongs where its question can be answered, and a gate that cannot narrow will be routed around.**
- **A generated name proves ownership only when it embeds the owner** (`existing_repo_policy` derived by `assignment_type`).
- **A 403 can be a plan gate rather than a permission failure.** Ask the live API on each plan before deciding what a failure means.
- **A setting read once, at an event, needs a way to reach everyone that event already happened to** (`lib/permission-change.mjs`).
- **A staff surface is gated on demonstrated capability in that organization, never on visibility** (`frontend/src/lib/control-repo-access.js`).
- **A protection guards the case you were thinking of, not the dangerous one: check the other direction.**
- **A `deployment.yml` value is read, never re-spelled** (`#deployment`).
- **The GitHub API version is `GITHUB_API_VERSION` (`lib/github-api-version.mjs`), never a date in a header**, and a workflow calls GitHub through `gh api` only (`gh secret set` excepted).

### Deadlines, locks and finalizing

- **Every deadline comparison is the deadline for that student**: `lib/effective-deadline.mjs`.
- **`observed_at` is when the collector looked, never when the student acted**, and nothing a student can push past the lock or date themselves decides a submission.
- **One organization's failure must not skip another organization's work.** Every job after a per-org matrix runs with `always()`, every later step decides its `if:`, and a count missing an org is not a count.
- **A safety net that runs as a side effect of something else has a hole the shape of that something else.**
- **A finalize run is not once, so anything it undoes must be recorded where it looks** (`lockdowns/<id>/unlocked/`), and a reopen with time on it ends at that time.
- **A lock is a flag, not a fact, and its inverse is whatever locked it** (`lib/submission-lock.mjs`, `lock_method`): never delete or create a ruleset to release one.
- **Never compose an archive name or a `preserved/` URL yourself**: `lib/archive-repo.mjs`.
- **A record nothing regenerates has to be self-contained, with every repository `owner/name`, and states what was true when it was written and how much was at stake.**
- **A derived document is rebuilt from its sources: write the source, then derive**, and a derived file has one git writer (`regenerate-dashboard.yml` owns `reports/`).
- **A record written only at the end records nothing about the run that did not reach the end.**

### Grading

- **A check run that did not run is not a zero**: only `success` and `failure` are attempts (`lib/check-run-score.mjs`).
- **"No score" is several answers, and a failed row stores which** (`kind`, `lib/grade-cohort.mjs`).
- **A run is filed under the ref it ran on, not the commit it checked out, and a re-run under the run it re-ran** (`lib/grading-attempt.mjs`).
- **A per-student decision that overrules the rules is stored where every grader reads, never applied once** (`lib/grade-override.mjs`).
- **A limit counted from something the subject can edit is a limit the subject can reset**: count from what they cannot rewrite, and date a hand-in by its push, on every path (`listHandIns`).
- **What a repository was given is recorded, and "not started" and "the student's commits" are measured against it, never a count** (`starter_sha`, `lib/starter-commit.mjs`).
- **Two conditions that must agree are one named boolean** (`classifySubmission`).

### Starter code and teams

- **Whatever a job delivers, a later run must be able to deliver again: send each recipient what it is missing**, planned from its own starting point (`startingPointFor`, `lib/starter-sync.mjs`).
- **A student is admin of their own repository, so a write path to their branch has the pull request beside it**, and the refusal says what they can do.
- **A copy GitHub made one file short is still a copy of that commit, and a file the template never changed can only differ because the student filled it in.**
- **A notification that depends on the recipient's settings is one you cannot claim was sent.**
- **A control a person needs at the moment of a mistake goes where the mistake is seen.**
- **A schema field with a reader and no writer is worse than a dead field**: delete the field and the read. Team membership is `teams/<id>/<slug>.json` and nothing else.

### Data and one source of truth

- **One source of truth per cross-surface concern**: when you fix a rule, grep for every other place that judges it and every place that reads what it judges. Identical names over different constants are not a fork.
- **A check that guards a rule, or says "this changes anything", calls the function that decides it.**
- **When one name is spelled in two files, a test derives one spelling from the other.**
- **A schema field spelled wrong compares as a constant**: `===` fails closed, `!==` fails open.
- **Absent and empty are different answers, and a JSON Schema `default` is a writer**, so a tri-state field may not have one.
- **Fail closed.** Unrecognised `roster_mode` is `enforced`, an absent nonce rejects, absent `lock_down_enabled` is `true`. The exception: no `cohort` means the whole roster.
- **Merge, never replace.** Spread the stored document, override what changed, validate before committing.
- **A write decided from what it read asks again of the commit it lands on** (`precondition`, `lib/gittree.mjs`).
- **A preview and the write it describes are one document.**
- **A guard over two lists is exhaustive, not comparative.**
- **An escape and its inverse are one pair, in one file, round-tripped by a test** (`lib/csv-cell.mjs`).
- **A generated document with no schema is a document no test can reject.**
- **Generated YAML is serialised, never concatenated**; the one exception is `scripts/register-participating-org.mjs`.
- **No inline JavaScript in workflow YAML** (`node -e`, `node -p`, `--eval`, `--print`): extract to `scripts/`.
- **A "pick ours out of the list" helper returns null when ours is absent.**

### Tests and guards

- **Never re-implement the thing under test in the test.** Import it.
- **A mock that accepts anything tests nothing**: fixtures validate against the real schema, in the shape the app writes, and a missing file is a 404.
- **A guard whose anchor was renamed checks nothing, silently.**
- **A guard that greps for a branch cannot tell it is reachable.** Extract the logic and run it.
- **A source sweep enumerates `tests/repo-files.mjs`, never the directory tree.**
- **Dry-run is sacred.** Every CLI `--dry-run` has zero side effects.

### What a screen says

- **A message no branch computed is a guess, and it will eventually be a lie.**
- **Never describe behaviour the system does not have.**
- **Never set a success flag before the operation resolves, and `.catch()` on a function that resolves is not error handling**: `frontend/src/lib/api.js` resolves `{ ok: false }`, so read `.ok`.
- **Never clear what is on screen before you have its replacement.**
- **A stored value is not a label** (DESIGN.md §1.7, `frontend/src/lib/status-labels.js`).
- **The UI never points a user at the repo's documentation** (DESIGN.md §1.6).

## Frontend

- **Theming is token-only**: every colour once, in `frontend/src/style.css`'s `:root` as `light-dark(...)`; no literal elsewhere, no `var(--token, #fallback)`.
- **If more than one component uses a class, it belongs in `style.css`.**
- **An isomorphic module takes configuration as a parameter and never imports it.**
- **A route nothing links to does not ship**, except `invitation` and `not-found`.
- **A diagnostic is reachable when the page it sits on cannot load.**
- **A published field is a public field** (`lib/public-text.mjs`).
- **The sign-in is kept on the computer, and every tab follows it**, only through `frontend/src/lib/auth-storage.js`.
- **A prop the child never declared is a DOM attribute, not configuration.**
- **A question is asked in the page, through `frontend/src/lib/confirm.js`**, never `window.confirm`, `prompt` or `alert`.
- **A wrapper that holds a modal may not carry a transform**, and an animation that moves an element gets no fill.
- **An inline editor may not change the size of the cell it opens in** (`size="1"`).
- **The keystroke that opens a control must not be the one that commits it**: listen on `keydown`, focus on mount.
- **A click handler that copies, opens a window or goes fullscreen must not `await` first.**
- **A GET to GitHub from the browser is `cache: 'no-store'`.**
- **An unsaved edit is asked about before anything irreversible, and written by Save alone.**
- **The time beside data is when that data was read, and it sits beside the button that reads it again** (DESIGN.md §4).
- **A status is worked out from facts each time it is shown, never kept in the tab that saw it happen** (DESIGN.md §1.5).
- **Nothing throws at module scope** in a file the SPA imports.
- **One primary button per view** (DESIGN.md §1.2), and no `.btn-` variant DESIGN.md does not define.
- **The three big components (`AdminView.vue`, `AssignmentDetailView.vue`, `RosterTab.vue`) are deliberately not split, and get no line-count ratchet.** Fixing a specific defect in them is fine.

## Shape of the system

Detail in [ARCHITECTURE.md](ARCHITECTURE.md).

- **Target platform is GitHub Team for Education. Never Enterprise.**
- **Hub-and-spoke.** All workflows live in the public `pxl-classroom` hub; per-org control repos hold data only, no workflow files.
- **Minimal-minutes.** Synchronous provisioning, one nightly cron that disables itself when idle, event-driven dashboard regeneration. No polling, no marker-file triggers.
- **Two GitHub Apps.** *Provisioner* does the work, on every org; *Broker* does one dispatch, on the hub repo alone. Never widen the broker App.
- **Sign-in needs a CORS proxy and there is no third-party substitute.** The PXL-owned Worker is primary; whatever answers sees the access token.
- **Everything institution-specific is in `deployment.yml`, and it is data.** A fork edits that file and nothing else.
