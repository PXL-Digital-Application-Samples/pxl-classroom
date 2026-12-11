// PXL Classroom CLI - `teams` subcommand group.
//
// seed  - carry the groups of an earlier group assignment (or the roster's team
//         columns) into a target assignment, so students confirm the group they
//         already work in instead of forming teams from scratch.
// list  - print the team manifests of an assignment.
//
// The planning is shared with the SPA (lib/seed-teams.mjs); this command only
// reads the control repo, prints the plan, and commits it in one commit.

import { createInterface } from "node:readline/promises";
import { makeOctokit } from "../lib/octokit.mjs";
import { commitWithRebase } from "../lib/gittree.mjs";
import { validateAgainst } from "../lib/validate.mjs";
import { resolveOrg } from "../lib/org.mjs";
import {
  getAssignment,
  listTeams,
  getRoster,
  listAssignments,
  listAcceptedLogins,
  listClaims,
  CONTROL_REPO,
} from "../lib/control-repo.mjs";
import { claimedLogins } from "../../../lib/claim-bindings.mjs";
import { planSeed, planUnseed, teamsFromRoster, seedCommitMessage, seedSignature } from "../../../lib/seed-teams.mjs";
import { contentsAt, seedRefusalAt, unseedRefusalAt } from "../../../lib/team-write-guard.mjs";
import { decodeBase64 } from "../../../lib/grade-dispatch.mjs";
import { HUB_OWNER, HUB_REPO_NAME } from "../../../lib/deployment.mjs";

const HUB_OWNER_DEFAULT = HUB_OWNER;
const HUB_REPO_DEFAULT = HUB_REPO_NAME;

function out(text) {
  process.stdout.write(text);
}

