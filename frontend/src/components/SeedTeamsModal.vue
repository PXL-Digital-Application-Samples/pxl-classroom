<template>
  <div class="modal-overlay" @click.self="close">
    <div class="modal seed-modal" role="dialog" aria-modal="true" aria-labelledby="seed-modal-title">
      <header class="modal-head">
        <!-- Teams belong to ONE assignment, so carrying them forward is a
             deliberate step rather than something that happens. That is the
             sentence the topic opens with, and this modal is where somebody
             first wonders about it. -->
        <h3 id="seed-modal-title">Copy teams into {{ targetTitle }} <HelpButton topic="group-assignments" label="how teams work" /></h3>
        <button class="modal-close" type="button" @click="close" aria-label="Close">×</button>
      </header>

      <div class="modal-body flex flex-col gap-md">
        <p class="seed-lede">
          Carry an existing grouping into this assignment. Students keep the group they already
          worked in and confirm it with one click, instead of forming teams from scratch.
        </p>

        <!-- Source -->
        <div class="field">
          <label for="seed-source">Take the groups from</label>
          <select
            id="seed-source"
            ref="sourceSelectEl"
            v-model="sourceKey"
            class="form-control"
            :disabled="applying"
          >
            <option value="">Select a source…</option>
            <optgroup v-if="sourceAssignments.length" label="A previous group assignment">
              <option v-for="a in sourceAssignments" :key="a.id" :value="`assignment:${a.id}`">
                {{ a.title || a.id }}
              </option>
            </optgroup>
            <option value="roster">The Team column of the imported roster</option>
          </select>
          <small class="form-hint">
            <template v-if="loadingSources">Looking for group assignments in {{ org }}…</template>
            <template v-else-if="sourceAssignments.length === 0">
              No other group assignment exists in this organization yet, so the roster columns are
              the only source. Fill them from the Roster page’s CSV import.
            </template>
            <template v-else>
              The most recent grouping is the safest source: it reflects every switch and dropout.
            </template>
          </small>
        </div>

        <!-- Loading -->
        <div v-if="loading" class="seed-status">
          <span class="spinner-sm"></span>
          <span class="text-secondary">Reading {{ loadingLabel }}…</span>
        </div>

        <!-- Read failure -->
        <div v-else-if="loadError" class="diag-banner seed-banner-danger">
          <div>
            <strong>Could not plan the copy.</strong>
            <p class="seed-banner-text">{{ loadError }}</p>
          </div>
        </div>

        <template v-else-if="plan">
          <!-- Blocking errors -->
          <div v-if="!plan.ok" class="diag-banner seed-banner-danger">
            <div>
              <strong>Nothing was seeded.</strong>
              <ul class="seed-list">
                <li v-for="(e, i) in plan.errors" :key="i">{{ e.message }}</li>
              </ul>
            </div>
          </div>

          <template v-else>
            <!-- Summary -->
            <div class="seed-summary">
              <div class="seed-stat">
                <span class="seed-stat-value">{{ plan.stats.teams }}</span>
                <span class="seed-stat-label">teams</span>
              </div>
              <div class="seed-stat">
                <span class="seed-stat-value">{{ plan.stats.students }}</span>
                <span class="seed-stat-label">students</span>
              </div>
              <div v-if="plan.stats.skipped" class="seed-stat">
                <span class="seed-stat-value">{{ plan.stats.skipped }}</span>
                <span class="seed-stat-label">skipped</span>
              </div>
              <div v-if="plan.stats.unplaced" class="seed-stat">
                <span class="seed-stat-value">{{ plan.stats.unplaced }}</span>
                <span class="seed-stat-label">still without a team</span>
              </div>
              <!-- "Ready" only when there is something to copy: it read "Ready,
                   with notes" over a plan of nothing, beside a disabled
                   "Nothing to copy" (testbed, 2026-10-05). -->
              <span class="status-indicator seed-summary-note">
                <span class="status-dot" :class="!plan.teams.length ? 'dot-neutral' : plan.warnings.length ? 'dot-warning' : 'dot-success'"></span>
                <span>{{ !plan.teams.length ? 'Nothing to copy' : plan.warnings.length ? 'Ready, with notes' : 'Ready to copy' }}</span>
              </span>
            </div>

            <p v-if="skippedSummary" class="seed-footnote">{{ skippedSummary }}</p>

            <!-- Warnings -->
            <div v-if="plan.warnings.length" class="diag-banner seed-banner-warn">
              <div>
                <strong>Worth checking first</strong>
                <ul class="seed-list">
                  <li v-for="(w, i) in plan.warnings" :key="i">{{ w.message }}</li>
                </ul>
              </div>
            </div>

            <!-- Everything in the source is already covered here -->
            <p v-if="plan.teams.length === 0" class="seed-footnote">
              Nothing left to copy: every team from this source already exists in
              {{ targetTitle }}, or its members have joined other teams here.
            </p>

            <!-- Preview -->
            <div v-else class="seed-preview">
              <div class="seed-preview-head">
                <span class="text-secondary text-sm">Teams to create</span>
                <span class="text-muted text-xs">members are added as listed</span>
              </div>
              <ul class="seed-preview-list">
                <li v-for="t in plan.teams" :key="t.team_slug" class="seed-preview-row">
                  <div class="seed-preview-team">
                    <strong>{{ t.team_name }}</strong>
                    <code class="seed-preview-slug">{{ t.team_slug }}</code>
                  </div>
                  <div class="seed-preview-members">
                    <span v-for="m in t.members" :key="m" class="seed-member">@{{ m }}</span>
                  </div>
                  <span class="mono text-xs text-muted">{{ t.members.length }}/{{ t.max_members }}</span>
                </li>
              </ul>
            </div>

            <!-- What the last press did, said where it was pressed and kept
                 there (DESIGN.md §1.5): a toast was the only place either was
                 said (review 2026-10-14). -->
            <div v-if="applyError" class="diag-banner seed-banner-danger" role="alert" data-seed-error>
              <div>
                <strong>Nothing was copied.</strong>
                <p class="seed-banner-text">{{ applyError }}</p>
              </div>
            </div>
            <div v-else-if="replanned" class="diag-banner seed-banner-warn" role="status" data-seed-replanned>
              <div>
                <strong>The teams changed while you were reviewing.</strong>
                <p class="seed-banner-text">This is the plan as it stands now. Check it, then copy again.</p>
              </div>
            </div>

            <p v-if="plan.teams.length" class="seed-footnote">
              <template v-if="assignment.state === 'published'">
                The teams are saved now and students see them right away; no repository is created
                until a student accepts.
              </template>
              <template v-else>
                The teams are saved now. Students see them once the assignment is published; no
                repository is created until a student accepts.
              </template>
            </p>
          </template>
        </template>
      </div>

      <footer class="modal-foot">
        <button class="btn btn-secondary" type="button" :disabled="applying" @click="close">Cancel</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!canApply"
          @click="apply"
        >
          {{ applyLabel }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { getToken, getUser } from '../lib/auth.js'
import {
  listTeams,
  commitFiles,
  getRepoContent,
  listRepoDir,
  listClaims,
} from '../lib/api.js'
import { republishStudentPages } from '../lib/student-pages.js'
import { config } from '../lib/config.js'
import { claimedLogins } from '../lib/claim-bindings.js'
import { ROSTER_PATH } from '../lib/roster.js'
import { toast } from '../lib/toast.js'
import { validateAgainst } from '../lib/validate.js'
import HelpButton from './HelpButton.vue'
import { planSeed, teamsFromRoster, seedCommitMessage, seedSignature, SEED_SKIP_REASONS } from '../../../lib/seed-teams.mjs'
import { rosterGatesAcceptance } from '../../../lib/roster-mode.mjs'
import { contentsAt, seedRefusalAt } from '../../../lib/team-write-guard.mjs'
import { decodeBase64 } from '../../../lib/grade-dispatch.mjs'
import { parse as parseYaml } from 'yaml'

const props = defineProps({
  org: { type: String, required: true },
  // Target assignment document (needs id, assignment_type, group_config,
  // repository_name_pattern, roster_mode, max_acceptances).
  assignment: { type: Object, required: true },
  // Candidate sources. Callers that already hold the org's assignment list pass
  // it; the rest leave it empty and only the roster source is offered.
  assignments: { type: Array, default: () => [] },
})

const emit = defineEmits(['close', 'seeded'])

const sourceKey = ref('')
const sourceSelectEl = ref(null)
const discovered = ref([])
const loadingSources = ref(false)
const loading = ref(false)
const loadError = ref(null)
const plan = ref(null)
const applying = ref(false)
// What the last Copy press found: a write that failed, or a plan that changed
// under the review. Kept on screen until the next press or another source.
const applyError = ref('')
const replanned = ref(false)

// The assignment by its title: the id is a slug only this system uses
// (DESIGN.md §1.6), and the lecturer named the assignment themselves.
const targetTitle = computed(() => props.assignment?.title || props.assignment?.id || 'this assignment')
const countOf = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

const sourceAssignments = computed(() => {
  const list = (props.assignments || []).length ? props.assignments : discovered.value
  return list
    .filter((a) => a.assignment_type === 'group' && a.id !== props.assignment.id)
    .sort((a, b) => String(b.deadline_at || '').localeCompare(String(a.deadline_at || '')))
})

function onKeydown(e) {
  if (e.key === 'Escape') close()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  sourceSelectEl.value?.focus()
})

