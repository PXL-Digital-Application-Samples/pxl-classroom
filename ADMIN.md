# PXL Classroom - Administration

**Audience: a system administrator or an organization owner.** Onboarding an organization, budgets, usage thresholds, App permissions, incident response, the hub's dependency updates, and the beta channel.

> [!IMPORTANT]
> **Not what you are looking for?**
> - **Running assignments as a lecturer** - publishing, deadlines, extensions, grading, troubleshooting a student - is [RUNBOOK.md](RUNBOOK.md).
> - **Standing up the whole system from scratch**, once, for the institution is [INSTALL.md](INSTALL.md). You do **not** need it to add an organization: PXL Classroom is multi-tenant, and one hub and one App set serve every org.

What the system *is* → [ARCHITECTURE.md](ARCHITECTURE.md). Why a rule exists → [LESSONS.md](LESSONS.md). Known infrastructure gaps → [OPEN-ITEMS.md](OPEN-ITEMS.md).

---

## 1. Onboarding a new organization (per org)

> [!NOTE]
> Follow this procedure whenever a lecturer wants to use PXL Classroom for a new course or academic year organization (e.g. `PXL-2TIN-DevOps-2627`).
> **You do NOT need to deploy a frontend or create a new GitHub App.** All course organizations connect to the existing central hub (`PXL-Digital-Application-Samples/pxl-classroom`) and use the existing central GitHub App!

Done by a system administrator together with the organization owner.

### 1.1 Install the central GitHub App on the new org

> [!TIP]
> A lecturer does not need this section to get started. Signing in to the SPA gives
> them **Connect an organization** - in the org switcher, and on the dashboard when
> they have no orgs yet - which opens GitHub's own installation picker. The SPA then
> walks them through what is left. This section is the reference for what that flow does.

1. Organization owner: Open the installation page for the central **PXL Classroom Provisioner** App (e.g. `https://github.com/apps/pxl-classroom-provisioner` or through the App settings -> **Install App**).
2. Choose the target organization (e.g. `PXL-2TIN-DevOps-2627`).
3. Scope: **All repositories** (the App needs Administration RW across the org to provision student repos and manage permissions).
4. Confirm installation.

Repository access **must** be "All repositories" - "Only select repositories" makes provisioning fail once students accept. Publishing refuses while it is narrowed, System Health flags it, and the weekly usage report's installation check fails on any participating org where it is. If it was narrowed after students started accepting: set it back, then retry the affected students (Retry on the assignment page, or they open their invitation link again) - the empty repository each failed attempt left behind is removed and created again. Only that leftover is ever removed: a repository a student created themselves is kept, empty or not.

The manifest at `/setup` declares Organization **Administration**, but the manifest only applies at App *creation*. If the App predates that manifest entry it does not hold the permission, and no installation - however fresh - can receive it. Confirm before onboarding:

```bash
gh api apps/pxl-classroom-provisioner --jq .permissions
```

If `organization_administration` is absent, the App owner must add it first (§6.6); otherwise Setup Organization fails at its billing preflight (§3.1).

### 1.1.1 Check the organization is on GitHub Team

GitHub Team is free for verified educators, so an organization that was never upgraded looks exactly like one that was. **System Health reports this** as *Organization Plan (rulesets and protected branches)*, a warning rather than an error. To check without it:

```bash
gh api orgs/<org> --jq .plan.name
```

Measured 2026-09-07 across the registry: four of the twelve readable participating organizations answer `free`, and so does `pxl-classroom-testbed`.

**Nothing fails on Free.** Every API this system calls works there, group assignments never touch the org Teams feature (membership is `teams/<id>/<slug>.json` and repositories are shared by adding collaborators), and acceptance costs no Actions minutes because brokers are public repositories. Two things degrade, both only at a deadline and both silently:

| | On Team | On Free |
|---|---|---|
| Deadline freeze | A ruleset (one organization ruleset per assignment by default) blocks pushes to the submission ref and nothing else | Falls back to demoting the student to `pull`, which also removes Actions, secrets, environments, runners and settings until the repository is reopened |
| Feedback PR baseline | Protected against force-push and deletion | Created unprotected; the student is admin on their own repo and can rewrite or delete it |
| Actions minutes | 3,000/month | 2,000/month |

Rulesets and protected branches are Team-and-above features **on private repositories**, and student repositories are private. The fallback is deliberate and correct - lockdown records `lock_method: "demotion"` so the unlock applies the matching inverse - but on a course whose subject *is* Actions and secrets, the freeze confiscates the subject matter for its duration.

**To upgrade:** the lecturer applies once at <https://github.com/education/teachers> with their institutional address and proof of position, then upgrades from the Global Campus dashboard under *Upgrade your academic organizations*. It applies to an existing organization immediately; nothing in the course changes. Approval can lag behind the upgrade button appearing, so do it before term rather than the week of a deadline.

### 1.1.2 Check GitHub Actions is allowed in the organization

Every assignment's acceptance is a workflow on its broker repository. With GitHub Actions switched off for the organization, or for the broker, GitHub writes each student's request and runs nothing, and students wait on a page that cannot tell them why. An organization owner opens `https://github.com/organizations/<org>/settings/actions`, chooses **Allow all actions and reusable workflows** under **Policies**, makes sure repository access is **All repositories**, and saves.

Publishing refuses while Actions cannot run on the broker, and the weekly check, System Health (*GitHub Actions can run...* and *Acceptance has run on the broker*) and the nightly's unanswered-attempts notice all say so. A setting the check cannot read is reported as not checked, never as off. If it happened anyway: §3.4.

