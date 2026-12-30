<template>
  <section class="roster-tab">
    <div class="roster-header">
      <!-- The one place a lecturer meets the roster, class groups and cohorts
           at once, and has to hold all three apart. The topic is the four-line
           orientation, not this tab's own instructions. -->
      <h3>Roster - {{ org }} <HelpButton topic="how-the-pieces-fit" label="how the roster, groups and teams fit together" /></h3>
      <!-- No subtitle. The one that was here described the tab as a CSV
           importer, which it stopped being: the import is one panel, and that
           panel already lists its own columns. The `?` is the orientation. -->
    </div>

    <div class="roster-grid" :class="{ 'has-roster': existingRoster && !parsedRoster }">
      <!-- INPUT -->
      <div
        :class="['input-pane', { dragging }]"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <div class="field">
          <label>Upload CSV</label>
          <input type="file" accept=".csv,text/csv" @change="onFileChange" />
          <!-- THE EXAMPLES USED TO CONTRADICT THE RULE. The sentence said a
               number was one of three ways to identify a row, while every
               worked example on this panel led with a filled-in
               `student_number` - the placeholder below, and both rows of the
               downloadable sample. Read together they taught that a number is
               required, which is the opposite of what the importer does.
               Reported as "very unclear that you don't have to fill in the
               student number". The common case leads now, and the optional
               columns say they are optional. -->
          <small>
            Every row needs a <code>full_name</code> and <strong>one</strong> way to find it
            again: an <code>email</code>, a <code>github_login</code> or a
            <code>student_number</code>. Most rosters use the address.
            <br />
            Optional: <code>student_number</code>, <code>class_group</code>,
            <code>github_id</code>, <code>active</code>, <code>team_slug</code>,
            <code>team_name</code>. Leave out any column you do not have.
            <button class="btn-link" type="button" @click="downloadSampleCsv">Download sample CSV</button>
          </small>
        </div>

        <div class="field">
          <label>or paste CSV</label>
          <textarea
            v-model="csvText"
            rows="10"
            :placeholder="`full_name,email,class_group\nAlice Example,alice@${exampleDomain},3A\nBram Peeters,bram@${exampleDomain},3A`"
            @input="onCsvInput"
          ></textarea>
        </div>

        <div v-if="parseError" class="validation-errors">
          <strong>Parse error:</strong>
          <p>{{ parseError }}</p>
        </div>

        <div v-if="validationErrors.length" class="validation-errors">
          <strong>Schema validation failed:</strong>
          <ul>
            <li v-for="(e, i) in validationErrors" :key="i">{{ e }}</li>
          </ul>
        </div>
      </div>

      <!-- DIFF + COMMIT -->
      <div class="diff-pane">
        <div v-if="!parsedRoster && !existingRoster" class="empty-state">
          <h4>Drop a CSV to start</h4>
          <p>If no roster exists yet, the file will be created.</p>
        </div>
        <div v-else-if="!parsedRoster && existingRoster" class="existing-summary">
          <div class="roster-overview-header flex justify-between items-center w-full">
            <div>
              <h4 style="margin: 0 0 var(--space-xs) 0;">Committed Roster</h4>
              <p class="text-secondary text-sm" style="margin: 0;">
                <strong>{{ existingRoster.students?.length || 0 }}</strong> enrolled student(s) in <code>{{ org }}/{{ controlRepo }}</code><template
                  v-if="autoLinkedCount > 0"
                >, <strong>{{ autoLinkedCount }}</strong> linked to a GitHub account</template>.
              </p>
            </div>
            <div class="flex gap-xs flex-wrap">
              <!-- YIELDS WHILE ROWS ARE SELECTED (DESIGN.md 1.2). The count of
                   solid buttons on this tab has to be exactly one in both
                   states, so when the selection bar appears and takes the
                   primary, this steps down to secondary rather than sitting
                   beside it. Same rule as `New assignment` going plain once an
                   assignment is open. -->
              <button
                class="btn btn-sm"
                :class="selectedStudents.length ? 'btn-secondary' : 'btn-primary'"
                type="button"
                @click="openQuickAddModal"
              >
                + Add student
              </button>
              <button
                class="btn btn-sm btn-secondary"
                type="button"
                :disabled="unlinkedStudents.length === 0"
                @click="copyUnlinkedEmails"
                :title="unlinkedStudents.length === 0 ? 'Every student already has a GitHub account on their row' : `Copy the ${unlinkedStudents.length} address(es) whose student has no GitHub account yet`"
              >
                Copy emails with no account ({{ unlinkedStudents.length }})
              </button>
              <button class="btn btn-sm btn-secondary" type="button" @click="exportRosterCsv">Export CSV</button>

              <!-- Absent when there is nothing to fill in, rather than present
                   and disabled: a control for a thing this organization has
                   never needed invites a hunt for it (DESIGN.md §1.5, the
                   class-group picker's lesson). The hints under the rows appear
                   whether or not anything is writable, which is the half that
                   is useful either way. -->
              <button
                v-if="harvest.fillable.length > 0"
                class="btn btn-sm btn-secondary"
                type="button"
                :disabled="harvesting"
                :title="`Write in ${harvest.fillable.length} address(es) the students' own commits carry, where the domain is one of ${claimDomainList}`"
                @click="fillFromReports"
              >{{ harvesting ? 'Filling in…' : `Fill in ${harvest.fillable.length} email${harvest.fillable.length === 1 ? '' : 's'} from assignments` }}</button>

              <!-- Adding the students who accepted an assignment writes THIS
                   file, so the action lives here as well as on the assignment
                   that prompts it. It is per-assignment and the roster is
                   org-wide, so it asks which first rather than guessing.
                   Absent entirely when there is no open assignment to add
                   from - under `enforced` and `claim` everyone who accepted was
                   already on the roster, so there would be nobody to add. -->
              <!-- Its own anchor rather than AssignmentDetailView's
                   `.dropdown-container`, which is scoped there and would render
                   this unstyled (DESIGN.md §7). One line of positioning is not
                   shared vocabulary worth moving to style.css for. -->
              <div v-if="promotableAssignments.length > 0" class="promote-picker-anchor" ref="promotePickerRef">
                <button
                  class="btn btn-sm btn-secondary"
                  type="button"
                  :aria-expanded="promotePickerOpen"
                  aria-haspopup="true"
                  @click.stop="promotePickerOpen = !promotePickerOpen"
                >Add students who accepted</button>
                <HelpButton topic="adding-students-who-accepted" label="adding students who accepted" />

                <div v-if="promotePickerOpen" class="promote-picker" role="menu">
                  <p class="promote-picker-head">From which assignment?</p>
                  <button
                    v-for="a in promotableAssignments"
                    :key="a.id"
                    class="promote-picker-item"
                    type="button"
                    role="menuitem"
                    @click="pickPromotionSource(a)"
                  >
                    <span class="promote-picker-title">{{ a.title || a.id }}</span>
                    <span class="promote-picker-sub">{{ a.id }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- WHAT THE NIGHTLY COULD NOT DECIDE.
               Verified claims link themselves overnight. These three kinds do
               not, because each is a decision: an address the student typed
               rather than confirmed, a claim naming a different account than
               the row already holds, and an address two accounts claim. They
               used to exist only in the workflow log, which is not where a
               lecturer looks. Only rendered when there is something to decide -
               an empty review box is a chore that is never finished. -->
          <div v-if="heldClaims.length > 0" class="claim-review w-full">
            <div class="claim-review-head flex items-center gap-xs">
              <span class="status-dot dot-warning"></span>
              <strong>{{ heldClaims.length }} need{{ heldClaims.length === 1 ? 's' : '' }} your decision</strong>
              <span class="text-secondary text-sm">
                (everything else linked automatically)
              </span>
            </div>
            <ul class="claim-review-list">
              <li v-for="row in heldClaims" :key="row.key" class="claim-review-row">
                <span class="claim-review-who">
                  <code>{{ row.email }}</code>
                  <span v-if="row.full_name" class="text-secondary"> · {{ row.full_name }}</span>
                </span>
                <span class="claim-review-why text-secondary text-sm">
                  <template v-if="row.login">@{{ row.login }}: </template>{{ row.reason }}
                </span>
                <button
                  v-if="row.canLink"
                  class="btn btn-sm btn-secondary"
                  type="button"
                  :disabled="linkingEmail === row.email"
                  :title="`Accept this address and link it to @${row.login}`"
                  @click="linkAnyway(row)"
                >{{ linkingEmail === row.email ? 'Linking…' : 'Link anyway' }}</button>
                <!-- No button where one click cannot settle it: a conflict needs
                     the account in the way unlinked first (the row below), and
                     an address two accounts claim needs one of them removed.
                     Offering a control that would refuse is worse than none. -->
                <span v-else class="text-muted text-sm claim-review-hint">Unlink below to resolve</span>
                <!-- THE OTHER WAY OUT, and until now there was none: the only
                     exits were "Link anyway" or resolving a conflict, so an
                     address a lecturer had decided against - a test account, a
                     typo - sat in this box permanently. The comment above says
                     this box exists so it can be finished; without a way to say
                     no it never could be. -->
                <button
                  v-if="row.githubId"
                  class="btn btn-sm btn-secondary"
                  type="button"
                  :disabled="discardingEmail === row.email"
                  :title="`Delete this claim. ${row.login ? '@' + row.login : 'The student'} can claim again.`"
                  @click="discardClaim(row)"
                >{{ discardingEmail === row.email ? 'Discarding…' : 'Discard' }}</button>
              </li>
            </ul>
          </div>

          <!-- Roster Filter Chips -->
          <div class="roster-filter-chips flex gap-xs items-center w-full">
            <button
              :class="['chip-btn', { active: rosterFilter === 'all' }]"
              type="button"
              @click="rosterFilter = 'all'"
            >
              All ({{ existingRoster.students?.length || 0 }})
            </button>
            <button
              :class="['chip-btn', { active: rosterFilter === 'linked' }]"
              type="button"
              @click="rosterFilter = 'linked'"
            >
              Has account ({{ linkedStudents.length }})
            </button>
            <button
              :class="['chip-btn', { active: rosterFilter === 'unlinked' }]"
              type="button"
              @click="rosterFilter = 'unlinked'"
            >
              No account yet ({{ unlinkedStudents.length }})
            </button>
            <!-- One chip per class group, and "No group" when anybody is in it.
                 Same control as the assignment form's cohort picker, from the
                 same module, so the two cannot come to disagree about which
                 chips exist. -->
            <button
              v-for="c in groupChips"
              :key="c.group || '__none'"
              :class="['chip-btn', { active: rosterFilter === `group:${c.group}` }]"
              type="button"
              @click="rosterFilter = `group:${c.group}`"
            >
              {{ c.group || 'No group' }} ({{ c.count }})
            </button>
            <!-- Only while there IS a selection, and it is the way back to
                 seeing it: the selection survives filter changes on purpose, so
                 without this the count in the bar can describe rows that are
                 nowhere on screen. -->
            <button
              v-if="selectedStudents.length"
              :class="['chip-btn', { active: rosterFilter === 'selected' }]"
              type="button"
              @click="rosterFilter = 'selected'"
            >
              Selected ({{ selectedStudents.length }})
            </button>
          </div>

          <!-- BULK GROUP ASSIGNMENT, AND THE REASON IT EXISTS IS THE WRITE.
               Setting a class group cell by cell is one commit to roster.yml
               per student, seconds apart - which is slow to sit through and is
               how the Contents API came to answer with a stale sha on
               PXL-Automation-II. This is ONE commit for the whole selection.

               It appears only when something is selected: an empty bar
               explaining what it would do if you had selected something is a
               control that decides nothing. -->
          <div v-if="selectedStudents.length" class="bulk-bar flex gap-sm items-center flex-wrap w-full">
            <strong>{{ selectedStudents.length }} selected</strong>
            <label for="bulk-group" class="text-muted">Set group to</label>
            <input
              id="bulk-group"
              v-model="bulkGroup"
              list="roster-class-groups"
              placeholder="e.g. 3A"
              size="1"
              :disabled="bulkSaving"
              @keydown.enter.prevent="applyGroupToSelected"
            />
            <button
              class="btn btn-sm btn-primary"
              type="button"
              :disabled="!bulkGroup.trim() || bulkSaving"
              @click="applyGroupToSelected"
            >
              {{ bulkSaving ? 'Saving…' : 'Apply' }}
            </button>
            <!-- ITS OWN BUTTON, never an empty box + Apply. Clearing on a blank
                 field would mean a mistyped-then-deleted group silently wipes
                 the group off everyone selected, and the two actions read
                 identically right up until they happen. -->
            <button
              class="btn btn-sm btn-secondary"
              type="button"
              :disabled="bulkSaving"
              @click="applyGroupToSelected(null)"
            >
              Remove from group
            </button>
            <button class="btn btn-sm btn-secondary" type="button" :disabled="bulkSaving" @click="clearSelection">
              Clear selection
            </button>
            <!-- NAMES THE ONES THAT ARE NOT ON SCREEN. The selection survives a
                 filter change on purpose, so the count can describe rows the
                 filter is hiding - and "2 selected" over two different visible
                 rows reads as though those are the two. -->
            <span v-if="hiddenSelectedCount" class="text-warning text-sm">
              {{ hiddenSelectedCount }} not shown by this filter
            </span>
            <span v-else class="text-muted text-sm">Written in one go.</span>
          </div>

          <!-- The groups this org already uses, offered as completions so a
               lecturer does not invent "3a" beside an existing "3A" and split a
               section in two. A datalist SUGGESTS - a new group is still typed
               freely, which is how the first one ever gets created. -->
          <datalist id="roster-class-groups">
            <option v-for="g in existingClassGroups" :key="g" :value="g"></option>
          </datalist>

          <!-- Student List Table -->
          <div class="roster-table-wrapper w-full">
            <table class="roster-table w-full text-left text-sm" style="border-collapse: collapse;">
              <thead>
                <tr style="border-bottom: 1px solid var(--border-default); color: var(--text-secondary);">
                  <th style="padding: 6px 8px; width: 1%;">
                    <input
                      type="checkbox"
                      :checked="allShownSelected"
                      :indeterminate="someShownSelected"
                      :aria-label="allShownSelected ? 'Clear selection' : 'Select all shown'"
                      @change="toggleAllShown"
                    />
                  </th>
                  <!-- NUMBER IS CONDITIONAL. `student_number` is no longer
                       required of an imported row and most institutions hand a
                       lecturer addresses instead, so on those rosters this is a
                       permanently empty column asking for a value nobody has.
                       It comes back the moment one student has one.

                       The sortable headings are the shared SortableTh, as on
                       the Progress, Grading and Teams tables, because a second
                       table that sorts a different way is two answers to one
                       question. -->
                  <SortableTh v-if="anyStudentNumber" :sort="rosterSort" col="student_number" style="padding: 6px 8px;">Number</SortableTh>
                  <SortableTh :sort="rosterSort" col="full_name" style="padding: 6px 8px;">Name</SortableTh>
                  <SortableTh :sort="rosterSort" col="email" style="padding: 6px 8px;">Email</SortableTh>
                  <SortableTh :sort="rosterSort" col="class_group" style="padding: 6px 8px;">Group</SortableTh>
                  <SortableTh :sort="rosterSort" col="github_login" style="padding: 6px 8px;">GitHub Account</SortableTh>
                  <th style="padding: 6px 8px;"></th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="s in sortedRosterStudents"
                  :key="rosterKey(s)"
                  style="border-bottom: 1px solid var(--border-default);"
                >
                  <td style="padding: 6px 8px;">
                    <input
                      type="checkbox"
                      :checked="isSelected(s)"
                      :aria-label="`Select ${whoIs(s)}`"
                      @change="toggleSelected(s)"
                    />
                  </td>
                  <!-- Every one of these is editable in place, through ONE
                       editor over a field descriptor. A row promoted from an
                       acceptance arrives with a login and nothing else, and
                       nothing fills it in afterwards - promotion skips rows it
                       has seen, and a claim joins on email, which such a row
                       does not have. Before this, the only route was a CSV
                       round trip for one cell. -->
                  <td v-if="anyStudentNumber" style="padding: 6px 8px;">
                    <RosterCell :student="s" field="student_number" :editor="cellEditor" v-model:draft="cellEdit.draft" mono />
                  </td>
                  <td style="padding: 6px 8px; font-weight: 500;">
                    <!-- "Not yet identified" is only true while the row knows
                         NOTHING. Once an address is on it - filled from a claim,
                         harvested, or typed - the person IS identified and it is
                         the name that is missing. Saying otherwise beside
                         `lowie.serneels@student.pxl.be` is DESIGN.md §1.5: a line
                         asserting more than it can evaluate. -->
                    <RosterCell
                      :student="s"
                      field="full_name"
                      :editor="cellEditor"
                      v-model:draft="cellEdit.draft"
                      :empty-text="String(s.email ?? '').trim() ? 'Name unknown' : 'Not yet identified'"
                    />
                    <!-- The NAME the reports know, and only that. An address
                         goes in the Email column, where addresses live: the
                         hint used to render both here, so the single most
                         useful string on the row sat under the wrong heading. -->
                    <div v-if="harvestFor(s)?.name" class="harvest-hint">
                      <span class="text-muted">commits as</span>
                      <code>{{ harvestFor(s).name }}</code>
                    </div>
                  </td>
                  <td style="padding: 6px 8px; color: var(--text-secondary);">
                    <RosterCell :student="s" field="email" :editor="cellEditor" v-model:draft="cellEdit.draft" />
                    <!-- Where it came from, when a person did not put it there.
                         A claim is an address GitHub verified on the student's
                         own account; a commit is whatever they typed into `git
                         config`. One column, two writers of very different
                         trust - the marker is what tells them apart. -->
                    <span
                      v-if="s.email_source"
                      :class="['email-source', `email-source-${s.email_source}`]"
                      :title="s.email_source === 'claim'
                        ? 'The student supplied this address themselves when they accepted an assignment'
                        : 'Read off their own commits - self-declared, and not confirmed by anyone'"
                    >{{ s.email_source === 'claim' ? 'claimed' : 'from commits' }}</span>
                    <!-- An address the reports know, on a row that has none.
                         SHOWN here regardless of whether it may be written: it
                         is an address, so it belongs in the address column, and
                         the domain check decides storage rather than
                         visibility. `looksLikeEmail` is what keeps a git config
                         field holding "Tom Cool" - or an @github.com address,
                         which is not a mailbox - out of a column of mailboxes. -->
                    <div v-if="harvestFor(s)?.email" class="harvest-hint">
                      <code>{{ harvestFor(s).email }}</code>
                      <span
                        class="text-muted"
                        title="Read off their own commits - self-declared, and not confirmed by anyone"
                      >from commits</span>
                      <span
                        v-if="!harvestFor(s).emailAllowed"
                        class="text-warning"
                        :title="`Not one of the allowed domains (${claimDomainList}), so it is not written into the roster. Often a typo - click the cell above and it opens with this in it, ready to fix.`"
                      >domain not allowed</span>
                    </div>
                  </td>
                  <td style="padding: 6px 8px;">
                    <RosterCell :student="s" field="class_group" :editor="cellEditor" v-model:draft="cellEdit.draft" empty-text="—" />
                  </td>
                  <!-- The account this student can actually accept with.
                       `github_login` alone was the whole answer under
                       `enforced`; under `claim` the binding lives in
                       students/claims/<github_id>.json and the roster column is
                       often deliberately empty, so a badge reading "Pending
                       linking" over a student who claimed an hour ago is the
                       opposite of the truth. -->
                  <td style="padding: 6px 8px;">
                    <span
                      v-if="bindingFor(s).state === 'claimed'"
                      class="badge badge-success mono"
                      :title="`Claimed ${bindingFor(s).claim.email}${bindingFor(s).verified ? ', verified by GitHub' : ', address typed by the student'}`"
                    >@{{ bindingFor(s).login }}</span>
                    <span
                      v-else-if="bindingFor(s).state === 'conflict'"
                      class="badge badge-warning mono"
                      :title="`Claimed by @${bindingFor(s).login}, but the roster names @${bindingFor(s).rosterLogin}. One of the two is wrong.`"
                    >@{{ bindingFor(s).login }} &ne; roster</span>
                    <span v-else-if="bindingFor(s).state === 'roster'" class="badge badge-success mono">@{{ bindingFor(s).login }}</span>
                    <!-- `unclaimable` used to render "No address" HERE, one
                         column to the right of the Email column that already
                         says so. Two columns answering one question, in
                         different words. It falls through to the line below,
                         which is true of it as well. -->
                    <!-- A DASH, not "Pending linking". The column is headed
                         GitHub Account; an empty one means we do not have one,
                         and naming that state invented a word - it read as
                         something in progress when nothing is. The tooltip
                         carries the rest.
                         Deliberately mode-neutral: this tab is ORG-scoped and
                         an org can hold `enforced` and `claim` assignments at
                         once, so it cannot know which route a given student
                         will arrive by. -->
                    <span
                      v-else
                      class="text-muted"
                      title="No GitHub account on this row yet. It arrives when they accept an assignment, or when they use a confirm-email link."
                    >&mdash;</span>
                    <span
                      v-if="bindingFor(s).state === 'claimed' && !bindingFor(s).verified"
                      class="text-xs text-muted"
                      style="margin-left: 4px;"
                      title="The student typed this address rather than confirming one GitHub had already verified."
                    >unverified</span>
                  </td>
                  <!-- THE ROW'S ACTIONS, in one menu.
                       Editing used to be discoverable only by clicking a "-" in
                       an empty cell, which was reported as "really, really
                       confusing" - a dash does not read as a control. Clicking a
                       cell still works and is still the fast way to fix one
                       value; this is the way you find out that you can.
                       Unlink lived here as a bare red button, and only appeared
                       when there was a claim - so a row with nothing to unlink
                       had an empty column and no actions at all. -->
                  <td style="padding: 6px 8px; text-align: right;">
                    <div class="row-menu-anchor" :ref="(el) => setRowMenuRef(s, el)">
                      <button
                        class="btn btn-ghost btn-icon btn-xs"
                        type="button"
                        :aria-expanded="rowMenuFor === rosterKey(s)"
                        aria-haspopup="true"
                        :aria-label="`Actions for ${whoIs(s)}`"
                        title="Actions"
                        @click.stop="toggleRowMenu(s, $event)"
                      >&hellip;</button>

                      <div v-if="rowMenuFor === rosterKey(s)" class="row-menu" role="menu" :style="rowMenuStyle">
                        <button class="row-menu-item" type="button" role="menuitem" @click="openStudentEditor(s)">
                          <span class="row-menu-title">Edit details&hellip;</span>
                          <span class="row-menu-note">Number, name, email and group, saved in one go.</span>
                        </button>

                        <!-- "Forget", never "Remove GitHub account": the second
                             reads as deleting the student's actual account.
                             This deletes OUR record of which account they are,
                             and nothing else. -->
                        <button
                          v-if="bindingFor(s).claim"
                          class="row-menu-item"
                          type="button"
                          role="menuitem"
                          :disabled="unlinking"
                          @click="fromRowMenu(() => confirmUnlink(s, bindingFor(s)))"
                        >
                          <span class="row-menu-title">Forget this account</span>
                          <span class="row-menu-note">
                            Removes the link on this row. Nothing on GitHub changes, and they can confirm again.
                          </span>
                        </button>

                        <!-- The other half of the override. A student blocked by
                             failed attempts usually has NO link - that is why
                             they are blocked - so Forget is not offered, and
                             this was only possible from the command line. -->
                        <button
                          class="row-menu-item"
                          type="button"
                          role="menuitem"
                          :disabled="resettingAttempts"
                          @click="fromRowMenu(() => resetAttempts(s, bindingFor(s)))"
                        >
                          <span class="row-menu-title">Clear failed attempts&hellip;</span>
                          <span class="row-menu-note">
                            For a student told they tried too many addresses. Asks for their GitHub account.
                          </span>
                        </button>

                        <button
                          class="row-menu-item row-menu-item-danger"
                          type="button"
                          role="menuitem"
                          :disabled="removingStudent"
                          @click="fromRowMenu(() => confirmRemoveStudent(s))"
                        >
                          <span class="row-menu-title">Remove from roster&hellip;</span>
                          <span class="row-menu-note">
                            Takes them off this list. Their repository and their work are untouched.
                          </span>
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
                <!-- DERIVED, not counted by hand. This said `colspan="7"` over
                     a six-column table, and had done since before the Number
                     column was conditional at all - the exact defect
                     tests/table-colspan.test.mjs was written for, which guarded
                     only AssignmentDetailView and so never looked here. -->
                <tr v-if="sortedRosterStudents.length === 0">
                  <td :colspan="tableColumnCount" class="text-center text-muted" style="padding: 16px;">
                    No students match the current filter.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <!-- THE NEED IS DISCOVERED HERE AND THE CONTROL LIVES ELSEWHERE.
               A row with a login and no address is the case the confirm-email
               link exists for, but that link is per assignment, so this tab
               cannot render one - it can only say where to find it. Without
               this line a lecturer reading "Not yet identified" six times had
               no route to the feature at all unless they already knew.
               Only when there is somebody it would help: a permanent pointer to
               a thing you do not need is noise. -->
          <p v-if="awaitingAddress > 0" class="text-sm text-muted roster-ask-hint">
            {{ awaitingAddress }} {{ awaitingAddress === 1 ? 'student has' : 'students have' }}
            no email address. You can ask them for one:
            <!-- WHICH SENTENCE IS TRUE DEPENDS ON THE ORG. The link rides a
                 published assignment, so with none published there is nothing
                 to copy - and pointing a lecturer at a control that is not
                 there is DESIGN.md 1.5. The second branch says what to do
                 instead, which is what RUNBOOK says too. -->
            <template v-if="hasPublishedAssignment">
              every published assignment has a <strong>Confirm-email link</strong>
              beside its invitation link.
            </template>
            <template v-else>
              publish an assignment and it gets a <strong>Confirm-email link</strong> beside its
              invitation link. Confirming hands out no repository, so one published for the
              purpose costs nothing.
            </template>
            <HelpButton topic="confirming-an-email-address" label="the confirm-email link" />
          </p>
        </div>
        <div v-else>
          <h4>Diff vs. committed roster</h4>
          <div v-if="!existingRoster" class="diff-info">
            No existing <code>students/roster.yml</code> in <code>{{ org }}/{{ controlRepo }}</code>. This will create one.
          </div>

          <div class="diff-summary">
            <span class="diff-badge added">+ {{ diff.added.length }} added</span>
            <span class="diff-badge updated">~ {{ diff.updated.length }} updated</span>
            <span class="diff-badge removed">- {{ diff.removed.length }} removed</span>
          </div>

          <details v-if="diff.added.length" open>
            <summary>Added ({{ diff.added.length }})</summary>
            <ul>
              <li v-for="s in diff.added" :key="rosterKey(s)">
                {{ describeRosterEntry(s) }}
                <span v-if="s.class_group"> · {{ s.class_group }}</span>
                <span v-if="isNotAccount(s.github_login)" class="text-danger text-xs"> · no GitHub account with this name</span>
              </li>
            </ul>
          </details>

          <details v-if="diff.updated.length">
            <summary>Updated ({{ diff.updated.length }})</summary>
            <ul>
              <li v-for="u in diff.updated" :key="rosterKey(u.after)">
                {{ describeRosterEntry(u.after) }}
                <span class="changed-fields">[{{ changedFields(u).join(', ') }}]</span>
                <span v-if="isNotAccount(u.after.github_login)" class="text-danger text-xs"> · no GitHub account with this name</span>
              </li>
            </ul>
          </details>

          <!-- Removed is the destructive part of the diff - always expanded. -->
          <details v-if="diff.removed.length" open>
            <summary>Removed ({{ diff.removed.length }})</summary>
            <ul>
              <li v-for="s in diff.removed" :key="rosterKey(s)">
                {{ describeRosterEntry(s) }}
              </li>
            </ul>
          </details>

          <div v-if="diff.added.length + diff.updated.length + diff.removed.length === 0" class="diff-empty">
            Roster matches what's already committed. Nothing to do.
          </div>

          <p v-if="importedNotAccounts.length" class="text-danger text-sm" data-note="not-accounts">
            No GitHub account with this name:
            {{ importedNotAccounts.map((l) => `@${l}`).join(', ') }}.
            Fix the file and import it again, or leave the column empty: it is filled in when they
            accept or confirm their address.
          </p>

          <div class="actions">
            <button
              class="btn btn-primary"
              type="button"
              :disabled="!canCommit || committing"
              @click="commitRoster"
            >
              {{ committing ? 'Committing…' : 'Commit roster' }}
            </button>
          </div>
        </div>

        <div v-if="loadingExisting" class="loading-inline">
          <div class="spinner sm"></div> Loading committed roster…
        </div>
      </div>
    </div>

    <!-- Modal: Quick Add Student (2.A) -->
    <div v-if="showQuickAddModal" class="modal-overlay" @click.self="showQuickAddModal = false">
      <div class="modal card" style="max-width: 500px;">
        <header class="modal-head flex justify-between items-center">
          <h3 style="margin: 0;">Add Student to Roster</h3>
          <button class="modal-close" type="button" @click="showQuickAddModal = false" aria-label="Close">×</button>
        </header>
        <form @submit.prevent="submitQuickAddStudent" class="modal-form">
        <div class="modal-body flex flex-col gap-md" style="padding: var(--space-md);">
          <div v-if="quickAddError" class="validation-errors" style="margin-bottom: 0;">
            <p style="margin: 0;">{{ quickAddError }}</p>
          </div>

          <!-- THE NUMBER IS NO LONGER ASKED FOR FIRST, OR AT ALL.
               It was required so the row would have a key, back when a roster
               entry could only be keyed by number or GitHub login - and most
               institutions hand a lecturer addresses, not SIS numbers, so the
               form demanded a value they could only invent. A row now needs a
               name and ONE of number, address or account; the address is the
               one a lecturer actually has, so it leads. -->
          <div class="field" style="margin-bottom: 0;">
            <label for="qa-name">Full Name <span class="req" style="color: var(--accent-red);">*</span></label>
            <input
              id="qa-name"
              v-model="quickAddForm.full_name"
              type="text"
              class="form-control"
              placeholder="e.g. Alice Example"
              required
            />
          </div>

          <div class="field" style="margin-bottom: 0;">
            <label for="qa-email">Email Address</label>
            <input
              id="qa-email"
              v-model="quickAddForm.email"
              type="email"
              class="form-control"
              :placeholder="`e.g. alice.example@${exampleDomain}`"
            />
            <small>Assignments match students to accounts on this address.</small>
          </div>

          <div class="field" style="margin-bottom: 0;">
            <label for="qa-number">Student Number</label>
            <input
              id="qa-number"
              v-model="quickAddForm.student_number"
              type="text"
              class="form-control"
              placeholder="e.g. 0123456"
            />
            <small>Your institution's own number, if you have one. Nothing here needs it.</small>
          </div>

          <div class="flex gap-sm">
            <div class="field" style="flex: 1; margin-bottom: 0;">
              <label for="qa-group">Class Group (Optional)</label>
              <input
                id="qa-group"
                v-model="quickAddForm.class_group"
                type="text"
                class="form-control"
                placeholder="e.g. 1TIN-A"
              />
            </div>
            <div class="field" style="flex: 1; margin-bottom: 0;">
              <label for="qa-login">GitHub Login (Optional)</label>
              <input
                id="qa-login"
                v-model="quickAddForm.github_login"
                type="text"
                class="form-control"
                placeholder="e.g. alice-dev"
              />
            </div>
          </div>
        </div>

        <footer class="modal-foot flex justify-end gap-sm">
          <button class="btn btn-secondary" type="button" @click="showQuickAddModal = false">Cancel</button>
          <button class="btn btn-primary" type="submit" :disabled="quickAddSaving">
            {{ quickAddSaving ? 'Adding…' : 'Add Student' }}
          </button>
        </footer>
        </form>
      </div>
    </div>

    <!-- The same modal the assignment's own menu opens. One component, so the
         two entry points cannot drift about what promotion writes. -->
    <PromoteRosterModal
      v-if="promoteFrom"
      :org="org"
      :assignment="promoteFrom"
      @close="promoteFrom = null"
      @promoted="onPromoted"
    />

    <RosterStudentModal
      v-if="editingStudent"
      :student="editingStudent"
      :suggestion="harvestFor(editingStudent)"
      :saving="studentSaving"
      @save="onStudentSave"
      @close="editingStudent = null"
    />

    <!-- THE EDIT THAT WOULD HAVE REMOVED SOMEBODY QUIETLY.
         A row carrying only an address is identified by it, so correcting a
         typo re-identifies the row and every cohort holding the old spelling
         stops matching. The picker is add-only once an assignment is published
         precisely so a student cannot be dropped from one; this edit walked
         past that without either half knowing. Nothing is written until this
         is answered.

         LAST IN THE TEMPLATE ON PURPOSE. It is raised over Edit details, which
         is still open behind it - the edit is not committed until this is
         answered, so cancelling has to leave that form exactly as it was rather
         than throw away what the lecturer typed. Two overlays at one z-index
         stack by document order, so this one has to come after. -->
    <div v-if="reidentify" class="modal-overlay" @click.self="decideReidentify(false)">
      <div class="modal card" style="max-width: 520px;">
        <header class="modal-head flex justify-between items-center">
          <h3 style="margin: 0;">Change {{ reidentifyWhat }} for {{ reidentify.who }}?</h3>
          <button class="modal-close" type="button" @click="decideReidentify(false)" aria-label="Close">×</button>
        </header>
        <div class="modal-body flex flex-col gap-md" style="padding: var(--space-md);">
          <p style="margin: 0;">
            This is how {{ reidentify.plan.affected.length }}
            {{ reidentify.plan.affected.length === 1 ? 'assignment identifies' : 'assignments identify' }}
            them:
          </p>
          <ul style="margin: 0;">
            <li v-for="a in reidentify.plan.affected" :key="a.id">
              {{ a.title }} <span class="text-muted">({{ assignmentStatus((assignments || []).find((x) => x.id === a.id) || a).label }})</span>
            </li>
          </ul>
          <p class="mono" style="margin: 0;">
            {{ identityLabel(reidentify.plan.lost[0]) }} &rarr; {{ identityLabel(reidentify.plan.replacement) }}
          </p>
          <p class="text-muted text-sm" style="margin: 0;">
            Changing it here updates {{ reidentify.plan.affected.length === 1 ? 'that assignment' : 'those assignments' }}
            too, so they keep the same students. Their repositories and work are not touched.
          </p>
        </div>
        <footer class="modal-foot flex justify-end gap-sm">
          <button class="btn btn-secondary" type="button" @click="decideReidentify(false)">Cancel</button>
          <button class="btn btn-primary" type="button" @click="decideReidentify(true)">
            Change it and update
            {{ reidentify.plan.affected.length === 1 ? 'the assignment' : `all ${reidentify.plan.affected.length}` }}
          </button>
        </footer>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { csvToRoster, diffRosters, rosterKey, describeRosterEntry, rosterSchemaErrors } from '../lib/csv.js'
import { rosterFieldProblem } from '../../../lib/roster-csv.mjs'
import { validateAgainst } from '../lib/validate.js'
import { ROSTER_PATH } from '../lib/roster.js'
import { readRoster } from '../lib/roster-read.js'
import { REPORTS_DIR, assignmentPath } from '../../../lib/control-layout.mjs'
// An address is the only identity a person TYPES, so it is the only one that can
// change under a row. This says which assignments would stop matching if it did.
import { planCohortRename } from '../../../lib/cohort-reidentify.mjs'
import { rosterClassGroups, classGroupChips, studentInClassGroup } from '../lib/class-groups.js'
// The screen says "Published", not `published`. The helper owns the fallback so
// a state with no label renders as itself rather than as a blank.
import { assignmentStatus } from '../lib/status-labels.js'
import { getToken, getUser } from '../lib/auth.js'
import HelpButton from './HelpButton.vue'
import { commitFile, getRepoContent, listRepoDir, listClaims, deleteFile, ghApi, githubAccountExists } from '../lib/api.js'
// The one join between a claim and a roster entry. See lib/claim-bindings.mjs.
import { indexClaims, bindingForEntry, unpinForgottenClaim } from '../lib/claim-bindings.js'
import { normalizeEmail, domainAllowed, resolveAddressFormat } from '../lib/claim.js'
import { harvestPlan, applyHarvest } from '../lib/roster-harvest.js'
// The SAME planner the nightly runs. Imported, never re-implemented: a review
// list computed a second way could show a lecturer something different from
// what was actually held back, which is worse than showing nothing.
import { planClaimPromotion } from '../../../lib/promote-roster.mjs'
// The exporter's half of the pair whose other half is coerceCell's
// stripFormulaGuard. Shared so export -> edit -> import cannot become lossy again.
import { csvCell } from '../../../lib/csv-cell.mjs'
import PromoteRosterModal from './PromoteRosterModal.vue'
import RosterStudentModal from './RosterStudentModal.vue'
// The same sortable heading and sort every table uses. Shared rather than copied.
import SortableTh from './SortableTh.vue'
import { useTableSort } from '../composables/useTableSort.js'
import { sortRows } from '../lib/table-sort.js'
import RosterCell from './RosterCell.vue'
import { config } from '../lib/config.js'
import { toast } from '../lib/toast.js'
import { askConfirm, askText } from '../lib/confirm.js'
import { copyText } from '../lib/clipboard.js'
import { CLAIM_ADDRESS_FORMAT, CLAIM_DOMAINS } from '../lib/deployment.js'

// The worked examples on this tab - a CSV placeholder, the email field's
// placeholder and the downloadable sample roster - all showed
// `@student.pxl.be`. A fork's lecturer would be handed a sample CSV full of
// somebody else's institution, from the one file deployment.yml promises is the
// only one they have to edit. The first configured domain is the cohort's.
const exampleDomain = CLAIM_DOMAINS[0] || 'example.edu'

const props = defineProps({
  org: { type: String, required: true },
  // The org's assignments, so this tab can offer to add the students who
  // accepted one. Optional: the tab works without them, it simply has nothing
  // to offer.
  assignments: { type: Array, default: () => [] },
  /** Assignment files that could not be read when `assignments` was loaded. */
  assignmentsUnreadable: { type: Number, default: 0 },
})

const controlRepo = config.controlRepo

const csvText = ref('')
const parsedRoster = ref(null)
const parseError = ref('')
const validationErrors = ref([])

const existingRoster = ref(null)
const rosterRaw = ref(null)
const loadingExisting = ref(false)
const committing = ref(false)

// Filter & Quick Add State (2.A)
const rosterFilter = ref('all')
const showQuickAddModal = ref(false)
const quickAddSaving = ref(false)
const quickAddError = ref('')
const quickAddForm = ref({
  student_number: '',
  full_name: '',
  email: '',
  class_group: '',
  github_login: '',
})

const linkedStudents = computed(() =>
  (existingRoster.value?.students || []).filter((s) => !!s.github_login)
)

const unlinkedStudents = computed(() =>
  (existingRoster.value?.students || []).filter((s) => !s.github_login)
)

const filteredRosterStudents = computed(() => {
  const all = existingRoster.value?.students || []
  if (rosterFilter.value === 'linked') return linkedStudents.value
  if (rosterFilter.value === 'unlinked') return unlinkedStudents.value
  // SO A SELECTION IS NEVER INVISIBLE. Selecting two students and then
  // switching filters showed "2 selected" over two DIFFERENT rows - the ones
  // the filter happened to admit - and a lecturer reading that would take the
  // rows on screen for the ones about to change. Apply would then have moved
  // two students they could not see.
  if (rosterFilter.value === 'selected') return selectedStudents.value
  // `group:<spelling>` and `group:` for the ungrouped. Encoded into the one
  // filter ref rather than held beside it, so the chips are mutually exclusive
  // by construction - two filters that can both be on is two answers to "what
  // am I looking at".
  if (rosterFilter.value.startsWith('group:')) {
    const wanted = rosterFilter.value.slice('group:'.length)
    return all.filter((s) => studentInClassGroup(s, wanted))
  }
  return all
})

/**
 * The group chips, from the module both filter rows ask.
 *
 * SELECTING THE UNGROUPED IS THE POINT. Without this row the flow the bulk bar
 * exists for - "put everyone who has no group into 3B" - had no expression:
 * sorting by Group clusters them at the bottom, but select-all-shown takes the
 * FILTER, so it took the whole roster. Forty students meant forty ticks, and
 * the complaint that started this was that it was slow.
 *
 * Empty until the org uses groups at all, and then "All" is the correct filter
 * for picking everybody into the first one.
 */
const groupChips = computed(() => classGroupChips(existingRoster.value))

// A FILTER MAY NOT OUTLIVE ITS CHIP. Filter to 3A, move everyone in it to 3B,
// and the 3A chip is gone while `rosterFilter` still names it - an empty table
// with no highlighted chip and no way back except guessing. The same shape as
// the Selected chip disappearing under `clearSelection`, and it fires on every
// path that can change the roster: bulk apply, a cell edit, a CSV import.
//
// Watches the CHIPS, not the students, so it asks the same question the row
// renders rather than a second opinion about which groups exist.
watch(groupChips, (chips) => {
  if (!rosterFilter.value.startsWith('group:')) return
  const wanted = rosterFilter.value.slice('group:'.length)
  if (!chips.some((c) => c.group === wanted)) rosterFilter.value = 'all'
})

// ------------------------------------------------------------------ sorting
//
// A VIEW, NEVER A WRITE. The order of `students` in roster.yml is the order the
// file was written in, and every diff, import and commit reads it - so sorting
// here builds a new array and the document is never touched. Nothing sorted
// before this: a lecturer asking "which of my students are in 3A" had to read
// the whole list, on a tab whose whole job is a list. Unsorted until a heading
// is pressed, so the file's own order is what a lecturer sees first.
const rosterSort = useTableSort(null)

/** The value a column sorts on, as text. Absent sorts LAST in both directions. */
const SORT_VALUES = {
  student_number: (s) => String(s.student_number ?? ''),
  full_name: (s) => String(s.full_name ?? ''),
  email: (s) => String(s.email ?? ''),
  class_group: (s) => String(s.class_group ?? ''),
  github_login: (s) => String(s.github_login ?? ''),
}

const sortedRosterStudents = computed(() => {
  const rows = filteredRosterStudents.value
  const read = SORT_VALUES[rosterSort.sortKey.value]
  if (!read) return rows
  // A COPY (lib/table-sort.js). `filteredRosterStudents` can be
  // `existingRoster.students` itself, and sorting that in place would reorder
  // the document this tab is about to commit - a view control silently
  // rewriting the file. Empty last whichever way the arrow points, 3A before
  // 12A, and a hand-typed `3a` beside `3A`.
  return sortRows(rows, read, rosterSort.sortAsc.value)
})

// ---------------------------------------------------------------- selection
//
// Held as roster KEYS rather than as row objects: `loadExisting` replaces every
// object in `students` after a write, so a Set of objects would empty itself on
// the reload that follows the very action it was collected for.
const selectedKeys = ref(new Set())

/**
 * The selected students that ARE STILL ON THE ROSTER.
 *
 * `selectedKeys` outlives its rows: select somebody, remove them through the
 * row menu, and their key is still in the Set. Counting the Set would then
 * report "3 selected" over two rows and write a number into a commit message
 * that never described anything. The rows are the population; the keys are how
 * they are addressed.
 */
const selectedStudents = computed(() =>
  (existingRoster.value?.students || []).filter((s) => selectedKeys.value.has(rosterKey(s))),
)

function toggleSelected(student) {
  const key = rosterKey(student)
  if (!key) return
  const next = new Set(selectedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selectedKeys.value = next
}

const isSelected = (student) => selectedKeys.value.has(rosterKey(student))

/** Are all the rows CURRENTLY SHOWN selected? The filter is the population. */
const allShownSelected = computed(() => {
  const shown = sortedRosterStudents.value
  return shown.length > 0 && shown.every((s) => selectedKeys.value.has(rosterKey(s)))
})

/**
 * Select or clear everything the filter is showing.
 *
 * TAKES THE FILTER, NOT THE ROSTER - the same rule the cohort picker follows.
 * And it ADDS to the selection rather than replacing it, because "3A plus these
 * four" means moving between filters and the selection has to survive that.
 */
function toggleAllShown() {
  const shown = sortedRosterStudents.value
  const next = new Set(selectedKeys.value)
  if (allShownSelected.value) for (const s of shown) next.delete(rosterKey(s))
  else for (const s of shown) { const k = rosterKey(s); if (k) next.add(k) }
  selectedKeys.value = next
}

function clearSelection() {
  selectedKeys.value = new Set()
  // The "Selected" chip is gone with the selection, and a filter pointing at a
  // chip that no longer exists is an empty table with no way back to the list.
  if (rosterFilter.value === 'selected') rosterFilter.value = 'all'
}

/**
 * Selected students the current filter is NOT showing.
 *
 * Named on screen rather than left to be discovered. A selection deliberately
 * survives a filter change - assembling "3B plus these four" needs that - and
 * the cost is that the count can describe rows nobody can see.
 */
const hiddenSelectedCount = computed(() => {
  const shown = new Set(sortedRosterStudents.value.map((s) => rosterKey(s)))
  return selectedStudents.value.filter((s) => !shown.has(rosterKey(s))).length
})

/** Some but not all of the shown rows: the header box says so rather than lying. */
const someShownSelected = computed(() => {
  const shown = sortedRosterStudents.value
  return shown.some((s) => selectedKeys.value.has(rosterKey(s))) && !allShownSelected.value
})

const bulkGroup = ref('')
const bulkSaving = ref(false)

/**
 * Give every selected student the same class group, in ONE commit.
 *
 * The whole point. Doing it a cell at a time is N commits to one file within
 * seconds of each other, and GitHub's Contents API answered the second of those
 * with a stale sha on PXL-Automation-II - which is the same reason
 * RosterStudentModal exists. Reported as "extremely slow and annoying"; the
 * annoyance is the clicking, the slowness is the writes.
 */
async function applyGroupToSelected(value = undefined) {
  // `null` is the deliberate "take the group off these students", from its own
  // button. `undefined` means read the box - and an empty box does nothing,
  // because a blank field and a decision to clear must never be the same
  // gesture.
  const clearing = value === null
  const group = clearing ? '' : bulkGroup.value.trim()
  if ((!clearing && !group) || selectedStudents.value.length === 0) return

  const doc = existingRoster.value
  const keys = selectedKeys.value
  // MERGE, NEVER REPLACE: every row is spread and only `class_group` is
  // touched, so a field this tab does not render survives the write.
  //
  // Clearing DELETES the key rather than writing "". The roster schema treats
  // absent and empty differently everywhere else, `coerceCell` omits an empty
  // CSV cell for exactly this reason, and `rosterClassGroups` would otherwise
  // be offered a blank spelling to deduplicate.
  const students = (doc?.students || []).map((s) => {
    if (!keys.has(rosterKey(s))) return s
    if (clearing) { const { class_group: _dropped, ...rest } = s; return rest }
    return { ...s, class_group: group }
  })
  const updatedDoc = { ...doc, schema_version: doc?.schema_version || 2, students }

  bulkSaving.value = true
  try {
    const { valid, errors } = await validateAgainst('roster', updatedDoc)
    if (!valid) {
      toast.error(`Roster would be invalid: ${rosterSchemaErrors(errors, updatedDoc)}`)
      return
    }
    const token = getToken()
    // REFUSE, DO NOT OVERWRITE - the same guard the cell editor uses, and it
    // matters more here: this write covers a whole class rather than one cell.
    const onDisk = await getRepoContent(token, props.org, controlRepo, ROSTER_PATH)
    if (onDisk !== null && onDisk !== rosterRaw.value) {
      toast.error('The roster changed since this page loaded. Reload before editing, so your change is not built on a stale copy.')
      return
    }
    // The count of rows actually changed, not of keys held.
    const n = selectedStudents.value.length
    const res = await commitFile(
      token, props.org, controlRepo, ROSTER_PATH,
      stringifyYaml(updatedDoc),
      clearing
        ? `Remove class group from ${n} student${n === 1 ? '' : 's'}`
        : `Set class group ${group} for ${n} student${n === 1 ? '' : 's'}`,
      { baseContent: rosterRaw.value },
    )
    if (!res.ok) {
      toast.error(writeFailure(res))
      return
    }
    toast.success(clearing
      ? `${n} student${n === 1 ? '' : 's'} no longer in a group`
      : `${n} student${n === 1 ? '' : 's'} moved to ${group}`)
    clearSelection()
    bulkGroup.value = ''
    await loadExisting()
  } catch (e) {
    toast.error(`Could not save: ${e.message}`)
  } finally {
    bulkSaving.value = false
  }
}

// ------------------------------------------------------------ empty columns
//
// A COLUMN NOBODY FILLS ONLY ASKS A QUESTION. `student_number` stopped being
// required of an imported row, and most institutions hand a lecturer addresses
// rather than SIS numbers - so on those rosters the column is a permanently
// empty prompt for a value that does not exist.
//
// The GROUP column deliberately does NOT do this. DESIGN.md 1 already records
// the Class groups picker rendering only once a `class_group` existed, so the
// control was invisible to every lecturer who had not already used the feature.
// Hiding the column here would put that back: a lecturer starting to use groups
// would have nowhere to see them.
const anyStudentNumber = computed(() =>
  (existingRoster.value?.students || []).some((s) => String(s.student_number ?? '').trim()),
)

/**
 * The table's column count, DERIVED.
 *
 * The empty-state cell said `colspan="7"` over a six-column table, and had done
 * since before the Number column was conditional at all. `tests/table-colspan`
 * exists for exactly this and guarded only AssignmentDetailView, so the second
 * table repeated it unwatched. Arithmetic here, and the test rebuilds this
 * expression from the `<th>`s the template actually renders.
 */
const tableColumnCount = computed(() => 6 + (anyStudentNumber.value ? 1 : 0))

function copyUnlinkedEmails() {
  const emails = unlinkedStudents.value
    .map((s) => s.email)
    .filter(Boolean)
  if (emails.length === 0) {
    toast.info('No unlinked student emails found.')
    return
  }
  const formatted = emails.join('; ')
  // `copyText`, not navigator.clipboard directly: the API rejects outright when
  // the document is not focused, and lib/clipboard.js carries the execCommand
  // fallback that exists because of it.
  copyText(formatted).then((ok) => {
    if (ok) toast.success(`Copied ${emails.length} address(es) to the clipboard`)
    else toast.error('Failed to copy emails to clipboard')
  })
}

function openQuickAddModal() {
  quickAddForm.value = {
    student_number: '',
    full_name: '',
    email: '',
    class_group: '',
    github_login: '',
  }
  quickAddError.value = ''
  showQuickAddModal.value = true
}

async function submitQuickAddStudent() {
  quickAddError.value = ''
  const num = quickAddForm.value.student_number?.trim()
  const name = quickAddForm.value.full_name?.trim()
  const email = quickAddForm.value.email?.trim()
  const group = quickAddForm.value.class_group?.trim()
  const login = quickAddForm.value.github_login?.trim()

  // A NAME AND ONE IDENTITY, the same rule the CSV import and the schema apply.
  // Without one of the three `rosterKey` returns null, and the row would be
  // added once and then be unreachable - no import diff could match it, and
  // neither could the cell editor, Edit details or Remove.
  if (!name) {
    quickAddError.value = 'A full name is required.'
    return
  }
  if (!email && !num && !login) {
    quickAddError.value =
      'Add an email address, a GitHub account or a student number, so this student can be found again.'
    return
  }
  // What each field can hold where it ends up (lib/roster-csv.mjs), in words.
  const fieldProblem = [['student_number', num], ['email', email], ['github_login', login]]
    .map(([field, value]) => rosterFieldProblem(field, value))
    .find(Boolean)
  if (fieldProblem) {
    quickAddError.value = fieldProblem
    return
  }

  const currentStudents = [...(existingRoster.value?.students || [])]

  // DUPLICATES ON WHICHEVER IDENTITY WAS GIVEN, not on the number alone. Any of
  // the three keys a row, so two rows sharing any one of them are two students
  // claiming to be the same person - and the second would be unreachable,
  // because `rosterKey` would resolve both to the same key.
  const clash = [
    ['student number', num, (s) => s.student_number, (a, b) => a.toLowerCase() === b.toLowerCase()],
    ['email address', email, (s) => s.email, (a, b) => a.toLowerCase() === b.toLowerCase()],
    ['GitHub account', login, (s) => s.github_login, (a, b) => a.toLowerCase() === b.toLowerCase()],
  ].find(([, value, read, eq]) =>
    value && currentStudents.some((s) => read(s) && eq(String(read(s)), value)))
  if (clash) {
    quickAddError.value = `That ${clash[0]} is already on the roster.`
    return
  }

  // A USERNAME IS ASKED ABOUT BEFORE IT IS WRITTEN. One that is not a GitHub
  // account matches no acceptance, and the first sign of it was a team change
  // failing with a 403 that read as a missing permission (2026-10-04). Only a
  // definite "no such account" refuses; GitHub not answering is not evidence.
  if (login) {
    quickAddSaving.value = true
    const exists = await githubAccountExists(getToken(), login)
    quickAddSaving.value = false
    if (exists === false) {
      quickAddError.value =
        `There is no GitHub account named @${login}. Check the spelling, or leave the field empty: ` +
        `it is filled in when they accept or confirm their address.`
      return
    }
  }

  // ONLY WHAT WAS FILLED IN. `student_number`, `full_name` and `email` all
  // declare `minLength: 1`, so writing "" is not merely untidy - it is a
  // document the schema rejects, and the empty field would then be a value
  // rather than an absence to everything that reads it.
  const newStudent = {
    full_name: name,
    ...(num ? { student_number: num } : {}),
    ...(email ? { email } : {}),
    ...(group ? { class_group: group } : {}),
    ...(login ? { github_login: login } : {}),
  }

  const updatedDoc = {
    schema_version: existingRoster.value?.schema_version || 2,
    students: [...currentStudents, newStudent],
  }

  // Validate before commit
  const { valid, errors } = await validateAgainst('roster', updatedDoc)
  if (!valid) {
    quickAddError.value = rosterSchemaErrors(errors, updatedDoc)
    return
  }

  quickAddSaving.value = true
  try {
    const token = getToken()
    const yaml = stringifyYaml(updatedDoc)
    const message = `Add student ${num} (${name}) to roster`
    const res = await commitFile(token, props.org, controlRepo, ROSTER_PATH, yaml, message)
    if (res.ok) {
      toast.success(`Student ${name} added to roster`)
      showQuickAddModal.value = false
      await loadExisting()
    } else {
      quickAddError.value = `Commit failed: ${res.data?.message || 'unknown error'}`
    }
  } catch (e) {
    quickAddError.value = `Error saving student: ${e.message}`
  } finally {
    quickAddSaving.value = false
  }
}

// --- what the reports already know ------------------------------------------
//
// A row promoted from an acceptance carries a login and nothing else, and
// NOTHING fills it in afterwards: promotion skips rows it has seen
// (planPromotion Rule 1) and a claim joins to an entry by email, which such a
// row does not have. So the lecturer read "Not yet identified" with no route
// that did not begin with typing.
//
// The collector already knows more. It records the author of each student's
// latest commit, discards the provisioning bot and any noreply address, and
// falls back to the account's public GitHub profile - so every report carries
// the best guess available for every student in it, gathered for free.
//
// Loaded beside the roster and NOT awaited with it: a failed report read must
// not take the roster down, the rule the acceptance card learned when one
// rejected lookup replaced a loaded assignment with an error.
const reports = ref([])
const harvesting = ref(false)

const claimDomainList = CLAIM_DOMAINS.join(', ')

const harvest = computed(() => harvestPlan({
  roster: existingRoster.value,
  reports: reports.value,
  emailAllowed: (email) => domainAllowed(email, CLAIM_DOMAINS),
}))

const harvestByLogin = computed(() => {
  const m = new Map()
  for (const h of harvest.value.hints) m.set(h.login.toLowerCase(), h)
  return m
})

/** The hint for one row, or null. Null is the common case and renders nothing. */
function harvestFor(student) {
  const login = String(student?.github_login ?? '').trim().toLowerCase()
  return login ? harvestByLogin.value.get(login) ?? null : null
}

/**
 * Roster rows with no email address.
 *
 * NOT narrowed to rows that already have a GitHub account, which is where this
 * started. A confirmation supplies both facts at once, so it helps a row that
 * has neither exactly as much - and the sentence beside the count is about the
 * address, which is missing either way. Narrowing it left a student who has
 * nothing on their row out of the one count that would have found them.
 *
 * Not the same question as `wantsHints` below, which also counts a row missing
 * only a name - something confirming an address does nothing about.
 */
const awaitingAddress = computed(() =>
  (existingRoster.value?.students || []).filter(
    (s) => !String(s?.email ?? '').trim(),
  ).length)

/**
 * Is there any row a hint could help?
 *
 * Computed from the roster alone, for free, BEFORE any request. The reports
 * cost one read each and an organization accumulates them for as long as it
 * runs a course - paying that on every visit to identify nobody is a cost with
 * no benefit attached, which is what the first cut did.
 */
const wantsHints = computed(() =>
  (existingRoster.value?.students || []).some((s) =>
    s?.github_login && (!String(s.full_name ?? '').trim() || !String(s.email ?? '').trim())))

async function loadReports() {
  if (!wantsHints.value) { reports.value = []; return }
  try {
    const token = getToken()
    const files = await listRepoDir(token, props.org, controlRepo, REPORTS_DIR)
    // `dashboard.json` is an aggregate with no student rows and `usage-*` are
    // billing counters - reading them would cost a request each to find nothing.
    const wanted = files.filter((f) =>
      f.name?.endsWith('.json') && f.name !== 'dashboard.json' && !f.name.startsWith('usage-'))
    // Four at a time rather than one after another: a course that has run for
    // a few years has a report per assignment, and sequentially that is a
    // visible stall on a tab whose main job is elsewhere. Four is what
    // StarterSyncModal uses for the same reason.
    const loaded = []
    const queue = [...wanted]
    const readOne = async () => {
      while (queue.length) {
        const f = queue.shift()
        try {
          const text = await getRepoContent(token, props.org, controlRepo, `${REPORTS_DIR}/${f.name}`)
          if (text) loaded.push(JSON.parse(text))
        } catch { /* one unreadable report is not worth losing the others over */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, wanted.length) }, readOne))
    reports.value = loaded
  } catch {
    // An org with no reports directory yet, or a token that cannot read it.
    // The hints simply do not appear; nothing else on this tab depends on them.
    reports.value = []
  }
}

/**
 * Write in the addresses that passed the domain check.
 *
 * ONLY the addresses, and only into empty fields. A name harvested from a
 * commit is `rayaneW` or `LowieSerneelsPXL` as often as it is a name, and
 * unlike a blank it LOOKS filled in - so nothing later flags the row and an
 * exported grading list carries it. The names are shown as hints and stay
 * there; the Name column is one click away for anyone who wants to keep one.
 */
async function fillFromReports() {
  const fillable = harvest.value.fillable
  if (fillable.length === 0) return
  const n = fillable.length
  if (!(await askConfirm({
    title: `Fill in ${n} email address${n === 1 ? '' : 'es'} from the students' own commits?`,
    list: fillable.map((f) => `@${f.login} → ${f.email}`),
    after: [`These come from git config and are not verified. They are written because their domain is one of ${claimDomainList}.`],
    confirmLabel: `Fill in ${n} address${n === 1 ? '' : 'es'}`,
  }))) return

  harvesting.value = true
  try {
    const token = getToken()
    // REFUSE, DO NOT OVERWRITE - the same guard the in-place edit uses. This
    // plan was built against the roster as it loaded, and commitFile fetches a
    // fresh sha before it PUTs, so a change made in between would be silently
    // replaced by our older copy.
    const onDisk = await getRepoContent(token, props.org, controlRepo, ROSTER_PATH)
    if (onDisk !== null && onDisk !== rosterRaw.value) {
      toast.error('The roster changed since this page loaded. Reload before filling in, so your change is not built on a stale copy.')
      return
    }

    const updatedDoc = applyHarvest(existingRoster.value, fillable)
    const { valid, errors } = await validateAgainst('roster', updatedDoc)
    if (!valid) {
      toast.error(`Roster would be invalid: ${rosterSchemaErrors(errors, updatedDoc)}`)
      return
    }

    const res = await commitFile(
      token, props.org, controlRepo, ROSTER_PATH,
      stringifyYaml(updatedDoc),
      `Fill in ${fillable.length} email address(es) from assignment reports`,
      // What this document was built from. A sha conflict on a roster write is
      // usually GitHub's Contents API answering with a stale sha rather than a
      // real concurrent edit; passing the baseline is what lets commitFile tell
      // the two apart instead of retrying blind over somebody else's write.
      { baseContent: rosterRaw.value },
    )
    if (!res.ok) {
      toast.error(writeFailure(res))
      return
    }
    toast.success(`Filled in ${fillable.length} email address${fillable.length === 1 ? '' : 'es'}.`)
    await loadExisting()
  } catch (e) {
    toast.error(`Could not save: ${e.message}`)
  } finally {
    harvesting.value = false
  }
}

// --- one student, one dialog ------------------------------------------------
//
// The same four fields the cells edit, saved together. That is not only
// convenience: identifying a promoted row means a number, a name and an address,
// and doing it cell by cell is three commits to roster.yml in a few seconds -
// which is exactly what produced a refused save on PXL-Automation-II when the
// Contents API answered the second one with a stale sha.
const editingStudent = ref(null)
const studentSaving = ref(false)
const removingStudent = ref(false)

/** The dialog emits its values; the write and its reporting live here. */
async function onStudentSave(values) {
  studentSaving.value = true
  try {
    await saveStudentDetails(values)
  } catch (e) {
    toast.error(`Could not save: ${e.message}`)
  } finally {
    studentSaving.value = false
  }
}

function openStudentEditor(student) {
  rowMenuFor.value = null
  // Cancel any open cell edit: two editors over one row, both spreading the
  // roster as it was when they opened, is a lost update waiting to happen.
  cancelCellEdit()
  editingStudent.value = student
}

/**
 * Write the dialog's fields onto the stored roster.
 *
 * MERGE, NEVER REPLACE, exactly as the cell editor does - the row is spread and
 * only the four fields are overridden, because this table shows five of the nine
 * columns an entry can carry.
 */
/**
 * The dialog that stands between an address edit and a silent removal.
 *
 * Held as one object rather than a spread of refs so there is no state where
 * the plan is showing and the promise it belongs to has already settled.
 */
const reidentify = ref(null)
let reidentifyDecide = null

/** Answer the dialog. The only thing that settles the promise it is holding. */
function decideReidentify(proceed) {
  if (reidentifyDecide) reidentifyDecide(proceed)
}

/**
 * An identity as a person would say it, not as it is stored.
 *
 * `email:nina@student.pxl.be` is the roster's spelling and nobody else's, and
 * a dialog asking a lecturer to approve a change printed in prefixed form is
 * the same defect as a table printing `provisioned` in a cell.
 */
function identityLabel(id) {
  if (typeof id !== 'string') return ''
  const at = id.indexOf(':')
  const value = at === -1 ? id : id.slice(at + 1)
  return id.startsWith('login:') ? `@${value}` : value
}

/**
 * What is actually being changed, taken from the identity that is going.
 *
 * An address is the usual one, but it is not the only identity a person types:
 * correcting the login on a row promoted from an acceptance re-identifies it
 * exactly the same way, and a dialog headed "Change address" over a username
 * would be describing something that is not happening.
 */
const reidentifyWhat = computed(() => {
  const lost = reidentify.value?.plan?.lost?.[0] || ''
  if (lost.startsWith('email:')) return 'the email address'
  if (lost.startsWith('login:')) return 'the GitHub account'
  if (lost.startsWith('num:')) return 'the student number'
  return 'the details'
})

/**
 * Ask before an edit re-identifies a row, and say exactly what it would cost.
 *
 * Returns the plan to apply, or null when there is nothing to do OR the
 * lecturer cancelled - the caller distinguishes them by whether it got here,
 * since `plan.affected` being empty is the ordinary answer and needs no dialog.
 *
 * @returns {Promise<{proceed: boolean, plan: object|null}>}
 */
async function askBeforeReidentifying(before, after) {
  const plan = planCohortRename({ before, after, assignments: props.assignments })
  // EVERY COHORT, OR NOT NOW. An assignment file that could not be read is
  // missing from the list this plan was made from, so a cohort in it would
  // keep the identity this edit takes away - a removal from a published
  // cohort that nobody was shown (review 2026-10-06). Only an edit that
  // changes an identity needs the whole list.
  if (plan.lost.length > 0 && props.assignmentsUnreadable > 0) {
    const n = props.assignmentsUnreadable
    toast.error(
      `${n === 1 ? 'One assignment' : `${n} assignments`} could not be read just now, so this change could miss ` +
      'a cohort that names this student. Nothing was changed. Reload the page and try again.',
    )
    return { proceed: false, plan: null }
  }
  if (plan.affected.length === 0) return { proceed: true, plan: null }

  // UNNAMEABLE IS REFUSED, NOT CONFIRMED. The roster schema will not store such
  // a row, so this is unreachable - and offering a dialog whose "yes" writes a
  // cohort entry we could not compute would be offering a broken choice.
  if (plan.affected.some((a) => a.cohort === null)) {
    toast.error(
      'That change would leave this student with no way to be identified, ' +
      'while assignments still name them. Give them a student number or a ' +
      'GitHub account first.',
    )
    return { proceed: false, plan: null }
  }

  reidentify.value = { plan, before, after, who: whoIs(before) }
  const proceed = await new Promise((resolve) => { reidentifyDecide = resolve })
  reidentify.value = null
  reidentifyDecide = null
  return { proceed, plan: proceed ? plan : null }
}

/**
 * Carry the cohorts over, after the roster write has actually landed.
 *
 * ROSTER FIRST, ASSIGNMENTS AFTER, and deliberately: the address fix is what
 * the lecturer asked for, so nothing else happens if it fails. A failure on
 * this side leaves a cohort naming an address no row carries any more - which
 * `danglingCohortEntries` reports on the assignment itself - and the toast
 * below names the assignments so nobody has to go looking.
 *
 * @returns {Promise<string[]>} the titles that could NOT be updated
 */
async function applyCohortRename({ before, after, plan }) {
  const token = getToken()
  const failed = []

  for (const target of plan.affected) {
    const path = assignmentPath(target.id)
    // RE-READ AND RE-PLAN, never write the cohort computed from the copy this
    // page loaded. Merge, never replace: the stored document is spread and only
    // `cohort` is overridden, so a field nobody here knows about survives.
    let stored = null
    try {
      stored = await getRepoContent(token, props.org, controlRepo, path)
    } catch {
      stored = null
    }
    if (stored === null) { failed.push(target.title); continue }

    let doc = null
    try {
      doc = parseYaml(stored)
    } catch {
      failed.push(target.title); continue
    }

    const fresh = planCohortRename({ before, after, assignments: [doc] })
    // Already carried, by another session or a previous attempt at this one.
    if (fresh.affected.length === 0) continue
    if (fresh.affected[0].cohort === null) { failed.push(target.title); continue }

    const next = { ...doc, cohort: fresh.affected[0].cohort }
    const { valid } = await validateAgainst('assignment', next)
    if (!valid) { failed.push(target.title); continue }

    const res = await commitFile(
      token, props.org, controlRepo, path, stringifyYaml(next),
      `Keep ${whoIs(after)} in ${target.id} after an address correction`,
      { baseContent: stored },
    )
    // `.ok`, not `.catch` - everything in api.js resolves.
    if (!res.ok) failed.push(target.title)
  }
  return failed
}

/** Say what happened to the cohorts, in the same breath as the save. */
function reportCohortRename(failed, plan) {
  if (!plan) return
  const carried = plan.affected.length - failed.length
  if (failed.length === 0) {
    toast.success(`Kept in ${carried} assignment${carried === 1 ? '' : 's'}`)
    return
  }
  // NAMES THEM. "Some assignments could not be updated" sends a lecturer
  // through every assignment they have to find out which.
  toast.error(
    `The address was saved, but ${failed.join(', ')} still names the old one - ` +
    `add this student again there.`,
  )
}

async function saveStudentDetails(values) {
  const key = rosterKey(editingStudent.value)
  // What each field can hold where it ends up (lib/roster-csv.mjs), in words.
  const typedProblem = Object.entries(values)
    .map(([field, raw]) => rosterFieldProblem(field, typeof raw === 'string' ? raw.trim() : ''))
    .find(Boolean)
  if (typedProblem) {
    toast.error(typedProblem)
    return false
  }

  const doc = existingRoster.value
  // The row as it is and as it would be, so the cohort check can compare the
  // identities each carries rather than guess from which fields the form shows.
  let before = null
  let after = null
  const students = (doc?.students || []).map((entry) => {
    if (rosterKey(entry) !== key) return entry
    const next = { ...entry }
    for (const [field, raw] of Object.entries(values)) {
      const trimmed = typeof raw === 'string' ? raw.trim() : ''
      if (trimmed) next[field] = trimmed
      else delete next[field]
    }
    // `email_source` describes the address beside it. A person typing here
    // outranks a claim and a commit, so the marker goes rather than staying to
    // describe a value that is no longer theirs.
    if ((values.email ?? '').trim() !== (entry.email ?? '')) delete next.email_source
    before = entry
    after = next
    return next
  })
  const updatedDoc = { ...doc, schema_version: doc?.schema_version || 2, students }

  const { valid, errors } = await validateAgainst('roster', updatedDoc)
  if (!valid) {
    toast.error(`Roster would be invalid: ${rosterSchemaErrors(errors, updatedDoc)}`)
    return false
  }

  // ASKED BEFORE THE WRITE, because the answer can be "don't". An edit that
  // re-identifies the row takes the student out of every cohort naming the old
  // spelling, and the add-only rule exists to stop exactly that happening to a
  // published assignment - it just cannot see an edit made over here.
  const { proceed, plan } = await askBeforeReidentifying(before, after)
  if (!proceed) return false

  const res = await commitFile(
    getToken(), props.org, controlRepo, ROSTER_PATH,
    stringifyYaml(updatedDoc),
    `Update ${whoIs(editingStudent.value)} on the roster`,
    { baseContent: rosterRaw.value },
  )
  if (!res.ok) {
    toast.error(writeFailure(res))
    return false
  }
  toast.success(`Saved ${whoIs(editingStudent.value)}`)
  editingStudent.value = null
  if (plan) reportCohortRename(await applyCohortRename({ before, after, plan }), plan)
  await loadExisting()
  return true
}

/**
 * Take one student off the roster.
 *
 * Only possible before this by exporting a CSV, deleting a line and importing
 * it back - and that path removes anyone the CSV does not name, so it is a far
 * blunter instrument than it looks.
 *
 * What it does NOT do is said in the prompt, because it is the thing a lecturer
 * will assume: their repository, their acceptance and their work all survive.
 * The roster is a list of who the course is about, not the store of their work.
 */
async function confirmRemoveStudent(student) {
  const who = whoIs(student)
  const ok = await askConfirm({
    title: `Remove ${who} from the roster?`,
    paragraphs: [
      'They come off this list only. Their repository, their submitted work and any assignment they accepted are untouched.',
      'If they accept another assignment, or use a confirm-email link, they come back.',
    ],
    confirmLabel: 'Remove from roster',
    destructive: true,
  })
  if (!ok) return

  removingStudent.value = true
  try {
    const key = rosterKey(student)
    const doc = existingRoster.value
    const students = (doc?.students || []).filter((entry) => rosterKey(entry) !== key)
    if (students.length === (doc?.students || []).length) {
      toast.error('That student is no longer on the roster. Reload the page.')
      return
    }
    const updatedDoc = { ...doc, schema_version: doc?.schema_version || 2, students }
    const { valid, errors } = await validateAgainst('roster', updatedDoc)
    if (!valid) {
      toast.error(`Roster would be invalid: ${rosterSchemaErrors(errors, updatedDoc)}`)
      return
    }
    const res = await commitFile(
      getToken(), props.org, controlRepo, ROSTER_PATH,
      stringifyYaml(updatedDoc),
      `Remove ${who} from the roster`,
      { baseContent: rosterRaw.value },
    )
    if (!res.ok) {
      toast.error(writeFailure(res))
      return
    }
    toast.success(`${who} removed from the roster`)
    await loadExisting()
  } catch (e) {
    toast.error(`Could not remove: ${e.message}`)
  } finally {
    removingStudent.value = false
  }
}

// --- editing one student's details, in place -------------------------------
//
// It took a full CSV round trip to change one cell: export, open a
// spreadsheet, edit, import, confirm a diff. Fine once a year for a whole
// cohort, absurd for the late enroller who turns up in week three - and worse
// for a row promoted from an acceptance, which arrives carrying a login and
// nothing else and which NOTHING fills in afterwards: promotion skips rows it
// has already seen, and a claim is joined to an entry by email, so a row with
// no email can never receive one.
//
// ONE editor over a field descriptor, rather than four copies of the same
// guarded save. The guards are the reason: escape-must-not-commit, merge-never-
// replace, refuse-a-stale-write. Four copies is four places for one of those to
// go missing.
const EDITABLE_FIELDS = Object.freeze({
  student_number: { label: 'student number', placeholder: 'e.g. 0123456' },
  full_name: { label: 'name', placeholder: 'e.g. Lowie Serneels' },
  // type="email" so a browser rejects the obvious mistakes before the schema
  // has to; `format: email` on the roster schema is the one that decides.
  // The domain comes from CLAIM_DOMAINS, never a literal: a fork that shows a
  // PXL address in its own placeholder is the defect tests/institution-name
  // exists to catch, and it caught this one.
  email: { label: 'email address', placeholder: `e.g. name@${CLAIM_DOMAINS[0] || 'example.edu'}`, type: 'email' },
  class_group: { label: 'class group', placeholder: 'e.g. 3A', list: 'roster-class-groups' },
})

// ONE object rather than three refs, so the whole editor passes to <RosterCell>
// as a single prop and `v-model="editor.draft"` works - a ref nested inside a
// plain prop object does not auto-unwrap in a template, and `.value` in markup
// is the kind of detail that is wrong once and then wrong everywhere.
const cellEdit = reactive({ key: null, field: null, draft: '', suggestion: '', saving: false })

/** The spellings already in use, so a lecturer completes rather than invents. */
const existingClassGroups = computed(() => rosterClassGroups(existingRoster.value))

const isEditing = (student, field) =>
  cellEdit.key === rosterKey(student) && cellEdit.field === field

/**
 * What the reports would put in this cell, or '' if they know nothing useful.
 *
 * The same two hints already rendered under the cell - so the box opens holding
 * the string the lecturer can read directly beneath it, rather than asking them
 * to copy it across by hand. `harvestPlan` has already dropped anything that
 * merely repeats the login and anything that is not an address, so there is no
 * second filter here: one judge, and this reads its answer.
 */
function suggestionFor(student, field) {
  const h = harvestFor(student)
  if (!h) return ''
  if (field === 'full_name') return h.name || ''
  if (field === 'email') return h.email || ''
  return ''
}

function startCellEdit(student, field) {
  // A save in flight owns the state until it finishes. Without this, opening
  // another cell during the write (schema validation and a lost-update read are
  // both awaited) let the in-flight save's closing cancel shut the NEW cell -
  // your second edit vanished with nothing said.
  if (cellEdit.saving) return
  const stored = typeof student[field] === 'string' ? student[field] : ''
  // NEVER over a stored value. A suggestion fills a blank; it does not argue
  // with an answer somebody already gave, and a lecturer opening a filled cell
  // has to see what is actually in the roster.
  cellEdit.suggestion = stored.trim() ? '' : suggestionFor(student, field)
  cellEdit.key = rosterKey(student)
  cellEdit.field = field
  cellEdit.draft = stored || cellEdit.suggestion
}

function cancelCellEdit() {
  cellEdit.key = null
  cellEdit.field = null
  cellEdit.draft = ''
  cellEdit.suggestion = ''
}

/** Everything <RosterCell> needs, as one prop. */
const cellEditor = { fields: EDITABLE_FIELDS, state: cellEdit, isEditing, start: startCellEdit, save: saveCellEdit, cancel: cancelCellEdit }

/**
 * What to say when a roster write did not land.
 *
 * GitHub's own words for a sha conflict are "is at 7575ba... but expected
 * f7a2cd...", which was shown to a lecturer verbatim - two hashes, no subject,
 * and nothing to do about it. `commitFile` marks the case it could not retry
 * safely, and that case has exactly one remedy.
 */
function writeFailure(res) {
  if (res.conflict) {
    return 'The roster changed while you were editing, so this was not saved. Reload the page and try again.'
  }
  return `Could not save: ${res.data?.message || `HTTP ${res.status}`}`
}

/**
 * MERGE, NEVER REPLACE. The stored document is read, spread, and only this one
 * field changed - a roster rebuilt field by field from what a table renders
 * drops whatever nobody thought to list, and this table shows five of the nine
 * columns an entry can carry.
 *
 * An emptied box REMOVES the field rather than storing "", because the roster
 * schema distinguishes the two: `student_number` and `full_name` declare
 * `minLength: 1`, so "" is not merely odd, it is invalid - and an empty
 * `class_group` is a section whose name is nothing, which would render as a
 * chip in the assignment picker.
 */
async function saveCellEdit(student, field, via) {
  const key = rosterKey(student)
  // ESCAPE MUST NOT COMMIT. Cancelling unmounts the input, which fires its own
  // blur - and blur saves. So Escape cleared the draft and the blur that
  // followed wrote the cleared value, removing what the lecturer had just
  // decided not to touch. The cancel is what sets this to null, so an edit that
  // is no longer open is an edit that was abandoned.
  if (!isEditing(student, field)) return
  const next = cellEdit.draft.trim()
  const current = typeof student[field] === 'string' ? student[field].trim() : ''
  if (next === current) { cancelCellEdit(); return }

  // A SUGGESTION IS NOT AN ANSWER until a person accepts it. The box was seeded
  // from a git-config address nobody checked, so ENTER commits it - a keystroke
  // aimed at this cell, over a value tinted to say it is not yours yet - and
  // BLUR does not: clicking a cell and clicking away has to leave the row
  // exactly as it was. Same shape as the escape guard above; a value the
  // lecturer never touched must not be written by the act of looking at it.
  // `via` is missing only if some future caller forgets it, and the safe
  // reading of "I don't know how this was triggered" is "do not write".
  if (via !== 'enter' && next && next === cellEdit.suggestion) { cancelCellEdit(); return }

  // What the field can hold where it ends up (lib/roster-csv.mjs), in words,
  // before the schema's regex. The box stays open on what was typed.
  const typedProblem = rosterFieldProblem(field, next)
  if (typedProblem) { toast.error(typedProblem); return }

  const doc = existingRoster.value
  // The row on both sides of the edit, for the cohort check below.
  let before = null
  let after = null
  const students = (doc?.students || []).map((s) => {
    // Matched on the key as it was BEFORE the edit: setting a student number on
    // a promoted row changes that row's own key from `login:` to `num:`.
    if (rosterKey(s) !== key) return s
    // `email_source` describes the address BESIDE it. A person typing here is
    // the third writer of that column and the most trusted one, so the marker
    // goes rather than staying to describe a value that is no longer there.
    // It goes for an ACCEPTED suggestion too, even though the string came off a
    // commit: "Fill in 3 emails" writes the same addresses unread and marks
    // them `commit`, while this path took one cell, one person and one Enter
    // over a value flagged as unvouched. That asymmetry is the marker doing its
    // job - it records whether anybody looked, not where the bytes came from.
    const { [field]: _dropped, ...rest } = s
    if (field === 'email') delete rest.email_source
    before = s
    after = next ? { ...rest, [field]: next } : rest
    return after
  })
  const updatedDoc = { ...doc, schema_version: doc?.schema_version || 2, students }

  // Claimed BEFORE the first await, not after: validation is asynchronous, and
  // the window between here and the write is long enough to click another cell.
  cellEdit.saving = true
  try {
    const { valid, errors } = await validateAgainst('roster', updatedDoc)
    if (!valid) {
      toast.error(`Roster would be invalid: ${rosterSchemaErrors(errors, updatedDoc)}`)
      return
    }
    const token = getToken()
    // REFUSE, DO NOT OVERWRITE. This edit is built by spreading the roster as it
    // was when the page loaded, and `commitFile` fetches a fresh sha before it
    // PUTs - so a change made in between is not a conflict, it is silently
    // replaced by our older copy. The CSV import shows a diff and asks before
    // it commits; a one-cell edit should be at least as honest.
    const onDisk = await getRepoContent(token, props.org, controlRepo, ROSTER_PATH)
    if (onDisk !== null && onDisk !== rosterRaw.value) {
      toast.error('The roster changed since this page loaded. Reload before editing, so your change is not built on a stale copy.')
      cancelCellEdit()
      return
    }

    // Asked here rather than earlier, so the stale-copy refusal above has
    // already run: a dialog about assignments, over a roster this page can no
    // longer safely write, would be a question with no useful answer.
    const { proceed, plan } = await askBeforeReidentifying(before, after)
    if (!proceed) { cancelCellEdit(); return }

    const who = student.full_name || student.student_number || student.github_login
    const what = EDITABLE_FIELDS[field].label
    const res = await commitFile(
      token, props.org, controlRepo, ROSTER_PATH,
      stringifyYaml(updatedDoc),
      next ? `Set ${who}'s ${what} to ${next}` : `Clear ${who}'s ${what}`,
      { baseContent: rosterRaw.value },
    )
    if (!res.ok) {
      toast.error(writeFailure(res))
      return
    }
    cancelCellEdit()
    if (plan) reportCohortRename(await applyCohortRename({ before, after, plan }), plan)
    await loadExisting()
  } catch (e) {
    toast.error(`Could not save: ${e.message}`)
  } finally {
    cellEdit.saving = false
  }
}

// `merged` in the empty shape too: `canCommit` is false without a parsed CSV so
// nothing reads it, but a fallback missing a field the real one has is how a
// guard that was true everywhere ends up throwing on the one path that changed.
const diff = computed(() => parsedRoster.value
  ? diffRosters(existingRoster.value, parsedRoster.value)
  : { added: [], updated: [], removed: [], unkeyed: { current: [], next: [] }, merged: null })

const canCommit = computed(() =>
  parsedRoster.value
  && !parseError.value
  && validationErrors.value.length === 0
  && diff.value.added.length + diff.value.updated.length + diff.value.removed.length > 0)

// Usernames the import would ADD, asked of GitHub before the commit. One that
// is no account matches no acceptance, and the first sign of it used to be a
// team change answering 403 as if a permission were missing (2026-10-04).
// Flagged, not refused: a CSV is a batch, and the lecturer decides whether to
// fix the file first. Only a definite 404 is flagged; not answering is not
// evidence. Cached per login, so editing the file does not ask again.
const accountChecks = ref(new Map())
const importedLogins = computed(() => {
  const out = new Map()
  const take = (login) => {
    const l = typeof login === 'string' ? login.trim() : ''
    if (l) out.set(l.toLowerCase(), l)
  }
  for (const s of diff.value.added) take(s.github_login)
  for (const u of diff.value.updated) {
    const before = String(u.before?.github_login || '').toLowerCase()
    if (String(u.after?.github_login || '').toLowerCase() !== before) take(u.after?.github_login)
  }
  return [...out.values()]
})
watch(importedLogins, async (logins) => {
  const token = getToken()
  if (!token) return
  const todo = logins.filter((l) => !accountChecks.value.has(l.toLowerCase()))
  let cursor = 0
  const worker = async () => {
    while (cursor < todo.length) {
      const login = todo[cursor++]
      const exists = await githubAccountExists(token, login)
      accountChecks.value = new Map(accountChecks.value).set(login.toLowerCase(), exists)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker))
})
const isNotAccount = (login) =>
  typeof login === 'string' && accountChecks.value.get(login.trim().toLowerCase()) === false
const importedNotAccounts = computed(() => importedLogins.value.filter(isNotAccount))

function changedFields(u) {
  const keys = new Set([...Object.keys(u.before), ...Object.keys(u.after)])
  return [...keys].filter((k) => JSON.stringify(u.before[k]) !== JSON.stringify(u.after[k]))
}

// "There is no roster" and "the roster could not be read" are different facts,
// and the assignment form turns the first into "nobody can accept". Conflating
// them would put that warning on screen because a token expired.
const rosterReadFailed = ref(false)

// Claims are org-scoped and live in separate files, so the account a student
// can actually accept with is not in roster.yml at all.
const claims = ref([])
const claimsFailed = ref(0)
const claimsReadFailed = ref(false)
const unlinking = ref(false)

const claimIndex = computed(() => indexClaims(claims.value))

// WHAT THE NIGHTLY COULD NOT DECIDE.
//
// Verified claims fold themselves into the roster overnight. Three kinds do not
// - a typed address GitHub never verified, a claim naming a different account
// than the row already holds, and an address two accounts claim - because each
// is a decision and there is nobody there to make it. They were only visible in
// the workflow log, which is not where a lecturer looks.
//
// Computed with `verifiedOnly: true`, which is exactly what the nightly passes,
// so this list IS that list rather than a second opinion about it.
const claimReview = computed(() => {
  if (!existingRoster.value || claims.value.length === 0) return null
  const plan = planClaimPromotion({
    claims: claims.value,
    roster: existingRoster.value,
    verifiedOnly: true,
    format: resolveAddressFormat(null, CLAIM_ADDRESS_FORMAT),
  })
  return plan?.ok ? plan : null
})

/** One flat list, each row saying which decision it is waiting for. */
const heldClaims = computed(() => {
  const p = claimReview.value
  if (!p) return []
  return [
    ...p.unverified.map((u) => ({
      key: `u:${u.email}`,
      email: u.email,
      full_name: u.full_name,
      login: u.claim_login,
      reason: 'typed by the student, not verified by GitHub',
      // The claim's own id, carried on the finding by lib/promote-roster.mjs
      // rather than joined back from the login here - a second join between a
      // finding and the record it was built from is a join that can disagree.
      githubId: u.github_id ?? null,
      // The only one a single button can settle: the lecturer IS the check
      // that GitHub could not perform.
      canLink: true,
    })),
    ...p.conflicts.map((c) => ({
      key: `c:${c.email}`,
      email: c.email,
      full_name: c.full_name,
      login: c.claim_login,
      // Two shapes of conflict now: a claim naming a different account than
      // the row already holds, and a claim whose address another row already
      // holds. `reason` is carried on the finding for the second, because a
      // sentence about @roster_login would be wrong for it.
      reason: c.reason || `the roster already names @${c.roster_login}`,
      githubId: c.github_id ?? null,
      // Not a one-click fix: something has to give first, and choosing which
      // account is the lecturer's call. Unlink below is that action.
      canLink: false,
    })),
    // Verified by GitHub, and simply not an institutional address. Held rather
    // than written, because the roster's `email` column is what a claim is
    // matched against and what a mail merge reads. Not one-click either: the
    // decision is what the address SHOULD be, and the Email cell takes it.
    ...(p.outsideDomains ?? []).map((o) => ({
      key: `d:${o.email}`,
      email: o.email,
      full_name: o.full_name,
      login: o.claim_login,
      reason: 'verified by GitHub, but outside the allowed domains',
      githubId: o.github_id ?? null,
      canLink: false,
    })),
    // The same for an address without the required form (`12345678@`): once in
    // the roster it would be a registered address, which acceptance lets
    // anyone claim whatever its form.
    ...(p.wrongForm ?? []).map((o) => ({
      key: `f:${o.email}`,
      email: o.email,
      full_name: o.full_name,
      login: o.claim_login,
      reason: `not the ${CLAIM_ADDRESS_FORMAT?.example ?? 'required'}@ form of the address`,
      githubId: o.github_id ?? null,
      canLink: false,
    })),
    ...p.ambiguous.map((a) => ({
      key: `a:${a.email}`,
      email: a.email,
      full_name: a.full_name,
      login: null,
      reason: 'claimed by more than one account',
      // No id, and that is the finding itself: "ambiguous" means more than one
      // claim names this address, so there is no single record to discard.
      githubId: null,
      canLink: false,
    })),
  ]
})

const autoLinkedCount = computed(() => linkedCount.value)
const linkingEmail = ref('')
const discardingEmail = ref('')

/**
 * Say no to a held claim, and mean it.
 *
 * The review box had one exit - "Link anyway" - plus "unlink the account in the
 * way" for the conflicts. A lecturer whose answer was neither, because the
 * address is a test account's or a typo, had nowhere to put that: the row sat
 * there for good, on a panel whose own comment says an unfinishable review box
 * is a chore nobody completes.
 *
 * DELETING THE RECORD rather than marking it dismissed. A `dismissed` flag is a
 * new state every reader of a claim has to understand, and this project has
 * been bitten by a schema field carrying meaning nobody else knew about. The
 * claim is re-creatable by the student, so nothing is lost that they cannot
 * restore - and a second claim is genuinely a second decision rather than one
 * silently remembered as already refused.
 */
async function discardClaim(row) {
  if (!row?.githubId) return
  const who = row.login ? `@${row.login}` : 'the student'
  const ok = await askConfirm({
    title: `Discard the address ${row.email}?`,
    paragraphs: [
      `${who} can confirm any allowed address again, and you are asked about it here if they do. Their repository and acceptance are untouched.`,
    ],
    confirmLabel: 'Discard',
    destructive: true,
  })
  if (!ok) return

  discardingEmail.value = row.email
  try {
    const token = getToken()
    const message = `Discard held claim ${row.email}${row.login ? ` (@${row.login})` : ''}`
    // `.ok`, not a catch: everything in api.js RESOLVES a failure.
    const res = await deleteFile(token, props.org, controlRepo, `students/claims/${row.githubId}.json`, message)
    if (!res.ok) {
      toast.error(`Could not discard ${row.email}: the claim record could not be removed (HTTP ${res.status}).`)
      await loadClaims()
      return
    }
    // The attempt counter goes with it, for the reason confirmUnlink gives:
    // the student is being asked to claim again, and an exhausted counter
    // would lock them out of the door just reopened. A 404 is the end state we
    // wanted - most students never have one.
    const attempts = await deleteFile(
      token, props.org, controlRepo, `students/claim-attempts/${row.githubId}.json`, message,
    )
    if (!attempts.ok && attempts.status !== 404) {
      toast.warning(
        `Discarded ${row.email}, but their failed-attempt counter could not be cleared (HTTP ${attempts.status}). ` +
        `If they are locked out, clear it before they retry.`,
      )
    } else {
      toast.success(`Discarded ${row.email}. ${who} can claim again.`)
    }
    await loadClaims()
  } catch (e) {
    toast.error(`Could not discard: ${e.message}`)
  } finally {
    discardingEmail.value = ''
  }
}

// --- adding the students who accepted an assignment -------------------------
//
// Per-assignment, offered from the org-wide roster, so the tab has to ask WHICH
// before it can do anything. Only `open` assignments qualify: under `enforced`
// and `claim` a student had to be on the roster to accept at all, so there is
// nobody to add.
const promoteFrom = ref(null)
const promotePickerOpen = ref(false)

/**
 * Is there an assignment that could carry a confirm-email link?
 *
 * The link is minted per assignment and dies when that assignment finishes, so
 * an organization with nothing published has no link to copy - and the hint
 * under the table would be naming a control the lecturer cannot find.
 *
 * `published` only. A draft has no link at all, and a closed one's is refused
 * by the page that opens it.
 */
const hasPublishedAssignment = computed(() =>
  (props.assignments || []).some((a) => a?.state === 'published'))

const promotableAssignments = computed(() =>
  (props.assignments || []).filter((a) => a?.roster_mode === 'open' && a?.state !== 'draft'))

function pickPromotionSource(assignment) {
  promotePickerOpen.value = false
  promoteFrom.value = assignment
}

async function onPromoted() {
  promoteFrom.value = null
  await loadExisting()
}

/**
 * Link one held claim, on the lecturer's say-so.
 *
 * Scoped to a SINGLE claim rather than re-running the whole plan, so the button
 * does exactly what its row says and cannot quietly fold somebody else's
 * unverified address at the same time.
 */
async function linkAnyway(row) {
  const claim = claims.value.find((c) => normalizeEmail(c.email) === normalizeEmail(row.email))
  if (!claim) return

  const plan = planClaimPromotion({
    claims: [claim],
    roster: existingRoster.value,
    actor: getUser()?.login || 'lecturer',
  })
  if (!plan.ok || plan.updated.length === 0) {
    toast.error('Nothing to link - the roster may have changed since this list was drawn.')
    return
  }

  const { valid, errors } = await validateAgainst('roster', plan.nextRoster)
  if (!valid) {
    toast.error(`Refusing to write an invalid roster: ${rosterSchemaErrors(errors, plan.nextRoster)}`)
    return
  }

  linkingEmail.value = row.email
  try {
    const res = await commitFile(
      getToken(),
      props.org,
      controlRepo,
      ROSTER_PATH,
      stringifyYaml(plan.nextRoster),
      `Link ${row.email} to @${claim.github_login} (reviewed)`,
    )
    if (res.ok) {
      toast.success(`${row.email} linked to @${claim.github_login}.`)
      await loadExisting()
    } else {
      toast.error(`Commit failed: ${res.data?.message || 'unknown error'}`)
    }
  } catch (e) {
    toast.error(`Could not link: ${e.message}`)
  } finally {
    linkingEmail.value = ''
  }
}
function bindingFor(entry) {
  return bindingForEntry(entry, claimIndex.value)
}

async function loadClaims() {
  claimsReadFailed.value = false
  try {
    const { records, failed } = await listClaims(getToken(), props.org, controlRepo)
    claims.value = records
    claimsFailed.value = failed
  } catch (e) {
    // Unreadable is not evidence of none. An empty list here would paint every
    // claimed student as "Not claimed" and offer no Unlink on the one screen
    // that fixes a wrong binding.
    claimsReadFailed.value = true
    claims.value = []
    claimsFailed.value = 0
    if (e?.status !== 401) console.error('Failed to load claims', e)
  }
}

async function confirmUnlink(student, binding) {
  const who = student.full_name || student.email || `@${binding.login}`
  // Refuse on a partial read: unlinking off an incomplete list can remove the
  // wrong binding, and "no such claim" for a file that would not load reads as
  // success. Same rule PromoteRosterModal carries for acceptances.
  if (claimsFailed.value > 0 || claimsReadFailed.value) {
    toast.error(`Cannot unlink: ${claimsFailed.value || 'some'} claim record(s) could not be read, so the bindings shown are incomplete.`)
    return
  }
  // The row the claim pinned, if the nightly fold or a Link already wrote this
  // account onto it: left there, the claim gate refuses the address to anyone
  // else, so the student it belongs to could never claim it
  // (lib/claim-bindings.mjs `unpinForgottenClaim`).
  const unpin = unpinForgottenClaim(existingRoster.value, binding.claim)
  // "Forget this account", as the menu item says (DESIGN.md §1.7): it was
  // asked as "Unlink", a word for our data, under a button that said otherwise.
  const ok = await askConfirm({
    title: `Forget @${binding.login} for ${binding.claim.email}?`,
    paragraphs: [
      `${who} can confirm any allowed address again. Their repository and acceptance are untouched.`,
      ...(unpin.changed.length
        ? [`The roster row for ${binding.claim.email} is no longer tied to @${binding.login}, so the address can be claimed again.`]
        : []),
    ],
    confirmLabel: 'Forget this account',
    destructive: true,
  })
  if (!ok) return

  unlinking.value = true
  try {
    const token = getToken()
    const id = binding.claim.github_id
    const message = `Unlink claim for @${binding.login} (${binding.claim.email})`
    // deleteFile RESOLVES `{ ok: false, status }`; it does not throw, so the
    // catch below never sees a 403 or a conflict. Announcing the unlink
    // without reading this told the lecturer the binding was gone while the
    // student stayed locked to the old address.
    const claimRes = await deleteFile(token, props.org, controlRepo, `students/claims/${id}.json`, message)
    if (!claimRes.ok) {
      toast.error(
        `Could not unlink @${binding.login}: the claim record could not be removed (HTTP ${claimRes.status}). The binding is unchanged.`
      )
      await loadClaims()
      return
    }
    // The attempt counter goes too, and that is the point rather than tidiness:
    // a lecturer unlinks because the binding is wrong, which usually means the
    // student has been failing to claim - and an exhausted counter locks them
    // out of the door that was just reopened.
    //
    // 404 is the end state we wanted: a student who never exhausted their
    // attempts has no counter file, which is the common case and not a failure.
    const attemptsRes = await deleteFile(token, props.org, controlRepo, `students/claim-attempts/${id}.json`, message)
    const unpinProblem = unpin.changed.length ? await unpinRow(token, unpin.roster, binding) : null
    if (unpinProblem) {
      toast.warning(`Unlinked @${binding.login}, but ${unpinProblem}`)
    } else if (!attemptsRes.ok && attemptsRes.status !== 404) {
      toast.warning(
        `Unlinked @${binding.login}, but their failed-attempt counter could not be cleared (HTTP ${attemptsRes.status}). If they are locked out, clear it before they retry.`
      )
    } else {
      toast.success(`Unlinked @${binding.login}. They can claim again.`)
    }
    await loadClaims()
    if (unpin.changed.length) await loadExisting()
  } catch (e) {
    toast.error(`Could not unlink: ${e?.message || e}`)
  } finally {
    unlinking.value = false
  }
}

// The roster write behind Forget: the row the forgotten claim pinned, unpinned.
// Refused, never overwritten, when the roster changed since the page loaded -
// the rule the one-cell edit follows. Returns null when written, or what went
// wrong in words, for the toast.
async function unpinRow(token, nextRoster, binding) {
  const stillPinned = `the roster row for ${binding.claim.email} still names @${binding.login}, so nobody else can claim that address until it is cleared`
  const { valid, errors } = await validateAgainst('roster', nextRoster)
  if (!valid) return `${stillPinned} (the roster would be invalid: ${rosterSchemaErrors(errors, nextRoster)}).`
  const onDisk = await getRepoContent(token, props.org, controlRepo, ROSTER_PATH)
  if (onDisk !== null && onDisk !== rosterRaw.value) {
    return `${stillPinned}: the roster changed since this page loaded. Reload and forget the account again.`
  }
  const res = await commitFile(
    token, props.org, controlRepo, ROSTER_PATH,
    stringifyYaml(nextRoster),
    `Untie ${binding.claim.email} from @${binding.login} (account forgotten)`,
    { baseContent: rosterRaw.value },
  )
  return res.ok ? null : `${stillPinned}: ${writeFailure(res)}`
}

const resettingAttempts = ref(false)

// Clears students/claim-attempts/<github_id>.json and nothing else - a binding
// is kept. The counter is keyed by the account id, and a blocked student
// usually has no binding to read it from, so the lecturer names the account
// (the refusal they were shown names it too) and GitHub supplies the id.
async function resetAttempts(student, binding) {
  const suggested = binding?.login || student.github_login || ''
  const typed = await askText({
    title: `Clear the failed attempts of ${student.full_name || student.email || 'this student'}?`,
    paragraphs: ['They can confirm an address again. Their roster row and any confirmed address are kept.'],
    inputLabel: 'Their GitHub username',
    value: suggested,
    confirmLabel: 'Clear failed attempts',
  })
  const login = String(typed ?? '').trim().replace(/^@/, '')
  if (!login) return
  resettingAttempts.value = true
  try {
    const token = getToken()
    const user = await ghApi(token, 'GET', `/users/${encodeURIComponent(login)}`)
    if (!user.ok || !Number.isInteger(user.data?.id)) {
      toast.error(user.status === 404 ? `There is no GitHub account @${login}.` : `Could not look up @${login} (HTTP ${user.status}).`)
      return
    }
    const res = await deleteFile(
      token, props.org, controlRepo, `students/claim-attempts/${user.data.id}.json`,
      `Reset failed claim attempts for @${user.data.login}`,
    )
    if (res.ok) toast.success(`Cleared. @${user.data.login} can confirm an address again.`)
    else if (res.status === 404) toast.info(`@${user.data.login} had no failed attempts in this organization - nothing was blocking them here.`)
    else toast.error(`Could not clear the counter for @${user.data.login} (HTTP ${res.status}).`)
  } finally {
    resettingAttempts.value = false
  }
}

async function loadExisting() {
  loadingExisting.value = true
  rosterReadFailed.value = false
  try {
    const token = getToken()
    // A null doc is a genuine absence; an unreadable file throws.
    const { doc, raw } = await readRoster(token, props.org)
    existingRoster.value = doc
    // The bytes as loaded, so an in-place edit can tell "nothing changed under
    // me" from "somebody else committed while this page was open". Comparing
    // the parsed document would not do: key order and formatting survive a
    // round trip through the API but not through parse-and-restringify.
    rosterRaw.value = raw
  } catch (e) {
    rosterReadFailed.value = true
    existingRoster.value = null
    rosterRaw.value = null
    if (e?.status === 401) {
      toast.error('Session expired. Sign in again.')
      return
    }
    console.error('Failed to load roster', e)
  } finally {
    loadingExisting.value = false
  }
}

function formatRosterValidationError(e, doc) {
  const match = e.instancePath.match(/^\/students\/(\d+)(?:\/([a-zA-Z0-9_]+))?$/)
  if (match) {
    const idx = parseInt(match[1], 10)
    const rowNo = idx + 2
    const field = match[2]
    
    const student = doc?.students?.[idx]
    const studentDesc = student
      ? ` (${student.full_name || 'Unknown'} - SIS: ${student.student_number || 'N/A'})`
      : ''

    let friendlyMsg = e.message
    if (field) {
      if (e.keyword === 'format' && e.params?.format === 'email') {
        friendlyMsg = `'${field}' is not a valid email address.`
      } else if (e.keyword === 'minLength') {
        friendlyMsg = `'${field}' cannot be blank.`
      } else {
        friendlyMsg = `'${field}' ${e.message}.`
      }
      return `Row ${rowNo}${studentDesc}: ${friendlyMsg}`
    } else {
      return `Row ${rowNo}${studentDesc}: ${e.message}`
    }
  }
  return `${e.instancePath || '(root)'} ${e.message}` + (e.params?.allowedValue !== undefined ? ` (allowed: ${JSON.stringify(e.params.allowedValue)})` : '')
}

async function parseAndValidate() {
  parseError.value = ''
  validationErrors.value = []
  parsedRoster.value = null
  if (!csvText.value.trim()) return
  try {
    const doc = csvToRoster(csvText.value)
    const { valid, errors } = await validateAgainst('roster', doc)
    if (!valid) {
      validationErrors.value = errors.map((e) => formatRosterValidationError(e, doc))
      return
    }
    parsedRoster.value = doc
  } catch (e) {
    parseError.value = e.message
  }
}

function onCsvInput() {
  parseAndValidate()
}

const CSV_COLUMNS = ['student_number', 'full_name', 'email', 'class_group', 'github_login', 'github_id', 'active', 'team_slug', 'team_name']

function downloadBlob(text, filename, type) {
  // UTF-8 BOM on CSVs so Excel decodes accented names correctly.
  const payload = type.startsWith('text/csv') ? '﻿' + text : text
  const blob = new Blob([payload], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function downloadSampleCsv() {
  // The FIRST row has no student number, deliberately. Both rows used to carry
  // one, so the file a lecturer opens in Excel taught that the column must be
  // filled - while the importer asks only for a name and any one identity.
  const sample = [
    CSV_COLUMNS.join(','),
    `,Alice Example,alice@${exampleDomain},3A,alice-gh,,true,team-alpha,Alpha Team`,
    `0123457,Bob Example,bob@${exampleDomain},3B,,,true,team-alpha,Alpha Team`,
  ].join('\n') + '\n'
  downloadBlob(sample, 'roster-sample.csv', 'text/csv')
}

function exportRosterCsv() {
  const students = existingRoster.value?.students || []
  if (students.length === 0) return
  const lines = [CSV_COLUMNS.join(',')]
  for (const s of students) {
    lines.push(CSV_COLUMNS.map((c) => csvCell(s[c])).join(','))
  }
  downloadBlob(lines.join('\n') + '\n', `roster-${props.org}.csv`, 'text/csv')
}

async function onFileChange(ev) {
  const file = ev.target.files?.[0]
  if (!file) return
  const text = await file.text()
  csvText.value = text
  ev.target.value = ''
  await parseAndValidate()
}

// The pane's copy says "drop a CSV" - honor it.
const dragging = ref(false)
async function onDrop(ev) {
  dragging.value = false
  const file = ev.dataTransfer?.files?.[0]
  if (!file) return
  csvText.value = await file.text()
  await parseAndValidate()
}

async function commitRoster() {
  if (!canCommit.value) return
  // Removals are the destructive part - one extra look before they land.
  const removing = diff.value.removed.length
  if (removing > 0 && !(await askConfirm({
    title: `Remove ${removing} student${removing === 1 ? '' : 's'} from the roster?`,
    paragraphs: [
      `This import takes ${removing === 1 ? 'the student' : 'the students'} listed under "Removed" off the roster. Their repositories and submitted work are untouched.`,
    ],
    list: diff.value.removed.map((s) => describeRosterEntry(s)),
    confirmLabel: `Commit and remove ${removing}`,
    destructive: true,
  }))) return
  committing.value = true
  try {
    const token = getToken()
    // The MERGED document, not the parsed CSV. diffRosters matches a row on
    // either identity it carries and spreads the stored entry under the
    // incoming one, so a promoted row keeps its login and its provenance when
    // a CSV names the same student by number. Committing parsedRoster instead
    // would write exactly the document the preview did not describe.
    // And checked against the schema, like every other roster write: the
    // parsed CSV was, the document merged from it and the stored roster was
    // not, and that is the one committed (audit 2026-12-11).
    const { valid, errors } = await validateAgainst('roster', diff.value.merged)
    if (!valid) {
      toast.error(`Nothing was imported: the roster would not be valid (${rosterSchemaErrors(errors, diff.value.merged)}).`)
      return
    }
    const yaml = stringifyYaml(diff.value.merged)
    const message = `Update ${ROSTER_PATH} via Admin Panel (+${diff.value.added.length} ~${diff.value.updated.length} -${diff.value.removed.length})`
    const res = await commitFile(token, props.org, controlRepo, ROSTER_PATH, yaml, message)
    if (res.ok) {
      toast.success(`Roster committed (${diff.value.merged.students.length} students)`)
      await loadExisting()
    } else {
      toast.error(`Commit failed: ${res.data?.message || 'unknown error'}`)
    }
  } finally {
    committing.value = false
  }
}

// Claims are loaded beside the roster and switched with it: they are org-scoped,
// so a stale list from the previous org would show bindings that belong to
// somebody else's cohort. Deliberately NOT awaited together - a failed claim
// read must not take the roster down with it, the rule the acceptance card
// learned when one rejected lookup replaced a loaded assignment with an error.
// The hints are loaded AFTER the roster, not beside it: whether to read the
// reports at all is decided from the roster, so racing them means deciding with
// nothing to decide from - and `wantsHints` would be false every time.
watch(() => props.org, () => { loadExisting().then(loadReports); loadClaims() })
watch(csvText, () => parseAndValidate())

const promotePickerRef = ref(null)

// --- the row's actions menu -------------------------------------------------
//
// One menu per row, holding the three things you can do to one student. It
// exists because editing was discoverable only by clicking a "-" in an empty
// cell, which a lecturer reported as "really, really confusing" - a dash is not
// a control, and hover is not discoverable either (the same lesson the resting
// dotted underline was written for).
//
// Keyed by rosterKey, not by index: a filter change reorders the list, and an
// index would leave the menu open over a different student.
const rowMenuFor = ref(null)
const rowMenuRefs = new Map()

function setRowMenuRef(student, el) {
  const key = rosterKey(student)
  if (el) rowMenuRefs.set(key, el)
  else rowMenuRefs.delete(key)
}

// FIXED, not absolute, and positioned from the trigger's own rectangle.
//
// The table sits in `.roster-table-wrapper`, which is `overflow-x: auto` - and
// a box that is not `visible` on one axis computes to `auto` on the other, so
// the wrapper clips vertically as well. An absolutely positioned panel inside
// it was cut off after its first item.
//
// Fixed escapes the scroller. It is safe here because nothing between this and
// the viewport carries a `transform`, `filter`, `perspective`, `will-change` or
// `contain` - any of those would become the containing block and put the panel
// somewhere else entirely (DESIGN.md, and the failure tests/e2e/47 exists for).
const rowMenuStyle = ref(null)

function toggleRowMenu(student, event) {
  const key = rosterKey(student)
  if (rowMenuFor.value === key) {
    rowMenuFor.value = null
    return
  }
  const r = event?.currentTarget?.getBoundingClientRect?.()
  if (r) {
    const WIDTH = 280
    const ESTIMATED_HEIGHT = 210
    // Flip up when there is no room below, so the last rows of a long roster
    // are not the ones whose menu you cannot read.
    const below = window.innerHeight - r.bottom
    rowMenuStyle.value = {
      left: `${Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8))}px`,
      ...(below < ESTIMATED_HEIGHT
        ? { bottom: `${window.innerHeight - r.top + 4}px` }
        : { top: `${r.bottom + 4}px` }),
    }
  }
  rowMenuFor.value = key
}

/** Run a menu action and close the menu, so the answer is not behind it. */
function fromRowMenu(action) {
  rowMenuFor.value = null
  action()
}

/** Whatever this row can be called, for a label a person reads. */
function whoIs(s) {
  return s.full_name || s.student_number || (s.github_login ? `@${s.github_login}` : 'this student')
}

// Closes on an outside click and on Escape, like every other menu in the app.
function onDocumentClick(e) {
  if (promotePickerRef.value && !promotePickerRef.value.contains(e.target)) {
    promotePickerOpen.value = false
  }
  const openRow = rowMenuFor.value && rowMenuRefs.get(rowMenuFor.value)
  if (openRow && !openRow.contains(e.target)) rowMenuFor.value = null
}
function onEscape(e) {
  if (e.key !== 'Escape') return
  promotePickerOpen.value = false
  rowMenuFor.value = null
}

onMounted(() => {
  loadExisting().then(loadReports)
  loadClaims()
  document.addEventListener('click', onDocumentClick)
  window.addEventListener('keydown', onEscape)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick)
  window.removeEventListener('keydown', onEscape)
})

// A parsed import with an uncommitted diff is unsaved work - the parent
// includes it in the route-leave / beforeunload guards.
//
// The count is exposed because the assignment form has to say whether anyone
// can accept at all under `roster_mode: enforced`, and this component has
// already fetched `students/roster.yml` on mount. Re-reading it there would be
// a second request for a file that is open in the next tab - and two readers
// that could disagree. `loadExisting()` runs again after a commit, so the
// number the form shows follows an import without being told.
// null means "not known": still loading, or the read failed. A roster file that
// does not exist is 0 - that is a known fact, and it is the one that stops
// every acceptance under `roster_mode: enforced`.
const studentCount = computed(() => {
  if (loadingExisting.value || rosterReadFailed.value) return null
  const students = existingRoster.value?.students
  return Array.isArray(students) ? students.length : 0
})

// `github_login` is the optional column, and `accept.mjs` matches on it and
// nothing else - so a roster of 200 students imported before anyone handed in
// their username lets exactly nobody accept. "200 students on the roster" is
// true and answers the wrong question.
const linkedCount = computed(() => {
  const students = existingRoster.value?.students
  if (!Array.isArray(students)) return 0
  return students.filter((s) => typeof s?.github_login === 'string' && s.github_login.trim()).length
})

defineExpose({
  isDirty: () => canCommit.value,
  studentCount,
  linkedCount,
  // The roster as read, so the assignment form can offer this org's real class
  // groups and say who a cohort restriction would shut out. It has already
  // fetched the file; a second read there would be the same request twice.
  rosterStudents: computed(() => existingRoster.value?.students || []),
})
</script>

<style scoped>
.roster-tab { display: flex; flex-direction: column; gap: var(--space-md); }
.roster-header h3 { margin: 0 0 var(--space-xs) 0; }
.roster-header p { margin: 0; }

/* IMPORT IS A ONCE-A-SEMESTER ACTION; THE ROSTER IS THE EVERYDAY VIEW. An even
   split gave the CSV box half the screen for ever, squeezing the table nobody
   stops looking at. Once a roster is committed the import pane steps back to a
   column, and takes the full half again the moment a CSV is staged and there is
   a diff to read.

   `minmax(0, 1fr)`, never a bare `1fr` (DESIGN.md §7): a bare track's minimum is
   its content's min-content width, and the roster table does not wrap. */
.roster-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-lg);
  align-items: start;
}
.roster-grid.has-roster { grid-template-columns: minmax(0, 20rem) minmax(0, 1fr); }
@media (max-width: 900px) {
  .roster-grid,
  .roster-grid.has-roster { grid-template-columns: minmax(0, 1fr); }
}

.input-pane, .diff-pane {
  background: var(--bg-secondary);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  padding: var(--space-md);
}
.input-pane.dragging {
  border-color: var(--accent-blue);
  box-shadow: var(--ring-focus);
}

.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: var(--space-md); }
.field label { font-weight: 500; font-size: 0.9rem; color: var(--text-secondary); }
.field small { color: var(--text-muted); font-size: 0.8rem; }
.field input[type="file"] { padding: var(--space-xs) 0; }
.field textarea {
  width: 100%;
  padding: 8px 10px;
  background: var(--bg-primary);
  border: 1px solid var(--border-default);
  border-radius: 4px;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 0.85rem;
  resize: vertical;
}