onUnmounted(() => window.removeEventListener('keydown', onKeydown))

// Callers that already hold the org's assignments pass them; the assignment
// detail page only knows its own, so the modal discovers the rest itself.
onMounted(async () => {
  if ((props.assignments || []).length) return
  loadingSources.value = true
  const token = getToken()
  try {
    const files = (await listRepoDir(token, props.org, config.controlRepo, 'assignments')).filter(
      (f) => f.type === 'file' && f.name.endsWith('.yml')
    )
    const docs = []
    let cursor = 0
    const worker = async () => {
      while (cursor < files.length) {
        const f = files[cursor++]
        try {
          const text = await getRepoContent(token, props.org, config.controlRepo, f.path)
          if (!text) continue
          const doc = parseYaml(text)
          docs.push({ ...doc, id: doc.id || f.name.replace(/\.yml$/, '') })
        } catch { /* one unreadable assignment must not hide the others */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, files.length || 1) }, worker))
    discovered.value = docs
  } catch {
    // Discovery is a convenience: the roster source stays available.
  } finally {
    loadingSources.value = false
  }
})

const sourceAssignment = computed(() => {
  if (!sourceKey.value.startsWith('assignment:')) return null
  const id = sourceKey.value.slice('assignment:'.length)
  return sourceAssignments.value.find((a) => a.id === id) || null
})