### 1.2 Run Setup Organization

In `pxl-classroom` -> Actions -> **Setup Organization** -> Run workflow:

| Input | Required | Value |
|---|---|---|
| `target_org` | Yes | `PXLAutomation` (or other org login) |
| `budget_owner_login` | Yes | GitHub login of the person who receives the weekly usage warnings by @-mention. The workflow writes it into `participating-orgs.yml`, so §1.5 is only for changing it afterwards. |

The workflow:

- Mints a least-privilege token and probes the Enhanced Billing Usage API. Onboarding stops with an actionable error if Organization Administration has not been approved or Enhanced Billing is unavailable.
- Mints the full provisioning token for the new org's App installation.
- Creates `<org>/pxl-classroom-control` (private) if it doesn't already exist.
- Pushes the initial scaffold - `CONTROL_SCAFFOLD_DIRS` in `lib/control-layout.mjs`: `assignments/`, `students/`, `teams/`, `acceptances/`, `repositories/`, `observations/`, `lockdowns/`, `reports/`, `overrides/`, `public/`.
- Adds the org to `participating-orgs.yml` on the `participating-orgs` branch, with the budget owner.
- Dispatches `deploy-frontend.yml`, which is what makes the org appear in the SPA's switcher.

### 1.3 Configure the org's Actions budget

**Default: leave the spending limit at €0.** All hub workflows (provisioning, collection, finalize, dashboards) run on the public hub repo and are free. The only Actions billed to a participating org are workflows inside its private student repos - student-side autograding and any CI students add themselves - and those first draw from the plan's included minutes (GitHub Team: 3,000 min/month). With a €0 limit nothing can ever bill, and an acceptance-spam attacker cannot rack up cost.

1. Org -> Settings -> **Billing & Licensing** -> **Budgets and alerts** -> **New budget**: Product-level budget -> **Actions** -> scope: entire organization -> amount **€0** -> toggle **"Stop usage when budget limit is reached"** ON -> check "Receive budget threshold alerts" with the budget owner as recipient -> Create.
2. Note: GitHub's alert emails fire at fixed 75/90/100% *of the budget amount*, so on a €0 budget they provide no early warning - they become useful only if the budget is later raised. Early warning on included-minutes consumption comes from the system's own weekly usage report, which checks each org against `limits.yml` and @-mentions the `budget_owner_login` in the Instructor Notifications issue.

Raise the limit per the table below **only when** the autograding workload actually exhausts the included minutes:

| Class size | Suggested limit when raising | Headroom |
|---|---|---|
| ≤ 50 students | €60 / month | ~10,000 min ≈ 200 min/student |
| 51-150 students | €120 / month | ~20,000 min ≈ 130 min/student |
| 151-500 students | €250 / month | ~42,000 min ≈ 80 min/student |

Bursty courses (Terraform, container builds) need higher limits; size the budget against the actual workload, not the headcount.

**What 100% means:** GitHub stops Actions on private repos in that org. Student-owned CI runs queue and never start. The hub side is unaffected (hub Actions are free - public repo). What you do at 100%: confirm with budget owner; raise if appropriate; otherwise communicate to students that CI is paused until the next monthly reset (integrity layer - lock-down, preservation, reports - continues to run).

### 1.4 Grant lecturers access to the hub repo

Lecturers trigger **Publish** from the editor and **Retry acceptance** from a student's row on the tracking view; both dispatch workflows on `PXL-Digital-Application-Samples/pxl-classroom` using the lecturer's own token. Without collaborator access to the hub repo, `workflow_dispatch` returns 403 and the SPA shows a detailed error toast (e.g. `Trigger failed (403): ... Most often: the App needs actions:write, or you're not a collaborator on the hub repo with write access`).

- Add each org's lecturers as **Write** collaborators (or members of a team with write) on the hub repo.
  `workflow_dispatch` requires write - Read is not enough, and produces exactly the 403 described above.
- **Adding them to the hub organization is not the same thing, and on its own does not work.** `PXL-Digital-Application-Samples` carries `default_repository_permission: read`, so a plain member lands on read for `pxl-classroom` and every dispatch 403s - which reads as "I added the lecturer and it still fails". Measured 2026-08-31: all 11 members of the hub org are owners, there are no teams, and there are no outside collaborators on the hub repo, so the write-collaborator route above has never actually been exercised here. Organization **owner** works because GitHub grants owners admin on every repository; it also makes them an owner of the **App**, which is registered on that org, so anyone granted it can generate a private key that mints installation tokens for every participating org (ARCHITECTURE §4.3). Write on `pxl-classroom` is the least-privilege grant that does the same job.
- Without this access, the lecturer can still create/edit assignments (writes go to their own control repo), but cannot publish or retry from the SPA - a hub admin must run those workflows on their behalf.
- **System Health now says so before they hit the 403.** The `hub-dispatch` check reads the viewer's own `permissions.push` on the hub repo and warns when it is false, naming the organization-membership trap above. It is a warning rather than a failure because editing still works, and an absent `permissions` object produces no verdict rather than a green one - GitHub omits it when nobody is authenticated, which is not the same answer as "no access". Point a lecturer at **System Health** first when they report that publishing fails.

### 1.5 Changing the budget owner, or adding SKU overrides

**Onboarding already registered the budget owner** - §1.2 takes it as a required input and Setup Organization writes it. This section is for changing it later, or adding per-org thresholds.