.empty-state { text-align: center; padding: var(--space-2xl) 0; color: var(--text-secondary); }
.empty-state h4 { margin: 0 0 var(--space-xs) 0; }

/* LEFT, like everything under it. It was centred from when this pane held two
   lines and an empty state; with a table below, a centred heading over
   left-aligned rows reads as a different component. */
.existing-summary {
  padding: var(--space-md) 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  align-items: stretch;
}
.existing-summary p { margin: 0; }
.text-secondary { color: var(--text-secondary); }


.diff-info {
  padding: var(--space-sm) var(--space-md);
  background: var(--tint-success-subtle);
  border-left: 3px solid var(--accent-green-bright);
  border-radius: 4px;
  margin-bottom: var(--space-md);
}

.diff-summary { display: flex; gap: var(--space-sm); margin-bottom: var(--space-md); flex-wrap: wrap; }
.diff-badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 0.85rem;
  font-family: var(--font-mono);
}
.diff-badge.added   { background: var(--tint-success-muted);  color: var(--accent-green-bright); }
.diff-badge.updated { background: var(--tint-attention-muted);  color: var(--accent-yellow-bright); }
.diff-badge.removed { background: var(--tint-danger-muted);  color: var(--accent-red); }

.diff-pane details { border: 1px solid var(--border-default); border-radius: 6px; padding: var(--space-sm); margin-bottom: var(--space-sm); }
.diff-pane summary { cursor: pointer; font-weight: 600; padding: var(--space-xs); }
.diff-pane ul { list-style: none; padding: 0 var(--space-sm); margin: var(--space-xs) 0 0 0; max-height: 240px; overflow-y: auto; }
.diff-pane li { font-size: 0.9rem; padding: 2px 0; }
.diff-pane code { background: var(--bg-tertiary); padding: 0 4px; border-radius: 3px; font-family: var(--font-mono); font-size: 0.85em; }
.changed-fields { color: var(--text-muted); font-size: 0.8rem; font-family: var(--font-mono); margin-left: 6px; }

