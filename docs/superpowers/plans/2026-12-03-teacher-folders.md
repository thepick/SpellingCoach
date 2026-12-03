# WordLab teacher folder implementation runbook

> **For agentic workers:** Use `superpowers:executing-plans` to implement this plan task by task. Steps use checkboxes for tracking. This is a planning deliverable; do not treat it as authorization to change or deploy the application.

**Goal:** Let a teacher organize existing and new flashcard sets into private nested folders, including `IP5/9 English → Unit 4 → lessons` and `TJ → English → Unit 5 → lessons`.

**Architecture:** A shared pure library model validates folder snapshots in the browser and Worker. A separate per-teacher SQLite row stores organization with its own revision. The browser presents folders while continuing to use the existing set IDs, content-save machinery, media storage, and student-link workflow.

**Tech stack:** Existing JavaScript, HTML/CSS, Cloudflare Worker/Durable Object SQLite, browser storage, and Node tests. No new application dependency, framework, database service, or authentication system.

**Spec:** [WordLab folder implementation plan.md](WordLab%20folder%20implementation%20plan.md). This runbook expands that design and supplies the missing execution decisions. Where it specifies an exact interface or failure behavior, use that more precise definition during implementation.

**Baseline:** `thepick/SpellingCoach`, `feature/vocabulary-engine`, `ffaf7f33a7d4aad92e62b6680478eeec4f0d5da6`. Remote refs were fetched again on December 3, 2026, Asia/Bangkok, and this branch head was unchanged. The previous planning pass's build check and 417-test baseline apply to this same source snapshot; tests were not rerun merely to expand prose. Recheck before implementation.

## Global constraints

- Teacher-only folders. Students continue opening individual lesson links.
- Preserve existing pack IDs/versions, URLs, publication rules, credentials, recording/image references, approvals, practice sessions, progress/history, and shuffle/undo.
- Moving or renaming folders must not call content save, generation, audio scheduling, publishing, or media deletion.
- Each set has one folder location. Root means no placement entry. Existing sets begin unfiled.
- Maximum folder depth is 8, counting a top-level folder as level 1. Maximum folder count is 500; maximum placement count is 10,000. The library PUT body limit is 1,048,576 bytes. Reject limits explicitly; never truncate.
- Folder names contain 1–80 Unicode code points after NFC normalization and trimming. Reject invalid Unicode, control characters, and bidi controls. Permit `/` as a label character.
- Duplicate siblings compare using normalized names and JavaScript `toLowerCase()`, independent of browser locale. This is the precise duplicate rule, not a promise of full linguistic Unicode case folding. Keep display spelling intact.
- Delete empty folders only. Set deletion remains a separate explicit action.
- Keep browser state version 2 and existing pack/media archive schemas. Add optional library metadata with its own version 1.
- Follow repository `AGENTS.md`; generate all HTML and release metadata together. Deploy only through the WordLab Worker configuration when implementation/deployment is authorized.

## Review focus

Each condition below has named tests in the tasks that own it:

| Likely failure | Required behavior | Owning task |
| --- | --- | --- |
| Account changes during a queued or awaited request | Old operation cannot read/write the new account's cache or UI | 5 |
| Another browser changes folders, or a write response is lost | Preserve intended change; reconcile current state; never overwrite silently | 3, 5 |
| Set saves succeed but folder placement fails | Keep one saved set, visible unfiled, with explicit placement retry | 7 |
| Backup has different local IDs, incomplete sets, or damaged metadata | Resolve canonical pack identity; reject ambiguous/incomplete organization before replacement | 2, 8 |
| Folder move overlaps content/audio work | Preserve content versions, recordings, queues, active selection, and student behavior | 4, 7, 9 |

## Source map and file responsibilities

Line references describe the baseline and will move during edits. Find symbols again before changing them.

| File or location | Current role | Planned change |
| --- | --- | --- |
| `src/app.js:31–60` | `blank`, `clean`, synchronous `addList` with a background autosave | Persist library envelope; attach explicit new-set placement intent |
| `src/app.js:109`, `:241`, `:268–313` | `renderSetup`, select change, create/split/delete | Render browser; use guarded set selection; capture creation destination; clean placement on deletion |
| `src/state.js:7`, `:39` | `newListId`, `loadState`, recovery behavior | Reuse ID generator; preserve damaged library cache before repair |
| `src/teacher.js:604`, `:670–776` | Workspace load/reset, set recovery, autosave and deletion | Reset library runtime; refresh metadata independently; coordinate deletion |
| `src/teacher.js:943`, `:1470`, `:1583` | Explicit server recovery, workspace exit guard, teacher sign-in | Refresh library at defined lifecycle points and reuse exit protections |
| `src/coach.js:677`, `:716–870`, `:1261–1288` | Output pack identity, preview/import, backup/restore, old list imports | Capture intentional imports; validate/export/restore folder state |
| `src/shared-review.js:45` | Canonical pack lookup with origin handling | Verify compatibility; do not make student imports organization mutations |
| `src/media.js:155`, `:237` | Import dialog and legacy term-import fallback | Capture destination; preserve location when updating an existing set |
| `src/set-transfer.js:149` | Portable terms/audio/image import | Place only newly created sets after their normal save |
| `src/word-list-import.js` | Pure extraction validation | No folder change needed; extraction edits the existing create form |
| `worker/accounts.mjs:32`, `:260`, `:344` | Additive tables, content save, set writes | Add library table/methods; leave content record rebuilding alone |
| `worker/service.mjs:919–946` | Teacher routing; atomic private-set deletion | Add library routes; cleanup placement within the existing deletion transaction |
| `scripts/build.cjs:5` | Ordered inline modules | Insert pure model before state; UI functions before startup |
| `src/page.html`, `src/styles.css` | Existing set controls, dialogs and themes | Add library controls using incumbent layout/styles |