Edit `participating-orgs.yml` on the `participating-orgs` branch - carefully, because automation appends to this file from a Linux runner and an editor that saves UTF-16 produces a mixed-encoding file that breaks every cron (§5.6). Save as UTF-8, LF, no BOM.

```yaml
orgs:
  - login: PXLAutomation
    budget_owner_login: tomcoolpxl       # GitHub login, used for @-mention in weekly usage report
    budget_owner_email: tom.cool@pxl.be  # optional, informational only
    overrides:                           # optional per-org SKU overrides
      "Actions Linux": 2000
```

Schema: `schemas/participating-orgs.schema.json`. See §6 for what `overrides` means and how thresholds are resolved.

### 1.6 Give a lecturer access to a course organization

A lecturer reads a course through that organization: the dashboard, the editor and the roster all read the private `pxl-classroom-control` repository **with the lecturer's own token**, and the tracking view opens each student's private repository. Access on the hub (§1.4) does not reach any of that. It lets them *publish*, and it is a separate grant.

Done by an **owner of the course organization**:

1. `https://github.com/orgs/<org>/people` -> **Invite member** -> the lecturer's GitHub login -> role **Owner** -> **Send invitation**. The same from a terminal, with a token carrying `admin:org`:
   ```bash
   gh api -X PUT orgs/<org>/memberships/<login> -f role=admin
   ```
   It answers `"state": "pending"` until the invitation is accepted.
2. The lecturer accepts at `https://github.com/orgs/<org>/invitation` (GitHub also emails it), then reloads the dashboard. Signing in again is not needed: access is checked on every read.

**Owner, not a collaborator on the control repository.** A collaborator on `pxl-classroom-control` alone sees the dashboard and the roster, but every student repository stays a 404 to them, and reopening a locked repository needs admin on it (RUNBOOK §6.15). Owner is what the lecturers already on a course hold.

**What a lecturer sees before this is done.** The org still appears in their switcher if they have any repository in it, and accepting an assignment to try it out is enough. With write on the hub they are told that the org *"is set up, but not for this account"* and asked to find an owner, with the budget owner from `participating-orgs.yml` named. Without hub write they see the lecturer-view refusal. Neither screen offers Setup Organization: running it again changes nothing, because access comes from the organization and not from the hub.

**One consequence to know about:** an owner cannot be frozen at a deadline, so a lecturer who accepted an assignment to test it keeps push access to that one test repository. System Health reports it, and RUNBOOK §3.5 is the check before an exam.

---

## 2. Per-org budget policy

Each participating org must have:

- A named human **budget owner** (`budget_owner_login` in `participating-orgs.yml` - GitHub login).
- A configured **Actions spending limit** in GitHub UI (≥ recommended floor in §1.3) - the hard stop.
- **Billing alerts** at 50% / 80% / 100% routed to the budget owner - early warning.

Beyond GitHub's own limit/alerts (which are EUR-based), PXL Classroom runs its own **weekly per-SKU threshold check** that fires before the EUR cap is hit. See §6 for tuning the thresholds. The two systems are complementary:

- **GitHub's spending limit** stops Actions when EUR is exceeded. A blunt, after-the-fact cutoff.
- **PXL Classroom's weekly check** warns the budget owner on Monday morning when *any* repo's actual usage (minutes, storage GiB·h, etc.) crosses a configured threshold. Catches outliers - e.g. a repo accumulating storage with zero CI activity - that the EUR view hides.

The hub side itself has no per-org cost (public repo). Everything billed lives in the participating org and is bounded by the limit there.

---

---

## 3. When onboarding or permissions fail

### 3.1 Setup Organization fails: "The permissions requested are not granted to this installation"

`setup-org.yml` mints a token scoped to `organization_administration: read` before it creates any org state. A 422 at that step means the permission is missing - it is **not** about repository access or org membership. Fix in order:

1. **App owner** (owner of `PXL-Digital-Application-Samples`): `https://github.com/organizations/PXL-Digital-Application-Samples/settings/apps/pxl-classroom-provisioner/permissions` -> **Organization permissions** -> **Administration: Read-only** -> **Save changes**. Verify with `gh api apps/pxl-classroom-provisioner --jq .permissions` (`organization_administration: read` must appear).
2. **Each org owner**, including the org being onboarded: `https://github.com/organizations/<org>/settings/installations` -> **pxl-classroom-provisioner** -> **Review request** -> approve. While there, set **Repository access** to **All repositories**.
3. Re-run **Setup Organization**.

`weekly-usage-report.yml`'s `app-declaration` job catches this drift within a week of it appearing; run `node scripts/check-app-declaration.mjs` locally for the same answer immediately (no token needed).

Step 2 alone never works if step 1 was skipped: an org owner can only approve permissions the App declares. Until then `weekly-usage-report.yml` runs in degraded mode - it mints a token without the billing scope, annotates a warning, and skips the usage report for that org rather than failing every org's matrix leg.

### 3.2 The App declares permissions nothing uses

`check-app-declaration.mjs` compares **both** directions. It reports what the App is *missing* - a feature that cannot work - and what the App *holds and no code asks for*, because that is blast radius: every permission on the provisioning App is inherited by anyone who obtains its private key.

Run `node scripts/check-app-declaration.mjs` for the current answer; no token needed.

The App's permissions page has four collapsible sections, and **which section a permission lives in decides who has to approve a change and where you click**:

| Section | Count | Contains |
|---|---|---|
| Repository permissions | 9 + 1 mandatory | `actions`, `actions_variables`, `administration`, `checks`, `contents`, `issues`, `pull_requests`, `secrets`, `workflows` (+ `metadata`, mandatory, cannot be removed) |
| Organization permissions | 2 | `members`, `organization_administration` |
| Account permissions | 1 | `emails` |

> [!CAUTION]
> **"Administration" is a label in BOTH the Repository and Organization sections, and they are different permissions.** Repository → Administration (`administration: write`) is what creates student repositories and manages collaborators - **breaking it breaks provisioning for every cohort**. Organization → Administration (`organization_administration`) is the billing one, and is the one to downgrade. Check which section you are in before touching anything labelled Administration.

**Two permissions are held above what the code uses, deliberately.** `excessDeclaredPermissions` would otherwise report them every week for ever, and a permanent amber beside real findings is how a check stops being read - so the exceptions are written into `lib/audit.mjs` with their reasons rather than left to the report:

| Permission | Section | Held at | Code needs | Why it is held |
|---|---|---|---|---|
| `members` | Organization | write | read | `unfreezableAcceptorsFinding` lists `GET /orgs/{org}/members?role=admin` to find acceptors who are org owners and therefore cannot be frozen at a deadline. `write` keeps `roster_mode: org_member` restorable, since that mode enrols by org invitation and genuinely needs it. **Nothing in this codebase writes org membership** - that GET is the only membership call in the source. |
| `organization_administration` | Organization | write | read | Read covers Enhanced Billing and `default_repository_permission` on `GET /orgs/{org}`. ARCHITECTURE §11.2.1's org-scoped lockdown needs **write**, and every installed org has already approved it, so the feature is unblocked; narrowing would re-block it. |

Both are held for the same reason: **a reduction is instant, and an increase needs every org owner to approve.** A permission a designed feature will need is cheaper to hold than to re-acquire.

> [!IMPORTANT]
> **Check the code before removing a permission, never the changelog.** Deleting `roster_mode: org_member` removed the *enrolment* use of `members`, not the *diagnostic* one - and dropping it would not even have gone red, because an unreadable owner list yields **no check at all** rather than a failing one. A control that silently stops existing is the failure mode this whole section guards against.

When the check does report a genuine excess, fix it in **one** of two ways, both legitimate:

- **Narrow the App**: `https://github.com/organizations/PXL-Digital-Application-Samples/settings/apps/pxl-classroom-provisioner/permissions`, remove or downgrade the permission, **Save changes**.

  **This costs nobody a click.** GitHub's own wording: *"If you remove permissions or webhooks from your GitHub App, the changes will take effect immediately"* - whereas adding one means *"each account where the app is installed will need to approve the new permissions"*. So a reduction lands on every installation at once with no approval round; org owners may receive an informational email, but there is nothing for them to action and nothing breaks while they ignore it. Account-level permissions clear the same way, and need no owner at all.

  This asymmetry is worth remembering in the other direction: the day something genuinely needs a NEW permission, every org owner has to click *Review request* before that org works again, and the feature is dead on the ones nobody chases. That is what `check-installation-approvals.mjs` exists to see (§6.6).
- **Or add it to `MANIFEST_APP_PERMISSIONS`** in `lib/audit.mjs` with a comment naming the caller, if something really does use it. This is what happened to `actions_variables: write` - genuinely required by the five broker variables `publish-assignment.yml` writes (and since 2026-10-15 by `PXL_DEADLINE`, which provisioning writes on a student repository), and simply never written down. The check is what forces that constant to be a truthful inventory instead of a partial one.

---

### 3.3 "Student pages of `<org>` are not being updated"

Posted on the hub's alert issue (with the watchdog's alerts) when a Pages deploy could not read that organization. Its student pages are kept exactly as they were last published, and every other organization's are updated, so nothing is broken for anyone yet - but new assignments, changed deadlines and new teams in that organization do not reach its students.

1. The alert says why. A 403, or "answered not found, although it had student pages", is almost always the App's repository access: `https://github.com/organizations/<org>/settings/installations` -> **pxl-classroom-provisioner** -> **Repository access** must include `pxl-classroom-control` (**All repositories** is simplest). "The PXL Classroom App is not installed on it" means it was uninstalled from an organization still listed as participating: install it again, or remove the organization (§4).
2. A 5xx is GitHub. Check `https://www.githubstatus.com`. The watchdog deploys again by itself, ten minutes after the deploy that kept the organization and up to three times in a row; it stops there, because a fault that outlasts three deploys is not GitHub having a bad minute.
3. Once fixed, the next deploy (any publish or acceptance, or the watchdog within half an hour) updates its pages; or run **Deploy frontend to Pages** by hand.

The alert repeats at most once a day per organization, and is not posted at all when `pipeline_alerts.level` is `off`.

### 3.4 Nobody can accept: GitHub Actions does not run on the broker

Students see *Accepting this assignment is not working yet* after three minutes; System Health shows *Acceptance has run on the broker* in red; the nightly notice says *Nothing has ever run on broker-...*; or publishing refuses with *GitHub Actions is switched off*.