const loadingLabel = computed(() =>
  sourceKey.value === 'roster' ? 'the roster' : sourceAssignment.value?.title || 'the source assignment'
)

const canApply = computed(
  () => !!plan.value?.ok && plan.value.teams.length > 0 && !applying.value && !loading.value
)

const applyLabel = computed(() => {
  if (applying.value) return 'Copying…'
  if (plan.value?.ok && plan.value.teams.length > 0) return `Copy ${plan.value.teams.length} team(s)`
  if (plan.value?.ok) return 'Nothing to copy'
  return 'Copy teams'
})

// "3 skipped" on its own is a number nobody can act on. The words live beside
// the planner that writes the reasons (lib/seed-teams.mjs `SEED_SKIP_REASONS`).
const SKIP_REASONS = SEED_SKIP_REASONS

const skippedSummary = computed(() => {
  const skipped = plan.value?.skipped || []
  if (skipped.length === 0) return ''
  const byReason = new Map()
  for (const s of skipped) {
    const label = SKIP_REASONS[s.reason] || s.reason
    if (!byReason.has(label)) byReason.set(label, [])
    byReason.get(label).push(s.team_slug)
  }
  const parts = [...byReason.entries()].map(([label, slugs]) => `${slugs.join(', ')} (${label})`)
  return `Skipped ${skipped.length}: ${parts.join('; ')}.`
})

watch(sourceKey, () => {
  plan.value = null
  loadError.value = null
  applyError.value = ''
  replanned.value = false
  if (sourceKey.value) buildPlan()
})

// Switching source while a read is in flight: without this counter a slow first
// source can resolve last and overwrite the plan for the source now selected -
// the preview would then describe A while the dropdown says B, and Apply would
// write A under a commit message naming B.
let planRequestId = 0

async function buildPlan() {
  const requestId = ++planRequestId
  loading.value = true
  loadError.value = null
  plan.value = null
  try {
    const fresh = await computePlan()
    if (requestId !== planRequestId) return
    plan.value = fresh
  } catch (e) {
    if (requestId !== planRequestId) return
    loadError.value = readFailure(e)
  } finally {
    if (requestId === planRequestId) loading.value = false
  }
}

