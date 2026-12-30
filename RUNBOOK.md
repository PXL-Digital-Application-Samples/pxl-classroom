# PXL Classroom - Runbook

> [!IMPORTANT]
> **Not what you are looking for?**
> - **Adding a course or academic-year organization** (e.g. `PXL-2TIN-DevOps-2627`) → [ADMIN.md §1](ADMIN.md#1-onboarding-a-new-organization-per-org). You do **not** need a new frontend or a new GitHub App: PXL Classroom is multi-tenant, and one hub serves every organization.
> - **Standing up the whole system from scratch**, once, for the institution → [INSTALL.md](INSTALL.md).
> - **Budgets, usage thresholds, App permissions, security incidents** → [ADMIN.md](ADMIN.md).

What the system *is* → [ARCHITECTURE.md](ARCHITECTURE.md). Why a rule exists → [LESSONS.md](LESSONS.md). Known infrastructure gaps → [OPEN-ITEMS.md](OPEN-ITEMS.md).

## What do you want to do?

**Setting up an assignment**

| | |
|---|---|
| Create the template repository | [§1.1](#11-create-the-template-repository) |
| Define the assignment | [§1.2](#12-define-the-assignment) |
| Reuse the groups from an earlier group assignment | [§1.3](#13-reuse-the-groups-from-an-earlier-group-assignment) |
| Publish it, and share the link | [§1.4](#14-publish), [§1.5](#15-share-the-link) |
| Give a colleague who teaches the course access to it | [ADMIN.md §1.6](ADMIN.md#16-give-a-lecturer-access-to-a-course-organization) |
| Import a roster, or run without one | [§6.4](#64-importing-a-roster) |
| Set up autograding | [§6.12](#612-autograding) |

**While it runs**

| | |
|---|---|
| Watch for problems | [§2.1](#21-the-instructor-notifications-issue), [§2.2](#22-the-dashboard) |
| A student you did not expect is on the list: who joined last | [§2.2](#22-the-dashboard) |
| A student says "I clicked Accept and nothing happened" | [§3.6](#36-student-says-i-clicked-accept-but-nothing-happened) |
| A student deleted their repository | [§3.1](#31-student-deleted-their-repository) |
| A student changed their GitHub username | [§3.13](#313-a-student-changed-their-github-username) |
| **Fix a mistake in the assignment after students accepted** | [§6.13](#613-correcting-an-assignment-after-students-have-accepted) |
| Run System Health / one-click fixes | [§6.14](#614-pre-flight-diagnostics-system-health--1-click-auto-fixes) |

**Around the deadline**

| | |
|---|---|
| Grant one student an extension | [§3.2](#32-grant-an-extension) |
| Decide whether late work counts | [§3.4](#34-deciding-what-happens-to-late-work) |
| **Before an exam: check nobody in the cohort is an org owner** | [§3.5](#35-before-an-exam-deadline-nobody-in-the-cohort-may-be-an-organization-owner) |
| Lock deadlines at the instant rather than overnight | [§4.1](#41-the-deadline-sentinel) |
| The nightly finalize failed | [§3.7](#37-nightly-finalize-failed) |

**Afterwards**

| | |
|---|---|
| Read the autograder scores | [§6.12](#612-autograding) |
| Open and review the Feedback PRs | [§6.10](#610-feedback-prs) |
| Download every submission | [§6.11](#611-bulk-submission-download--preservation-status) |
| Promote the students who accepted onto the roster | [§6.5](#65-promoting-accepted-students-onto-the-roster) |
| Retire a finished assignment | [§5](#5-retiring-a-finished-assignment) |

---

## 1. Creating and publishing an assignment

Done by a lecturer.

### 1.1 Create the template repository

1. In your organization, create a new repository whose name starts with `template-` (e.g., `template-automation-pe-1`).
2. Settings -> General -> tick **Template repository**.
3. Add starter code, `.github/workflows/` for the student's own CI, and assignment instructions. Anything you commit here becomes the student's starting point. **It needs at least one commit**, even when students are meant to start from nothing: GitHub cannot create a repository from an empty one (`422 Could not clone: <owner>/<repo> is empty.`), so every acceptance would fail. A README is enough. The form warns about an empty template and publishing refuses it.

**No starter code at all? Do none of the above.** In the assignment form, under the template box: *Nothing to start from?* -> **Create a blank starter**. It creates `starter-<slug>` in your organization with a README in it, already ticked as a template, and fills the field in - the three steps above in one click, with the commit and the checkbox both right. Students then begin from an empty project, which is what GitHub Classroom's "no starter code" did. If a repository of that name already exists it refuses rather than using it, because a repository called `starter-portfolio` may belong to last year's `portfolio` assignment; pick it in the list yourself if it really is the starter code you meant. Offered on a new assignment only, and a lecturer who is not allowed to create repositories in the organization gets the manual route above instead.

**A template in another organization must be PUBLIC.** You can name one by typing `owner/repo` into the template box - a shared starter maintained once and used by several course organizations is a supported setup, and it does not matter who owns it. But it has to be public. PXL Classroom creates student repositories as an app installed on *your* organization, and that app cannot read a private repository anywhere else - not even one you own, and not even when the same app is installed on the other organization too. The form refuses it while you type, and publishing refuses it again; the alternative is a private repository you can see perfectly well and every student's acceptance failing. Make it public, or copy it into your own organization.

**And it has to stay that way for as long as students are still accepting.** Both checks run while you are setting the assignment up - nothing looks at the template again between publishing and a student clicking Accept. If the owner makes it private, deletes it, or unticks *Template repository* mid-cohort, every acceptance from that moment fails: the student waits and then times out, and you get a *"Failed to provision repo"* comment on the tracking issue. If the repository is replaced by a new one with the same name, that is caught - the assignment records the template's id and refuses rather than handing later students different starter code - but it is still caught one student at a time. A template you do not control is worth a word with whoever does before the deadline.

**A git exercise: every branch with its history.** Normally a student gets the template's default branch as one fresh commit, which is what almost every assignment wants. For an exercise with prepared branches to merge, rebase or repair, open **Advanced** in the assignment form and tick **Give students every branch and its full history** (while it is on, a line under the template box says so): each student repository then gets every branch, tag and commit of the template, with the same history, so the branches merge into each other. What else changes with it (students can read everything ever committed to the template, only the default branch is graded and archived, hand-in messages, workflows, Sync Starter Code) is the manual's topic **Every branch and its history** (`MANUAL.md`), which is also the help the checkbox opens: one list, read from the form.

**A fork can be a template.** GitHub's repository search omits forks unless the query says `fork:true`, which the picker's query carries. If a template still does not appear, the other cause is **search indexing lag** on a brand-new repository - type `owner/repo` into the box directly, which probes the repository via the REST API instead and works immediately.

Step 2 is the one people miss, and it is the most common reason the editor's template list is empty: a repository that is not ticked as a **Template repository** does not appear in the `template:true` search the picker runs, whatever it contains. The form says so in place now - an organization with no templates gets the explanation and a link to `https://github.com/organizations/<org>/repositories/new` rather than one line assuming you know what a template is. The text box stays usable in that state on purpose: typing `owner/repo` by hand is the only way to name a template in another organization, and the panel probes it live and reports back.

### 1.2 Define the assignment

1. Open the dashboard: `https://<pages-host>/pxl-classroom/dashboard/<org>`.
2. Sign in with device flow.
3. Click **New assignment** and fill the form. (Later, an assignment's settings are its **Settings** tab; a draft is in the **Drafts** row at the top of the list, and clicking it opens them.)

**Pick the template first and most of the form fills itself.** The fields are in the order the values derive: the template's repository name becomes the Title, the Title becomes the slug, and the slug becomes the Repository name pattern. Each is only filled while still empty, so anything you type yourself is left alone.

| Field | Note |
|---|---|
| Template repository | pick from template repositories in your org (repositories marked as templates on GitHub). **Fill this first** - it prefills the three fields below it |
| Title | shown to students. Prefilled from the template's repository name |
| Repository name pattern | must contain `{github_login}` (individual) or `{team_slug}` (group), e.g. `linux-processes-{github_login}` or `group-project-{team_slug}`. This is the name students see, and it is the key the collision check uses (§5.1) |
| Slug | not a field you fill in: shown under the pattern as a derived value, with **Edit** beside it. It names `assignments/<id>.yml`, the public `broker-<id>` repository students open to accept, and your own link to this assignment - so it is worth reading, and almost never worth changing. Fixed once the assignment exists, because changing it would orphan the YAML file. It is **not** in the student's invitation link, which is a token |
| Students work | **Alone** (1 student per repository) or **In teams** (multi-student collaboration per repository with `max_team_size`, optional `min_team_size` under-capacity warning, and self-service team creation toggles) |
| Opens at / Accept until / Deadline | local time, automatically converted to UTC for storage. **Accept until** is optional: the moment nobody new can accept, while the work stays due at the deadline (an invitation that closes a week in, the work due a week later). Empty means students can accept until the deadline. It must be after the open date and not after the deadline. Under each of the two deadline boxes the editor says how far it is from the open date (*7 days after it opens*; the deadline also says how long after acceptance closes). A student who missed it is let in by moving it later and pressing Save: nothing else changes, and their page offers Accept again once the page students open has caught up (*Editing it once it is published*, §1.4). That is on an assignment that is still published; one you stopped with **Stop accepting** also needs **Reopen for acceptance**. After it, a student who was sent an invitation before is offered **Send my invitation again** on their page, which sends an expired repository invitation anew (GitHub's expire after seven days); while their invitation is pending the page also offers **Send it again** under it, until the deadline. Joining or switching to a team after it is refused like any new acceptance. The deadline must be after the open date; a deadline in the past shows a warning (the next nightly run would finalize immediately) |
| Who may accept / When accepting, students | Two questions. **Who may accept**: *Anyone with the link* (default, up to the cap) or *Only students on the roster*. **When accepting, students**: *confirm their PXL email address* (default) or *just click Accept*. Stored as `roster_mode` and `require_claim`: anyone + email is `open` with `require_claim: true`, anyone + click is `open`, roster + email is `claim`, roster + click is `enforced`. *Anyone with the link* is safe because the link itself is the gate: the broker verifies the student's signed acceptance at the edge, so someone without the link gets nothing whatever this says (ARCHITECTURE §4.3.2). With the roster and *just click Accept*, the login must be in `students/roster.yml`. The form then shows the live roster count and links to the **Roster** page: `No students imported yet - nobody can accept`, `213 students on the roster`, or - when the `github_login` column is still empty - `213 students on the roster, but none has a GitHub username yet - nobody can accept`. That last one is the trap: `github_login` is optional in the CSV and is the only field acceptance matches on, so a roster imported before students hand in their usernames blocks everybody. |
| Max acceptances | guardrail: cap on accepted students (default **50**; leave empty for **no cap at all** - nothing substitutes a number for you; 0 is rejected). Mandatory under `open`, which is the default (§6.4). |
| After the deadline | **Pushing stops** by default: the submission branch is locked at the deadline and students keep their repository, Actions, secrets and runners. *Nothing is locked* lets late commits count; *The repository becomes read-only* also takes Actions, secrets and runners away. Preservation happens whichever you choose. §3.4 is the whole picture. |
| Open a draft Feedback PR for each student | optional - creates a protected `pxl-baseline` branch at provisioning (see §6.10) |
| Autograding | optional - one line showing what is configured (`Off`, `3 checks · run on your machine`, `2 checks · run in student repos`) with **Set up** / **Edit** / **Remove** beside it. Everything else is in the modal behind it (see §6.12). |
| Submission ref (under **Advanced**) | the branch collected, locked at the deadline and graded. Student repositories are created with the template's **default branch only**, so this must name that branch: a new assignment fills it in from the template (`refs/heads/master` for a `master` template) unless you type your own. A ref naming any other branch shows a warning under the template, and publishing refuses it. |

4. The editor validates against `assignment.schema.json` and commits `assignments/<id>.yml` to your control repo via the Contents API with your own lecturer token. **Save as draft** keeps it invisible to students.

### 1.3 Reuse the groups from an earlier group assignment

Students should not have to re-form the same teams for every group assignment. Seeding copies an existing grouping into the new assignment; each student then confirms their group with one click instead of picking a team.

1. Create and **save** the new group assignment first - teams are stored under its ID, and the seed reads its team size and repository pattern, so the button stays disabled while the form has unsaved edits.
2. Open the assignment's **Teams** tab (or the group section of the editor) and click **Copy teams**.
3. Pick a source:
   - **A previous group assignment** - the normal choice. It carries the *final* membership, including switches and dropouts, so always seed from the most recent grouping rather than from the first one.
   - **The Team column of the imported roster** - for the first group assignment of a course, when you already have the groups elsewhere. Fill `team_slug` / `team_name` via the Roster page's CSV import (§6.4) first.
4. Review the plan. It lists every team and its members before anything is written, and refuses outright if:
   - a team is larger than the new assignment's maximum team size (raise the maximum or split the team - members are never dropped silently);
   - the new assignment shares a repository name pattern with the source. **Fix this one before anything else**: both assignments would resolve to the same repository names, and provisioning would hand students the previous assignment's locked-down repository instead of a fresh one;
   - the pattern has no `{team_slug}`.
5. Warnings do not block. Expect them for students who left the roster, students who are on it but not in *this assignment's* cohort (`not-in-cohort` - add them under **Who is this assignment for**), teams below the minimum size, and teams students have already formed in the new assignment (those are kept untouched - seeding never overwrites real membership).

**Under `pre-assigned`, seeding is not optional.** Acceptance reads the team manifests and nothing else - not the roster's `team_slug` column, which carries no assignment and would otherwise pre-assign a student in December because of a September import. A pre-assigned assignment published without seeded teams turns everyone away with `rejected:no-assigned-team`, unless you ticked *Let students with no assigned team form their own*.
6. Applying writes every team in one commit and dispatches `regenerate-dashboard.yml`, which is what makes the teams visible to students. Nothing is published while the assignment is still a draft, so seed, review in the Teams tab, adjust, and publish.

Afterwards the Teams tab shows a "carried over from …" line, a standing "N students of this assignment have no team" line naming who is left to place by hand, and - once the assignment is published - dimmed members with a per-team "N not accepted yet" count.

**Seeded the wrong source?** The Teams tab's **Undo copy (N)** button (or `pxl-classroom teams unseed --assignment <id>`) deletes the carried-over teams in one commit. It only ever removes teams that came from a seed, have no repository, and have no member who has accepted; anything a student has already joined is kept and reported in the confirmation. On a draft that is all of them, which is why reviewing before publishing is the cheap moment to change your mind. **Seeding is not enrolment**: the repository is created when the first member accepts, and each other member only gets access once they accept too.

**Changing a team by hand.** On the Teams tab, **Manage** opens a team; under each member it says whether they *have the team repository* or *have not accepted yet*.

- **Move to…** puts one student in another team in one step. The question before it says what happens to their access in this case: they lose the old team's repository at once, and get an invitation to the new one that they accept on GitHub. **Moving someone into a team that has no repository yet leaves them with none** until they open the invitation link and accept again - tell them. A student who never accepted has nothing to lose.
- **Remove** takes a member off the list; nothing changes until **Save Changes**. An empty team is deleted from the same dialog (**Delete team**).
- **Rename team** (top of the dialog) changes a team's name, and with it the name of the repository it will get, while nobody in it has accepted. The box shows that repository name as you type. Once a member has accepted it says why not: the repository already carries the old name. Above the table, a line says whether students see the new name yet, read from the student page itself; **Check again** reads it again, and **Update the student pages** rebuilds them if they are still behind.
- A student whose roster row has **no GitHub username yet** (only an email address) cannot be placed, because a team stores usernames. They are listed greyed, and the tab offers **Copy confirm-email link**: once they confirm their address, they can be placed (press Refresh). On a draft there is no link yet; it exists once the assignment is published.
- A member whose username is **not a GitHub account** (a typo) had no access to remove, and removing them says so rather than reporting a failure. The Roster tab asks GitHub before storing a username: **Add student** refuses one that is not an account, and a CSV import marks it before you commit.

Headless equivalent:

```bash
pxl-classroom teams seed --org <org> --from <previous-assignment-id> --to <new-assignment-id> --dry-run
```

Drop `--dry-run` to apply. `--from-roster` uses the roster columns instead; `--yes` skips the confirmation prompt when the plan has warnings; `--no-publish` skips the dashboard regeneration (the teams then stay invisible to students until it runs).

**Students with no carried-over group** - late enrollers, Erasmus arrivals, anyone whose partners all dropped out - depend on the assignment's formation mode:

| Formation mode | Unassigned student sees |
|---|---|
| Self-service (default) | The normal join/create tabs. Nothing to configure. |
| Pre-assigned, "Let students with no assigned team form their own" **off** | "No Pre-Assigned Team - contact your instructor". You add them from the Teams tab. |
| Pre-assigned, that box **on** | The join/create tabs, exactly like self-service. |

Under self-service, a carried-over group is a strong default rather than a lock: the student can still use **Choose a different group**. Under pre-assigned, they cannot, and a request naming another team is rejected server-side.

**A student in the wrong team, or with a typo in its name, fixes it themselves.** Under self-service, while the assignment is accepting (until the acceptance deadline where it has one, else the deadline), their assignment page says *Wrong team, or a typo in the name?* right under the team name, with **Switch team**. That opens the team list: they join another team (with its code, where codes are on) or start a new one with the right name. Tell them: *open your assignment page and press Switch team*. When the switch leaves their old team empty and nobody pushed anything to its repository, the team and its repository are removed by themselves, so the name is free again. A team with work in it stays, empty, until you delete it on the Teams tab. That holds with feedback pull requests and with the template's full history too: what decides is who pushed, by GitHub's push log, and where the log does not go back to the repository's creation the team stays rather than risk someone's work. You only need **Move to…** on the Teams tab after the deadline, under pre-assigned teams, or for a student who will not do it. A student you move gets a GitHub invitation to the new team's repository; until they accept it, their page names the team and its members and links to that invitation (`https://github.com/<org>/<repository>/invitations`), which is also what to send them if they ask.

**Join codes.** With **Joining a team needs a code from someone in it** ticked (on by default for a new group assignment), a team a student creates gets a six-character code such as `K7P-4QX`. The creator sees it on their page at once, while the repository is still being made, and gives it to their teammates; joining that team, or switching into it, asks for it. Without it nobody can join, so strangers stay out of a team.

- **A student lost the code:** the Teams tab shows each team's code under its name. Read it out to them, or **Move to…** them in yourself.
- **Teams you make or seed have no code** and anyone can join them, as before. So do teams students made before you ticked the box.
- **Unticking the box** opens every team at once; ticking it again closes the teams that have a code.
- **A typo** is caught on the student's page before anything is sent. A refusal there means a real code that was not this team's, and shows as *did not have the team's join code* in your notices.
- **A team everybody left** disappears from the students' list but keeps its repository and its code: a former member gets back in by typing its name again (their browser kept the code), anyone else is told the name exists and picks another. To give it to someone new, **Move to…** them in.

### 1.4 Publish

In the editor -> click **Save & publish** in the bar at the bottom of the window (on an existing draft, the **state button** at the top -> **Publish** does the same). The button says *Checking…*, then *Saving…*, the moment you press it. Then four steps are shown at the top of the form, and the same step in short in the bar at the bottom: **1. Saved**, **2. Set up on GitHub**, **3. Student site updated**, **4. Live**, each finished one with how long it took. It usually takes 3 to 4 minutes in total, and the line says how long so far. When GitHub is slow to start something, the line says how long it has waited and links GitHub's status page: nothing is wrong on your side, and leaving the page does not stop it. If GitHub could not put the student page live, it is tried again automatically. If the student pages were updated and this assignment's page is still not among them a few minutes later, the line says that and links the run; tell your administrator if it stays that way. A publish that did not finish says so, links its run and stops checking: publish again, or open the run to see why. After 30 minutes the page stops checking and says so.

Once it is published, its **Settings** tab - the last tab of the assignment's page - is the same form, with a list of its sections on the left to jump between them, and a *Broker* section at the end holds **Republish broker**. Save, Cancel and Troubleshoot are the bar at the bottom of the window; Cancel undoes what you changed and stays on Settings.

**Is it saved?** Nothing you change is saved until you press **Save**. While something is waiting, the bar says *Unsaved changes* and the Settings tab has a yellow dot, also when you are looking at Progress or Grading; your edits stay there until you come back. A new assignment's bar says *Not saved yet* until its first save. (*Draft* is something else: a saved assignment that students cannot open yet.) Leaving the assignment, switching organization or signing out with unsaved changes asks first, and *Cancel* in that question keeps you where you were with your edits. **Stop accepting**, **Back to draft** and **Archive** will not run while changes are unsaved - save or cancel them first - so a state change never saves something you did not mean to save. Every change of state - Stop accepting, Back to draft, Archive, Reopen, Delete, Lock everyone out now - is the **state button** at the top of every tab of the assignment (it shows *Draft*, *Not open yet*, *Accepting*, *Acceptance closed*, *Deadline passed*, *Closed* or *Archived*). Past the deadline it offers **Move the deadline…** instead of Reopen, because nobody can accept after the deadline, and **Stop accepting** then only marks the assignment closed. Past only the acceptance deadline it offers **Reopen for acceptance**, which lets students who accepted send their invitation again while nobody new can accept, and **Move the acceptance deadline…** beside it; saving a closed assignment keeps it closed, so after moving the date press **Reopen for acceptance** to let new students in. **Stop accepting** past the acceptance deadline also stops students who accepted from sending their invitation again. **Lock everyone out now** is offered past the deadline until its lock has run.

**Editing it once it is published.** **Save** commits the change and rebuilds the page students open. The acceptance check uses the change immediately; students see it a few minutes later (the regeneration and frontend deploy from §1.5), usually 3 to 4. The page tells you when: it compares the page students open with what you saved, every time the assignment opens, so it is right after a refresh too.

- *Students see what is saved* at the top of **Settings**: they have your change.
- *Students still see the version before your last save: updating the student site (2 min so far…)*, at the top of every tab, with the steps on Settings and which fields differ (*deadline: students see 12 Oct 2026, 22:30, saved 14 Oct 2026, 22:30*): wait; it goes away by itself.
- *… and nothing is updating it now*, with **Update the student page now**: ten minutes on, students still have the old version and nothing is running. Press it; if it comes back, tell your administrator.
- *Saved, but starting the student page update failed*, with **Try again**: the save did land, the rebuild did not start.

So after changing who may accept or what they are asked, such as choosing *confirm their PXL email address*, wait until the page says students see it before testing the link yourself, or you will be refused for a field the page has not shown you yet. **Stop accepting**, **Reopen for acceptance** and raising the cap behave the same way.

The date boxes are drawn by your browser in its own language, so a browser in US English shows *AM/PM* and month first. The line under each box gives the same moment in 24-hour time; to change the boxes themselves, put English (United Kingdom) or Nederlands first in your browser's language settings.

If the workflow dispatch fails (typically 403 - you're not a hub collaborator, see ADMIN.md §1.4), the panel automatically reverts the assignment to **draft** so the YAML never claims "published" while no broker exists. Fix hub access, then publish again. If the workflow itself fails or refuses, it puts back the state the assignment had before you pressed the button (draft, closed or archived) and never demotes one that was already published.

**A closed or archived assignment saves as it is.** Its button is **Save**, not *Save & publish*: fixing something in a closed exam does not reopen it. Reopening is the state button's **Reopen for acceptance**. A finished assignment (deadline passed, submissions locked) is refused before anything is written, with the reason: move the deadline into the future first.

**Delete draft** is offered only on a draft that was never published. A draft that was published before (**Back to draft**) has a broker and possibly students, so it offers **Delete assignment…**, the full delete.

This dispatches `publish-assignment.yml`, which:

- Mints the invitation (a P-256 keypair and a nonce) and writes it to the assignment in the control repo. Republishing reuses both, so links already handed out keep working.
- **Refuses a finished assignment** - one whose deadline has passed and whose submissions were locked. Publishing turns acceptance back on and puts the broker's key back on a public repository, which is what the nightly switched off when it finished the assignment. To reopen one, move its deadline into the future and save: a save that moves the deadline out of the past publishes, so acceptance is on again.
- Creates `<org>/broker-<id>` (public).
- Pushes the broker's `acceptance-trigger.yml` workflow.
- Sets five variables on the broker: `ASSIGNMENT_ID`, `CONTROL_ORG`, `INVITE_PUBKEY`, `INVITE_NONCE`, `INVITE_ENABLED`.
- Flips `state` from `draft` -> `published` in the control repo.
- **Enables the nightly workflow and the deadline sentinel** (`daily-activity.yml`, then `deadline-sentinel.yml`). From here on the nightly cycle is active for your org, and deadlines lock at the instant rather than on the next nightly (§4.1).

### 1.5 Share the link

**Give it about three minutes after publishing before you hand the link out.** Measured 2026-09-07: publishing takes ~33s, then the dashboard regeneration it triggers ~45s, then the frontend deploy that puts the card on Pages ~62s, plus CDN propagation - a little over two minutes end to end. The link exists immediately, but a student who opens it before that last step finishes sees nothing.

Publishing days or weeks ahead is safe and is the better habit for an exam: `opens_at` is enforced when a student accepts, so a link that leaks early hands out nothing, and the invitation token stays valid for about a year.

The student-facing URL is the invitation link: `https://<pages-host>/pxl-classroom/<org>/i/<invite-token>`. It cannot be constructed from the assignment id - the token is minted at publish time and recorded in the control repo (ARCHITECTURE §4.3.2).

**Where to find it.** In two places, and you never have to open the settings to reach it:

| Where | What you get |
|---|---|
| The **Invite link** button at the top of every tab of the assignment | The link and its status (the live accepted count feeds it), then **Copy invite link**, **Open invite link**, **Copy confirm-email link** and, on a published assignment, **Regenerate link…** |
| Each published card on the dashboard | A copy button |

The link is shown shortened to the host and the organization, then `/i/…`: the rest is a secret key, so it is never on screen or on hover. Copy puts the full URL on the clipboard and Open follows it. The status line underneath is what a **student** would see if they opened it right now: `Live`, `Opens <date>`, `Closed`, or `Cap reached`. If it says `Published, but no link`, the invitation was never minted - republish (§1.4).

That's the only URL students need. They open it, sign in, click Accept, wait ~30 seconds, get a repo link.

---

## 2. Day-to-day monitoring

### 2.1 The Instructor Notifications issue

Each org's control repo has an open issue titled **PXL Classroom - Instructor Notifications**. The system posts (or updates) a comment for each significant event:

| Event | Meaning |
|---|---|
| `provisioning-failed` | A student accepted but the repo wasn't created. Most often: GitHub rate limit during a burst. The student retries by opening their invitation link again. **The same event also reports a repository that exists but was not recorded** - the comment says so and names the student: they can work, but are missing from your student list and would be left out at the deadline. It is posted when an acceptance could not write its record, and again by the nightly run for any student repository it finds with no record. **Where the student's own acceptance attempt is on record from the last week, the nightly presses Retry for them itself** (at most five a night) and the notice says so: they are gone from the next night's list if it worked, and the Organization page shows the hub's answer beside them if it did not. You press Retry for the rest. **A student who already has another repository on record is not pressed for**, and the notice names both: Retry would only hand the recorded one back. This happens after a GitHub rename (an old-name repository on record, a new one made under the new name). The recorded one is the one PXL Classroom collects, locks and grades. Open both: if the student's work is in the other one, ask them to push it to the recorded one; then delete or archive the unused repository on GitHub, and the notice clears the next night. On the Organization tab such a line says the student is on the list already, links the repository on record, and has no Retry button. **A line no GitHub account can be found for** has no Retry either and says so: no account has that name and no record says which account it was, or the account on record was deleted, and Retry can only stop. Open the repository; if nothing in it is needed, delete it on GitHub, and the line clears the next night. **On the Organization tab** the nightly's list (*Repositories nobody recorded*) shows each repository with a link to it and to its assignment, what to do about that one, and **Retry @student** where Retry can work: it adds the student and keeps their repository and their work, and after the deadline it asks first. After the click the line says it is waiting, then what the hub answered: the student is on the list, or *Not added* with the reason and what to do, or that the retry failed. Wait for that answer before marking the notice dealt with. On an assignment that asks students to confirm their email address, Retry still works for a student the hub accepted before and whose records were lost: they are added with no address stored, which the report shows as missing. A student the hub never accepted is not added that way; ask them to open the invitation link and accept with their address. A repository that is your own test acceptance says so: nothing needs doing for students; delete it on GitHub if you do not need it. One whose assignment no longer exists has no list to be added to. **The nightly also posts acceptances that got no answer at all** (*"A student's acceptance got no answer"*): GitHub dropped the request, never ran it, or stopped it before it finished. Each line names the student, when they tried, and what to do - for an individual assignment press **Retry** or ask them to accept again; for a group assignment ask them to join their team again from their link (§3.6). |
| `acceptance-rejected` | A student was turned away - not on the roster, not in this assignment, outside the window, or the cap is full. **You do not have to come here to see these:** the assignment's own page counts them and names the reasons in plain language, which is where to look first. Deduped per assignment+login+reason, so a student retrying the same closed door updates one comment rather than adding another. |
| `collection-failed` | The nightly collect step couldn't reach a student's repo. Usually transient. |
| `deadline-gap` | An observation gap straddles a deadline. Reduces evidence quality; mention in grading. |
| `missing-access` | The reconcile step found a repo where the student's admin grant has been revoked. |
| `unexpected-deletion` | A repository the records name answers "not found": it was deleted, or PXL Classroom can no longer see it. Posted by the nightly run, one comment per organization listing every such repository with its students, updated rather than repeated - only while the assignment is not finished for that student (their deadline has passed and the lock has run): after that nothing more is collected or graded, and it stays in the run log only. See §3.1. |
| `late-activity` | Activity observed after the deadline. Reports include details. |
| `preservation-failed` | The archive copy of the deadline SHA didn't succeed. |
| `run-failed` | The nightly run itself did not finish, so collection, lock-down, preservation and reporting may all be incomplete and the dashboard is stale. Every other row here is the system reporting about a student; this one is the system reporting about itself, and it exists because a run that died before reaching its notify step used to say nothing at all. One comment per organization, updated rather than repeated. Nothing is lost - a failed leg retries on the next run - so act on it if it appears twice. |

Make this issue your daily checklist. The **Organization** tab shows the ones that need you, from the last 14 days; press **Dealt with** under one you have handled, and it leaves the list for every lecturer of the organization (it is a 👍 on the comment, so it is visible on GitHub too). A notice the nightly posts again with the same content stays dealt with; one with something new comes back. *N notices marked dealt with* at the bottom lists them, with **Not dealt with** to take your own mark back.

### 2.2 The dashboard

Same Pages URL: `/dashboard/<org>`. Per-assignment overview, per-student table, search and filter by status, CSV/JSON export.

The dashboard reads the **aggregate** `reports/dashboard.json` from your control repo in one fetch with your lecturer token. It refreshes when the nightly run completes or when a student accepts (both trigger `regenerate-dashboard.yml`).

**A student you did not expect is on the list.** On the assignment's **Progress** tab, click the **Acceptance** heading: the table sorts by when each student accepted, newest first, so whoever joined last is on top. Hover their *Repository ready* to see the date and time. Click again for the earliest first; students who have not accepted stay at the bottom either way. Their repository and the Confirmed address column (when the assignment asks for one) say who it is.

---

## 3. Edge cases

### 3.1 Student deleted their repository

The nightly run posts `unexpected-deletion` in Instructor Notifications, naming the repository and its students. Until something changes nothing in it is collected, and at the deadline nothing is locked, archived or graded.

**Deleted by mistake:** an owner of the organization can restore it for 90 days. This is GitHub's page, not PXL Classroom's (GitHub has no API for it): open `https://github.com/organizations/<org>/settings/deleted_repositories` (the notice links it), click **Restore** beside the repository, then **I understand, restore this repository**. It can take up to an hour after the deletion to appear there. Measured on the testbed (2026-11-14): it comes back with the same name and id, its commits, its template link and its pending invitations, so the records that name it are right again. The next nightly run reads it and stops reporting it; press **Dealt with** on the notice.

**Deleted on purpose:** nothing is needed. The notice stays while the records name it.

To give a student on an individual assignment a new repository instead:

1. In the control repo, delete `repositories/<id>/<login>.json`.
2. (Optional) delete `acceptances/<id>/<login>.json` if you want them to re-confirm acceptance.
3. Ask the student to open their invitation link and accept again. The acceptance handler re-provisions because the registry no longer shows them.

### 3.2 Grant an extension

1. Open the assignment's **Progress** tab (`/dashboard/<org>/<assignment-id>`) and click the **···** action on the student's row.
2. Fill: new deadline, reason. The login comes from the row, so there is nothing to type from memory - the editor's own copy of this form was deleted for that reason (ARCHITECTURE §10.1.1).
3. The modal shows any extension already in force, then commits `overrides/<id>/<login>.json` (validated against `override.schema.json`), appending to the existing history rather than replacing it.
4. The next nightly run recomputes `effective_deadline_at` for this student, or the lecturer can trigger a Refresh in the assignment detail view to reclassify and commit the updated status immediately; the dashboard updates after `regenerate-dashboard.yml` runs.
5. **Their own page shows it at once.** The new deadline is written to the student's repository, the only place their page can read it (the control repository is not theirs to read), and the toast says whether that worked. Opening their **···** again says what their page shows: *Their own page shows this deadline*, or that it does not yet, with **Send it to their page**. A student who has not accepted yet gets it when they accept - before the class deadline: nobody can accept after it, an extension included, because acceptance is judged by the assignment's deadline. After it, **Retry acceptance** in their **⋯** gives them their repository, and the next nightly check locks it, or leaves it open until their own deadline. Only the date reaches them, never the reason.

**Grant it before the deadline passes.** While the extension runs, the nightly finalize leaves that student's repository open and records them as `deferred` in `lockdowns/<id>/lockdown-record.json` - everyone else is locked at the deadline as normal - and the assignment stays "active" so `daily-activity.yml` keeps observing their work. Once the extension expires, the assignment is re-queued automatically and that student is locked down, preserved and reported (ARCHITECTURE §6.2.2).

On a **group** assignment an extension granted to one member applies to the whole team, because they share one repository.

To see who is deferred, open `lockdowns/<id>/lockdown-record.json` in the control repo: deferred students carry `deferred_until` and a null `snapshot_sha`, and `deferred_count` sits beside `locked_count`.

## 3.3 An extension granted after lock-down does not reopen the repository

**In the minutes between the deadline and the lock, it does.** With the deadline sentinel on, pushing stops at the deadline and the lock record is written 5 to 10 minutes later. An extension granted in those minutes, or the deadline moved later, is read from GitHub when the lock is planned, and asked again just before the lock record is written, which is saved at once: those students are not locked, the stop is taken off them until their own deadline, and they are locked then. A deadline moved later before the lock is written takes the stop off the whole cohort when the save publishes; if that publish fails, its run says which students still cannot push, and **Republish** tries again.

**Grant extensions before the deadline wherever possible.** Granted afterwards, the override is recorded and the report classifies their submission against their own deadline, but the lock that holds them stays, whichever it is: a student whose submission was already frozen is not deferred, and nothing queues a pass for them. To let them push, use **Reopen** (§6.15) rather than GitHub: it picks the right inverse and records who did it and why.

To see who is deferred, `lockdowns/<id>/lockdown-record.json` gives deferred students a `deferred_until` and a null `snapshot_sha`.

## 3.4 Deciding what happens to late work

One question in the assignment form, **After the deadline**, with three answers. Each answer sets two stored fields, `late_policy` and `lock_down_enabled`; the table names both so a stored assignment can be read back.

| Answer | Stored as | At the deadline |
|---|---|---|
| **Pushing stops** (default for new assignments) | `block`, `false` | The submission branch is locked with a ruleset. Students keep their repository, Actions, secrets and runners - they simply cannot push, force-push or delete that branch. The submission is the last commit before the deadline. |
| **Nothing is locked** | `report`, `false` | Nothing is blocked. Late commits are part of the submission and flagged in the report. |
| **The repository becomes read-only** | `block`, `true` | The branch is locked as above, and the student is also demoted, losing Actions, secrets, environments, runners and settings until you reopen the repository. |

**An older assignment may show a fourth answer, *Read-only, but late work still counts*** (`report`, `true`, which is also what an absent `lock_down_enabled` means). The student loses the repository's tooling at the deadline, and work they pushed before the lock landed **still counts**, because nothing reconstructs the branch under `report`. Both 2026 exams ran on it. The form shows it only on an assignment that already holds it, so opening and saving one changes nothing; it is not offered for new ones.

Two things to tell students honestly:

- **The lock lands at the deadline** - the deadline sentinel arms for every published assignment and locks at the instant - **or at the next nightly run if the sentinel misses.** Anything pushed in between is filtered out: the submission falls back to the last commit *committed* before the deadline. That date comes from the student's own machine (`GIT_COMMITTER_DATE`), so it reconstructs the ordinary case correctly and is not evidence in a dispute.
- **A student who only pushed after the deadline has no submission.** That shows in the run as a no-submission, not an error, and does not fail the cohort's nightly.

Check what actually applied in `lockdowns/<id>/lockdown-record.json`: `lock_method` is `org-ruleset`, `ruleset`, `demotion` or `none`, per student as well as per run. A `demotion` under "Pushing stops" means the ruleset could not be applied - the run log says why, and the old behaviour is the floor.

**To let one student push again, use Reopen (§6.15) rather than GitHub.** It reads that student's own `lock_method` and applies the matching inverse - an organization ruleset drops their repository id, a repository ruleset is disabled, a demotion restores the assignment's student permission - and a row that also says `demoted: true` (*The repository becomes read-only*) gets the ruleset released and the permission restored. It records who did it, when and why. Doing it by hand records nothing.

**Never delete a `pxl-classroom-deadline` ruleset.** Nothing in this system does, and the reason is that a ruleset re-created later without the App in `bypass_actors` locks *this system* out of the repository along with the student. `enforcement` is a flag; releasing a lock flips it back.

**A student can delete a repository ruleset** - it lives in their own repository and they are its admin. Nothing is lost if they do: preservation has already pushed a copy to the assignment's archive repository, which they cannot touch, and disabling deadline enforcement on your own repository is a deliberate, visible act in a way *"I committed at 22:31"* is not.

An **organization** ruleset lives above the student's repository, so being its admin does not help - and since 2026-09-09 that is **what "Pushing stops" does by default**. One ruleset named `pxl-classroom-deadline-<assignment-id>` covers the whole cohort, targeted by repository id, and one `PUT` releases the lot. There is no control for it on the form: where the deadline locks the branch, the lock goes where the student cannot reach it.

The run says which mechanism it used and why, so a lecturer reading it can tell the default from a choice:

```
[ok] lock scope - organization scope - the default under `does not count` (this assignment does not say)
[ok] lock scope - repository scope - this assignment opts out of organization scope
```

**To go back to a repository-scoped lock**, put `org_scoped_lock: false` on the assignment document. It survives later edits in the editor; nothing in the form can set it again, which is why it is carried rather than rebuilt.

Two things to know about it:

- **There is no control on the assignment form for either answer.** The field is set on the assignment document, or by the migration below. Organization scope has held real cohorts since 2026-10-12; a reopen on one is what `OPEN-ITEMS.md` item 3 still waits for.
- **An existing repository-scoped cohort can be moved** with the **Migrate to organization-scoped lock** workflow (`workflow_dispatch`; `dry_run` defaults to true - run it that way and read what it says first). It creates and verifies the organization ruleset *before* disabling any repository one, then records in the control repo that the organization ruleset is now the lock. Both halves matter: an unrecorded migration leaves Reopen flipping a repository ruleset that no longer holds anything, and the next finalize re-locking per repository.

Measured against a live Team organization before any of this was built: an organization ruleset blocks pushes to the repositories it targets and leaves the rest of the org alone, `PUT` **replaces** the targeted id list rather than merging into it, and any write that leaves a deleted repository's id in the list is refused `422`. A student deleting their repository therefore stops nothing: the lock, **Reopen** and **Lock again** leave that id out and try once more.

## 3.5 Before an exam deadline: nobody in the cohort may be an organization owner

An organization **owner** in the cohort defeats the deadline, and *how* depends on which deadline you set. Both were measured on 2026-09-09.

| The deadline | What an owner in the cohort does to it |
|---|---|
| **The repository becomes read-only** (demotion) | The freeze never holds for them. GitHub grants owners admin on every repository in the org, so the demotion writes `pull`, reads the permission back, gets `admin`, and records `verified: false` - and nothing says so until somebody reads the record afterwards. |
| **Pushing stops** (organization ruleset) | The block *does* hold for them - they get the same 409 as anybody else, and the record says `verified: true`. But administering the organization's rulesets is an owner's power: they can **delete the ruleset**, and that releases **every student in the cohort at once**. |

The second is the worse of the two, and it is the default. One account can undo the whole cohort's deadline in a single call, and the record will say it was locked.

Check it **in advance**, on the assignment: open **System Health** → Tier 3 carries *Cohort Can Be Frozen At The Deadline*. By hand:

```bash
gh api "repos/<org>/pxl-classroom-control/contents/acceptances/<id>" --jq '.[].name' | sed 's/\.json$//' > /tmp/a
gh api "orgs/<org>/members?role=admin&per_page=100" --jq '.[].login' > /tmp/o
grep -Fxi -f /tmp/o /tmp/a    # anything printed cannot be frozen
```

**The exam is not at risk.** The outcome is `partial`, which exits 0, so preservation and reporting still run and every other student freezes correctly. What those accounts can do is keep pushing after the deadline.

Usually the match is you or a colleague testing the assignment - students are added as repository *collaborators*, so a student is an owner only if somebody promoted them, which is why this is a warning rather than a failure. If one of them really is a student, either remove them from the cohort or change their role to **Member** under **People → Role** before the deadline.

### 3.6 Student says "I clicked Accept but nothing happened"

**First, how long have they actually waited?** Provisioning is two chained Actions runs (broker → `repository_dispatch` → hub), so **20 to 40 seconds is normal** and longer is common when Actions is queued. The page says so, counts the elapsed seconds, and updates itself the moment the repository appears - a student who waits 30 seconds has waited a normal amount of time. It also shows which step the request is at (*Request sent*, *Invitation checked*, *Setting up*): if GitHub has not started it after three minutes it offers **Send it again**, and if GitHub stopped it, could not pass it on, or it finished with nothing set up, it says *Your request did not go through* with the same button. Sending it again is always safe - an older attempt that runs later changes nothing - so the answer to "it says did not go through" is to press it. If it keeps happening, look for their run in the hub's Actions tab (below).

**If the page says *Accepting this assignment is not working yet*,** GitHub has never run anything on this assignment's broker: GitHub Actions is switched off for the organization or for the broker, and nobody can accept until an organization owner switches it on (ADMIN.md §1.1.2). The page offers no **Send it again** then, because another request would not run either. Publishing refuses when it can see this, and System Health shows *Acceptance has run on the broker* in red. Once it is switched on, press **Retry** for each student who tried (the nightly notice lists them), or ask them to accept again.

The page only offers a "look for a repository invitation" link when it could **not** read `/user/repository_invitations`. If it *could*, it already knows: a pending invitation puts the student in a state with an in-app **Accept invitation** button, and no invitation means there is nothing to accept. A student who is already an org member or owner is added as a direct collaborator and never receives one.

Possible causes:

- **They accepted but signed out before the SPA could detect the repo.** Ask them to re-open their invitation link. The SPA polls `/repos/<org>/<expected-name>` and `/user/repository_invitations` - if the repo exists, they'll see the link.
- **`provisioning-failed` is in the tracking issue.** Likely a rate-limit during a burst. The student can simply accept again from their invitation link. Alternatively, a lecturer can trigger **Retry acceptance** from the student's row on the assignment's **Progress** tab (the **⋯** button).
- **GitHub never ran it.** GitHub sometimes accepts a request and starts it late, or not at all. That blocks nobody else: every attempt runs on its own, so the student simply accepts (or joins their team) again from their link, and an older attempt that runs later does nothing. Find their run in the hub's Actions tab by its name, `acceptance <org>/broker-<id>#<issue number>`, where the issue number is on their broker issue. The broker issue says how far it got: still titled `pxl-accept:…` means the broker never ran; **Acceptance (not delivered)** means the broker could not pass it on; **Acceptance (processed)** means it was passed on. The nightly lists every attempt from the last day that got no answer on the tracking issue (*"A student's acceptance got no answer"*). **Retry cannot join a team for a student who is in none** - it has no team to put them in - so for a group assignment ask the student to join again from their link.
- **A student says the Accept button does nothing.** If the page reports "GitHub is blocking your request", their GitHub account has been flagged and its content is hidden from everyone but themselves - the acceptance issue is created and removed before the broker sees it. Confirm with `gh api users/<login>`: a flagged account returns 404 to everyone else and 200 to itself. Only GitHub Support can lift it; provision the student manually in the meantime.
  - *Lecturer Retry Flow:* the student comes from the report row, so there is no login to validate; the SPA checks whether the assignment window is closed and warns the lecturer (asking to confirm bypass), triggers `retry-acceptance.yml` with `bypass_window: "true"`, and initiates a background watch (4-minute timeout, polling every 5s) for the workflow run to complete successfully. The toast notifications include a direct link to the running workflow run. A retry the gates refuse (a locked repository after the deadline, a student not on the roster) changes nothing: the student's acceptance and report row stay as they were.
- **Outside `opens_at..deadline_at`, after `accepts_until`, or assignment closed.** The student accept card gates acceptance through the hub's own rule (`lib/acceptance-window.mjs`) and displays early/closed status messages instead of the Accept button; after the acceptance deadline it says so and names the deadline the work is still due at. A student who missed the acceptance deadline is let in by moving it later (Settings, then Save); before the open date or after the deadline, move that date instead. Either way, a retry acceptance lets one student through (it asks before it bypasses the window).
- **Their repository invitation expired.** GitHub's expire after seven days, and the page then shows no invitation to accept. Until the deadline the student presses **Send it again** under *Repository invitation pending*, or, after the acceptance deadline, **Send my invitation again** on the Accept card: the hub takes the same acceptance again and sends a new invitation. A student whose page offers neither (their earlier attempt was refused, or set up nothing) is one for **Retry acceptance**.
- **`max_acceptances` reached.** SPA will say so. Either raise the cap (edit assignment YAML directly or on its Settings tab) or reject. Note the cap is a **guardrail, not an exact seat count**: acceptances are checked and recorded in parallel runs, so a simultaneous burst can land a couple over it. That is deliberate - making it exact would make every acceptance in the cohort wait on every other (ARCHITECTURE §5.4). If you need an exact number, reconcile afterwards rather than relying on the cap.
- **The student is not on the roster.** Under `roster_mode: enforced` (not the default - new assignments are `open`) the acceptance is rejected server-side with `rejected:not-on-roster` (or `rejected:no-roster` if `students/roster.yml` is missing), and the student sits on "Setting up your repository…" until it times out - the SPA cannot read the private roster, so it can't say this directly. Confirm in the hub's Actions tab: the `Accept assignment` run for that student shows the rejection reason in its summary. Fix by importing the roster (§6.4) or, for an assignment with no fixed cohort, switching it to open enrollment (§6.4 -> *Running an assignment without a roster*).

## 3.7 Nightly finalize failed

Check which step failed in the `Daily Activity & Deadline Check` run - the matrix runs one leg per (org, assignment).

- **`3. Preserve` -> `remote unpack failed: index-pack failed`.** The archive push sent an incomplete object graph. Fixed by fetching full history before pushing; if it reappears, verify `preserve/preserve.mjs` is not fetching with `--depth`. Submissions for that assignment were **not** archived - the next nightly run retries automatically (see below); preservation is idempotent (a plain push of the frozen commit to a per-student ref, never `--force`; one already in the archive is skipped).

**Failed finalizes retry themselves.** An assignment counts as finalized only once every locked-down student has a verified `preservation.json`, so a leg that locked down but failed to archive is re-queued on the next nightly run, and the workflow will not self-disable while a leg is failing. Retried snapshots are frozen - a student's late commit can never replace their on-time submission.

Retries stop after 3 attempts (`finalize_attempts` in `lockdowns/<id>/lockdown-record.json`) so a permanently un-preservable repo does not run every night forever. The run log names the assignment and the pending students. After fixing the cause, force another attempt by editing that file and setting `finalize_attempts` back to `0`:

```bash
gh workflow run daily-activity.yml
```
- **`1. Collect` -> `fail:no-repos`.** An assignment nobody accepted. No longer fails the run; if you still see it, the hub is on an older commit.
- **Weekly usage 403 `Resource not accessible by integration`.** Organization `organization_administration: read` is missing/unapproved, or Enhanced Billing is unavailable (ADMIN.md §6.6). The report skips that org; System Health reports the permission drift and probes the live billing endpoint.

### 3.8 The nightly workflow is disabled and a student needs the dashboard updated

Expected: `daily-activity.yml` disables itself when no assignments are active. A re-publish reactivates it. To force one regen:

1. Actions -> `regenerate-dashboard.yml` -> Run workflow -> input: org.

For a forced nightly run:

1. Actions -> `daily-activity.yml` -> enable, then Run workflow.
2. Or from the SPA: while nobody has accepted, an assignment's Progress tab says *No one has accepted yet* with **Refresh now** (dispatches the same workflow scoped to the org and watches for the report to land).

(The publish workflow also enables it, so publishing any assignment also wakes it up.)

### 3.9 The acceptance URL 404s on cold load

Likely the SPA 404 shim isn't routing. Verify `frontend/public/404.html` exists in the deployed Pages output, and that `index.html` has the redirect decoder. Rerun `deploy-frontend.yml`.

### 3.10 Migrating legacy assignments

Assignments created before the `template.{owner,repository}` schema rename may still have the top-level `template_owner` and `template_repo` fields. The synchronous acceptance flow will fail with a `fail:exception` if a student accepts an unmigrated assignment.

To migrate these assignments, use `yq` in your control repository:
```bash
yq -i 'if has("template_owner") then .template.owner = .template_owner | .template.repository = .template_repo | del(.template_owner, .template_repo) else . end' assignments/*.yml
```


## 3.11 "CI results sync failed ... due to API errors"

**Check the rate limit first, and expect it to be fine** - a near-full quota is what rules out the cause the wording implies and points at a permission instead.

The cause is an App permission, and the fix is the re-approval flow of ADMIN.md §6.6. Reading a grade out of CI uses two endpoints, `GET /repos/{owner}/{repo}/commits/{ref}/check-runs` and `GET /repos/{owner}/{repo}/check-runs/{id}/annotations`, and GitHub gates **both** behind the **Checks** repository permission. The dashboard authenticates with a *user-to-server* token from the App, which is capped by what the App declares - so without `checks: read` declared and approved, the sync cannot work anywhere, for anyone, and the message is about a state that will never change on its own.

1. **App owner**: `https://github.com/organizations/PXL-Digital-Application-Samples/settings/apps/pxl-classroom-provisioner/permissions` -> **Repository permissions** -> **Checks: Read-only** -> **Save changes**. Confirm with `gh api apps/pxl-classroom-provisioner --jq .permissions.checks` (must print `read`).
2. **Each org owner**: `https://github.com/organizations/<org>/settings/installations` -> **pxl-classroom-provisioner** -> **Review request** -> approve.
3. Sign out of the dashboard and back in, so the device flow issues a token carrying the new permission. An existing session keeps the old one.

`node scripts/check-app-declaration.mjs` answers step 1 immediately and needs no token; `scripts/check-installation-approvals.mjs` (the `installation-approvals` job in `weekly-usage-report.yml`) answers step 2 for every org at once.

Until step 1 is done the panel says so directly rather than blaming the API. Nothing is ever written on a failed sync - the code refuses to save a partial result, so retrying after the fix is safe.

---

### 3.12 "Invitation Exposure" is failing in System Health

Acceptance opens an issue on the public broker whose *title* carries a `pxl-accept:` value. The broker redacts that title within seconds, so under normal operation there is nothing to find - **a leftover means the redaction did not run.**

A leftover means one of three things:

1. **The broker's redaction step did not run or failed.** Check the broker's own Actions run for that acceptance - `Redact and close trigger issue` on the accepted path, `Reject invalid invitation` on the rejected one. Both need only `issues: write`, which `github.token` on the broker has, so a failure here is a dead run or a workflow predating the step, not a permission.
2. **`INVITE_ENABLED` is `false`.** The job-level `if` skips the whole run, cleanup included, so an issue opened while acceptance was switched off simply sits there.
3. **A run died between the dispatch and the cleanup.**

**Delete the leftovers with your own account**, which must have repository admin - being an org owner is not automatically enough:

```bash
gh issue list --repo <org>/broker-<assignment-id> --state all --search 'in:title pxl-accept' --json number,id
gh api graphql -f query='mutation($id:ID!){deleteIssue(input:{issueId:$id}){clientMutationId}}' -F id=<issue node id>
```

Deleting is manual because an installation token **cannot** delete an issue at any permission level - `deleteIssue` answers `FORBIDDEN: Viewer not authorized to delete` even where the App holds `administration: write`. Do not chase App permissions for this.

**What you do next depends on the assignment's invitation format, and getting it wrong is destructive:**

| Assignment | Sweep says | Then |
|---|---|---|
| Signed (`invite_key`) | **warn** | **Stop. Do not regenerate.** The titles are signatures naming one account, so nothing is exposed, and regenerating would retire every student's link to fix nothing. |
| Legacy (`invite_token` only) | **fail** | Republish with `regenerate_invite: true`. The title *is* the credential, and redaction alone is not enough - a rename stays visible in the issue timeline, so an exposed token must be retired rather than hidden. |

This is the same split `lib/diagnostics.mjs` applies when it raises the finding, and its message says which case you are in.

### 3.13 A student changed their GitHub username

**You do nothing.** Their access, their clones and their repository carry on. The nightly moves their records to the new name, so by the next morning every tab shows it, and the Instructor Notifications issue says who is now who (*`old-name` is now `NewName`*). If the student presses Accept before that, the same move happens on the spot and they get the repository they already have.

- **Their repository keeps its old name.** `lab-3-old-name` stays `lab-3-old-name`, and their page and row link to it.
- **If the notice says an assignment "has records for both" names**, the student accepted under the new name before anything followed the rename, so they hold two records and perhaps a second repository. Nothing was moved in that assignment, and there is no button for this. Look at which repository holds their work, then in the control repository delete `acceptances/<id>/<name>.json` and `repositories/<id>/<name>.json` of the name that does **not** hold it. The next nightly moves whatever is left to the new name, and the empty repository can go.
- **A student who took over someone else's old username** is refused with *uses a GitHub username that another account accepted under*. The record names the account by its id, so they are not given the first student's repository.
- **If that refusal is wrong**, because it is the same person on a new account (the old one deleted and made again under the same name), Retry cannot help: it says the account *could not be read*. In the control repository delete `acceptances/<id>/<name>.json` and `repositories/<id>/<name>.json`, and they can accept. Their repository stays and is handed back, if it has not been locked.

---

## 4. Manual workflow triggers (lecturer-runnable)

All under Actions in `pxl-classroom`.

| Workflow | When you'd run it |
|---|---|
| `publish-assignment.yml` | First publish or republish broker config |
| `regenerate-dashboard.yml` | Dashboard looks stale after a manual control-repo edit |
| `reconcile-registry.yml` | Quick drift check (deleted repos, revoked access) without waiting for nightly |
| `daily-activity.yml` | Force one nightly cycle (collect + finalize) |
| `deadline-sentinel.yml` | Arm the deadline watchers early, off-cadence (see §4.1) |
| `sync-starter-code.yml` | Push a template correction out to student repositories (§6.13) |
| `open-feedback-prs.yml` | Open the draft Feedback PRs headlessly instead of from the tracking page (§6.10) |
| `weekly-usage-report.yml` | Force a usage report off-cadence |

Each of these takes `org` as an input, and most also take `assignment_id` for scoping. Adding an organization is a different job with different inputs - [ADMIN.md §1.2](ADMIN.md#12-run-setup-organization).

### 4.1 The deadline sentinel

Without it, "Pushing stops" locks the submission branch on the **first nightly run after the deadline** and reconstructs the submission with `?until=`. With it, the branch locks at the deadline itself and the run records a five-minute `pushed_at` timeline through the critical window - GitHub's own push timestamps, which a student cannot set, and the only thing that settles an argument about when work landed.

**It ships disabled.** `publish-assignment.yml` enables it the next time you publish an assignment, alongside `daily-activity.yml`. To turn it on now:

```bash
gh workflow enable deadline-sentinel.yml
```

and to turn it off again:

```bash
gh workflow disable deadline-sentinel.yml
```

What to expect once it is on: a run every 4 hours, which does nothing at all unless a deadline falls in the next 4.5 hours. When one does, a job holds a runner slot until that instant. The hub is a public repository, so that time is free (ARCHITECTURE §6.5) - but it does consume a **concurrency slot**, and GitHub Team allows 60. `find-armable.mjs` caps how many are armed per firing (`MAX_SENTINELS`, default 8) and logs what it dropped; anything dropped falls through to the nightly, so the deadline still holds, just later.

Every failure degrades the same way. A dropped cron firing, a killed job, a deadline moved out of reach - all of them leave the nightly finalize doing exactly what it did before. Nothing the sentinel does can make things worse than it not having run.

A network failure while the sentinel installs is tried again by the sentinel itself, up to an hour past the deadline, so a blip at the npm registry does not cost the deadline; any other install failure goes red at once. If a sentinel run is red anyway before a real deadline - the watchdog alerts on a failed run - press **Re-run failed jobs** on it: a watch that starts late still stops writes at once, which is better than waiting for the nightly.

The timeline lands in `lockdowns/<id>/sentinel-<key>.json` in the control repo, beside the lockdown record it explains, with `outcome` (`fired`, `gave-up:runtime`, `gave-up:moved`) and one `pushed_at` sample per poll.

---


---

## 5. Retiring a finished assignment

The reason archives are per assignment (ARCHITECTURE §11.3.1): retiring a cohort is one gesture, and nothing else is in the blast radius.

**Delete assignment** does the PXL Classroom half of this. It is offered on the state button once an assignment is **closed or archived**, or a draft that was published before (a draft that never was gets **Delete draft**) - never while it is still accepting - and asks you to type the assignment id.

What it does, in this order, because the order is the safety property:

1. Reads the evidence, before anything is removed - and, for a published or closed assignment, checks the report was regenerated after the last lock and preservation were recorded. For about a minute after a deadline it has not been yet; the delete then changes nothing, starts the regeneration, and asks you to try again in a minute or two.
2. Enumerates what the assignment owns from **one** recursive tree call. A truncated tree **aborts** the whole thing: deleting from a partial listing strands whatever it did not name, unreachable from any surface because the assignment is gone.
3. Deletes the **broker first**. The nightly finds work by walking `assignments/`, so a record removed while its broker still stands is a public repository nothing will ever close - the rule in AGENTS.md that whatever `publish` switches on, something has to switch off. If the broker will not delete, nothing else moves.
4. **One atomic commit** writes `retired/<id>/` (`report.json`, `report.csv`, `grading.json`, `manifest.json`) and deletes `assignments/<id>.yml`, `reports/<id>.*` and every `acceptances|observations|repositories|lockdowns|teams|overrides|grading/<id>/` path, and drops the entry from `reports/dashboard.json`. Evidence and removal land together or not at all.

`retired/` is outside `CONTROL_SCAFFOLD_DIRS` and nothing iterates it, so a deleted assignment cannot come back as a cohort with no students or a nightly with nothing to do. `manifest.json` records what was removed, when, by whom, and which archive repository still holds the code.

**Student repositories and the archive repository are never touched.** GitHub Classroom's delete takes the student repositories with it; Classroom50's keeps them, and so does this. To finish retiring a course year:

1. Confirm the grades are out of the system and into wherever they live long-term. Deleting the archive destroys the preserved submission evidence for that cohort - `retired/<id>/` still holds the grades and the report, and the lockdown record's `snapshot_sha` and `pushed_at` are gone with the rest, so the content is what you lose.
2. Delete the student repositories for the assignment (`<repository_name_pattern>`).
3. Delete `<org>/pxl-classroom-archive-<assignment-id>`.

Do **not** delete an archive for an assignment whose deadline has passed but whose finalize has not completed - `find-finalizable.mjs` re-queues an assignment while any student with a `snapshot_sha` lacks a verified `preservation.json` (ARCHITECTURE §6.2.1), and it would push the branches back.

**The manifest goes on naming the archive after you delete it, and that is correct.** `retired/<id>/manifest.json` is a record of the deletion, not a live index - nothing regenerates it and nothing is watching the archive. Read `archive_repo` together with `preserved_submissions` beside it: that number is how many submissions were in there on the day the assignment was deleted, so `0` means removing the repository cost nothing, and `12` means twelve are gone. Without it, a reader meeting a 404 years later cannot tell your end-of-year cleanup from a repository name recorded wrongly.

### 5.1 Running the same lab again, or reusing a name

Creating an assignment checks whether it would land on top of an existing one. The check is on `repository_name_pattern`, not on the assignment id: two ids can point at one namespace, and provisioning is idempotent on repository *existence*, so the second assignment hands students the first one's repository instead of a fresh one.

Two things are refused, and both would otherwise fail weeks later, at the deadline:

| What is in the way | What would happen |
|---|---|
| Another assignment already uses that pattern | Whoever accepts second is handed the other assignment's repository, from the first acceptance. |
| `<org>/pxl-classroom-archive-<id>` still exists | It still holds `refs/heads/preserved/<id>/<login>`, and preservation pushes without `--force` on purpose - so the snapshot is rejected at the new deadline, for every returning student. |

Each is named individually, so one pass of cleanup clears both.

**Repositories that already exist do not refuse the save.** Nothing appears on the form while you type. On an **individual** assignment, pressing Save asks you once:

> ⚠ **This name is already in use**
>
> **300** repositories in **PXL-Example** already match `portfolio-{github_login}`.
>
> **When a student already owns one**
> - **Give them the existing repository** - they keep what is in it, and this assignment's starter code is not copied over the top. What you want for work that carries across years, such as a portfolio.
> - **Turn that student away, and tell me** - they are refused by name rather than quietly starting the assignment without its starter code. What you want for a lab or an exam.
>
> *A repository locked by an earlier deadline is refused whichever you pick - the student could not have pushed to it.*
>
> `Cancel`  `Save as draft`

**It is asked once.** Your answer is stored as `existing_repo_policy`, and every later save of that assignment - a title typo, a new deadline, publishing it - is silent. Changing the **pattern** asks again, because that is a different question about a different set of repositories.

The count is the **organization's**, not this cohort's. That is why it does not refuse: at the moment you are naming an assignment, nobody has accepted it, so "300 repositories exist" says nothing about how many belong to a student who will actually take it. Usually the answer is none, or the two or three who are repeating the year. The real check happens at acceptance, one student at a time, where the answer is knowable - see §5.1.1.

**On a team assignment you are not asked, and the answer is always "turn them away."** A repository name is built from `{team_slug}` and carries **no assignment id**, so `grp-team-a` from any earlier assignment is the same name - and that team was different students. Handing it over would give this year's team another cohort's repository with their work in it. An individual name cannot do this: `portfolio-PXL-AnnDeWit` embeds Ann's own login, so the name itself proves whose it is.

If you genuinely want a team assignment to continue from an existing repository, set `existing_repo_policy: reuse` in its YAML by hand. Nothing overrides an answer you gave.

#### 5.1.1 What a student meets when the name is taken

At acceptance, once it knows which student and which repository name, the system asks GitHub what is there:

| What it finds | What happens |
|---|---|
| Nothing | The ordinary path: a fresh repository from the template. |
| A repository frozen by an earlier deadline | **That student is refused**, whatever the assignment says, and the refusal names the ruleset. There is no assignment for which handing somebody a repository they cannot push to is the right outcome. Reopen it (§6.15) or rename it on GitHub, and they can accept. |
| An ordinary repository, individual assignment | Whatever you chose in the dialog. Reused, or that student refused by name. |
| An ordinary repository, team assignment | **Refused**, unless the YAML says `existing_repo_policy: reuse`. The name is another team's. |
| An unreadable answer | Refused, and it says so rather than blaming the repository. A failed read is not evidence the name is free. The student can try again; if it keeps happening for everybody, an administrator should check the App's access to the organization. |

**On a free organization this still works.** Rulesets are a paid feature there, so GitHub answers `403 Upgrade to GitHub Pro` for a private repository's rulesets - which is read as *nothing is frozen*, correctly: no ruleset can be enforcing, so nobody is locked out. Reuse and refusal behave exactly as on Team; only the frozen case cannot arise, because on that plan a deadline lock could not have been applied in the first place.

A refusal here reaches you the same way every other one does - the assignment's detail view, and the tracking issue - naming the student and what was in the way. It is not a red workflow run: a student the system turned away on purpose is an outcome, not a failure.

**The student is never told why.** They see *"Your acceptance was turned away. Your lecturer can see the reason and can tell you what to do next"*, with the assignment, their account and the time underneath so they can tell you which attempt they mean. The reason is not on that screen deliberately: the only channel to it is a label on their own **public** acceptance issue, and a per-reason label would be a filterable public list of which named students are not enrolled.

A **team** repository is shared, so only the first member's acceptance can meet this. For everyone after them the team's own record already names the repository, so nothing is asked at all - including a student joining a team everybody else has left, whose repository is still there.

Reuse is recorded, so you can tell afterwards which students did not start from this year's template: `reused_existing_repo` is a column in the assignment's **Export CSV** and in the nightly `reports/<id>.csv`. It is empty for a student with no acceptance record - which is not the same as `false`.

**What is *not* refused:** an assignment you opened, changed your mind about and deleted before anybody joined. The delete writes `retired/<id>/` unconditionally, so a record exists for a run that never had a repository - you get a note saying a later delete would overwrite it, and the assignment saves.

The same applies once you have cleaned up: the check asks what **exists**, not what once happened. Delete the archive and the name is free again.

**The cheap way is a name that sets this run apart, and it goes in front.** The academic year is a convention that works (`2627-lab-3`). Put it on the end and a *pattern clash* survives it: `{github_login}` matches anything a repository name may contain, hyphens included, so `lab-3-2627-{github_login}` is still inside `lab-3-{github_login}`'s namespace and is refused again. A prefix also sorts one year's repositories together in the organization's listing.

The refusal itself names no replacement, deliberately: any name it suggested would be one it had not checked, and it can be taken too. What you type is checked when you type it.

Editing an existing assignment is checked for one thing only: repointing its pattern at **another** live assignment. Its own repositories and its own archive are its own.


---


## 6. Roster, groups, grading and corrections

**Most of what a lecturer does after publishing lives here, and most of it has both a Web UI and a CLI route:**

| I want to… | Go to |
|---|---|
| Import a roster from a CSV | §6.4 |
| Run an assignment for some of the course, not all of it | §1, **Who is this assignment for** |
| Divide a course into sections, so that list is quick to filter | §6.4, `class_group` in the CSV table |
| Run an assignment from email addresses, or with no roster at all | §6.4, the two sub-sections after the import |
| Turn the students who actually accepted into a roster | §6.5 |
| See or undo a claim binding | §6.6, §6.7 |
| Check an organization's install is healthy | §6.8 |
| Open or review the Feedback PRs | §6.10 |
| Download every submission in bulk | §6.11 |
| Set up or read autograding | §6.12 |
| **Fix a mistake in an assignment students have already accepted** | §6.13 |
| Run System Health and its one-click fixes | §6.14 |

§6.1-§6.3 install and configure the CLI, and are needed only for the CLI route. Everything from §6.4 onwards is a task, and each says which surfaces can do it.

The `pxl-classroom` CLI in `cli/` is an optional power-user surface for the actions that scale poorly through the SPA: CSV roster import, install audits, feedback-PR orchestration, bulk submission download, and autograding. Same App, same device-flow auth, same schemas as the editor.

### 6.1 Install (from a clone of the hub)

```bash
git clone https://github.com/PXL-Digital-Application-Samples/pxl-classroom.git
cd pxl-classroom
npm install                       # installs the CLI workspace as well
npm link --workspace=cli          # exposes `pxl-classroom` on PATH
pxl-classroom --help
```

A `gh extension install` distribution will follow once Phase A stabilises. On Windows, the npm-link form is the supported path until then.

### 6.2 First-run authentication

```bash
pxl-classroom auth login --client-id <Iv23li…>     # Client ID from the App settings page ("About"), the /setup completion screen, or the PXL_APP_CLIENT_ID secret
# -> prints a verification URL + 8-char user code (+ a security notice:
#   authorize only "PXL Classroom Provisioner")
# -> attempts to open the verification page in your default browser
#   (best-effort; on headless shells use the printed URL)
# -> token cached at ~/.config/pxl-classroom/token (0600)

pxl-classroom auth status     # who am I, when did I auth, where is the token?
pxl-classroom auth logout     # wipe the cached token (config is preserved)
```

Set `PXL_APP_CLIENT_ID` in the shell to skip the `--client-id` flag.

### 6.3 Configuration locations

| OS | Token + config |
|---|---|
| POSIX | `$XDG_CONFIG_HOME/pxl-classroom/{token, config.json}` (falls back to `~/.config/pxl-classroom/…`) |
| Windows | `%APPDATA%\pxl-classroom\{token, config.json}` |

Both files are JSON, chmod 0600 on POSIX. Token TTL matches the device-flow OAuth user token (8 h); re-run `auth login` after expiry.

### 6.4 Importing a roster

The lecturer's roster (`students/roster.yml`) is schema v2. Either the SPA's **Roster** page (the organization's dashboard, then **Roster**) or the CLI imports it from CSV.

**Putting students into a class group without a CSV.** Tick the students on the Roster page, type the group in the bar that appears, press **Apply**. It is written in **one commit** for the whole selection, which is the point: setting the group cell by cell is one commit per student, and twenty of those seconds apart is both slow to sit through and how the Contents API comes to refuse a write with a stale sha.

The fast route is the chips: **No group (9)** → the tick box in the table header → type the group → **Apply**. Four clicks for any number of students. The header tick box takes everything the **current filter** is showing, and there is a chip per class group, so moving a whole class from 3A to 3C is the same four clicks.

A selection deliberately survives changing the filter, so "3B plus these four" is one pass - and because that means the selection can include rows you are not looking at, the bar says how many are off-screen and a **Selected (n)** chip shows exactly who. **Remove from group** takes the group off the selection; an empty box never does that, so a half-typed group cannot wipe one by accident.

Class groups are a filter for finding people, never a rule about who may accept - that is the assignment's cohort (§1).

**Sorting.** Click any column heading to sort by it; click again to reverse. Students with nothing in that column sort last in both directions, so sorting by Group is how you find who is still ungrouped. Sorting is a view only - the stored order of `students` is untouched.

**The Number column appears only when somebody has a student number.** `student_number` is optional (see the table below), and on a roster built from addresses it would otherwise be a permanently empty column asking for a value nobody has. Add one through **Edit details** on the row, or a CSV, and the column comes back.

**CSV format** (header row required):

| Column | Required | Notes |
|---|---|---|
| `student_number` | Yes | Institutional SIS ID; treated as a string (preserves leading zeroes). |
| `full_name`      | Yes | Display name. |
| `email`          | Optional | Validated against the `email` format. |
| `class_group`    | Optional | E.g. `3A`. One group per student. **A filter, not a gate** - it decides nothing on its own. The assignment form shows your roster and you tick who the assignment is for; this column turns the chips above that list into `3A · 20`, so taking a whole section is one click instead of twenty. Fill it in when a course runs sections; leave it empty and the picker still works, you just scroll or search instead. For one student, click the **Group** cell on the Roster page rather than re-importing. |
| `github_login`   | Optional | If known up front; otherwise filled at acceptance. |
| `github_id`      | Optional | Integer; pinned to survive renames. Usually filled at acceptance. |
| `active`         | Optional | Boolean (`true`/`false`/`1`/`0`/`yes`/`no`); defaults to `true`. |
| `team_slug`      | Optional | Only used to **seed** a first group assignment (§1.3), and read at no other time. It carries no assignment - one slug per student for the whole organization - so acceptance never looks at it: membership belongs to the assignment, and a later re-import does not move anyone between teams. **A pre-assigned assignment must be seeded before students accept**, or they are turned away with `rejected:no-assigned-team` (or fall through to self-service, if you allowed that). |
| `team_name`      | Optional | Display name for `team_slug`. |

Unknown columns are rejected - the list above is `KNOWN_COLUMNS` in `lib/roster-csv.mjs`. Duplicate `student_number` values are rejected, and so are duplicate `github_login` values: a login identifies a student here just as a number does, so two rows sharing one are two people claiming to be the same account.

**An import updates a student rather than replacing them.** A row is matched to a stored one on **either** identity it carries - the student number or the GitHub login - and the columns your CSV holds are written over that row while everything else stays. So importing a class list over students who were added from their acceptances keeps their GitHub logins, and a `class_group` you set in the table survives a re-import that has no such column. Before this, a CSV naming a student by number could not meet the same student stored by login: the import added one row and removed the other, and if the CSV had no `github_login` column their login was lost.

A CSV **cannot clear a field** - an empty cell and an absent column are the same thing to the importer, so neither means "delete this". Removing a student entirely is what the *Removed* list in the preview is for, and both the panel and the CLI ask before committing one. To clear a single value, edit the cell on the Roster page instead.

**Exporting it again.** The Roster page's **Export CSV** writes the current roster in exactly the format above, so export → edit → import is the way to change a column across a cohort you have already imported - adding `class_group` to divide a course into sections is the usual reason. The file carries a UTF-8 BOM so Excel decodes accented names, and any value that a spreadsheet could read as a formula (beginning `=`, `+`, `-`, `@`, a tab or a line break) is written with a leading apostrophe so a spreadsheet shows it instead of running it. The importer strips that apostrophe back off, and only where the exporter would have added it - a name like `'t Hooft` is left alone (`lib/csv-cell.mjs`).

**CLI flow:**

```bash
pxl-classroom roster import --org <org> roster.csv --dry-run    # preview diff
pxl-classroom roster import --org <org> roster.csv              # commit (asks to confirm removals)
pxl-classroom roster import --org <org> roster.csv --force      # commit incl. removals without prompting (CI)
pxl-classroom roster list   --org <org>                          # tabular view
```

An import whose diff **removes** students prompts for confirmation on a TTY (same guard as the Roster tab); non-interactive runs must pass `--force` to allow removals.

The `--org` value sticks (config remembers it) so subsequent invocations can omit the flag. When the flag is omitted, the CLI prints a reminder to stderr identifying the resolved last-used organization.

All CLI commands query the control repo. If assignments or reports are queried that do not exist, the CLI catches 404 errors and displays a friendly explanation instead of raw stack traces. If repository records are empty, it handles the 404 gracefully and returns an empty list.

**SPA flow:** open the **Roster** tab (`/dashboard/<org>/roster`), drop a CSV (or paste it), preview the added/updated/removed diff, click **Commit roster**. Schema validation runs against the same `schemas/roster.schema.json` the CLI uses - no drift between surfaces.

Both surfaces commit to `<org>/pxl-classroom-control:students/roster.yml`. The CLI uses `lib/gittree.mjs` (rebase-on-non-FF retry); the SPA uses the existing single-file Contents-API `commitFile()` - both safe for one-shot writes.

#### Running an assignment from a list of email addresses

Choose **Only students on the roster** and **confirm their PXL email address** (`roster_mode: claim`) when your roster carries students' PXL email addresses but not their GitHub usernames - the ordinary case, since you are given addresses and they choose their own usernames.

The student opens the invitation link, and the page shows them **their own GitHub-verified addresses** that match the allowed domains. They confirm one; the address is encrypted in the browser to the hub's public key (INSTALL.md §3.2) and only ciphertext ever travels over the public acceptance issue. The hub decrypts it, matches it to a roster entry by address, and writes the binding to `students/claims/<github_id>.json`.

**It is org-scoped and permanent.** Claim once, and every later assignment in that organization recognises the same account - no second prompt.

| What happens | Outcome |
|---|---|
| Address matches a roster entry | Accepted, bound to that student |
| Address is not on the roster | `rejected:no-claim-match` - a typo, or you registered a different address |
| Address already claimed by another account | `rejected:claim-taken` - first come wins; unlink it if the wrong person got there first |
| Address outside the allowed domains | `rejected:claim-domain` |
| Five failed attempts | `rejected:claim-blocked` - the student is told to contact you. **Clear failed attempts** in any row's actions menu on the **Roster** page (it asks for their GitHub account), or `pxl-classroom roster reset-attempts --org <org> --login <account>`. Their binding, if any, is kept |

Only a guess counts as a failed attempt. A student whose address the claim gate itself admitted is never counted for being refused on the wrong assignment's link (`rejected:not-in-cohort`); a binding the confirm-email link or open enrolment wrote was never checked against the roster, so a refusal on it is counted. A successful acceptance clears the counter.

**When two accounts hold one address**, the account that has held it longest **without a break** is the one admitted, and the one the Roster page shows. An account that confirmed another address in between gave its place up. If the wrong one is first, **Forget this account** on it.

**Prerequisites, both one-off:** the claim keypair (INSTALL.md §3.2) and the App's account permission **Email addresses: Read** (INSTALL.md §2). Without the keypair the assignment fails closed with a red run rather than rejecting students. Without the permission the page cannot list a student's verified addresses - it says so honestly and offers the typed box, and every claim is then recorded `claim_verified: false`.

**`claim_verified` is evidence, not a control.** It is true only when the student picked an address GitHub had already verified on their account. The hub cannot check it - an installation token cannot read a user's email addresses - so anyone opening the acceptance issue by hand can assert it. Its value is that the ordinary path records it truthfully, which makes a cohort review far sharper than "does this address look like one of my students".

**A roster entry with no `email` can never be claimed.** Two entries sharing an address are refused at import, so it cannot surface at acceptance.

#### Running an assignment without a roster

`open` is what a new assignment gets by default: students need the invitation link and nothing else, and `max_acceptances` is the only limit. To gate on a roster instead, choose **Only students on the roster** under **Students** in the assignment form (with *just click Accept* that is `roster_mode: enforced` in the YAML, with *confirm their PXL email address* it is `claim`).

**A roster is still useful under `open`.** It stops deciding who may accept; it does not stop being a roster. Reports and CSV exports are built from the union of the roster and the actual acceptances, so imported students appear before they accept and carry their student number, name and class group. Students who accept without being on it show up with their GitHub login only, for you to reconcile afterwards.

Any GitHub account can then claim a repo while the assignment is open, so the deadline window and **Max acceptances** become your only limits. The cap is therefore **required** with open enrollment - the form will not save without it, and `accept.mjs` rejects a hand-edited uncapped open assignment with `fail:config`. Keep it close to the real headcount. Accepted students appear on the dashboard immediately, with an empty name/student number until you import a roster or add overrides; importing a roster later backfills those columns on the next report run.

### 6.4.1 Correcting an email address that assignments identify a student by

Editing a student's details on the **Roster** page sometimes opens a second dialog: *"Change the email address for … ?"*, listing one or more assignments. It appears for one situation only, and it is safe to say yes to.

A roster row is identified by whichever of these it carries: a student number, a GitHub account, or an email address. Most rows have a number, and their address is just a contact detail - editing it changes nothing else, and no dialog appears. A row that has **only** an address is identified *by* that address, so correcting a typo in it makes it a different row as far as anything referring to it is concerned. Assignments that were set to run for a chosen group of students refer to exactly that.

**Saying yes updates those assignments in the same breath, so the same students stay in them.** Repositories, acceptances and submitted work are not touched - only the list of who the assignment is for. Saying no writes nothing at all, including the address change itself.

If the address is saved but an assignment cannot be updated, the message names the assignment. Open it and add the student again through **Who is this assignment for**; they will be listed under their corrected address.

To avoid the dialog entirely, give such students a student number or link their GitHub account first (§6.6) - then their address is no longer what identifies them.

### 6.5 Promoting accepted students onto the roster

After an `open` assignment, the students who turned up are known only as GitHub logins in `acceptances/<id>/<login>.json`. Promotion copies them onto `students/roster.yml`, so the **next** assignment can run `enforced` against the cohort that actually enrolled.

**SPA flow, two entry points onto the same modal.** From the **Roster** page → **Add students who accepted**, which asks *which* assignment first - the roster is org-wide while the action is per-assignment. Or from the assignment's own tracking page (`/dashboard/<org>/<id>`) → **··· More** → **Add students who accepted to the roster**, which already knows which. Either way the modal previews exactly who would be added before anything is written.

Both appear only where there is something to add: an `open` assignment somebody has accepted. Under `enforced` and `claim` every acceptor was already on the roster, so the control is absent rather than present and inert.

**CLI flow:**

```bash
pxl-classroom roster promote --org <org> --assignment <id> --dry-run   # preview
pxl-classroom roster promote --org <org> --assignment <id>             # commit
```

What a promoted entry does and does not carry:

| Field | Promoted? | Why |
|---|---|---|
| `github_login`, `github_id` | Yes | The only identity GitHub gives us |
| `source: accepted` | Yes | Marks it as not-yet-identified so a later CSV import can reconcile it |
| `promoted_from` | Yes | `assignment_id`, `accepted_at`, `promoted_at`, `promoted_by` |
| `student_number`, `full_name`, `email`, `class_group` | **No** | GitHub never learns them. A guessed name lands in a graded field; a synthesised student number collides with real SIS numbering |
| `team_slug` / `team_name` | **No** | Membership belongs to the assignment, and a CSV re-import would wipe it (ARCHITECTURE.md §5.6) |

Rules worth knowing before you run it:

- **It only adds.** A student already on the roster is left exactly as they are - promotion never overwrites a student number, name or class group with the little it knows. Matching is case-insensitive, the same way `accept.mjs`'s gate matches.
- **Re-running is free.** A second run finds nothing to add and commits nothing.
- **It refuses rather than guesses.** A roster that is a bare list of students (no `students:` key) is rejected with an explanation, not rewritten - that shape already lets nobody accept, and you need to know.
- **Promoting an `enforced` assignment** is normally a no-op. If it does add somebody, they accepted and were removed from the roster afterwards; the command says so and names them.

Afterwards, fill in the real identities - see §6.5.1. The `source: accepted` marker is how you spot which rows still need it.

#### 6.5.1 Identifying a promoted row

A promoted row carries a GitHub login and nothing else, and **nothing fills it in later on its own**: promotion skips a login it has already seen (that is the "only adds" rule above), and a claim is matched to a roster entry *by email* - which such a row does not have. Three routes, and they compose:

**What the reports already know.** Under each unidentified row, the Roster page shows what the collector recorded as the author of that student's commits - falling back to their public GitHub profile, with the provisioning bot and `noreply.github.com` addresses stripped. An address appears under the **Email** column and a name under **Name**, so each sits with the column it is about. Anything that merely repeats the login is left out, since it says nothing you cannot already see, and anything that is not an address - a git `user.email` holding a name, or one at `github.com`, which is not a mailbox - is kept out of the address column.

**Fill in the addresses.** When one or more of those addresses is on an allowed domain (`claim_domains` in `deployment.yml`), a **Fill in N emails from assignments** button appears and writes exactly those, into empty fields only, after showing you which. It is deliberately narrow:

- **Only addresses, never names.** A commit author name is `rayaneW` or `LowieSerneelsPXL` as often as it is a name, and unlike a blank it *looks* filled in - nothing would flag the row again and an exported grading list would carry it. The names stay on screen as hints.
- **Only allowed domains.** `email` is what a claim is matched against, so a wrong address there means a real claim never matches and that student is **rejected** at acceptance. A wrong address is worse than none.
- **Not verified.** A git author email is whatever the student typed into `git config`. The domain check makes it plausible, not proven.

**Where an address came from is recorded.** An address the system filled in carries a marker beside it: *claimed* for one the student supplied themselves when accepting an assignment, *from commits* for one harvested off their own commits, which is self-declared and only ever plausible. The marker deliberately does not say *verified*: a claim is folded whether the student picked a GitHub-verified address or typed one, and the roster row does not record which - so the word would be asserting something nothing established. Nothing beside it means a person typed or imported it, which outranks both - and editing the cell clears the marker, because you are now the source.

**Type it.** Every cell in the roster table - number, name, email, group - is editable in place: click, type, Enter. Escape abandons. Each row also has an actions menu at its right-hand end, and **Edit details** there opens all four fields in one dialog. Use a cell for a one-character fix and the dialog when a row needs several: the dialog is one commit rather than one per field. This is what closes the gap the check leaves: an address like `rayane.waddah@student.pxl` is shown and flagged rather than hidden, because it names the student unmistakably even though the domain is a typo, and correcting it is two characters.

An **empty** cell opens holding whatever the hint below it says, tinted to show that nobody has vouched for it - including addresses the fill button refuses, which is the point: the typo arrives in the box ready to fix. A cell that already has a value is never overwritten by a suggestion. **Enter accepts it; clicking away does not** - a value you never touched must not be written by the act of looking at it. Accepting one clears the *from commits* marker, because unlike the bulk fill button it went past a person first.

**Taking one student off.** The same row menu has **Remove from roster**. It removes that one line and nothing else: their repository, their acceptance and their submitted work are untouched, and they come back on the roster if they accept another assignment or use a confirm-email link. Before this the only route was Export CSV, delete the line, import it back - which also removes everyone the CSV does not name, so it was a far blunter instrument than it looked.

**Or ask them.** The most reliable identity is one the student confirms themselves - an address GitHub has verified on their account. That is what `roster_mode: claim`, and `require_claim` under `open`, collect at acceptance (§6.6), and the nightly folds a verified one straight into the matching row.

**Send them the confirm-email link.** Acceptance is not the only way to collect that any more. Every published assignment has a second link beside its invitation - **Confirm-email link**, under *Invite link* on the assignment page and in the publish banner. Copy it and send it however you already reach students.

It is the *same* link as the invitation, on `/c/` instead of `/i/`, and it asks a smaller question: the student signs in, picks one of their own GitHub-verified addresses, and their account is bound to it. **No repository and no roster check** - it works before the assignment opens and in every roster mode, because a confirmation says who an account *is* rather than what they may accept. The record is org-wide, so one confirmation covers every assignment in the organization, and a student who has already confirmed is not asked again.

What bounds it is the assignment: **the link works until that assignment's deadline**, and the Invite link menu stops offering it then, because the night it finalizes the broker that carries it is switched off. **Regenerate link** retires it immediately along with the invitation. That is deliberate - it means there is no permanent door to remember to close. The cost is that **you need a live assignment to carry one.** If you have none and a lot of people to identify, publish one for the purpose; it hands out nothing, so an assignment used only as a carrier costs you no repositories.

Sharing it is not a leak in the way an invitation would be: whoever opens it can bind *their own* account to *their own* address and nothing else. The signed request says which of the two questions it is asking, so a confirm link cannot be turned into an acceptance.

For a promoted row this now works in the direction you need. A claim carries the student's GitHub id and login as well as the address, so it is matched to a row that has a login and no address, and the address is written in. Three cases are held for you instead, and each is a decision rather than a failure - they appear on the Roster page as *N need your decision*:

| Held | Why |
|---|---|
| The student **typed** the address rather than picking a GitHub-verified one | Unattended automation may fold evidence, not assertions. Link it yourself, or run `pxl-classroom roster promote --claims`, where you are the review step. |
| The address is **outside the allowed domains** | GitHub verified the account owns it; it is simply not an institutional address. Set one in the Email cell if you want it. |
| **Another row already holds that address** | `email` is what a claim is matched against, so two rows sharing one would break that join permanently. |

This does not reach a cohort that has already finished - they would have to accept something again. For those, the harvest and the editable cells above are the route.

### 6.6 Seeing and undoing a claim binding

Under `roster_mode: claim` the student binds themselves: they confirm one of their own GitHub-verified addresses, and the hub writes `students/claims/<github_id>.json`. That binding is **org-scoped** and lives outside `roster.yml`, so the roster's own `github_login` column is usually empty by design - which is why the Roster page shows a **binding** rather than that column alone.

**Where to look:** the **Roster** page (the organization's dashboard, then **Roster**). Each student's GitHub Account cell shows one of:

| Shown | Means | What to do |
|---|---|---|
| `@account` (green) | Confirmed, and GitHub had verified the address | Nothing |
| `@account` + *unverified* | Confirmed with an address the student **typed** | Nothing, unless the cohort review says otherwise |
| `@account` (green, no claim) | Set by you in the roster CSV | Nothing, this works too |
| `@account ≠ roster` (amber) | An account that differs from the `github_login` on their roster row | **Forget this account** on the wrong one |
| ` - ` | We do not know their account yet | Wait, chase them, or send them the confirm-email link ([§6.5.1](#651-identifying-a-promoted-row)) |

A row whose **Email** cell is also empty can never be matched by an address, because that is what the match is on. The tab counts those under the table and offers the confirm-email link, which supplies both facts at once.

**CLI equivalent:** `pxl-classroom roster list` prints the same binding column plus a summary line, and names any orphan claims (an address on no roster entry - usually a student removed from the roster, or an address corrected after they claimed). Orphans are reported, never deleted automatically.

**Undoing one**, from the row's actions menu on the Roster page - **Forget this account**, which removes our record of which account they are and nothing on GitHub - or:

```bash
pxl-classroom roster unlink --org <org> --login <account> --dry-run   # preview
pxl-classroom roster unlink --org <org> --login <account>             # delete
pxl-classroom roster unlink --org <org> --email <address>             # by address instead
```

- Where the nightly or a **Link** already wrote that account onto the student's roster row, it unties the row as well, and the confirmation says so. Otherwise the row would go on naming the wrong account, and the real student would be refused that address on every try.
- It removes the binding **and the failed-attempt counter**. That is deliberate: you are usually unlinking because the student has been failing to claim, and five failures locks the account out - clearing the binding without the counter hands them back a door they still cannot open.
- Their **repository and acceptance are untouched.** Unlinking does not revoke access to work already provisioned; it only lets them bind again.
- It **refuses on a partial read.** If any file under `students/claims/` cannot be read, both the button and the command stop rather than delete - unlinking off an incomplete list can remove the wrong binding, and "no such binding" for a file that would not load reads as success.
- The CLI confirms before deleting, and requires `--force` when not attached to a terminal.

When a student **deletes and recreates their GitHub account**, their new `github_id` is a different student as far as the binding is concerned - unlink the old one and let them claim again.

**Folding claims into the roster happens by itself.** The nightly `collect` job folds every claim that needs no judgement, so a roster row's `github_login` fills in overnight with nobody running anything. What that buys is a self-contained roster: the *next* assignment can run `enforced` against a cohort whose usernames are now known, and an exported CSV carries them.

**Cases it will not decide**, because there is nobody present to decide them - a claim GitHub never verified (the student *typed* the address), a claim naming a different account than the roster row already holds, one account holding two addresses, and an address it would have to write into a row that is outside the allowed domains or not the `firstname.lastname@` form. (One address held by two accounts is not among them: the account that has held it longest without a break is folded, the same one acceptance admits.) Those are listed at the top of the **Roster** page as *N need your decision*, each with the reason it is waiting. Only the typed-but-unverified case offers **Link anyway**: a conflict needs the account in the way removed first - **Forget this account**, in that row's actions menu (above) - so the row says so instead of offering a button that would refuse.

**Saying no is the other answer, and it is a button too.** **Discard** deletes that claim record, for the case where neither linking nor unlinking is what you want - a test account's address, or a typo you would rather the student simply re-entered. It clears the failed-attempt counter with it, for the same reason unlinking does, and the student may claim again with any allowed address; if they do, the box asks you again. Their repository and acceptance are untouched. There is no Discard on *one account holding two addresses*, because there is no single record to delete - forget the account instead. Without this the box could never be finished: a claim you had decided against stayed on the list for good.

The CLI folds the same claims but treats **you** as the review step, so it also folds a typed address - you are looking at the plan when you run it:

```bash
pxl-classroom roster promote --org <org> --claims --dry-run   # preview
pxl-classroom roster promote --org <org> --claims             # commit
```

`promote` now takes exactly one source, and the two are opposites: `--assignment <id>` **adds** entries for logins the roster has never heard of (open mode, §6.5), `--claims` **updates** entries it already has with the account the student bound. It writes only into an **empty** `github_login` - a value you set yourself is never overwritten, and a claim that disagrees with it is reported as a conflict for you to unlink. Nothing else is copied off the claim: the address is already the join, and `claim_verified` is evidence about one acceptance rather than a roster fact.

### 6.7 Which addresses a claim assignment accepts

`claim_domains` on the assignment decides which email domains a student may bind. Absent, it falls back to the deployment default - `claim_domains` in **`deployment.yml`** at the repository root, which is the one place to change it for a different institution (see ARCHITECTURE §2.1).

```yaml
claim_domains: ["student.pxl.be"]     # this assignment only accepts student addresses
claim_domains: []                     # deliberate opt-out: any domain passes the filter
```

**Absent and empty are different answers.** No key means the default; an explicit `[]` means you turned the filter off on purpose. Matching is on the **whole domain label**, never a suffix - anyone can register `notstudent.pxl.be`.

**The form of the address.** A student address exists as `12345678@student.pxl.be` and as `firstname.lastname@student.pxl.be`, and only the second tells you who the student is. `claim_address_format` in `deployment.yml` makes the second required: the student is offered only their name-form addresses, a typed number-form one is refused on the page, and a confirmation link refuses it too. Under `roster_mode: claim` **the roster decides instead**: an address on your roster is accepted whatever its form, so a roster that lists `12345678@` addresses still works, and a number-form address that is not on it is refused (*address does not have the required form*). A student who confirmed an address before is let in again only if that address is on your roster and in the assignment's cohort. A student who confirmed the wrong address opens the confirmation link again and confirms the right one: it replaces the old one. To accept any form on one assignment, untick **Only accept the firstname.lastname@ form of the address** under **Advanced** (shown when the assignment asks for an address, that is when students *confirm their PXL email address*).

**Plain letters only.** An address with a letter such as `ö` or `é` (`kenan.sönmez@`) cannot be stored, and the institution's mailboxes never have one (`Kenan.Sonmez@`). The student's page refuses it as it is typed, and so do the address cell in Progress and the roster import. A student who got a repository with one before this check existed is let in by the nightly's own Retry, without an address, and you can set it in their Progress row. The next assignment that asks for an address asks them again.

**Students who confirmed the number form earlier** are flagged on the assignment page: a notice lists them (*N students confirmed an address without their name in it*, with **Copy logins**), and their Confirmed address cell reads *No name in the address*. Send them the **Confirm-email link** (under **Invite link**). They are asked again, the new address replaces the old one, the flag clears at the next report, and a roster row whose address came from their old confirmation follows them; one you typed yourself is left for you to change on the Roster page. Their repository, acceptance and work are not touched.

It is a filter, not proof. Nothing checks that a claimed address *exists*, so `asdf@student.pxl.be` passes the domain test - it is the roster match that refuses it. A student with no PXL address on their GitHub account may still type one; the binding is recorded with `claim_verified: false` and shows as *unverified* on the Roster page. That is by design: requiring a GitHub-verified address locks out a real fraction of students and stops nothing determined, because the page is public JavaScript either way.

A student who has spent their five attempts is refused with `rejected:claim-blocked` and told to contact you - deliberately without a countdown, since that is a progress bar for whoever is enumerating addresses. Clear it by unlinking them (§6.6), which removes the counter as well as any binding.

**Under `roster_mode: open`, none of this refuses anybody.** The same confirm-your-address prompt runs and the same binding is recorded, but an acceptance is never rejected because of it and no attempts are counted. Open enrolment means the link, the window and the cap are the limits - a student with an older link or a browser that cannot sign still gets their repository, which is exactly why the address cannot be a gate here: anyone who wanted a second repository would simply skip the prompt.

What you get instead is a record to read afterwards, in `reports/<id>.json` and the CSV export:

| Column | Read it as |
|---|---|
| `claimed_email` | The address they confirmed. Empty means they never did - normal, not an error |
| `claim_verified` | `true` if GitHub had already verified that address for them; `false` if they typed it |
| `claim_domain_allowed` | `false` means the address is outside `claim_domains`. **Recorded, not refused** |

Two addresses confirmed by two different accounts show up as a duplicate in `pxl-classroom roster list` and on the Roster page. Treat all of this as a review aid for an exam cohort, not as enrolment control - if you need control, `enforced` or `claim` is the mode.

Symptom this fixes: with `roster_mode: enforced` and an empty or missing `students/roster.yml`, every acceptance is rejected with `rejected:not-on-roster` / `rejected:no-roster`, and the student sits on "Setting up your repository…" until it times out. Check the `Accept assignment` run in the hub's Actions tab to confirm the rejection reason.

### 6.8 Auditing an org's install

`pxl-classroom audit` runs read-only health checks against an org's App installation, control repo scaffold, participating-orgs registry, and (with `--assignment`) the per-assignment lockdown/archive state. The SPA runs the same checks behind **Check System Health** on the dashboard - a modal, not a panel - and on the editor for one assignment.

```bash
pxl-classroom audit --org PXLAutomation
pxl-classroom audit --org PXLAutomation --assignment linux-processes-2026
pxl-classroom audit --org PXLAutomation --json    # machine output for CI
```

Exit codes: `0` clean, `1` warnings, `2` failures. The check engine lives in `lib/audit.mjs` and is shared with the SPA - both surfaces use the same code path, only the HTTP carrier differs (Octokit in the CLI, browser fetch in the SPA).

If `app-permissions match manifest` reports drift, re-approve the App in the org -> Settings -> GitHub Apps -> PXL Classroom Provisioner -> Configure. The expected permissions are the canonical `EXPECTED_APP_PERMISSIONS` in `lib/audit.mjs`, which `SetupView.vue` also imports - there is only one source of truth.

### 6.9 Tagged submissions (removed)

There are none. A tag a student pushes is an ordinary git tag: nothing collects it, shows it or grades it. What is collected, locked, archived and graded is the default branch at the deadline. To let a student say which commit is their hand-in, use a hand-in marker (§6.12, **A hand-in limit, and one student who may hand in more**).

### 6.10 Feedback PRs

Enable `feedback_pr: true` on the assignment (the assignment form's **Grading** section has a checkbox; manual YAML also works). Provisioning then creates and protects a `pxl-baseline` branch on each new student repo, at what the student was given. A **Retry** for a student whose repository has no baseline makes one: at GitHub's first commit when they have pushed already, so their work is in the pull request; where that cannot be told apart from their work (a grading workflow was added on top of the copy), the run says there is no baseline rather than guessing.

Open the actual draft PRs lazily - at provisioning time, the submission branch and `pxl-baseline` point at the same SHA and GitHub refuses with 422 "No commits between …".

**Option A: Web UI (1-Click):**
Open the assignment, then the **Grading** tab: **More → Open feedback PRs**. The web app takes every student the report shows as started (On time or Late) and opens draft pull requests (the submission branch, usually `main`, -> `pxl-baseline`), committing record updates to the control repo and displaying PR links immediately. A student with nothing past the baseline yet is counted as not started, not as a failure.

**Option B: CLI Companion:**

```bash
pxl-classroom feedback open --assignment linux-processes-2026                  # opens for all students with commits ahead of pxl-baseline
pxl-classroom feedback open --assignment linux-processes-2026 --login alice    # one student
pxl-classroom feedback open --assignment linux-processes-2026 --dry-run        # preview only - creates no PRs, commits nothing

pxl-classroom feedback list --assignment linux-processes-2026                  # PR URLs + open review-comment counts
```

The operation is idempotent - re-runs skip students whose record already has `feedback_pr_number`, and a student who has an open PR the record does not know about is **adopted** rather than given a second one. The summary counts opened and adopted separately, and a run that failed for any student **exits non-zero**: check the count before assuming a green tick means the whole cohort. Records for the PRs that did open are committed either way, so a re-run only picks up what is genuinely missing. The assignment page shows a **Feedback PR** column when the assignment opts in: **Not opened** is a student who handed in and has no pull request yet, a dash is a student with nothing past the starting point to review.

`feedback list`'s answer is in the app too: on the **Grading** tab, **More → Refresh feedback PRs** fills the same column with each PR's state (Draft / Open / Merged / Closed) and its inline review-comment count. It is an on-demand read - one request per open PR - so nothing is fetched until you ask, and it reports how many it could not read rather than quietly showing fewer.

Lecturer workflow: leave inline review comments on the PR like any GitHub PR. Comments persist as the student keeps pushing - the PR head tracks the submission branch. The student cannot delete `pxl-baseline` (App-level protection outranks repo admin).

### 6.11 Bulk Submission Download & Preservation Status

`pxl-classroom download` clones each preserved submission out of `<org>/pxl-classroom-archive-<assignment-id>` (the archive-backed evidence layer, immune to post-deadline rewrites of the student repo). The repository and ref come off each report row, so a cohort finalized before archives went per assignment still downloads from the org's old shared archive without a flag.

```bash
pxl-classroom download --org PXLAutomation \
                       --assignment linux-processes-2026 \
                       --dir ./submissions \
                       --concurrency 4
```

- Resumable: a re-run skips students whose checkout already matches the archive SHA.
- Writes `./submissions/_manifest.json` with `{login, archive_sha, archive_branch, archive_branch_url, downloaded_at}` rows for plagiarism tools / local CI.
- **Preservation Summary Banner:** Once an assignment's deadline has passed and it is closed, or anything has been archived, the assignment page shows a top banner with live preserved counts vs eligible students, the lockdown timestamp, and the **lock-down delay** - `lockdown_delay_seconds`, which is `lockdown_at - deadline_at` from the lockdown record, shown as the **maximum** across the cohort, because one student frozen late is what the number is for. Quick buttons give 1-click targeted retries, the SHA manifest, the archive repo, and the CLI download command.

  > [!IMPORTANT]
  > **Do not read this as `uncertainty_interval_seconds`.** That field measures the *other* side of the deadline - how stale the evidence was going in, which with a nightly collect is routinely hours. Quoting it in a dispute understates a cohort the sentinel froze at the instant. The banner reads `lockdown_delay_seconds`; the report carries both.
- **Direct Archive Links:** The student table and teams table display direct clickable hyperlinks to `https://github.com/<org>/pxl-classroom-archive-<assignment-id>/tree/preserved/<assignment-id>/<login>` (or team slug) for every preserved submission. The repository and ref are read off the report row, so links to cohorts archived before ARCHITECTURE §11.3.1 keep working.

### 6.12 Autograding

**The procedure is [AUTOGRADING.md](AUTOGRADING.md)** - which case you are in, what to pick in the panel, and what to do when a student comes back with no score. It is the one place that describes it; this section keeps only what that document deliberately leaves out.

**Scores arrive by themselves at the deadline.** The nightly finalize reads each student's grading run and writes `grading/<id>/summary.json`, so the morning after an exam the marks are on the assignment's page and in its **Export CSV** with nobody having pressed anything. It reads the commit that IS the submission - the preserved one, or the hand-in message where the assignment names one, bounded by each student's own extension.

**The nightly's own `reports/<id>.csv` does not carry them**, and that is a column decision rather than an oversight: grades are not report-row fields, they live in `grading/<id>/summary.json` and are joined by login at render time (`RENDER_JOIN_COLUMNS` in `lib/report-csv.mjs`). Export from the assignment's page to get a spreadsheet with the scores in it.

It never replaces scores you ran on your own machine (`pxl-classroom grade --runner docker` or `host`): that summary is left alone and the run log says so. A reading from GitHub Actions, yours from the page included, is read again; a commit you chose or a score you set by hand, in the student's **⋯** dialog, is kept and outranks the reading.

**The assignment's Grading tab** is laid out like Progress:

- **Four cards**, each of which filters the table: *Students*, *Scored*, *Needs a look* and *Not handed in*. A card shows a dash until scores have been read at least once.
- *Needs a look* is a student who handed in and has no score to read (no grading run, a cancelled run, a commit you chose that has no result), or who handed in only after the deadline.
- *Not handed in* is grey until the deadline (*Not handed in yet*) and red after it. The Progress tab's *No submission* card follows the same rule.
- *Being graded* is a student whose grading run was still going when the scores were read; a cloud exam's run can take 30 to 50 minutes. It is not a problem and not under *Needs a look*. Nothing reads it again by itself: once the run has finished, press **⋯ → Read score again** on that student, or **Read all scores again**. One still going at the deadline's own read stays *Being graded* until you do.
- **The box under the cards** says when the scores were read and by whom, gives the average and how many have full marks, and says whether the deadline will read them again. While *Read all scores again* runs, the box shows its progress; if the read stops, the box shows why and offers *Try again*.
- **Every student is a row** with a score or the reason there is none. The score is the same badge as on Progress and opens the same breakdown. The row's **⋯** is the same dialog.
- **Export** holds *Export grades* and *Export breakdown*. **More** holds the feedback pull requests.
- **Left of Read all scores again** it says when the scores were read and from where (*Scores read by @you from GitHub Actions*, the date and how long ago). Hovering says more where there is more, such as students read again later. Your GitHub API quota is on the Organization tab. The Progress tab has the same left of **Refresh**: when the commits were read and how (*Commits read by the nightly check* or *by Refresh*), so you can see whether to press it. It is the oldest read of the class, so every student was read at or after that time.

**Re-grading, when a run was re-run or a check was fixed:**

| | Where | What it does |
|---|---|---|
| **One student** | **Progress** or **Grading** tab → their row → **⋯** → **Grading** → *Read score again* | Reads that student's run again and replaces their row. Nobody else's score moves. This is the one to reach for - chasing one student is the ordinary case. |
| **The whole cohort** | **Grading** tab → *Read all scores again (N)* | Reads every student again and replaces the results. Slow on a large cohort, and it is not on Refresh for that reason: Refresh is a cheap read of commit state. |

A student whose commit has **no grading run** is a row with the reason, under *Needs a look*, never counted as a zero. Nothing at all is written when no student could be read - a summary of nobody would replace real marks with none.

**Reading the scores again at the deadline is safe.** The nightly reads them too, after the lock; if you saved yours first, or changed a grading decision while it ran, yours are kept and the nightly's reading is not written.

**A run a student re-ran themselves does not count.** GitHub lets anyone who can push press Re-run, so the score stays the one their push produced (or the last re-run you started). To count a new result, re-run it yourself, from GitHub or from **Choose the commit that counts…**, then read the score again.

#### Grading one student differently from the rules

The same **Grading** section of the student's **⋯** dialog has two decisions that overrule the rules for that student. Both need a reason, are recorded with who and when, show on the score badge (*· chosen*, *· by hand*) on both tabs, and are kept by every later *Read score again*, *Read all scores again*, the nightly and `pxl-classroom grade` - until you undo them with **Go back to the rules** / **Remove the score set by hand**, which asks for its own reason.

- **Choose the commit that counts…** lists every hand-in (with a hand-in message) or every commit on the submission branch (without one), newest first, each with the result its grading run produced - *late*, *over the limit* and *graded now* labelled. Late and over-the-limit hand-ins almost always have a result: every hand-in push was graded, and the rules only decide which one counts. Pick one and **Grade on #4 (20/20)**. On a team repository it applies to the whole team.
- A commit **with no result** says why. Where GitHub can still help it offers **Re-run its grading on GitHub**: a run exists for that exact commit, it is not a hand-in-gated run that skipped (it would skip again - measured), and it is under 30 days old. It re-runs the tests **as they were at that commit**, costs its usual Actions minutes, and on a cloud exam whose sandbox is gone the result will be a fail.
- A commit with no result also offers **Start a grading run on this commit** when the student's grading workflow can grade a chosen commit. It runs the workflow on their submission branch against the code of that commit, now: no 30-day limit, and a hand-in message does not stop it. **Tests written in the workflow are the current ones; test files in the repository are the ones at that commit.** When the dialog says the workflow *cannot grade a chosen commit yet*, the repository's workflow file lacks the entry. **Sync Starter Code** sends the *template's* workflow, so it fixes this only once the template has the entry: a workflow PXL Classroom wrote into the template has it; a template with a workflow of its own needs the three changes in AUTOGRADING.md, *Grading a commit you choose*, first, and then the sync. Where nothing can run, use a score by hand.
- **Set score by hand** is a score and a total with a reason. It wins over any run, so while one is set **Choose the commit that counts…** is not offered: remove the score first. It works for a student with no repository too (an oral exam), and the nightly keeps it.
- Going back to the rules, or removing a score by hand, when the rules find no score for that student removes their old score from the results and names the reason, rather than leaving the undone decision on record.
- The assignment's **Export CSV** carries the graded commit and your decision - `grade_decision` (*chosen commit* or *score by hand*), who, when and why - beside the score, for a grade dispute read in a spreadsheet.
- Two lecturers deciding about the same student at the same moment both keep their decision: a save that finds the student's file changed underneath it reads it again and adds its own entry to what is there.
- **How many are graded** is the **Scored** card on the Grading tab, and a **Graded** figure on the assignment's card in the overview once at least one student has a score. Both count students with a score of any kind (a run or a score by hand), move as soon as a re-grade is saved, and are read from the assignment's grade summary, so the overview is current without waiting for the nightly.
- When **Read all scores again** or the nightly cannot read some students, the message names them. A commit graded with **Start a grading run on this commit** whose run was later deleted is refused for that one student (*no longer exists*): grade the commit again, or go back to the rules.

The local runner (`pxl-classroom grade --runner docker|host`) grades the preserved submission only, so for a student with a chosen commit it refuses by name rather than grade something else; read that commit's result on the page instead.

**The YAML the panel writes.** Edit it by hand only for something the panel does not offer:

```yaml
autograde:
  enabled: true
  execution_environment: github_actions
  visibility: public
  tests:
    - id: hello-world                      # lowercase slug; `id`, not `name`
      type: run
      command: "pytest tests/test_lab.py"
      timeout_s: 5
      points: 5
    - id: validator
      type: python
      script: |                            # `script`, not `command` - see below
        import subprocess
        assert subprocess.run(["./solution"]).returncode == 0
      timeout_s: 15
      points: 10
```

**A `python` test is its `script`, and nothing else.** Every runner - `--runner host`, `--runner docker`, and the generated Actions workflow - writes `script` to a file and executes it; `command` is ignored, and the schema rejects a `python` test that has no `script`. Write the assertions you want run directly in `script`. If you want pytest, use `type: run` with `command: pytest ...` instead: a `script` is executed by the interpreter, so a file that only *defines* `def test_x()` passes without testing anything. And nothing is installed before it runs - `setup_command` was read by the Actions generator, was never a schema field, and is gone - so keep a python test to the standard library plus whatever the repository itself provides.

#### Grading from the CLI

Where the assignment grades on GitHub Actions - its checks run there, or its template's own grading workflow grades it - `pxl-classroom grade` runs nothing: it reads the scores GitHub recorded for every student with a repository, at their hand-in, preserved or newest commit, exactly as **Read all scores again** does, and `--runner` is ignored. That includes its refusal: when GitHub could not be read for a student, it writes no summary, names them and exits 1 - run it again in a few minutes. With `--login`, a failed read keeps that student's score on record, as **Read score again** does.

When `execution_environment` is `lecturer_local`, run the grader **on your machine** - never on the platform:

```bash
pxl-classroom grade --org PXLAutomation \
                    --assignment linux-processes-2026 \
                    --runner docker \
                    --concurrency 2

pxl-classroom grade --assignment linux-processes-2026 --login alice --dry-run    # one student, no commit
```

Defaults: `--runner docker` (recommended; `--network=none`, read-only mount, 512 MB memory, per-test wall-clock timeouts), or `--runner host` for trusted code (POSIX only - uses `/bin/sh`).

Results land in `<org>/pxl-classroom-control:grading/<assignment-id>/<login>.json` (validated against `schemas/grading-result.schema.json`) plus `summary.json` driving the assignment's **Grading** tab. It exits non-zero only when something needs a look - a read that failed, or a run with no result; a student who handed nothing in, handed in late or is still being graded is a row without a score, and the last line counts them apart (`2 graded, 3 failed (1 to look at)`). With `--login` only that student's row in `summary.json` changes, by the rule **Read score again** follows on the page: a score replaces their earlier result, a read that failed changes nothing and says so, and everyone else's scores stay as they were.

#### What provisioning does with a template that already grades

If the template repository already contains `.github/workflows/autograding.yml` or `classroom.yml`, provisioning **preserves it** and injects nothing. That is what makes a GitHub Classroom template work unchanged, and it is why the panel offers to write one only when it finds none.

Where it does inject: a `python` test becomes **two** steps - one that writes its `script` to `.pxl-autograde/<test-id>.py` (the source travels in `env:`, so a quote in it cannot break the workflow) and the grader step that runs `python3` over that file. That is what the CLI runners do, which is what makes a test definition mean one thing on both paths. The generated workflow carries `timeout-minutes: 10` and `concurrency: { cancel-in-progress: true }`. **Checks that run on Actions are committed to the student's repository and they can read them** - keeping checks out of a student's view is what *on your machine* is for, and there is no third arrangement. A `visibility: private` setting used to promise one and generated a workflow calling a reusable workflow in the control repository, which nothing creates and ARCHITECTURE.md §3.1 forbids; it is withdrawn.

Each grader step's result reaches the reporter through an environment variable **the reporter names, not us**: `<RUNNER-ID-UPPERCASED>_RESULTS`, with the hyphens kept. Getting that name wrong is silent - every grader step goes green and the job fails at the reporter with a message blaming its `runners` input.

Autograding on with **no** checks makes the injected workflow **fail**, saying so, rather than guessing at the student's toolchain and reporting the guess as a grade. The editor cannot produce that state; only a hand-edited YAML the schema rejects can.

#### Where the number comes from

A check run created by GitHub Actions has an empty output body. The reporter emits `Points <earned>/<total>` and `{"totalPoints":…,"maxPoints":…}` as **annotations**, and that is what is read, from the Checks API at each student's graded commit. Results are written to `grading/<id>/summary.json` in the control repository.

A run that finished with no such annotation is recorded from the run's conclusion instead - full marks or zero - and marked `score_source: "conclusion"`, so it can be told apart from a measured score. A run that **never ran** is not scored at all. Neither is a run whose annotations carry **two different scores**: the student's own code can print a score line onto the grading log, so the row names both scores and you open the run's log to see which one the grader wrote. The same goes for a run with **50 or more annotations**: GitHub keeps no more for one job, so the grader's own score may have been dropped.

#### A hand-in limit, and one student who may hand in more

On an assignment graded on a hand-in commit, **Autograding → Maximum hand-ins per student** (only while *They may hand in more than once* is ticked) caps how many hand-ins count. The first N on or before each student's own deadline are valid and the last of those is graded; every other hand-in is listed under the Autograder results by name and reason, and the results and **Export CSV** show a count like **6 / 5**. It limits what is graded: pushes and workflow runs are never blocked, so an over-limit hand-in still costs its minutes. Tell students the limit before the exam.

To let one student hand in more - a lab that crashed, an approved retake:

1. Their row → **⋯** → **Hand-ins**.
2. **Extra hand-ins for this student**: the number on top of the limit (it replaces an earlier grant, it does not add to it). Optionally **Also extend their deadline to**, for a late hand-in that should count.
3. A **Reason**, then **Allow extra hand-ins**. It is recorded in `overrides/<id>/<login>.json` with your login and the time, appears in the CSV export, and their score is read again at once - so a hand-in that was over the limit counts now.

**Revoke the extra hand-ins** in the same place takes it back with its own reason; the grant stays on record beside it, and a deadline extension given with it is not taken back. In a group the team shares one count and the most generous member's extra applies to all of them.

If scores cannot be read because *the students' overrides could not be read*, reload: on any assignment, nothing is graded over an override file that failed to load, because a grant that was not read would count against the student and a grading decision that was not read would be overwritten.

### 6.13 Correcting an assignment after students have accepted

Spotted a mistake in the assignment, or publishing the next lab? Change the **template repository**, commit, and push. The sync brings **every student from where they are up to your latest template commit**: a student who missed an earlier update (a sync that stopped, a commit you never synced) gets that too, and one who already has everything gets nothing.

> Be careful what the template contains: if you have been solving the exercises in it to check them, the sync will happily send your solution as the starter code. Solve in a scratch repository, or revert before syncing.

#### Option A: Web UI (Interactive Modal)
1. On `AssignmentDetailView`, choose **··· More → Sync Starter Code**.
2. **Review the changes and pick files.** The modal shows the template's latest commit and the files it changed, each with its diff, and below them **Earlier template changes some students are still missing**, each with how many students lack it. Everything is ticked; untick anything you do not want to send. An unticked file is left out for everyone, and the next sync offers it again.
3. **Pre-flight.** Each student repository is read once and sorted into:
   - **Updated in place** - they have not touched these files, so the new version is committed straight to their `main` and arrives on their next `git pull`.
   - **Pull request** - they have changed at least one of them, so those files arrive as a PR and their work is not overwritten.
   - **Nothing to do** / **Could not read**.
   Ticking and unticking files re-sorts the cohort instantly; it does not re-scan.
4. **Customize & Dispatch:** adjust the commit/PR title, the student-facing instructions, and whether to open a tracking issue. Click **Apply Starter Update**.

**Who gets an email.** A change committed straight to a student's `main` sends none on its own. The tracking issue is **assigned** to the student (every member, on a group repository), and GitHub emails whoever is assigned, whether or not they watch their repository - unless they have switched GitHub's email notifications off. The pull request emails only those who watch the repository, and it is opened whether or not there is an issue. Untick *Open an informational tracking Issue* and nobody is emailed by an issue; a student who watches their repository still hears of a pull request. The sync record keeps who each issue was actually assigned to; an account GitHub will not assign (no longer on the repository) is left off and the issue is still opened.

The split is **per file**: a student who edited one of four corrected files still gets the other three directly, and a PR for the one. That is why a sync record can say `merged-and-pr` for the same student.

#### Option B: CLI Companion

```bash
# Preview what would be updated across the cohort
pxl-classroom sync-starter --assignment linux-processes-2026 --dry-run

# Bring every student up to the latest template commit
pxl-classroom sync-starter --assignment linux-processes-2026

# Send only specific files (or "*,!path" for everything except one) and customize the message
pxl-classroom sync-starter --assignment linux-processes-2026 \
                           --files "tests/test_lab1.py" \
                           --title "Fix assertion in test 3" \
                           --message "Updated test suite with corrected edge case assertion."
```

- **The CLI records what it did, as it goes** - exactly as the workflow does: its record is updated every 20 students, so a closed terminal still leaves who was reached; it records each tracking issue and who was actually assigned to it; and it closes an older sync pull request that the new one fully replaces.
- **Mechanics:** the sync copies file content; it never merges the template's history into a student repository. Files the student has not touched are committed directly to `main`; files they have changed go onto `refs/heads/starter-update-<timestamp>` with a pull request into `main`, so their work is never overwritten.
- **A team that protects its branch with "require a pull request" gets the whole update as one pull request**, the untouched files included, because nothing else can land there: students are admins of their own repositories, and such a rule binds PXL Classroom like anyone not on its bypass list. The status line counts them as updated and says how many went that way; the team reviews and merges the pull request, which is what their rule asks. A team whose rules also forbid creating the branch the pull request needs (`starter-update-<timestamp>`) is listed as not updated, with what they can do: allow that branch name, or add PXL Classroom as a bypass actor on their ruleset, then **Sync again**.
- **A file the template added once and never changed is the student's.** Where the sync has to plan from a repository's own first commit (a rewritten history), their filled-in copy of such a file (an example env file, a config stub) is left alone, never offered as a pull request. A repository GitHub says came from another template is the exception: there the file is offered, because the switch is what changed it. A copy GitHub made one file short is read as a copy of the commit it came from, and the missing file is added only where the student still has none. And a student who already holds a template version of a file, through a pull request you merged for them, gets the next version on `main` rather than a pull request offering it.
- **Re-running is safe.** A second run of the same sync skips students who already have the change and reuses the pull request it already opened, rather than adding another.
- `--dry-run` reads only. No commits, no branches, no pull requests, no issues.
- **Audit Records:** Complete execution summaries are stored in the control repo at `syncs/<assignment-id>/<sync-id>.json`.
- **A file a student already has, that an earlier sync delivered at this same version,** is left alone and counted as `files_kept` on their row: they have worked in it since, and are not offered a pull request resetting it. A file the template added that they have with other content, and that no recorded sync gave them, is offered as a pull request instead: it may be a file of their own with the same name, and they close the pull request if so.
- **An executable or a symlink stays one.** A copy an older sync wrote without its executable bit is repaired on their submission branch.

#### Where a sync stands

The assignment page shows a **Starter code** line above the student table: syncing (with how many are done), stopped with how many not reached, done (how many updated, how many already had it), a list of students it could not update, or that the template has changed since the last sync. It is read when you open the page - it does not refresh by itself. **Sync again** opens the sync dialog; **View run** opens the run on GitHub; **Follow** (while a sync is going) opens the dialog on it.

After **Apply Starter Update** the dialog follows the sync: waiting to start, how many students are done, then the outcome. It checks every 10 seconds while it is open; closing it only stops the checking - the sync carries on, and **Follow** on the assignment page picks it up again. If a sync of the assignment is already running when you open the dialog, it says so and offers to follow that one; starting another waits until it ends.

#### A sync that stopped part-way

Press **Sync again** on that line, or run it again from **··· More**. Each student is sent what they are missing from where they are, so the students it did not reach get everything - including an earlier update that another sync has been pushed over since - and the ones it did reach are skipped. A sync that has not reached everyone after 52 minutes continues by itself, in the same run, up to three rounds (about two and a half hours); the status line keeps saying it is syncing and you press nothing. From the second round it says which round it is, and its count starts again, because it counts the students checked in that round, the ones already updated among them as skipped. Only after the third round does it stop and say how many it did not reach, and then **Sync again** continues from there. An update of many megabytes per student (photos, a copy of bootstrap with its source maps) is what makes a sync take that long. While it runs, another sync of the same assignment waits. A student whose update failed because GitHub did not answer in time is tried once more at the end, after everyone else (`[again]` in the log); only one who fails then too is listed as not updated. The run's log says `[note]` for a student whose files had to be uploaded one by one or whose request was tried again, and a `[fail]` line ends with the request, its status and how long GitHub took.

#### Changed the assignment's template after students accepted

Changing **Template repository** in the editor, and publishing again, changes only what students who accept **from now on** are created from. A repository that already exists keeps what it was created with; nothing is ever pushed into a student repository except by a sync. So: save the new template, then sync. The Template repository field already warns while you change it, saying how many students have a repository from the current one; after the save the editor repeats it with a **Sync Starter Code** button that opens the sync on the assignment page (it is also under **··· More** there). Those students get the new template's full starter code, file by file: a file that is still starter code (of either template) is replaced or removed, and a file they changed arrives as a pull request. The sync dialog names them. From then on, later changes to the template reach them like anyone else.

#### Changed the Student permission after students accepted

**Settings → Advanced → Student permission** is what a student is given when they accept. A new assignment starts at `maintain`; one without the setting is `admin`. Measured on GitHub, with a student's own account:

| A student can… | push / maintain | admin |
|---|---|---|
| push, create Actions secrets and variables | yes | yes |
| register a self-hosted runner, create an environment | no | yes |
| change the repository's settings, Actions permissions, rulesets, webhooks | no | yes |
| add other people to their repository | no | yes |

Choose `admin` for an exercise that needs a runner or an environment.

Changing it and saving applies to students who accept from then on. For students who already have a repository, the editor then says how many still have the old one, with **Apply … to N students**. A student who has not accepted their repository invitation yet gets the new permission on the invitation. **Nobody past their own deadline is changed, and no locked repository is** - counting a cohort the deadline sentinel has already stopped, before the nightly records the lock - even when an extension or a later deadline has moved the date since: a changed permission would unlock it (a student at `admin` can switch off a repository-level lock). Reopen those one by one (§6.15) instead; a repository you reopened follows the change, for every member of a team. A student whose access you removed is not re-invited: **Apply** asks GitHub whether each student is still a collaborator or still invited, and names anyone who is neither - including a student you removed in GitHub's own settings. Who is changed is worked out again when you click **Apply**, from the assignment as saved, so a notice left open across a deadline, or across a later save that moved the deadline earlier, changes nobody it no longer may, and says so.

#### Syncing up to a commit that is not the newest

When the template already holds something students must not have yet (next week's lab), name the commit to sync up to: `PXL-Digital-Application-Samples/pxl-classroom` -> **Actions** -> **Sync Starter Code** -> **Run workflow**, with **Organization**, **Assignment ID**, and **Template commit** set to its short sha from the template's commit list (e.g. `1e7f714`). Students are still brought up from their own starting point, to that commit and no further; a student who is already past it (their repository was created later) is sent nothing, never taken back, and stays recorded where they are. Untick *Open an informational tracking Issue* if the students should not be emailed by an issue.

CLI: `pxl-classroom sync-starter --assignment <id> --commit 1e7f714`.

### 6.14 Pre-Flight Diagnostics, System Health & 1-Click Auto-Fixes

PXL Classroom features an automated diagnostic and self-healing engine (`lib/diagnostics.mjs`) accessible directly from both the Web UI and the CLI.

#### Option A: Web UI (Unified System Health Center)

1. **Organization-Wide Health Check (Organization tab):**
   - Open the **Organization** tab, unfold **Advanced**, then **System health**: the checks run as it opens, in the page, and **Check again** runs them again. It is there whatever else on that page could or could not load, because it is the tool for exactly that. Every read has a time limit and the whole pass a budget, so GitHub not answering ends in a report that says so.
   - The modal automatically verifies GitHub session validity, API rate-limit quota, App installation, permissions drift, `participating-orgs.yml` enrollment, and control repository scaffold integrity.
2. **Assignment Pre-Flight Troubleshooter (Settings tab):**
   - On an assignment's **Settings** tab, click **Troubleshoot** in the bar at the bottom (or click any warning banner).
   - The troubleshooter executes a 5-tier inspection in dependency order:
     - **Tier 0:** Auth & Quota.
     - **Tier 1:** Org & GitHub App Foundation.
     - **Tier 2:** Control Repository Foundation (scaffold & privacy).
     - **Tier 3:** Assignment Definition & Starter Template (`is_template: true` on GitHub).
     - **Tier 4:** Acceptance Broker Infrastructure (`broker-<id>` repository & `.github/workflows/acceptance-trigger.yml`).
     - **Tier 5:** Student Portal & Pages Edge (`public/assignments.json` & CDN reachability).
3. **1-Click Self-Healing Repairs:**
   - **Template not marked as template:** Click **[Mark as Template on GitHub]** to execute an immediate API patch.
   - **Broker repository missing:** Click **[Create Broker Repository Now]** to dispatch `publish-assignment.yml`.
   - **Broker repository private:** Click **[Make Broker Public]** to patch repository visibility.
   - **Pages deployment propagating:** Click **[Deploy to GitHub Pages]** to trigger `deploy-frontend.yml`.
   - **Enforced roster missing:** Click **[Open Roster Editor]** to navigate directly to the roster editor tab.
   - **Dashboard data stale:** Click **[Regenerate Dashboard]** to dispatch `regenerate-dashboard.yml`.
   - **Central Hub pipeline run stuck:** Click **[Cancel Stuck Run #...]** to immediately cancel deadlocked Actions runs on the hub: waiting over 15 minutes, or running or pending past its limit (`lib/stuck-runs.mjs`: 45 minutes, or a long job's own `timeout-minutes` plus 15 for the Deadline Sentinel and starter sync).
   - **Organization not enrolled:** Click **[Run Setup Organization]** - an administrator's action ([ADMIN.md §1.2](ADMIN.md#12-run-setup-organization)), offered here because this is where the gap shows up.

#### Option B: CLI Audit Companion

```bash
# Run read-only organization health audit
pxl-classroom audit --org PXL-CSMobile

# Run deep per-assignment diagnostic audit
pxl-classroom audit --org PXL-CSMobile --assignment voorbeeld-project

# Output machine-readable JSON for CI health monitoring
pxl-classroom audit --org PXL-CSMobile --assignment voorbeeld-project --json
```

Exit codes:
- `0` = Clean (all checks OK/Info).
- `1` = Warnings (non-blocking issues or in-flight deployments).
- `2` = Failures (action required before student acceptance).

### 6.15 Reopening one student's repository after the deadline

The deadline stops writes to every repository in the cohort. Sometimes one of them should not stay stopped: a medical certificate that arrives after the freeze, an appeal upheld, a resit taken in the same repository, or a repository frozen by a run that should not have included it.

**Progress tab → the student's row → ⋯ → Reopen repository.**

It appears only once the deadline has actually frozen something, and only for a student the deadline run saw - a student who accepted after the freeze has nothing to reopen.

**A reason is required and is recorded.** Doing this by hand on GitHub records nothing at all, and the question a grade dispute asks months later - *could this student have pushed after the deadline?* - needs a document, not a memory. The record lands at `lockdowns/<assignment-id>/unlocked/<github-login>.json` and carries who did it, when, why, and the preserved commit that was already in the archive at the time.

**It refuses while the deadline snapshot is not preserved.** Reopening then would let the work being graded move before it is safely in the archive. If preservation is still pending, wait for the nightly and try again; if it *failed*, fix that first - waiting will not help, and there would be nothing to grade against.

**What it does to the repository:**

| How it was frozen | What reopening does |
|---|---|
| Ruleset (the normal case) | The organization ruleset stops covering this repository and keeps everyone else locked. Where the assignment uses a repository ruleset, that is switched off. Neither is deleted, so **Lock again** can put the lock back. |
| Ruleset, and the repository became read-only as well | Both: switches the ruleset off, then puts the student back to the assignment's **Student permission**. If the second half fails the dialog says the student is still read-only, and trying again finishes it. |
| Reduced access (the fallback, per repository) | Puts the student back to the assignment's **Student permission**. |

**A reopened repository stays open - until a deadline it was reopened for.** A finalize run is not once - the nightly re-runs one when preservation is still incomplete, and again when *any other* student's extension expires. Each pass skips a repository with a reopen record on it, says so in the run, and counts it (`reopened_count`), so another student's extension never locks a reopened one again. **But a reopen with time on it ends at that time**: when the student's deadline in force is later than the reopen - you moved the assignment's deadline later, or granted them an extension - they are open until that deadline, and then locked, archived and graded again on what they did, like everyone else at a deadline; the reopen ends there, so their **⋯** dialog offers Reopen again rather than Lock again. The dialog says which before you press it. **Lock again** before that deadline locks them for good: more time does not reopen them after that. A reopen after their deadline has passed stays open until **Lock again**.

**Moving the deadline later after the lock opens acceptance again until the new deadline**, because the save publishes; the night after that deadline, the broker is switched off again and its key removed, and nothing else is run for it.

**Moving the deadline later after the lock does not reopen anyone.** The save says how many students stay locked: their work was taken at the old deadline. Reopen those who need the time, and they are locked again at the new deadline. Their second snapshot is archived beside the first, which stays: on the same branch when it builds on it, or on a branch of its own (`preserved/<id>/<login>-<commit>`) when they rewrote their history.

**To close it again, use Lock again.** Once a repository is reopened, the student's **⋯** dialog says when, by whom and why, and offers **Lock again** where Reopen was. It puts back the lock the deadline put on that repository - into the organization ruleset, the repository ruleset switched back on (made again, with PXL Classroom able to bypass it, if it was deleted on GitHub), read-only again where that was the lock - for every member of a team, and removes the reopen record, so later runs treat the repository like everyone else's. It never makes the organization ruleset: if that was deleted on GitHub, it says so, because making one would lock the whole cohort.

**The record keeps a row for them**, carrying `reopened_at` and the snapshot that was frozen, with `lock_method: null` because nothing is holding the repository now, so the document a grade dispute is read from keeps the fact that they were locked. The report says `lock_down_outcome: reopened` and exports `reopened_at` beside `lock_down_at`, which is the pair that answers *could this student have pushed after the deadline, and from when*.

**What it does not do:** it does not change the deadline, the report, or the grade. The preserved snapshot is immutable and stays exactly as it was, so anything the student pushes afterwards is *after* what you graded - unless their deadline is still ahead, when the lock at that deadline takes and grades a new snapshot. If you mean to give them more time rather than access, grant a deadline extension instead (§3.2) - that changes what the report says; this does not.

**On a group assignment there is one repository and one lock on it,** so reopening for one member reopens it for the team. The record notes the team slug.

**If it fails with "your account cannot change that repository's settings":** editing a repository ruleset needs admin on that repository. An organization owner has it; a lecturer with write access to the control repo does not necessarily. Ask an owner to run it - from this same screen, so the record still gets written.

### 6.16 Central Pipeline Watchdog & Stuck Run Deadlock Prevention

Central deployment and regeneration workflows (`deploy-frontend.yml`, `regenerate-dashboard.yml`) rely on GitHub Actions concurrency locks.

1. **Deadlock Prevention:**
   - `dashboard-${{ matrix.org }}` (`regenerate-dashboard.yml`) and `pages` (`deploy-frontend.yml`) both declare `cancel-in-progress: false`: a running rebuild or deploy always finishes, and only the newest one waits behind it. Every acceptance dispatches both, so cancelling the running one meant that during a class's acceptances none ever finished.

2. **Automated Pipeline Watchdog (pipeline-watchdog.yml):**
   - A scheduled sentinel runs every 30 minutes (`*/30 * * * *`) on the hub repository.
   - Inspects hub Actions runs for zombie runs: waiting over 15 minutes, running or pending past its limit (45 minutes, or a long job's own `timeout-minutes` plus 15 for the Deadline Sentinel and starter sync), or a Pages deploy queued over 15 minutes without a runner.
   - Automatically cancels zombie waiting runs (and such a queued deploy) over 20 minutes and re-dispatches `deploy-frontend.yml` if frontend deployment was blocked. A rebuild (`regenerate-dashboard.yml`) running past its limit is cancelled too, and one rebuild for every organization is dispatched in its place. A queued acceptance is never cancelled, and neither is a Deadline Sentinel: it is alerted, and you decide.
   - Posts deduplicated alert comments with `@<login>` mentions on open tracking issues (`[NOTICE] PXL Classroom - Pipeline Watchdog Alerts`), triggering immediate email notifications through GitHub.

3. **Alert Level Preferences & Picklists:**
   - Configurable in `deployment.yml` (`pipeline_alerts.level`), the System Health modal, or via `workflow_dispatch` choice picklist:
     - `stuck_and_failures` (Default): Alerts on stuck runs and workflow failures.
     - `all`: Alerts on all stuck runs, workflow failures, and warning events.
     - `critical_only`: Alerts only on critical deployment and publish pipeline blockers.
     - `off`: Mutes automated email notifications.