1. An organization owner switches Actions on (§1.1.2). If only the broker has it off, it is `https://github.com/<org>/broker-<assignment>/settings/actions`.
2. The requests already sent do not run by themselves. Press **Retry** for each student the notice lists (Retry runs on the hub and does not need the broker), or ask them to accept again from their link.
3. Check one student's Retry answer on the Organization page, then open System Health: *Acceptance has run on the broker* turns green after the next acceptance. The pages are kept from the newest successful deploy of **Deploy frontend to Pages** on `main`, whose copy of the site is kept for 30 days. If there is none to keep them from, the deploy fails as it always did, and the previous site stays live.

## 4. Removing an organization

1. Edit `participating-orgs.yml` on the `participating-orgs` branch - remove the org's entry, commit.
2. Uninstall the App from the org (org owner) -> org Settings -> Integrations -> PXL Classroom Provisioner -> Uninstall.
3. Decide what to do with the data:
   - **Keep:** leave `<org>/pxl-classroom-control` and every `<org>/pxl-classroom-archive-<assignment-id>` in place. They remain readable to org members.
   - **Archive:** rename them to indicate they're decommissioned.
   - **Delete:** delete the repos. Preserved submission evidence is lost - be sure.

   Archives are per assignment, so `pxl-classroom-archive-` is the prefix to list:

   ```bash
   gh repo list <org> --limit 200 --json name --jq '.[].name | select(startswith("pxl-classroom-archive"))'
   ```

   A pre-2026-08-26 org may also hold the single `pxl-classroom-archive`, which holds every cohort finalized before that date. It has no prefix suffix, so the command above still lists it - and it is the one archive that cannot be retired per cohort.

---

## 5. Security incident response

### 5.1 Compromised App private key

1. App settings -> Private keys -> **Revoke** the leaked key.
2. Generate a new key, download the PEM.
3. Update `PXL_APP_PRIVATE_KEY` on the hub's **`provisioning` environment** (Settings -> Environments -> provisioning), **not** at repository level (INSTALL.md §3.4). A repository-level copy is readable by every job that does not name the environment, which is the exposure the environment exists to prevent; `tests/workflow-hardening.test.mjs` fails CI when such a job appears. `PXL_APP_CLIENT_ID` does not change and stays a repository secret on purpose - a client id is not secret and already ships in the SPA bundle.
4. No per-org change needed - installations re-mint from the new key automatically.
5. Investigate the leak vector before re-enabling workflows.

### 5.2 A student repo was accidentally made public

1. Org Settings -> Repositories -> set the repo private again.
2. Open the repo -> Settings -> check for any forks created while public; coordinate with the student.
3. If the repo contained secrets, treat as a leak: rotate.

### 5.3 Malicious acceptance burst

A bot fires many brokers from many accounts. A migrated broker triggers on an **opened issue** and verifies the signed invitation before minting anything, so an attacker without the link costs one boot on a free public runner. One published **before** signed acceptance still triggers on a **star** and verifies nothing, which makes an un-migrated assignment the cheaper target - migrating it (INSTALL.md §3.3) is the durable fix.

1. Edit affected `assignments/<id>.yml` - set `state: closed`. Acceptance handler rejects new attempts on closed assignments.
2. Optionally lower `max_acceptances` to the current accepted count.
3. Set the broker's `INVITE_ENABLED` variable to `false`. It is read in the workflow's job-level `if`, so GitHub skips the run without allocating a runner (ARCHITECTURE §4.3.2). Archiving the broker repository also works, but the variable is reversible in one click.
4. Reconcile in the editor to identify any provisioned bot repos; delete them in bulk.

### 5.4 Hub workflow file was modified by a fork PR

**Branch protection is not what stops this.** INSTALL.md §5 deliberately configures no PR-review and no status-check requirement - verified live: `required_pull_request_reviews` and `required_status_checks` are both null, and what is enforced is force-push and deletion blocking. What actually stands in the way is that merging needs **write access** on the hub repo, and GitHub holds workflow runs from a first-time fork contributor until someone approves them. If such a PR did merge, assume compromise:

1. Revert the malicious commit.
2. Force-rotate the App key (§5.1) on the assumption the workflow exfiltrated it.
3. Audit `git log` for any subsequent commits made under the bot identity.

### 5.5 Control-repo data corrupted

Control repos are Git. Recovery is `git reset --hard <good-commit>` followed by `git push --force-with-lease`. Be careful: any acceptances or observations recorded after the good commit are lost. Prefer `git revert` for individual bad commits.

### 5.6 `participating-orgs.yml` encoded as UTF-16 (or has a BOM)

Symptom: `get-participating-orgs.mjs` and `get-budget-owner.mjs` fail with `... is UTF-16 LE. Re-encode as UTF-8 (LF, no BOM) ...`. Cause: an editor (often on Windows) saved the file in UTF-16. Subsequent appends from a Linux runner produce a mixed-encoding file.

Recover:

```
git fetch origin participating-orgs:participating-orgs
git checkout participating-orgs
iconv -f UTF-16LE -t UTF-8 participating-orgs.yml | sed -e '1s/^\xef\xbb\xbf//' -e 's/\r$//' > new && mv new participating-orgs.yml
git add participating-orgs.yml
git commit -m "Re-encode participating-orgs.yml as UTF-8"
git push origin participating-orgs
```

Verify: `file participating-orgs.yml` reports `ASCII text` or `UTF-8 Unicode text`, no `BOM`. `setup-org.yml` now normalises automatically going forward - this recovery is only needed once.

### 5.7 A broker the nightly could not close