Create only `src/library.js`, `src/library-ui.js`, focused tests, and one local browser-check script. Keep server methods in `TeacherAccounts`; a separate server abstraction is unnecessary. Do not split existing large modules as part of this feature.

## Contracts fixed before implementation

### Shared snapshot and model

```js
// Root is null; root sets are absent from placements.
{v: 1,
 folders: [{id: 'f_' + 'a'.repeat(24), parentId: null, name: 'IP5/9 English'}],
 placements: {'existing-pack-id': 'f_' + 'a'.repeat(24)}}

Library.empty()                          // -> validated empty snapshot
Library.validate(value)                  // -> normalized snapshot; throws on invalid input
Library.apply(snapshot, operation)       // -> new snapshot; input remains unchanged
Library.path(snapshot, folderId)         // -> ordered ancestor records, including target
Library.equal(left, right)               // -> canonical snapshot equality
```

Keep this module independent of DOM, storage, account state, and content. Use its existing-browser/global plus CommonJS export pattern so the Worker can import it as it already imports other shared modules.

`Library.validate` accepts only the documented own fields. Validate plain objects and arrays with their exact expected shapes. Folder IDs are short IDs beginning `f_`; the UI generates `f_` plus `newListId()` rather than deriving names. Set IDs follow the existing short-ID syntax. Folder/set IDs are separate domains. Use safe own-property dictionaries for placements, including a valid key such as `constructor`.

Normalize names before duplicate checks. Canonical snapshots sort folders by ID and placement entries by set ID using code-unit order; UI name sorting is separate. Canonicalization makes equality independent of insertion order. Validate missing parents, duplicate IDs, cycles, and each descendant's final depth. Do not mutate a source object or share mutable nested arrays/maps with the result. `Library.path(snapshot,null)` returns `[]`; unknown targets/cycles throw rather than looping.

Operations have these exact shapes:

```js
{type:'createFolder', id, parentId, name}
{type:'renameFolder', id, name}
{type:'moveFolder', id, parentId}
{type:'deleteFolder', id}
{type:'moveSets', setIds, folderId}
```

Reject unknown types/fields, missing IDs, nonempty folder deletion, self/descendant destinations, and depth/duplicate-name violations. Deduplicate `moveSets.setIds` and require at least one valid ID. Moving to null deletes placement keys. Pure validation can check destinations but cannot prove server set ownership; that check belongs to the server.

### Browser state and runtime

```js
state.library = {
 v: 1,
 snapshot: Library.empty(),
 revision: null,                       // null until server state is known
 authority: 'local',                    // local | server | restored
 pendingPlacements: [{localId, folderId}]
};
```

`revision` is a nonnegative safe integer or null; server authority requires a known revision. Local/restored authority has null revision. Pending entries reference extant browser-local list IDs, have unique local IDs, and contain only intended destinations. A deleted destination produces a visible repair-needed intent rather than silently redirecting the set.

Use these functions in `src/library-ui.js`:

```js
librarySetId(list)                     // Dictation.canonicalPackId(list.packId) || list.id
emptyLibraryState()                   // exact envelope above, no pending entries
cleanLibraryState(value)              // strict structural validation of optional envelope
resetLibraryRuntime()                 // invalidate old work and clear view/dialog state
initLibraryUI()                       // bind once; student entry exits without mutation
renderLibrary()                      // DOM rendering only; never select or save a set
loadTeacherLibrary()                 // -> Promise<envelope|null>; null for stale session
saveTeacherLibrary(operation)        // -> Promise<boolean>; true only for confirmed state
placeCreatedSets(lists, folderId)    // -> Promise<boolean>; false preserves retry intents
finishCreatedSet(list, folderId)     // existing private save, then placement; returns stage results
selectLibrarySet(localId)            // -> Promise<boolean>; shared exit guard, then selection
saveRestoredLibrary(preview)           // -> Promise<boolean>; confirmed Task 8 replacement only
```

`finishCreatedSet` returns `{contentSaved, placementSaved}` booleans and updates the existing status region with actionable errors. It does not create or clone the list. On a save exception after the existing autosave already set `remoteVersion`, distinguish a saved private draft with media needing retry from a total save failure. When acknowledgement is uncertain, GET the owned canonical ID through existing server detail and compare its pack and version with the exact submitted content snapshot, not merely ID existence. An older/different server pack remains a content conflict. Do not resubmit content merely to resolve placement.

For intentional preview imports only, extend the existing signature to `importPack(pack, origin, creation)` where the optional third argument is `{folderId}`. Existing two-argument callers retain their behavior. Only its fresh-list branch records intent; recovery and student imports omit this argument. `saveRestoredLibrary(preview)` is separate from ordinary model operations: its preview contains the proposed snapshot, current destination revision, captured account/state/epoch and confirmation state. It uses the same serialized transport/session checks but never the ordinary retry-replay path.

Runtime-only state contains `{view:'folder'|'all'|'unfiled', folderId:null, query:'', checkedLocalIds:Set}` plus a single serialized operation chain, a session epoch, loading/saving flags and any visible retry proposal. Capture `{stateRef, token, root, epoch}` when enqueueing an operation, not when it eventually starts. Recheck before sending, after every await, before persistence, and before UI changes. A reset invalidates the epoch even if the teacher signs back into the same account.

### Server library API

`TeacherAccounts.getLibrary(identity)` is synchronous and returns `{revision,library}`. A missing row returns revision 0 and `Library.empty()` without creating a database row. `saveLibrary(identity,input)` is synchronous and returns the same response shape. Add an internal `removeSetPlacement(identity,setId)` used only within the existing deletion transaction; it returns the updated library response.