function renderPlan(plan, { targetId, sourceLabel }) {
  const lines = [];
  lines.push(`\nSeeding ${targetId} from ${sourceLabel}\n`);

  if (!plan.ok) {
    lines.push(`\n  Nothing can be seeded:\n`);
    for (const e of plan.errors) lines.push(`    x ${e.message}\n`);
    return lines.join("");
  }

  lines.push(`\n  ${plan.stats.teams} team(s), ${plan.stats.students} student(s)`);
  if (plan.stats.skipped) lines.push(`, ${plan.stats.skipped} skipped`);
  lines.push(`\n\n`);

  for (const t of plan.teams) {
    const members = t.members.map((m) => `@${m}`).join(", ");
    lines.push(`    ${t.team_slug.padEnd(24)} ${String(t.members.length).padStart(2)}/${t.max_members}  ${members}\n`);
  }

  if (plan.warnings.length) {
    lines.push(`\n  Warnings:\n`);
    for (const w of plan.warnings) lines.push(`    ! ${w.message}\n`);
  }
  return lines.join("");
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export function registerTeamsCommand(program, context = {}) {
  const teams = program.command("teams").description("Inspect and seed group-assignment teams.");

  teams
    .command("seed")
    .description("Carry an existing grouping into a group assignment.")
    .requiredOption("--to <assignment-id>", "Target group assignment")
    .option("--from <assignment-id>", "Source group assignment to copy the teams from")
    .option("--from-roster", "Use the roster's team_slug / team_name columns instead")
    .option("--org <login>", "Organization (defaults to the configured org)")
    .option("--dry-run", "Print the plan and exit without writing anything")
    .option("--yes", "Apply without prompting, even when the plan has warnings")
    .option("--hub-owner <login>", `Hub repo owner (default ${HUB_OWNER_DEFAULT})`, HUB_OWNER_DEFAULT)
    .option("--hub-repo <name>", `Hub repo name (default ${HUB_REPO_DEFAULT})`, HUB_REPO_DEFAULT)
    .option("--no-publish", "Skip the dashboard regeneration that makes the teams visible to students")
    .action(async (opts) => {
      if (!opts.from && !opts.fromRoster) {
        throw new Error("choose a source: --from <assignment-id> or --from-roster");
      }
      if (opts.from && opts.fromRoster) {
        throw new Error("--from and --from-roster are mutually exclusive");
      }

      const org = resolveOrg(opts.org);
      const octokit = makeOctokit();

      const targetAssignment = await getAssignment(octokit, { org, assignmentId: opts.to });
      targetAssignment.id = targetAssignment.id || opts.to;

      let sourceAssignment = null;
      let sourceTeams = [];
      const roster = await getRoster(octokit, { org });

      if (opts.fromRoster) {
        sourceTeams = teamsFromRoster(roster?.students || []);
      } else {
        sourceAssignment = await getAssignment(octokit, { org, assignmentId: opts.from });
        sourceAssignment.id = sourceAssignment.id || opts.from;
        if (sourceAssignment.assignment_type !== "group") {
          throw new Error(`${opts.from} is not a group assignment - it has no teams to carry over.`);
        }
        sourceTeams = await listTeams(octokit, { org, assignmentId: sourceAssignment.id });
      }

      const existingTeams = await listTeams(octokit, { org, assignmentId: targetAssignment.id });

      // Where a claim student's login lives until the nightly folds it into the
      // roster (lib/claim-bindings.mjs `claimedLogins`), as Copy teams reads it.
      // Best-effort: unreadable claims plan from the roster's own column.
      let extraLogins = null;
      try {
        const { records, unreadable } = await listClaims(octokit, { org });
        extraLogins = claimedLogins(roster, records);
        if (unreadable.length) {
          process.stderr.write(`  ! ${unreadable.length} claim file(s) could not be read - those students are planned from the roster's GitHub logins only\n`);
        }
      } catch (e) {
        process.stderr.write(`  ! could not read students/claims (${e.message}) - planning from the roster's GitHub logins only\n`);
      }

      const plan = planSeed({
        sourceTeams,
        existingTeams,
        targetAssignment,
        sourceAssignment,
        roster,
        extraLogins,
        now: new Date().toISOString(),
        actor: "cli",
        source: opts.fromRoster ? "roster" : "assignment",
      });

      const sourceLabel = opts.fromRoster ? "the roster's team columns" : sourceAssignment.id;
      out(renderPlan(plan, { targetId: targetAssignment.id, sourceLabel }));

      if (!plan.ok) {
        process.exitCode = 2;
        return;
      }

      if (plan.teams.length === 0) {
        out(
          `\nNothing left to seed - every team from ${sourceLabel} already exists in ` +
            `${targetAssignment.id}, or its members have joined other teams there.\n`
        );
        return;
      }

      if (opts.dryRun) {
        out(`\nDry run - nothing was written.\n`);
        return;
      }

      if (plan.warnings.length && !opts.yes) {
        if (!process.stdin.isTTY) {
          process.stderr.write(
            `\nThe plan has ${plan.warnings.length} warning(s) and no TTY is available to confirm. ` +
              `Re-run with --yes to apply anyway, or --dry-run to review.\n`
          );
          process.exitCode = 1;
          return;
        }
        const ok = await confirm(`\nApply this plan? [y/N] `);
        if (!ok) {
          out(`Aborted.\n`);
          process.exitCode = 1;
          return;
        }
      }

      // PLANNED AGAIN NOW, and the write asked again of the commit it lands on
      // (review 2026-10-14, S4): the plan above can wait at the prompt for as
      // long as the lecturer takes, and a student who made or joined a team
      // meanwhile was overwritten, or listed in two teams. The Teams tab's
      // Copy teams does the same (SeedTeamsModal.vue).
      const freshPlan = planSeed({
        sourceTeams,
        existingTeams: await listTeams(octokit, { org, assignmentId: targetAssignment.id }),
        targetAssignment,
        sourceAssignment,
        roster,
        extraLogins,
        now: new Date().toISOString(),
        actor: "cli",
        source: opts.fromRoster ? "roster" : "assignment",
      });
      if (!freshPlan.ok || seedSignature(freshPlan) !== seedSignature(plan)) {
        process.stderr.write(`\nThe teams in ${targetAssignment.id} changed while this waited. Nothing was written; run it again to see the new plan.\n`);
        process.exitCode = 1;
        return;
      }
      // Every team file against its schema before anything is written; the
      // Copy teams dialog does the same (SeedTeamsModal.vue).
      for (const change of freshPlan.changes) {
        if (change.content === null) continue;
        const v = validateAgainst("team", JSON.parse(change.content));
        if (!v.valid) {
          const why = (v.errors || []).slice(0, 2).map((e) => `${e.instancePath || "the file"} ${e.message}`).join("; ");
          process.stderr.write(`\nNothing was written: ${change.path} would not be a valid team file (${why}).\n`);
          process.exitCode = 1;
          return;
        }
      }
      let result;
      try {
        result = await commitWithRebase(octokit, {
          owner: org,
          repo: CONTROL_REPO,
          branch: "main",
          message: seedCommitMessage(freshPlan, { targetId: targetAssignment.id, sourceLabel }),
          changes: freshPlan.changes,
          precondition: ({ request, parentSha }) => seedRefusalAt({
            get: contentsAt(request, parentSha, org, CONTROL_REPO), decode: decodeBase64, assignmentId: targetAssignment.id, teams: freshPlan.teams,
          }),
        });
      } catch (e) {
        process.stderr.write(`\nNothing was written: ${e.message}. Run it again to see the new plan.\n`);
        process.exitCode = 1;
        return;
      }
      out(`\nCommitted ${result.commitSha} (${freshPlan.changes.length} file(s)).\n`);

      if (opts.publish === false) {
        out(`Skipped dashboard regeneration - students will not see these teams until it runs.\n`);
        return;
      }

      // Students read the generated public teams file, never the control repo.
      try {
        await octokit.request(
          "POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches",
          {
            owner: opts.hubOwner,
            repo: opts.hubRepo,
            workflow_id: "regenerate-dashboard.yml",
            ref: "main",
            inputs: { org },
          }
        );
        out(`Dispatched regenerate-dashboard.yml so students can see the teams.\n`);
      } catch (e) {
        process.stderr.write(
          `\nTeams were committed, but regenerate-dashboard.yml could not be dispatched (${e.message}). ` +
            `Run it from the hub's Actions tab, or the teams stay invisible to students.\n`
        );
        process.exitCode = 1;
      }
    });

  teams
    .command("unseed")
    .description("Remove carried-over teams nobody has accepted into yet.")
    .requiredOption("--assignment <assignment-id>", "Assignment to clean up")
    .option("--org <login>", "Organization (defaults to the configured org)")
    .option("--dry-run", "Print what would be removed and exit")
    .option("--yes", "Remove without prompting")
    .option("--hub-owner <login>", `Hub repo owner (default ${HUB_OWNER_DEFAULT})`, HUB_OWNER_DEFAULT)
    .option("--hub-repo <name>", `Hub repo name (default ${HUB_REPO_DEFAULT})`, HUB_REPO_DEFAULT)
    .option("--no-publish", "Skip the dashboard regeneration")
    .action(async (opts) => {
      const org = resolveOrg(opts.org);
      const octokit = makeOctokit();
      const assignmentId = opts.assignment;

      const [teamList, acceptedLogins] = await Promise.all([
        listTeams(octokit, { org, assignmentId }),
        listAcceptedLogins(octokit, { org, assignmentId }),
      ]);

      const plan = planUnseed({ teams: teamList, acceptedLogins, assignmentId });

      if (plan.removable.length === 0) {
        out(
          `\nNothing to undo in ${assignmentId}: no carried-over team is free of acceptances.\n` +
            (plan.kept.length ? `${plan.kept.length} seeded team(s) are in use and were left alone.\n` : "")
        );
        return;
      }

      out(`\nRemoving ${plan.removable.length} carried-over team(s) from ${assignmentId}\n\n`);
      for (const t of plan.removable) {
        out(`    ${t.team_slug.padEnd(24)} ${(t.members || []).map((m) => `@${m}`).join(", ")}\n`);
      }
      if (plan.kept.length) {
        out(`\n  Kept (a member has accepted, or a repository exists):\n`);
        for (const t of plan.kept) out(`    ${t.team_slug}\n`);
      }

      if (opts.dryRun) {
        out(`\nDry run - nothing was written.\n`);
        return;
      }

      if (!opts.yes) {
        if (!process.stdin.isTTY) {
          process.stderr.write(`\nNo TTY to confirm on. Re-run with --yes, or --dry-run to review.\n`);
          process.exitCode = 1;
          return;
        }
        if (!(await confirm(`\nDelete these ${plan.removable.length} team file(s)? [y/N] `))) {
          out(`Aborted.\n`);
          process.exitCode = 1;
          return;
        }
      }

      // Asked again of the commit it lands on, as the Teams tab's Undo copy is
      // (lib/team-write-guard.mjs `unseedRefusalAt`, review 2026-10-14, S3):
      // a member who accepted while this waited at the prompt kept an
      // acceptance naming a team file this deleted. It also asks
      // repositories/, which the plan above did not.
      let result;
      try {
        result = await commitWithRebase(octokit, {
          owner: org,
          repo: CONTROL_REPO,
          branch: "main",
          message: `Remove ${plan.removable.length} seeded team(s) from ${assignmentId}`,
          changes: plan.changes,
          precondition: ({ request, parentSha }) => unseedRefusalAt({
            get: contentsAt(request, parentSha, org, CONTROL_REPO), decode: decodeBase64, assignmentId, teams: plan.removable,
          }),
        });
      } catch (e) {
        process.stderr.write(`\nNothing was removed: ${e.message}. Run it again to see what can still be removed.\n`);
        process.exitCode = 1;
        return;
      }
      out(`\nCommitted ${result.commitSha} (${plan.changes.length} file(s) removed).\n`);

      if (opts.publish === false) return;
      try {
        await octokit.request(
          "POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches",
          { owner: opts.hubOwner, repo: opts.hubRepo, workflow_id: "regenerate-dashboard.yml", ref: "main", inputs: { org } }
        );
        out(`Dispatched regenerate-dashboard.yml.\n`);
      } catch (e) {
        process.stderr.write(`\nTeams removed, but regenerate-dashboard.yml could not be dispatched (${e.message}).\n`);
        process.exitCode = 1;
      }
    });

  teams
    .command("list")
    .description("Print the team manifests of a group assignment.")
    .requiredOption("--assignment <assignment-id>", "Assignment ID")
    .option("--org <login>", "Organization (defaults to the configured org)")
    .option("--json", "Emit raw JSON")
    .action(async (opts) => {
      const org = resolveOrg(opts.org);
      const octokit = makeOctokit();
      const list = await listTeams(octokit, { org, assignmentId: opts.assignment });

      if (opts.json) {
        out(JSON.stringify(list, null, 2) + "\n");
        return;
      }
      if (list.length === 0) {
        out(`No teams in ${org}/${CONTROL_REPO} for ${opts.assignment}.\n`);
        return;
      }
      for (const t of list) {
        const members = (t.members || []).map((m) => `@${m}`).join(", ") || "(vacant)";
        const from = t.seeded_from
          ? `  [seeded from ${t.seeded_from.assignment_id || t.seeded_from.source}]`
          : "";
        out(`${t.team_slug.padEnd(24)} ${String((t.members || []).length).padStart(2)}/${t.max_members ?? "?"}  ${members}${from}\n`);
      }
    });

  // Kept for parity with the other command groups: an explicit list of the
  // org's group assignments makes `--from` discoverable without the SPA.
  teams
    .command("sources")
    .description("List the group assignments that can be used as a seeding source.")
    .option("--org <login>", "Organization (defaults to the configured org)")
    .action(async (opts) => {
      const org = resolveOrg(opts.org);
      const octokit = makeOctokit();
      const docs = (await listAssignments(octokit, { org })).filter(
        (a) => a.assignment_type === "group"
      );
      if (docs.length === 0) {
        out(`No group assignments in ${org}.\n`);
        return;
      }
      for (const a of docs) {
        const count = (await listTeams(octokit, { org, assignmentId: a.id })).filter(
          (t) => !t.vacant && (t.members || []).length > 0
        ).length;
        out(`${a.id.padEnd(32)} ${String(count).padStart(3)} team(s)  ${a.title || ""}\n`);
      }
    });

  return teams;
}