Symptom: the nightly's *Find finalizable* step says `<id>: the broker is still not closed after 3 attempts - not retrying`. Finalizing an assignment sets its broker's `INVITE_ENABLED` to `false` and then deletes the broker App's key from it (`scripts/close-acceptance.mjs`); three nights of failing to do that, and it stops trying, because a broker key on a public repository is not something to retry quietly for ever.

Close it by hand, in this order - the door first, then the key, or the broker still accepts and can no longer dispatch:

1. On the broker repository (`<org>/broker-<id>`): **Settings → Secrets and variables → Actions → Variables**, set `INVITE_ENABLED` to `false`.
2. Same page, **Secrets**: delete `PXL_BROKER_PRIVATE_KEY` and `PXL_BROKER_CLIENT_ID`.
3. In the org's control repository, delete `lockdowns/<id>/broker-closed.json`. The next nightly then finalizes once more, finds both done, and records it.

```bash
gh api "repos/<org>/broker-<id>/actions/variables/INVITE_ENABLED" --jq .value
gh api "repos/<org>/broker-<id>/actions/secrets" --jq '.secrets[].name'
```

`false` and no secret is closed.

---

## 6. Weekly usage tracking - tuning thresholds

The system warns when any repo crosses a per-SKU threshold. Three layers of configuration; first match wins:

### 6.1 Where thresholds live

| Layer | File | When to use |
|---|---|---|
| **Global** | `limits.yml` (hub root) | The default. Edit when a new SKU appears in the weekly reports, or when a default needs adjusting for the typical course. |
| **Per-org** | `participating-orgs.yml` -> `orgs[i].overrides` | An entire org has a different profile. Example: an Actions-heavy course org gets a higher `Actions Linux` budget across the board. |
| **Per-repo** | `<org>/pxl-classroom-control/limits-overrides.json` | One specific repo is an outlier. Example: `pxl-sweeper-HanneloreRamakersPXL` accumulates artifacts as a feature; raise its `Actions storage` limit. |

### 6.2 Example: silence one noisy repo's storage warning

```json
{
  "schema_version": 1,
  "repos": {
    "pxl-sweeper-HanneloreRamakersPXL": { "Actions storage": 672 }
  }
}
```

Commit to `<org>/pxl-classroom-control/limits-overrides.json`. The next Sunday's report respects the override; the dashboard tile turns green. The unit is GB-hours and a week is 168 hours, so 672 is 4 GB held all week. A limit below what the global default allows makes the warning stricter, not quieter.

### 6.3 SKUs you'll see

GitHub's Enhanced Billing API returns SKUs as data - the catalog isn't fixed. Common ones for PXL Classroom orgs:

| SKU | Unit | Typical usage |
|---|---|---|
| `Actions Linux` | Minutes | Student CI |
| `Actions Windows` | Minutes | Windows-specific courses |
| `Actions macOS` | Minutes | Rare |
| `Actions storage` | GigabyteHours | Artifact retention (build outputs, test reports) |
| `Packages storage` | GigabyteHours | Container images pushed by student workflows |
| `Packages data transfer` | Gigabytes | Pulls of org-hosted packages |
| `Git LFS storage` | GigabyteHours | Large binary assets in repos |
| `Git LFS bandwidth` | Gigabytes | LFS object downloads |
| `Codespaces compute` | Hours | If your org enables Codespaces |
| `Codespaces storage` | GigabyteHours | Codespace prebuilds |

Add an entry to `limits.yml` for any SKU you want thresholded. SKUs without a configured threshold are recorded in the report but never flagged. The `Actions` minutes of a public repository, the hub included, are recorded with no limit and shown as *Public repo: free*: GitHub does not charge for standard runners there, so only a per-repo override can flag them.

### 6.4 Cadence

- **Sunday 22:00 UTC** the weekly cron fires.
- Report is written to the org's control repo even when nothing is over threshold (so the dashboard always has the latest data).
- If anything is over: comment posted to the **"PXL Classroom - Weekly Usage Report"** issue with `@budget_owner_login`. GitHub emails the budget owner via their notification settings.
- The workflow run exits non-zero on overrun -> red X in the Actions tab.

### 6.5 Manual rerun

Need a fresh report mid-week:

- From the SPA: the Usage pages (`/dashboard/<org>/usage` and `/usage`) have a **Generate report now** button while empty and a **Regenerate now** button once a report exists.
- Or Actions -> **Weekly Usage Report** -> Run workflow (optionally scope to one `org` input).

The SPA adds a correlation ID to each dispatch and watches that exact Actions run every five seconds. It reads the report only after the run completes, stops immediately on failure/cancellation, and reports a completed run that produced no new report as a billing-access error instead of polling stale JSON for 5-10 minutes.

### 6.6 If you change App permissions (re-approval flow)

Whenever the App's permission set widens - for example, adding `organization_administration: read` for the weekly usage report, or `actions: write` so the Admin UI can dispatch hub workflows (`publish-assignment.yml`, `retry-acceptance.yml`, `weekly-usage-report.yml`) directly from the SPA - every already-installed org needs to opt back in.

1. Update the manifest in `frontend/src/views/SetupView.vue` **and** widen the live App at `github.com/organizations/PXL-Digital-Application-Samples/settings/apps/pxl-classroom-provisioner/permissions`. The manifest only applies at App creation; editing it does nothing to an App that already exists. Verify with `gh api apps/pxl-classroom-provisioner --jq .permissions` before telling anyone to approve.
2. Each org owner: open the org's installed-apps page (`github.com/organizations/<org>/settings/installations`) -> PXL Classroom Provisioner -> click **Review request** and approve the new permissions. There is no request to review until step 1 lands.
3. Lecturers who were already authenticated keep their previous (narrower) token until it expires (8 h max). Next sign-in mints a token with the new scope.
4. No control-repo or workflow change needed.