Use `teacher_libraries(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)`. The owner comes from authenticated `identity.teacherId`. Initialization is additive and does not alter the Durable Object migration identity.

| Request | Result |
| --- | --- |
| `GET /api/teacher/library` | 200 `{revision,library}` |
| `PUT /api/teacher/library`, body `{expectedRevision,library}` | 200 accepted response, revision increased once for a changed snapshot |
| Current revision and identical normalized snapshot | 200 current revision, no write |
| Stale revision, even with identical snapshot | 409 `library_revision`; no write; client GETs current state |
| Invalid shape/tree/owned-set reference | 400 `library_invalid`, generic ownership-neutral message |
| Body exceeds 1,048,576 bytes | 413 through existing bounded-body handling |
| Missing/expired teacher access or student role | Existing 401/403 behavior |
| Unsupported route/method | Existing route rejection behavior |

Use the existing `principal`, `bodyOf`, `ApiError`, and response conventions. Do not put conflicting snapshots or private folders in student errors. On GET/PUT return private responses with `Cache-Control: no-store`; inspect existing shared HTTP handling before deciding where to set it.

Inside one `transactionSync`: recheck account validity; read library/revision; compare expected revision; normalize/validate proposal; load IDs from `teacher_sets WHERE owner = ?` into a Set; validate every placement against that set; compare canonical snapshots; upsert changed metadata. Do not build a large SQL `IN` expression. No await or provider call inside this transaction.

Actual private-set deletion removes its placement and advances library revision in the same transaction that deletes its private record and audio queue row. This includes root sets, so an overlapping browser receives a stale-revision conflict. A nonexistent-set 404 changes no revision. Preserve existing published links and deletion/audio scheduling behavior. Return `{deleted:true, library:{revision,library}}` as an additive response so the new client can adopt authoritative metadata and old clients can ignore it.

## Task 1: Establish the implementation checkout and baseline

**Consumes:** This runbook, the original specification, repository instructions. **Produces:** An isolated checkout at a recorded current canonical SHA and confirmed baseline.

- [ ] Read applicable repository instructions; inspect the existing checkout's status without changing it. Fetch `origin`, verify `feature/vocabulary-engine`, and compare its current SHA with this runbook. Reconcile newer source before using line anchors.
- [ ] Use the git-worktrees skill to create an isolated implementation branch/worktree. Copy neither credentials nor machine-local runtime state into the repository. Save these plans under `docs/superpowers/` in the implementation branch.
- [ ] Run `node scripts/build.cjs --check` and `node --test`. Stop and investigate baseline failures before assigning them to the feature. Record actual output and SHA.
- [ ] Read current `src/page.html`/styles and existing UI tests. Use the established visual system; run Impeccable context at implementation startup and follow its existing-surface guidance. Do not redesign the app or add unrelated product documents as a prerequisite.
- [ ] Record the exact existing Playwright module/browser locations if available. Do not install a new testing dependency without first checking existing tooling.

**Gate:** Baseline and source version understood. No feature commit yet.

## Task 2: Implement and validate the shared model

**Create:** `src/library.js`, `src/library-ui.js` initially containing the envelope/identity helpers only, `tests/library.test.cjs`, `tests/library-state.test.cjs`.
**Modify:** `src/app.js` (`blank`, `clean`), `src/state.js` (`loadState`), module order in `scripts/build.cjs`.
**Produces:** The pure model, `emptyLibraryState`, `cleanLibraryState`, and recoverable state loading.

- [ ] Write failing model tests before implementation. Use deterministic fixture IDs, not random draws. Include representative assertions:

```js
assert.deepEqual(Library.empty(), {v:1,folders:[],placements:{}});
assert.equal(Library.apply(tree,{type:'moveSets',setIds:['lesson-a'],folderId:unit4})
  .placements['lesson-a'], unit4);
assert.equal(Object.hasOwn(Library.apply(placed,{type:'moveSets',setIds:['lesson-a'],folderId:null})
  .placements,'lesson-a'), false);
assert.throws(()=>Library.apply(tree,{type:'moveFolder',id:classFolder,parentId:unit4}));
```

- [ ] Cover `valid_examples`, `name_normalization_and_sibling_duplicates`, `slash_is_one_label`, `depth_eight_accepts_nine_rejects`, `subtree_move_checks_deepest_descendant`, `missing_parent_and_cycles`, `nonempty_delete_rejects`, `constructor_key_is_safe`, `canonical_equality_ignores_insertion_order`, and `operations_do_not_mutate_inputs`.
- [ ] Cover exact limits and just-beyond inputs: names, folder count, placement count, unknown fields, invalid UTF-16, null placement destinations in serialized snapshots, invalid operation shapes. Snapshot root placements must be omitted, not stored as null values.
- [ ] Implement the model; insert it before `state` in the build module list. Put the browser envelope and identity helpers in `library-ui.js` from this task onward, with that module included after the pure model and before application startup. These helpers are function declarations, evaluated before `blank()`/`loadState()` runs. Do not make them depend on runtime variables initialized later.
- [ ] Extend `blank`/`clean` for an absent optional field. Missing means empty; present-but-invalid throws a distinguishable library-state validation error. `loadState` handles that error by preserving the raw original under `KEY + '.library.recovery.' + Date.now()` before resetting just the library field. Validate/reload all other state normally. If the recovery copy fails, disable writes to the original key and show recovery/export instructions. Do not turn a damaged folder tree into an empty lesson library.
- [ ] Add `legacy_state_preserves_learning`, `valid_envelope_round_trip`, `damaged_cache_preserves_raw_text`, and `quarantine_quota_failure_blocks_overwrite` using the existing VM-state test style. Imported-backup validation will use strict mode, never the cache-repair path.
- [ ] Run `node --test tests/library.test.cjs tests/library-state.test.cjs`; observe the initial failures and then the pass. Run the build and its check. Commit as `feat: add validated teacher library model`.