/**
 * A read that failed, as a sentence: GitHub's own message ("Server Error") is
 * not one. A throw of ours carries its own words.
 */
function readFailure(e) {
  if (Number.isInteger(e?.status) && e.status > 0) return `A read from GitHub failed (HTTP ${e.status}). Try again in a minute.`
  return e?.message || 'A read from GitHub failed. Try again in a minute.'
}

/** Read the control repo and plan. Throws; callers decide how to report. */
async function computePlan() {
  const token = getToken()
  {
    const existingTeams = await listTeams(token, props.org, config.controlRepo, props.assignment.id)
    let sourceTeams = []
    let roster = null
    let rosterUnreadable = false

    try {
      const rosterText = await getRepoContent(token, props.org, config.controlRepo, ROSTER_PATH)
      if (rosterText) roster = parseYaml(rosterText)
    } catch {
      // No roster (a 404, which reads as null) is a fact the plan's notes
      // handle. One that could not be read is not "no roster": said below
      // (TS-11; unreadable is not evidence).
      rosterUnreadable = true
    }

    // WHERE A CLAIM STUDENT'S LOGIN ACTUALLY LIVES. Under `claim` the roster's
    // github_login column is empty until the nightly folds the claim in, so a
    // seed planned from the roster alone reported properly enrolled students as
    // about to be rejected - the direction of error that makes a lecturer undo
    // correct work. Best-effort: unreadable claims plan a little less precisely,
    // they do not stop the seed.
    let extraLogins = null
    try {
      const { records } = await listClaims(token, props.org, config.controlRepo)
      extraLogins = claimedLogins(roster, records)
    } catch {
      // No claims readable - fall back to the roster's own column.
    }

    if (sourceKey.value === 'roster') {
      // Planned from nothing, it said the roster's Team column was empty.
      if (rosterUnreadable) throw new Error('The roster could not be read, so its Team column could not be copied. Try again in a minute.')
      sourceTeams = teamsFromRoster(roster?.students || [])
    } else if (sourceAssignment.value) {
      sourceTeams = await listTeams(token, props.org, config.controlRepo, sourceAssignment.value.id)
    }

    const result = planSeed({
      sourceTeams,
      existingTeams,
      targetAssignment: props.assignment,
      sourceAssignment: sourceKey.value === 'roster' ? null : sourceAssignment.value,
      roster,
      extraLogins,
      now: new Date().toISOString(),
      actor: getUser()?.login || 'lecturer',
      source: sourceKey.value === 'roster' ? 'roster' : 'assignment',
      forScreen: true,
    })
    // The notes about who is not on the roster need the roster: where it gates
    // acceptance and could not be read, their absence is not "everyone is on it".
    if (rosterUnreadable && result.ok && result.teams.length && rosterGatesAcceptance(props.assignment.roster_mode)) {
      result.warnings.push({
        code: 'roster-unreadable',
        message: 'The roster could not be read, so whether these students are on it, and in this assignment, was not checked.',
      })
    }
    return result
  }
}