.diff-empty { padding: var(--space-md); color: var(--text-secondary); text-align: center; }

.validation-errors {
  background: var(--tint-danger-subtle);
  border: 1px solid var(--accent-red);
  border-radius: 6px;
  padding: var(--space-sm) var(--space-md);
  color: var(--accent-red);
  margin-bottom: var(--space-md);
}
.validation-errors ul { margin: var(--space-xs) 0 0 var(--space-md); padding: 0; }

.actions { display: flex; justify-content: flex-end; padding-top: var(--space-md); border-top: 1px solid var(--border-default); }

.loading-inline { display: flex; align-items: center; gap: var(--space-sm); color: var(--text-secondary); padding: var(--space-sm); }
.spinner.sm { width: 14px; height: 14px; border-width: 2px; }

/* `.chip-btn` moved to style.css when the cohort picker started using it too -
   DESIGN.md §7, a class more than one component uses is shared vocabulary. */

.modal-overlay {
  position: fixed;
  inset: 0;
  background: var(--bg-scrim);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  backdrop-filter: blur(2px);
}
.modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  width: 90%;
  box-shadow: var(--shadow-lg, 0 10px 25px var(--shadow-color-modal));
}
.modal-head {
  padding: var(--space-md);
  border-bottom: 1px solid var(--border-default);
}
.modal-close {
  background: none;
  border: none;
  font-size: 1.4rem;
  color: var(--text-muted);
  cursor: pointer;
}
.modal-close:hover {
  color: var(--text-primary);
}
.mono {
  font-family: var(--font-mono);
}