**Gate:** Model boundary tests pass; existing lesson state remains byte-equivalent in the asserted content/learning fields.

## Task 3: Implement account-isolated library persistence

**Modify:** `worker/accounts.mjs`, `worker/service.mjs`, `worker/service.test.mjs`.
**Consumes:** `Library.validate/equal`, current authenticated identity and SQLite fixture. **Produces:** GET/PUT endpoints and atomic revision checks.

- [ ] Extend the existing `VocabularyService` SQLite fixture rather than copying its authentication infrastructure. Add failing tests named `library_legacy_account_starts_at_zero`, `library_round_trip_is_private`, `library_stale_put_is_atomic`, `library_identical_current_put_is_noop`, and `library_student_and_revoked_account_rejected`.
- [ ] Add `library_foreign_or_deleted_pack_rejected`, `library_invalid_tree_never_writes`, `library_payload_boundary`, and `library_errors_do_not_reveal_other_teacher`. Include two synthetic teacher identities and identical set/folder labels under each.
- [ ] Implement table initialization and the API contracts above. Add `library` to the existing authenticated teacher route, matching only the root library path; a folder ID is not a standalone public endpoint. Import the existing shared model directly.
- [ ] Make a changed revision advance exactly once; an invalid proposal rolls back entirely. Do not reuse pack versions or teacher credential/key revision as the library revision.
- [ ] Assert recorded provider-call counters remain zero. Read `packs`, private content rows, media references, recordings, and audio queues before/after metadata PUT and assert no relevant change. Snapshot the selected columns/values, not merely row counts.
- [ ] Run `node --test worker/service.test.mjs tests/library.test.cjs`. Commit as `feat: persist private teacher folder organization`.

**Gate:** API is compatible with the old teacher UI and cannot expose or alter another account's library.

## Task 4: Make set deletion and metadata changes atomic together

**Modify:** Existing DELETE atomic block in `worker/service.mjs`; helper in `worker/accounts.mjs`; service tests.
**Consumes:** Task 3 API/table. **Produces:** Additive deletion response and placement cleanup.

- [ ] Write `delete_set_cleans_placement_in_same_transaction`, `delete_root_set_advances_revision`, `delete_missing_set_leaves_revision`, and `stale_move_after_delete_cannot_resurrect_placement`.
- [ ] Inject a database write failure at library upsert in the local SQLite fixture; assert the private set and queue row remain when the deletion transaction rolls back. Do not weaken real validation to make this test possible.
- [ ] Call the cleanup helper from the existing transaction, not from a second post-deletion request. Keep the current public-pack retention and post-deletion audio-scheduling call.
- [ ] Run `node --test worker/service.test.mjs`; inspect old deletion assertions so the additive response does not break their intent. Commit as `fix: keep folder membership consistent with set deletion`.

**Gate:** A set cannot be deleted while leaving a dangling server placement, or lose its private row because placement cleanup failed.

## Task 5: Implement browser synchronization and recovery states

**Create:** `tests/library-sync.test.cjs`.
**Modify:** `src/library-ui.js` from Task 2, `src/teacher.js` lifecycle hooks and `scripts/build.cjs` module list as needed. Extend the existing envelope helpers without changing their behavior.
**Consumes:** Task 3 GET/PUT and Task 4 deletion response. **Produces:** The synchronization functions in the browser contract.

- [ ] Use an existing-style VM harness with a fake `service`, storage, account state, and deferred promises. Add tests `queue_captures_account_at_enqueue`, `late_get_cannot_replace_new_account`, `late_put_cannot_write_new_storage_key`, `same_teacher_relogin_invalidates_epoch`, and `operation_chain_recovers_after_error`.
- [ ] Bind `initLibraryUI()` once during startup, with explicit student/shared-review exclusion. In this task it installs only account/lifecycle and refresh hooks; Task 6 adds DOM handlers in the same commit as their markup, so this intermediate build never binds missing controls. `resetTeacherWorkspace()` calls `resetLibraryRuntime()` before changing account state. Load metadata after initial `restoreTeacherSets`; if content recovery fails, metadata can still load for cached sets, but do not report uncached lessons as locally ready.
- [ ] Refresh through GET on library entry and window focus only when the page is visible, signed in, and not showing a pending organization proposal. Coalesce an already queued refresh instead of flooding GETs. No timer-based polling or folder background queue.
- [ ] `saveTeacherLibrary` computes a candidate against the latest confirmed snapshot only when its queued operation starts, sends expected revision, and adopts the normalized server response after identity checks. For a signed-in teacher, require `authority:'server'` and a known revision for ordinary folder mutations and new-set placement. While authority is restored/local/unconfirmed, disable these controls with review/reconnect guidance and retain pending placement intents. Only Task 8's explicitly confirmed replacement may send restored organization. Standalone offline authority remains locally editable. Disable overlapping organization controls while busy, without blocking audio/content progress.
- [ ] On 409, GET current metadata and retain the original operation/selection as a visible proposal. An explicit Retry revalidates against the fresh tree and checks destinations/set existence; a deleted target asks for another destination. Do not automatically replay. On 401 preserve cached content and ask for sign-in through existing UI. On API 404 retain the cache and explain that folders require the updated service.
- [ ] On an uncertain network result, GET current metadata: equality with the submitted snapshot means the requested state is present; adopt its actual revision. Otherwise show conflict/retry. If reconciliation GET also fails, show “Could not confirm the folder change. Reconnect and check before retrying.” Retain the proposal. No blind PUT retry.
- [ ] If server success is confirmed but local storage fails, keep the confirmed result in memory and report that browser caching failed; reload will obtain the server state. Do not reverse a successful server mutation. For standalone offline state, a failed local save restores the previous in-memory snapshot and reports failure.
- [ ] Add tests for all branches above, including `lost_response_acknowledges_matching_state`, `lost_response_different_state_requires_review`, `server_success_cache_failure_stays_confirmed`, `restored_authority_blocks_normal_put`, and `offline_local_save_rolls_back`.
- [ ] Keep deletion ordering explicit: first await the existing per-set content-save promise outside the library queue, then enqueue DELETE. Never await a content-save task from inside a library operation that the same task needs to complete. Apply the deletion response after session checks; for legacy 404 response, refresh metadata. If metadata refresh fails after deletion, the local UI removes only that deleted set's placement and marks metadata unconfirmed until GET.
- [ ] Run `node --test tests/library-sync.test.cjs tests/teacher-ui.test.cjs worker/service.test.mjs`. Commit as `feat: synchronize teacher folders without overwriting changes`.