Verify with `node scripts/check-app-declaration.mjs` (compares the live App against `MANIFEST_APP_PERMISSIONS`, no token needed) or `gh api /app` - `permissions` should reflect the new set. Lecturers can verify their own token's scope at `https://github.com/settings/applications` -> PXL Classroom Provisioner.

**Verifying step 2 - who has actually approved.** The declaration check above says what the App *asks* for; it cannot say who granted it. An org that never clicked **Review request** keeps the old permission set, so a feature is live on the App and dead on that org with nothing red anywhere. `gh api orgs/<org>/installations` answers only for an owner **of that org**, so chasing it by hand stalls at the orgs you do not own - on the 2026-08-25 `members` + `organization_administration: write` rollout that was 4 of 11.

Run **Actions -> Weekly Usage Report** and read the `installation-approvals` job, or wait for the Sunday cron. It mints an App JWT, walks `GET /app/installations` (every org at once), compares each installation against the App's live declaration, and sorts the result into three:

| Class | Reported as |
|---|---|
| A **participating** org that has not approved | `::error` naming the org and its Review-request URL - fails the run |
| A participating org with **no installation at all** | `::error` - nothing can be provisioned there |
| An installation **not in `participating-orgs.yml`** | `::notice` - named, but does not fail the run |

The third class exists because the App is publicly **listed**: hub-and-spoke needs it to be, since each course org is a separate organization and a private App can only be installed on the account that owns it. So any GitHub account can install it, and one unrelated org did on 2026-08-22. It grants them nothing in a PXL org, and failing every Sunday over an org nobody can make approve anything would make the check unreadable.

It reports `DID NOT RUN` rather than a false all-clear when the credentials are absent or the API is unreadable, and if `participating-orgs.yml` itself cannot be read it warns and treats **every** installation as participating - over-reporting rather than silencing real gaps. Locally:

```bash
PXL_APP_CLIENT_ID=... PXL_APP_PRIVATE_KEY="$(cat key.pem)" node scripts/check-installation-approvals.mjs
```

**Recent re-approval triggers in this project:**
- `organization_administration: read` - current Enhanced Billing endpoint requirement, used by the weekly usage report. This is an organization permission and is distinct from repository `administration: write`.
- `actions: write` - `workflow_dispatch` from the Admin UI / Usage view. Without it the SPA's "Generate now", "Publish", and "Retry acceptance" buttons return 403 (`Resource not accessible by integration`). GitHub gives the same answer when the signed-in account has no write on the hub, so on a refusal the SPA reads that account's permission on the hub and the message says which of the two it is, naming the account (`frontend/src/lib/dispatch-failure.js`). A message that names an account is fixed by signing in with the right one or giving that one write, not by changing the App.

## 7. Verification checklist (after major changes)

Run periodically, especially after touching workflows or App settings.

- [ ] `pxl-classroom audit --org <org>` is clean - it now covers the two rows below automatically (App declaration and repository access), and whether GitHub Actions is allowed in the org (§1.1.2).
- [ ] `node scripts/check-app-declaration.mjs` is clean - the live App's permissions match `MANIFEST_APP_PERMISSIONS` in `lib/audit.mjs` in **both** directions, plus account `emails: read` (§3.2).
- [ ] `gh api /app/installations` shows the hub installation scoped to `repository_selection: selected, repositories: [pxl-classroom]`.
- [ ] Each participating org's installation shows `repository_selection: all`.
- [ ] `participating-orgs.yml` matches the set of orgs where the App is installed.
- [ ] `gh api /repos/PXL-Digital-Application-Samples/pxl-classroom/branches/main/protection` matches INSTALL.md §5: force-pushes and deletions blocked (incl. admins), no PR/status-check requirements.
- [ ] No `.github/workflows/` directory exists in any `<org>/pxl-classroom-control` repo.
- [ ] The two device-flow URLs are never fetched outside the proxy helper - `git grep "github.com/login" frontend/src/` shows them only as the `DEVICE_CODE_TARGET` / `TOKEN_TARGET` constants `proxiedPost` appends to a proxy. (This item used to read "`git grep corsproxy.io` in `frontend/src/` returns no matches", which could never pass: `auth.js` has always carried the default proxy. `tests/cors.test.mjs` and `tests/cors-proxy-config.test.mjs` cover the real invariant.)
- [ ] `git grep '@v[0-9]\+ ' .github/workflows/` returns no matches (all third-party actions SHA-pinned).
- [ ] Each participating org has `budget_owner_login` set in `participating-orgs.yml`.
- [ ] App permissions include `organization_administration: read` and System Health reports **Enhanced Billing Usage API** healthy.
- [ ] Every participating org's **base repository permission** is `none` (`gh api orgs/<org> --jq .default_repository_permission`). System Health Tier 1 reports it: `read` is a warning, `write`/`admin` a failure. It grants students nothing today - they are repository collaborators, not org members - but it is a floor beneath lock-down's demotion the moment anyone is enrolled through membership, and at `read` it exposes the private control repo (roster, reports) to every member. Fix under **Settings → Member privileges → Base permissions**, or `gh api -X PATCH orgs/<org> -f default_repository_permission=none`.
- [ ] Before an exam deadline, confirm no accepted student is an organization owner - that is a lecturer's check at a deadline rather than a maintainer's after a change, so it lives in [RUNBOOK.md](RUNBOOK.md).
- [ ] App permissions include `actions: write` (required for `workflow_dispatch` from the Admin UI / Usage view).
- [ ] `limits.yml` exists at hub root and validates against `schemas/limits.schema.json`.
- [ ] Cold-load an invitation link `https://<pages-host>/pxl-classroom/<org>/i/<invite-token>` lands on AssignmentView with the right assignment resolved.
- [ ] The Instructor Notifications issue exists and is open in each control repo.