async function apply() {
  if (!canApply.value) return
  applying.value = true
  applyError.value = ''
  replanned.value = false
  try {
    const token = getToken()
    const sourceLabel =
      sourceKey.value === 'roster' ? 'the roster' : sourceAssignment.value?.id || sourceKey.value

    // The preview is a snapshot. A student accepting between review and apply
    // can create or join a team in the target, and writing the stale plan would
    // either overwrite their team or list them in two teams at once. Re-plan and
    // show the difference rather than guessing which one the lecturer meant.
    const fresh = await computePlan()
    if (!fresh.ok || fresh.teams.length === 0 || seedSignature(fresh) !== seedSignature(plan.value)) {
      plan.value = fresh
      replanned.value = true
      return
    }
    // Every team file against its schema before anything is written: these
    // were committed unchecked (audit 2026-12-11). The planner refuses what it
    // knows a file cannot hold; this is what it does not know.
    for (const change of fresh.changes) {
      if (change.content === null) continue
      const { valid, errors } = await validateAgainst('team', JSON.parse(change.content))
      if (!valid) {
        applyError.value = `Nothing was copied: the team file ${change.path.split('/').pop()} would not be valid (${errors.slice(0, 2).map((e) => `${e.instancePath || 'the file'} ${e.message}`).join('; ')}).`
        return
      }
    }

    const res = await commitFiles(
      token,
      props.org,
      config.controlRepo,
      fresh.changes,
      seedCommitMessage(fresh, { targetId: props.assignment.id, sourceLabel }),
      // Asked again of the commit it lands on: a student who made or joined a
      // team between the plan and the write (lib/team-write-guard.mjs).
      {
        precondition: ({ request, parentSha }) => seedRefusalAt({
          get: contentsAt(request, parentSha, props.org, config.controlRepo),
          decode: decodeBase64,
          assignmentId: props.assignment.id,
          teams: fresh.teams,
        }),
      },
    )
    if (!res.ok) {
      // The refusal may be a team made or joined since the plan: read it again,
      // so what is on screen is what Copy would now do.
      applyError.value = `The teams could not be written: ${res.error}. The plan below has been read again.`
      plan.value = await computePlan()
      return
    }

    // Students read the published teams file, not the control repo, so a failed
    // regeneration means the teams exist but nobody can see them.
    const published = await republishStudentPages({
      token,
      org: props.org,
      failure: `Copied ${countOf(fresh.stats.teams, 'team')}, but publishing them to students failed`,
    })
    if (!published) {
      emit('seeded', { teams: fresh.stats.teams, students: fresh.stats.students })
      emit('close')
      return
    }

    toast.success(
      `Copied ${countOf(fresh.stats.teams, 'team')} with ${countOf(fresh.stats.students, 'student')} into ${targetTitle.value}.`
    )
    emit('seeded', { teams: fresh.stats.teams, students: fresh.stats.students })
    emit('close')
  } catch (e) {
    // Every throw here is the plan read again, before anything is written
    // (commitFiles answers rather than throws), so the banner's "Nothing was
    // copied." is true of it.
    applyError.value = readFailure(e)
  } finally {
    applying.value = false
  }
}

function close() {
  if (applying.value) return
  emit('close')
}
</script>

<style scoped>
.seed-modal {
  max-width: 640px;
}

.seed-lede {
  margin: 0;
  font-size: 0.875rem;
  color: var(--text-secondary);
  line-height: 1.45;
}

.seed-status {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  font-size: 0.875rem;
}

/* Tonal wells rather than another ring of boxes (DESIGN.md §1.1): the modal
   already outlines itself, so the banners and the preview separate by tone. */
.seed-banner-danger {
  background: var(--tint-danger-subtle);
  border: 1px solid var(--tint-danger-emphasis);
  color: var(--accent-red);
}

.seed-banner-warn {
  background: var(--tint-attention-subtle);
  border: 1px solid var(--tint-attention-emphasis);
  color: var(--accent-yellow);
}

.seed-banner-text {
  margin: 2px 0 0 0;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.seed-list {
  margin: 4px 0 0 0;
  padding-left: 18px;
  font-size: 0.85rem;
  color: var(--text-secondary);
  line-height: 1.45;
}

.seed-summary {
  display: flex;
  align-items: baseline;
  gap: var(--space-lg);
  flex-wrap: wrap;
  padding: var(--space-sm) var(--space-md);
  background: var(--bg-inset);
  border-radius: var(--radius-sm);
}

.seed-stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.seed-stat-value {
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--text-primary);
}

.seed-stat-label {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.seed-summary-note {
  margin-left: auto;
  font-size: 0.8rem;
}

.seed-preview-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: var(--space-xs);
}

/* No height of its own: the dialog's body scrolls (style.css, `.modal`), and
   a 260px list scrolling inside it was a second scrollbar around the very
   rows the lecturer is reading before copying them. */
.seed-preview-list {
  list-style: none;
  margin: 0;
  padding: 0;
  background: var(--bg-inset);
  border-radius: var(--radius-sm);
}

.seed-preview-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-md);
  padding: 8px var(--space-md);
  border-bottom: 1px solid var(--border-muted);
}

.seed-preview-row:last-child {
  border-bottom: none;
}

.seed-preview-team {
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* min-width would push the row past a phone-width modal; basis lets it shrink. */
  flex: 0 1 160px;
  min-width: 0;
}

.seed-preview-slug {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.seed-preview-members {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1 1 120px;
  min-width: 0;
}

.seed-member {
  font-size: 0.72rem;
  font-family: var(--font-mono);
  color: var(--text-secondary);
}

.seed-footnote {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
  line-height: 1.45;
}
</style>