**Gate:** Server confirmation, cache status, retry intent, and lesson content status are distinct and account-safe.

## Task 6: Build the folder browser and accessible actions

**Modify:** `src/page.html`, `src/styles.css`, `src/library-ui.js`, `src/app.js` render/select hooks, `src/teacher.js` workspace-back integration.
**Create:** `tests/library-ui.test.cjs`.
**Consumes:** Task 5 synchronization and pure model operations. **Produces:** Working browse/create/rename/move/delete UI and guarded selection.

- [ ] Add a teacher library region with stable IDs: `library-browser`, `library-navigation`, `library-breadcrumbs`, `library-search`, `library-items`, `library-status`, `library-new-folder`, `library-move-selected`. Use the existing dialogs' form/heading patterns for `library-folder-dialog` and `library-move-dialog`. Treat these names as DOM contracts in tests.
- [ ] Desktop uses a narrow navigation column and wider direct-contents pane. At the existing 720 px breakpoint, show direct folder navigation and breadcrumbs above contents. Test at 390 px and 1280 px plus 200% zoom; retain full-width touch buttons and wrapping paths.
- [ ] Add virtual All sets and Unfiled choices. Render actual root folders/sets under My sets. Folder rows open folders; set rows open the existing set workspace via `selectLibrarySet`. Bulk checkboxes affect only organization selection, never the existing word-selection checkboxes.
- [ ] Keep the existing `list-select` control as a compatible alternate selector, with its existing ID/value semantics. Its options may show paths for duplicate names. Route its change through the same guarded selection function as set rows. For teacher folders, `renderSetup` must not automatically choose `state.lists[0]` when a deliberate empty-folder state has cleared selection. Preserve existing student/offline defaults where applicable.
- [ ] Extract the existing workspace-exit checks into one `leaveTeacherSetWorkspace()` async function in `src/teacher.js`: `canLeaveSpellingAudio`, pending `flushWorkspaceWords`, `canLeaveVocabularyEditor`, then existing editor-close/timer cleanup. Return false on blocked exit. Both `workspace-back` and `selectLibrarySet` call it; a failed guard restores the old selector value. This is reuse of current protections, not a second save/discard system.
- [ ] Render visible rows by normalized name with `Intl.Collator('en',{numeric:true,sensitivity:'base'})` and exact ID tie-breaking. Search normalized lowercased folder/set names, show full ancestor labels, and never split labels on slash. Breadcrumbs are separate button/text elements; path display is not an ID.
- [ ] Search results do not change creation destination. Opening a result navigates to its real parent, then selects the set if requested. Clearing search returns to the previous folder. Folder navigation and search clear bulk selection. A selected set outside the current folder remains explicitly identified as the open set, not silently replaced.
- [ ] Implement New folder/Rename with validation errors beside the name field; Move to with root, valid folders and New folder; and empty-only Delete with explicit confirmation. Creating a destination inside a move dialog completes that folder save first; canceling the subsequent move leaves the newly created empty folder intact. Explain this through ordinary success feedback rather than attempting a multi-request rollback.
- [ ] Before each modal save, revalidate against the latest confirmed snapshot. On success restore focus to the renamed/moved row if visible, otherwise its parent/list heading. On cancellation return to the trigger. Use native dialogs and normal lists/buttons; avoid a custom keyboard tree widget.
- [ ] Add named tests `empty_folder_does_not_select_first_set`, `bulk_selection_is_not_word_selection`, `same_named_lessons_show_paths`, `slash_label_breadcrumb_is_single_segment`, `search_preserves_destination`, `blocked_workspace_exit_preserves_selection`, `move_dialog_excludes_descendants`, and `student_controls_never_activate`.
- [ ] Run `node --test tests/library-ui.test.cjs tests/workflow-layout.test.cjs tests/workspace-editor.test.cjs tests/teacher-ui.test.cjs`; rebuild before browser inspection. Commit as `feat: browse and manage teacher folders`.

**Gate:** All organization actions work with keyboard and touch, and selecting/browsing cannot discard edits or change the wrong lesson.

## Task 7: Integrate all creation and import entry points

**Modify:** `src/app.js`, `src/coach.js`, `src/media.js`, `src/set-transfer.js`, `src/library-ui.js`.
**Tests:** `tests/library-creation.test.cjs`, existing image/import/transfer tests.
**Consumes:** `finishCreatedSet`, `placeCreatedSets`, canonical identity, confirmed server library. **Produces:** Reliable placement with no duplicate private saves added by the folder feature.