---

## 8. Dependency updates (Dependabot)

Every Monday, Dependabot opens pull requests against the hub for its npm packages (`/`, `/cli`, `/frontend`) and for every action the hub pins. These are the only pull requests this repository takes; everything else is committed straight to `main`. The configuration is `.github/dependabot.yml`.

What arrives:

| Pull request | Subject |
|---|---|
| All npm minor and patch updates, across the three packages | `fix(deps):` or `chore(deps-dev):` |
| ESLint, `@eslint/*` and `eslint-plugin-*` majors, together | `chore(deps-dev):` |
| One per other npm major version, across the three packages | `fix(deps):` for a runtime dependency, `chore(deps-dev):` for tooling |
| All action updates, majors included | `chore(deps):` |

A release is not proposed until it is 7 days old. Security updates for an advisory arrive on their own, as soon as it is published, and are not held back. Starter code under `templates/` is not watched: a bump there changes what students receive. `@types/node` majors are never proposed: they move by hand, together with `engines` and CI's `setup-node`.

Dependabot creates its branches through its own bypass on the `Block ad-hoc branch creation` ruleset (INSTALL.md §3.4). If an update run in the Actions tab lists pull requests as `created` and none exist, check that bypass first: the run does not report the refusal.

### 8.1 Merging one

1. **Wait for CI on the pull request.** The unit, end-to-end and lint jobs run on Dependabot's pull requests exactly as on a push to `main`. Do not merge a red one.
2. **For a major, read the release notes** Dependabot quotes in the pull request. The suite covers what this system does with a dependency, not everything a major can change.
3. **A fix the update needs is pushed to the pull request's own branch**, never to `main` and never on a new branch. Two cases so far: an action update that fails `tests/dependabot-config.test.mjs` has moved a hub pin without the same one in `acceptance/broker-workflow.yml` (Dependabot normally updates both, through `/acceptance`), and a major whose code changes (the ESLint 10 upgrade). **Author every commit you push there, merges included, with your GitHub noreply address** (`<id>+<login>@users.noreply.github.com`, shown under GitHub Settings → Emails). Squash and merge turns each commit's author into a `Co-authored-by` trailer on `main`, which cannot be removed, and `tests/commit-trailers.test.mjs` refuses a real mailbox there; the same test fails the pull request's CI first if you forget. In PowerShell:

   ```
   git fetch origin <branch>
   git switch <branch>
   # make the change
   git -c user.email=<id>+<login>@users.noreply.github.com commit -am 'chore(deps): <what the fix does>'
   $env:GITHUB_TOKEN=""; git push origin <branch>
   ```

   CI runs again on the push.
4. **Merge with Squash and merge**, keeping the title. The title becomes the commit subject, and Dependabot has already written it as a type the release reads. `fix(deps)` releases a patch; `chore` releases nothing.

## 9. The beta channel

A second copy of the web app, built from the `beta` branch, lives at `https://<pages-host>/pxl-classroom/beta/`. It is for trying a UI change against the real organizations before it reaches everyone. How it is built is ARCHITECTURE.md §10.8.

**It is production.** Same sign-in, same courses, same students: an assignment saved in the beta is saved. Signing out in the beta signs out every tab of the live app too. Try risky changes on `pxl-classroom-testbed` first.

**It is switched off** (since 2026-10-07, while no beta is in use): nothing builds or deploys it, and the beta path shows "No beta is published right now". Switch it on first: the hub's **Settings** -> **Secrets and variables** -> **Actions** -> **Variables** -> **New repository variable**, name `BETA_CHANNEL`, value `on`. Delete the variable to switch it off again.

**Start one.** Only a repository admin can create the branch (the `Block ad-hoc branch creation` ruleset). In PowerShell:

```
git switch -c beta main
$env:GITHUB_TOKEN=""; git push origin beta
```

The push runs **Deploy beta channel**, which runs **Deploy frontend to Pages** on `main`. About two minutes later the beta is live, with a yellow **Beta** strip and its commit on every page. Every later push to `beta`, and every production deploy, republishes it.

**What it refuses.** The beta build fails, and the beta path shows "No beta is published right now", when `schemas/` on `beta` differs from `main`. Make the schema change on `main`, then `git merge main` on `beta`. Production deploys either way.

**What it does not do.** CI does not run on `beta`: run `npm run lint`, `npm test` and `npm run test:e2e` locally before pushing. Links the beta hands out (invitations, confirm-email) point at the live app, so students never land on the beta.

**Finish one.** Merge it into `main` with a normal merge (`git switch main; git merge beta`), push `main`, then delete the branch: `$env:GITHUB_TOKEN=""; git push origin --delete beta`. The next deploy replaces the beta with the "no beta" page. Commit subjects on `beta` go into the release like any other, so they follow the same rules. Delete the `BETA_CHANNEL` variable too, unless another beta follows.