/* ------------------------------------------------------------------------
   Vocabulary that was carried INLINE.

   Each class below was written in the markup beside a `style="…"` that said
   what it meant, so the class itself was declared nowhere and the look lived on
   the element. Moving the declarations here changes nothing on screen - the
   values are unchanged - but it takes them off the undeclared-class register
   and puts the appearance where DESIGN.md says it belongs.
   ------------------------------------------------------------------------ */

/* Anchor for the "which assignment?" picker. */
.promote-picker-anchor { position: relative; display: inline-flex; }
/* The row's actions menu. Same shape as .promote-picker above - an absolutely
   positioned panel under its trigger - kept scoped because only this component
   has one. If a second table grows one, both move to style.css (DESIGN.md 7).

   NO TRANSFORM anywhere on the anchor or the panel: this table sits inside
   .roster-table-wrapper, which scrolls, and a transform on an ancestor becomes
   the containing block for anything fixed inside it. The panel is absolute
   rather than fixed for the same reason - it has to travel with its row. */
.row-menu-anchor {
  position: relative;
  display: inline-block;
}

.row-menu {
  position: fixed;
  z-index: 100;
  width: 280px;
  padding: var(--space-xs);
  /* DESIGN.md 2 names --bg-surface-elevated for dropdown menus. In light both
     resolve to #ffffff and the panel separates by shadow; in dark it is a real
     step up, which is what a panel floating over a table wants. */
  background: var(--bg-surface-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  text-align: left;
}

.row-menu-item {
  display: block;
  width: 100%;
  padding: var(--space-sm);
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row-menu-item:hover:not(:disabled),
.row-menu-item:focus-visible {
  background: var(--bg-surface-hover);
}
.row-menu-item:disabled {
  opacity: 0.5;
  cursor: default;
}

.row-menu-title {
  display: block;
  font-weight: 500;
  color: var(--text-primary);
}

/* What the action does, under its name. A destructive action a lecturer has to
   guess at is how somebody removes the wrong thing. */
.row-menu-note {
  display: block;
  margin-top: 2px;
  font-size: 0.75rem;
  line-height: 1.35;
  color: var(--text-muted);
}

.row-menu-item-danger .row-menu-title {
  color: var(--accent-red);
}

.promote-picker {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 100;
  min-width: 240px;
  max-height: 320px;
  overflow-y: auto;
  padding: var(--space-xs);
  background: var(--bg-surface-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  text-align: left;
}
.promote-picker-head {
  margin: 0 0 var(--space-2xs);
  padding: 4px 8px;
  font-size: 0.78rem;
  color: var(--text-muted);
}
.promote-picker-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  padding: 6px 8px;
  background: none;
  border: 0;
  border-radius: var(--radius-xs);
  text-align: left;
  cursor: pointer;
  color: var(--text-primary);
}
.promote-picker-item:hover { background: var(--bg-surface-hover); }
.promote-picker-title { font-size: 0.9rem; }
.promote-picker-sub { font-family: var(--font-mono); font-size: 0.75rem; color: var(--text-muted); }

/* The review box. A tonal step with a single attention edge rather than a
   bordered card - this sits inside the roster panel, which is already a box
   (DESIGN.md §1.1), and the colour is the warning token because it needs a look
   rather than an alarm (§4). */
.claim-review {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  background: var(--bg-inset);
  border-radius: var(--radius-sm);
  box-shadow: inset 2px 0 0 var(--accent-yellow);
}
.claim-review-head {
  flex-wrap: wrap;
}
.claim-review-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}
.claim-review-row {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  flex-wrap: wrap;
}
.claim-review-who { flex: 0 1 auto; min-width: 0; }
/* Takes the slack so the action stays at the right edge on a wide row, and
   wraps under rather than squeezing the button on a narrow one. */
.claim-review-why { flex: 1 1 16ch; min-width: 0; }
.claim-review-hint { white-space: nowrap; }

.roster-filter-chips {
  margin-top: var(--space-sm);
}

/* A TONAL STEP, NOT A BORDER (DESIGN.md 1.1). The table below it already draws
   its own edges, and a bordered bar sitting on a bordered table inside a
   bordered card is the third box.
   `--bg-inset` is the recessed step that differs in BOTH themes, which
   `--bg-surface-elevated` does not - it is `#ffffff` in light, the same as the
   surface behind it. */
.bulk-bar {
  margin-top: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  background: var(--bg-inset);
  border-radius: var(--radius-md);
}
/* The group box is one short token, not a sentence. `size="1"` in the markup
   removes the ~20-character intrinsic width an <input> carries, and this gives
   it back a readable amount. */
.bulk-bar input { width: 12ch; }

.roster-table-wrapper {
  margin-top: var(--space-sm);
  max-height: 380px;
  overflow-y: auto;
  /* DECLARED, not inherited from a quirk. This table is wider than a phone -
     five columns, one of them an email address - and what kept the PAGE from
     scrolling sideways was the CSS rule that `overflow-x: visible` computes to
     `auto` when the other axis is not visible. Correct, and entirely implicit:
     drop the max-height above and horizontal scrolling disappears with it,
     taking the page sideways at 375px. DESIGN.md's rule is that wide content
     scrolls in its own container, so the container says so. */
  overflow-x: auto;
}

/* The group cell, editable in place. A button rather than a span with a click
   handler, so it is reachable by keyboard and announced as something you can
   operate - which is what it is. Muted until hovered, because 200 of these
   should not read as 200 controls. */
/* THE ROW READ BACKWARDS. `.diff-pane code` fills every <code> in this pane,
   so the student number - which nothing can edit - looked like an input, while
   the group cell, which is now the one editable thing in the row, was plain
   text. Qualified rather than relying on source order, the way `.field code`
   beat a bare class in AdminView. */
.diff-pane .roster-table code {
  background: none;
  padding: 0;
}

/* What the reports know, under the name that is not yet known. Muted and
   small: it is evidence to read, not a value the roster holds. */
/* Under the table, with the rows it is about, rather than up in the toolbar
   where it would read as another action. */
.roster-ask-hint {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px;
  margin: var(--space-sm) 0 0;
}

.harvest-hint {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
  font-size: 0.78rem;
  font-weight: 400;
}
.harvest-hint code {
  font-size: inherit;
  /* An address is one unbreakable token, and it sets the column's intrinsic
     width: on a 375px phone this hint alone took the table's horizontal scroll
     from 71px to 219px, pushing Email, Group and GitHub Account off-screen.
     Breaking inside it costs nothing - it is evidence to read, not a value to
     select - and it is the same reasoning as the grid track in DESIGN.md §7. */
  overflow-wrap: anywhere;
}

/* Where an address came from, when a person did not type it. Small and quiet:
   it qualifies the value beside it rather than competing with it. */
.email-source {
  display: inline-block;
  margin-left: 6px;
  font-size: 0.7rem;
  text-transform: lowercase;
}
.email-source-claim { color: var(--accent-green); }
.email-source-commit { color: var(--text-muted); }
</style>