Capture a destination when a creation/import dialog opens, and show it in that dialog. Use current real folder; All sets/Unfiled defaults to root. Do not consult whichever folder happens to be open after an awaited save. A changed/deleted destination stays a retry issue, never an implicit redirect.

| Entry path | Exact hook | Placement rule |
| --- | --- | --- |
| Manual new set | `openListEditor`/create form and `addList` | Preserve `addList`'s synchronous returned list and local save; move its background autosave into the explicit caller's `finishCreatedSet(list,folderId)`. That helper records intent before starting the private save |
| Edit an existing set | Existing create-form edit branch | Normal content save only; keep placement |
| Split oversized list | Split handler's `addList` loop | Capture one destination; record all intents; await/save each created list once; move successfully saved IDs together, retain failed ones individually. Do not call a second per-list placement helper |
| Sample or JSON pack preview | `previewPack`, then `pack-accept` | Capture destination in preview context; pass `{folderId}` as the fresh-only third argument to `importPack`; record intent inside its fresh branch before `saveVocabulary` begins. After success, place only if this was a new set with no prior server placement |
| Portable ZIP/CSV/TSV terms | `openTermImport`, `savePortableSetImport` | Put `folderId` on the existing import draft; fresh set only, after existing autosave/audio-import handling |
| Legacy import fallback | `saveLegacyTermImport` in `src/media.js` | Same intent for fresh set; updates preserve destination |
| Old list-only backup import | `json-file` handler calling `addList` | Explicit root destination; report partial save/placement failures without recreating successful lists |
| Full backup | `restoreFullBackup` | Restore the supplied tree locally, Task 8; no automatic placement upload |
| Teacher sign-in/recovery | `restoreTeacherSets`, explicit reload | No new-set destination intent; load authoritative library separately |
| Student public-link import | `shared-review.js` calls to `importPack` | No organization save or folder disclosure |
| Word-list extraction | `word-list-upload.js`/pure `word-list-import.js` | Changes words in the current create dialog; destination already captured there |

- [ ] Re-run `rg` for callers of `addList`, `importPack`, `autosaveTeacherSet`, and every direct `state.lists.push`. Confirm this table still covers the current source. After moving autosave out of `addList`, update every intentional caller to call `finishCreatedSet` or the split flow described above; no call site may accidentally become browser-only. Do not modify extraction validation merely because its filename contains “import.”
- [ ] Record `pendingPlacements` only for intentional new-set operations. Generic `saveVocabulary`, ordinary autosave, generation jobs, account recovery, and content edits must not generate placement intent. No hidden move on a later unrelated content save.
- [ ] `finishCreatedSet` awaits the existing content save and then `placeCreatedSets`. If a flow already awaited autosave (portable imports), call placement directly after that success rather than resaving content. Do not insert awaited folder PUTs inside the existing `teacherSaves` task; that creates queue/deletion coupling.
- [ ] In `importPack`'s fresh branch, persist the optional creation intent after allocating/pushing the local list and before `saveVocabulary` can start autosave. Update its catch handling for these intentional imports: remove the fresh list/intent only when local persistence never committed; if `vocabKey`/local content committed, keep the list and intent, and if server save may have succeeded use the submitted-pack comparison above. The current catch removes a fresh list even when a later remote save fails; do not carry that behavior into retryable folder imports. Preserve the existing failed-update learning-field rollback for updates to an existing list; keep this change scoped to the fresh intentional-import path.
- [ ] For an already placed canonical pack imported again, keep its current location and explain that imports updated the existing set. Offer the ordinary Move action separately. For a genuinely new portable import with new canonical ID, use the captured destination.
- [ ] Persist retry intent before starting content save. Clear it only after confirmed folder placement or explicit cancellation. If saving intent to browser storage fails, show that recovery cannot be persisted and do not start a new background creation operation. Once content is saved, placement failure shows “Set saved; folder placement needs retry.” Retry reuses the existing list, never calls `addList`/`importPack` again. For a deleted destination, open the move dialog for that saved set.
- [ ] For local standalone operation, content and placement use normal local persistence, with rollback of placement on failed storage. Signed-in but disconnected operation permits existing local content work while disabling new folder mutations; pending placement remains visible until explicit retry online.
- [ ] Add tests `create_intent_survives_reload`, `private_save_failure_does_not_place`, `placement_failure_keeps_one_saved_set`, `retry_only_sends_library_put`, `split_partial_failure_has_no_duplicates`, `import_existing_pack_preserves_location`, `import_fresh_media_preserves_audio`, `fresh_import_intent_precedes_autosave`, `fresh_import_postcommit_failure_keeps_list`, `same_id_older_server_pack_is_not_save_confirmation`, `recovery_is_not_creation`, and `active_audio_and_content_save_survive_move`.
- [ ] Run `node --test tests/library-creation.test.cjs tests/image-imports.test.cjs tests/set-transfer.test.cjs tests/word-list-import.test.cjs tests/teacher-ui.test.cjs`. Commit as `feat: save created and imported sets in their chosen folder`.

**Gate:** Every intentional creation/import path has an explicit, tested destination and a truthful staged result.

## Task 8: Make full backups preserve organization safely

**Modify:** `src/coach.js`, `src/set-transfer.js`, `src/library-ui.js`, Tools markup in `src/page.html`.
**Create:** `tests/library-backup.test.cjs`.
**Consumes:** Canonical identity, strict model/envelope validation, current server revision. **Produces:** Local restore plus explicit reviewed server-organization replacement.

- [ ] Before export, validate that every snapshot placement maps to one included canonical set in the backup. If server metadata references sets that failed to recover into this browser, block the full-backup export with their names/IDs and recovery guidance; never emit an apparently complete backup that drops folder members. Keep individual set exports enabled and direct the teacher to export affected local/unsaved sets before using content-replacing Recover saved sets. Preserve browser data and offer a raw state JSON recovery download through the existing `download` helper for learning/settings evidence if full backup cannot proceed; label it as diagnostic recovery data, not a restorable full backup. Existing content-conflicted copies remain included as local content, with their conflict state preserved.
- [ ] Keep folders under `backup.state.library` for both JSON and media ZIP full backups. Keep media-manifest schema unchanged. Strip synchronization authority: exported envelope uses `authority:'restored'` and `revision:null`. Preserve valid retry intentions as recovery data, never as automatic uploads. Individual portable set exports omit this field entirely.
- [ ] Strictly validate the full tree, envelope, canonical placement/list association and all existing backup content/media before the existing replace-browser-state confirmation. Omitted library means the legacy empty tree; a malformed present tree is an error. Map by canonical pack IDs, not local array indices, names, or snapshot revision. Duplicate canonical associations are ambiguous and block restore with a clear explanation.
- [ ] Reuse existing media/vocabulary staging and rollback: a failure in validation, storage, or account identity checks leaves old browser content/library intact. Add library runtime invalidation on committed restore so earlier requests cannot overwrite the restored state.
- [ ] Keep a restored tree in restored authority through subsequent focus/entry GETs. Fetch destination server organization into a separate preview; do not replace the restored tree or adopt it as server-confirmed. Show “Organization restored on this device. Review before saving it to this account.” Provide Use server organization as an explicit alternative, preserving a recovery export before discard.
- [ ] Add the Tools action “Save restored organization to this account,” backed by `saveRestoredLibrary(preview)`. GET the current destination library and owned private sets. Show current-versus-restored folder/set-placement changes, check exact canonical set IDs, and block on missing owned sets or unresolved local content conflicts. Do not create/import missing sets through this button.
- [ ] Require an explicit confirmation describing replacement of private organization only. Before PUT, durably save `{revision,library}` for the current destination under `KEY + '.library.restore-recovery.' + Date.now()` and offer its JSON download. Recheck identity before and after this write. A recovery-copy storage failure blocks the replacement; merely starting a browser download is not proof of a saved recovery copy. Show the recovery key/location and allow retry/export without overwriting server organization. Use current destination revision, never the backup's old revision. A 409 requires a new preview and confirmation, not the generic one-click operation retry.
- [ ] On accepted PUT, adopt server authority/revision and clear the preview. If local caching fails after that success, preserve the confirmed server result and report the caching issue, consistent with Task 5.
- [ ] Test `json_and_zip_restore_tree`, `legacy_backup_is_unfiled`, `different_local_ids_same_pack_resolve`, `legacy_sample_alias_resolves`, `incomplete_export_blocked_but_individual_and_raw_recovery_remain`, `duplicate_canonical_ids_rejected`, `invalid_backup_does_not_quarantine_or_replace`, `restore_account_switch_rolls_back`, `restored_tree_survives_focus_get`, `cross_account_save_does_not_import_sets`, and `preview_conflict_requires_new_confirmation`.
- [ ] Run `node --test tests/library-backup.test.cjs tests/set-transfer.test.cjs tests/vocabulary.test.cjs tests/library-sync.test.cjs`. Commit as `feat: preserve and review restored folder organization`.

**Gate:** Full backups preserve the tree; a restore cannot silently overwrite a different account's organization or claim incomplete coverage.

## Task 9: Exercise the whole workflow in browsers

**Create:** `scripts/check-library-folders.mjs`, following the existing local browser-check scripts' installed-Playwright discovery convention.
**Modify:** Existing harness fixtures only where new globals/DOM nodes require them; do not weaken old assertions.
**Produces:** Repeatable synthetic browser checks and screenshots, not student data.

- [ ] Use a local built app, in-memory service fixtures, and stub providers; never use real teacher credentials or paid generation for these checks. Stub media with small synthetic/checked-in samples. Reuse existing local browser-server patterns and give the check script a documented command.
- [ ] Construct both supplied example trees and place synthetic Lesson 1/Lesson 2 sets. Exercise create, rename, move subtree, bulk move, empty-only delete, global search, duplicate names, root/unfiled views, and creation/import destinations.
- [ ] Use two browser contexts signed into one synthetic teacher for 409/lost-response behavior, and a second synthetic teacher for isolation. Delay one request across sign-out/sign-in and verify no data appears in the new account.
- [ ] Publish one synthetic lesson through existing fixture machinery; record its URL and returned public payload. Move it while prepared-audio status changes, reload the public link, and assert the URL/content/media references and progress still work. Confirm no new provider call arises from organization actions.
- [ ] Export and restore a full backup with media, including a changed local-ID fixture; exercise the server replacement preview and cancel path. Switch offline/online to verify cached browsing and explicit retry without a hidden queue.
- [ ] Inspect 390 px/1280 px, light/dark themes, 200% zoom, keyboard tab sequence, dialog Escape, focus restoration, long names and deep breadcrumbs. Check that there is no horizontal overflow, hidden focused content, hover-only action, or color-only status. Screenshots belong in test output/work space, not committed user data.
- [ ] After UI code is complete, run the installed Impeccable detector once on the changed UI sources. Verify findings against rendered behavior; resolve genuine problems without redesigning unrelated areas.
- [ ] Run `node scripts/build.cjs`, `node scripts/build.cjs --check`, `node --test`, then `node scripts/check-library-folders.mjs`. Failures block release. Run `?selftest` on teacher/offline builds as the repository describes; it does not replace full browser checks.
- [ ] Obtain an independent review of the completed implementation and verify material findings against tests/source. Keep any uncovered hardware/browser condition explicit. Commit as `test: verify folder organization and existing lesson workflows`.

**Gate:** The actual integrated feature works, not merely its pure model or source-text assertions.

## Task 10: Document, release, and preserve rollback

**Modify:** `README.md`, generated `index.html`, `practice/index.html`, `WordLab v0.2.0.html`, and `release.json` through the build.
**Consumes:** Passing Task 9 checks and authorized implementation/release scope. **Produces:** A verifiably matching live release or a specific deployment blocker.

- [ ] Document folder creation/moves, root/unfiled views, synchronization/conflict states, empty-only deletion, and backup restore behavior. State that student links remain per set and organization is private.
- [ ] Review the final diff: no credential/config drift, no dependency additions, no pack/media schema change, no Durable Object namespace/class/tag change, no student hierarchy exposure, no accidental generated-file omissions. Confirm all exact API/function names still match this runbook or record justified deviations.
- [ ] Preserve the pre-release commit/build manifest, current teacher full backup, and private-library JSON before organizing real sets. Before a production backend change, identify and verify the environment's supported Durable Object recovery procedure; record a usable recovery point and access method locally. Do not invent a SQL export command or expose private account content in the repository. A required recovery method that cannot be verified is a deployment blocker, not a reason to reset the namespace.
- [ ] Stage compatible backend first with the current matching old assets, then publish the tested new assets/backend from the same clean final tree. Because one Worker serves assets and API, prepare both release artifacts deliberately; do not deploy an arbitrary old checkout just to simulate ordering. Both stages retain identical namespace, bindings, secrets, and migration identity. Verify backend GET/PUT against synthetic data before real organization work.
- [ ] Follow repository release instructions: push the tested canonical tree; run `node scripts/build.cjs --stage`; deploy with the existing Wrangler installation and `worker/wrangler.wordlab.jsonc`; run `node scripts/verify-live.cjs`. A push alone does not finish delivery.
- [ ] Inspect live library navigation with a safe synthetic/temporary set under the authorized teacher account; verify a pre-existing published link before and after a private move. Remove only explicitly created test data. Leave actual lesson organization to the teacher unless separately requested.
- [ ] Roll back UI assets if needed while retaining compatible new backend deletion cleanup and the library table. Never redeploy the unmodified old backend over stored library data: it would miss placement cleanup on set deletion. Do not drop metadata or change Durable Object migration identity. Old loaded tabs may strip cached optional fields; server metadata and backups remain authoritative. Preserve pending local intents through a backup before intentionally reverting a tab.
- [ ] Report exact release/build verification, live URL, tested workflows and material gaps. Do not force-reload a tab with unsaved work.

**Gate:** Generated/live assets match the tested release; folders and established student workflows have been checked; rollback preserves stored organization.

## Execution sequence and stop conditions

Implement in the order shown. The shared model precedes server/browser work; deletion integrity precedes the teacher UI; creation/import integration precedes backup and whole-browser verification. Use one focused commit per task after its checks. Keep execution in the current session unless Michael requests another method; no parallel agent assumption is needed.

Stop the affected task and resolve the source issue if a new branch changes pack identity, content-save sequencing, or import contracts. Stop release on failing regression checks, unknown database recovery, account-isolation defects, unsupported live folder API, or a mismatch between tested and staged assets. Keep useful planning/local verification work moving while resolving such a blocker; do not present it as a completed release.

Do not add student folder links, shared folders, multiple placements per set, drag-and-drop, manual sort order, automated curriculum classification, recursive set deletion, cross-account content migration, or a background offline synchronization queue. Each would require another design decision and is unnecessary for the approved teacher-library feature.

## Acceptance checklist

- [ ] Both example hierarchies are possible without special class/student/subject entity types.
- [ ] Existing sets stay intact and start unfiled; bulk move organizes them without reimporting.
- [ ] New manual/imported/split sets use the shown destination; updating a set preserves its location.
- [ ] Folder rename/move never changes a lesson version, public URL, approval, media file, learning record or provider usage.
- [ ] Root, empty folders, duplicate lesson names, slash labels and deep paths are usable on phone and desktop.
- [ ] Two-browser edits show conflicts; failed/uncertain writes do not lose selection or duplicate sets.
- [ ] Signing out or switching accounts invalidates pending work and hides private organization from students.
- [ ] A full backup round-trip preserves the tree and media; restoring does not silently upload organization to another account.
- [ ] All targeted tests, existing tests, generated-file checks, synthetic browser flows and required live release checks pass.

## Planning verification and remaining limits

This runbook was checked against the original design and current source entry points. The canonical branch remained at the inspected baseline. The existing Graphify graph was reused for caller discovery and direct source checked for consequential behavior; the graph is partial and not a runtime test. No feature code, tests of the future implementation, database mutation, GitHub write, or deployment occurred while writing this document.

The attempted DeepSeek review failed response-schema validation: its response omitted required review fields, so it supplied no usable review result. No paid retry was made. The prescribed independent agent fallback reviewed the complete runbook and relevant creation, autosave, import, restore, build and deletion source. Source-confirmed findings were incorporated: fresh-import intent timing and postcommit retention, restored-authority mutation guards, exact content comparison after uncertain saves, and an export escape route when a full backup is incomplete. The primary reviewer also clarified staged initialization and durable recovery-copy requirements. This review checked the plan, not executed feature code or live behavior.

The physical phone/browser experience and environment-specific production database recovery procedure remain implementation-time verification. Named tests and proposed function/DOM interfaces above do not exist yet unless explicitly identified as existing source.
