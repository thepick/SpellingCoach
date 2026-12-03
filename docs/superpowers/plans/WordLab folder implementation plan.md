# WordLab teacher library folders implementation plan

> For implementation: use `superpowers:executing-plans` to work through the tasks and checks below. This document proposes the implementation; no application changes or deployment are authorized by its creation.

**Goal:** Organize existing and newly created sets into private, nested teacher folders without changing student links, content, recordings, or learning records.

**Architecture:** Keep folder structure and set placement in a separate, versioned teacher-library record. Reuse the existing Cloudflare Durable Object, SQLite transactions, authenticated teacher identity, browser storage namespace, and generated-page build.

**Tech stack:** Existing browser JavaScript, HTML/CSS, Cloudflare Worker and Durable Object SQLite, Node built-in test runner. No new dependency or hosting service.

**Design status:** Teacher-only organization is Michael's confirmed scope. The behaviors and limits below are recommended implementation choices for review, not previously approved requirements. Design specification and task plan are combined here so they travel together.

**Source baseline:** `thepick/SpellingCoach`, `feature/vocabulary-engine`, commit `ffaf7f33a7d4aad92e62b6680478eeec4f0d5da6`, inspected December 3, 2026, Asia/Bangkok. `master` is the legacy app. Re-fetch and reconcile newer changes before implementation.

## Design specification

### Folder behavior

Support user-named folders at any level, up to eight folder levels. Do not hard-code classes, students, subjects, units, or lessons as distinct entity types. A lesson is an existing set, not another new object.

```text
My sets
├── IP5/9 English
│   └── Unit 4
│       ├── Lesson 1 [existing set]
│       └── Lesson 2 [existing set]
└── TJ
    └── English
        └── Unit 5
            ├── Lesson 1 [existing set]
            └── Lesson 2 [existing set]
```

Each set has one folder location. Sets can remain directly in My sets. All sets and Unfiled are virtual views: All sets searches/browses everything; Unfiled shows sets with no folder placement. Existing sets start unfiled, with names and IDs preserved. Do not infer folders from set names or silently rearrange existing material.

Provide create, rename, and move folder; move a set; and bulk move selected sets. Moving a folder carries its descendants without rewriting set content. Delete only empty folders in the first release. For a nonempty folder, explain that its sets and child folders must be moved first. Keep set deletion a separate, existing action. Never cascade-delete sets or media through folder actions.

Folder names are trimmed, NFC-normalized display labels, 1–80 Unicode code points. Reject control characters, invalid Unicode, and bidi control characters. Permit ordinary punctuation, including `/` in `IP5/9`; labels are not filesystem paths. Prevent duplicate sibling folder names after normalization and case folding; the same name in separate branches is valid. Duplicate set names remain valid, with paths distinguishing them. Render labels using text nodes.

### Teacher workflow

Extend the current set-selection area with a compact library browser. Keep the selected set's words, Prepare & share workspace, and existing actions attached to that same set ID.

- Desktop: folder navigation alongside a content pane containing direct subfolders and direct sets. Use familiar buttons, lists, and disclosures rather than a custom ARIA tree unless its full keyboard behavior is implemented.
- Phone: show one folder level at a time, a parent/back control, and wrapping breadcrumbs. No horizontal dependency or hover-only controls.
- Provide New folder, Create set, Import Set, search, and a clear current path. Keep secondary folder actions in an actions menu.
- Creation/import defaults to the current real folder. From All sets, default to My sets; search does not change the destination implicitly. Show the destination before saving. Split-list creation puts all resulting sets in that destination.
- Use checkboxes and a Move to… dialog for bulk organization. The dialog includes My sets, the available hierarchy, and New folder. Disable the source folder and its descendants when moving a folder. Retain the selection on failure; clear it on successful move or explicit navigation.
- Search set names and folder names throughout the library, displaying full paths as separate breadcrumb labels with a visual › separator. Never split a label on `/` or infer an ID from displayed text; `IP5/9` is one label. Selecting a result opens its actual location. Search does not alter folders or select a different set automatically.
- Default to deterministic natural name sorting within each level, with stable ID ties. Do not add manual ordering or drag-and-drop in this release.
- Keep folder browsing separate from selected-set state. Browsing an empty folder must not silently select an unrelated set. Opening another set obeys the current unsaved-edit guard.

Show distinct empty-library, empty-folder, no-search-results, loading, save-failed, authentication-expired, conflict, and offline states. Announce saves/errors with a status region. Return focus to the relevant row or parent after dialogs and deletions. Preserve visible focus, accessible names, theme styles, and keyboard access.

### Storage and API contract

Add `src/library.js`, a small pure module used in browser code and Worker validation. Follow the repository's existing browser/CommonJS module pattern. Expose:

- `Library.empty()` → `{v:1, folders:[], placements:{}}`.
- `Library.validate(value)` → normalized snapshot or validation error; do not silently discard invalid imported metadata.
- `Library.apply(snapshot, operation)` → validated new snapshot. Operations are `{type:'createFolder',id,parentId,name}`, `{type:'renameFolder',id,name}`, `{type:'moveFolder',id,parentId}`, `{type:'deleteFolder',id}`, and `{type:'moveSets',setIds,folderId}`. Nullable parent/destination IDs mean root; the UI supplies generated IDs. Unknown fields/types fail validation.
- `Library.path(snapshot, folderId)` → ancestor folder records, root first; use visited-ID protection even when rendering cached data.

Snapshot shape:

```json
{
  "v": 1,
  "folders": [{"id":"f_example","parentId":null,"name":"IP5/9 English"}],
  "placements": {"existing-pack-id":"f_example"}
}
```

Omission from placements means root/unfiled; no separate mutable root-folder record. Placements use the exact identity rule from `outputPack()`: `Dictation.canonicalPackId(list.packId) || list.id`, never the set name. Put this rule in one browser helper, `librarySetId(list)`, and use it in every creation/import/recovery path. In particular, the legacy sample alias `matter-mixed-troy` canonicalizes to `matter-mixed`. A recovered browser list can have a new local ID and still resolve to the same placement. Backup validation resolves placement keys against this helper for the restored lists; unknown keys fail rather than being reassigned by name or index. Server validation then checks those exact IDs in the authenticated owner's `teacher_sets`. Reject ambiguous restored associations instead of guessing. Folder IDs use `f_` plus the existing collision-resistant ID mechanism and short-ID syntax, not labels or path strings. IDs are unique within the owner's folder collection; folder IDs and set IDs occupy separate fields and need not be globally unique.

Add one SQLite table through the existing additive constructor initialization:

`teacher_libraries(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)`.

No new Durable Object class, namespace, binding, or migration tag. A missing record reads as revision zero with an empty library. Keep pack schema/version and `teacher_sets` storage unchanged.

- `GET /api/teacher/library` returns `{revision, library}` for the authenticated teacher.
- `PUT /api/teacher/library` accepts `{expectedRevision, library}` and returns the accepted `{revision, library}`. Derive owner from authentication; accept no caller-supplied owner.
- Validate bounded payload, schema version, own properties, unique IDs, parent existence, acyclicity, sibling names, maximum subtree depth, placement destinations, and ownership/existence of every referenced server set. Suggested initial limits: 500 folders, 10,000 placements, 1 MB request body. Reaching a limit gives a clear error and never truncates data.
- Within one synchronous transaction, recheck account validity, compare revision, validate against current owned sets, and write. Return 409 on stale revision. Identical snapshots at the current revision are no-ops. Unknown/deleted/foreign sets are rejected without revealing another account's data.
- The client serializes library saves. On 409, retain the proposed operation and selection, load the current library, and ask the teacher to retry against the refreshed destination. Never silently overwrite the other browser's work.
- For a lost response, read the current library before retrying: if it equals the submitted snapshot, acknowledge the save; otherwise show a conflict. Never retry an uncertain write blindly.
- Successful set deletion removes its placement and increments library revision in the same transaction as private-set deletion. Folder-only mutations never call `saveSet`, schedule audio, or publish.

This whole-snapshot metadata API is intentionally small. It provides atomic folder moves and bulk moves without a closure table, materialized paths, or a separate request for every lesson. If real library size exceeds these explicit bounds, revisit storage and paging before increasing limits.

### Browser synchronization and recovery

Add optional `state.library` with the snapshot, last server revision, and narrowly defined unsaved-placement recovery data. Extend `blank()` and `clean()` without changing state version 2; old state and old backups that omit this field receive an empty library. Invalid metadata in an imported backup fails before replacement. For invalid live cached metadata, preserve the original stored text under `KEY + '.library.recovery.' + Date.now()` before saving repaired state, show its recovery location, and reload organization from the server if signed in. If that recovery write fails, do not overwrite the original key. Keep navigation/filter state separate from persisted lesson content. Include the library in full backups and validate it before restore.

Use the existing per-teacher, per-service storage key. Do not persist a signed-in teacher library to shared signed-out or student storage. Capture token/root/state identity before every asynchronous operation and discard late responses after sign-out/account change, following existing teacher code.

On sign-in/recovery: await the existing set-recovery operation, then load library metadata. Serialize organization loads/saves through one library operation chain and disable mutations until the initial load completes. Fetch on library entry/window focus so another device's organization becomes visible, without replacing a pending proposal or recovery preview. Metadata loading must not force set-content recovery or discard unsaved vocabulary edits. Do not use `restoreTeacherSets()` solely to refresh folders because it imports/selects sets. Local-only sets cannot receive server placement until their private save has succeeded; check the returned canonical pack ID and the captured account/state identity before placement. Existing content-conflicted sets can keep their server placement; folder refresh must not overwrite their local content or mark them successfully content-synced.

For a new set, persist its ordinary private content first, then save its folder placement. If placement fails, keep the saved set visible in Unfiled, retain its intended destination for explicit retry, and report “Set saved; folder placement needs retry.” Do not report complete success or regenerate content. Apply this to manual creation, split lists, sample sets, imports, and restore flows; recovery of an existing server set preserves server placement.

Signed-in online organization is server-confirmed. When disconnected, allow browsing cached folders and normal existing local content work, but disable folder mutations with a clear explanation; do not introduce a background folder-sync queue. Standalone offline HTML may organize its own local library using the same model and backup format. It does not silently synchronize that local tree into an account.

Full backup restore keeps the existing explicit browser-replacement confirmation. Folder metadata is restored locally with its origin identified, not uploaded to another account automatically. Offer a separate “Save restored organization to this account” action after set recovery: preview the proposed replacement, preserve a downloadable current-library recovery copy, require every placement to resolve to a set owned by the destination account, and use the destination server's current revision. Never trust a backup's revision/owner. If sets are missing, block this action and list them; do not silently drop them. Existing remote-content conflict rules still apply. This is not a new automatic cross-account content migration feature.

Individual set exports omit private folder hierarchy. Importing a portable set places it in the explicitly selected destination. Keep the media archive manifest and student pack validators unchanged; the full backup carries the library under `state`.

### Global constraints and review focus

Preserve public URLs, published snapshots, recordings, image references, provider credentials, content approvals, active sessions, progress/history, shuffle/undo, and explicit publish/update behavior. Folder names and paths must be absent from student responses and public pack metadata. A name such as a student's name is private organization, not public assignment content.

Prioritize tests for two-browser conflicts, delayed replies after account switching, restored lists with different local IDs, malformed/cyclic backup trees, and simultaneous audio preparation/content saves during a folder move. No folder action may spend provider credits.

## Implementation tasks

### Task 1: Shared model and local persistence

**Create:** `src/library.js`, `tests/library.test.cjs`.
**Modify:** `src/app.js` (`blank`, `clean`), `src/state.js` as needed for recovery metadata, `scripts/build.cjs` module list.

- [ ] Add failing pure-model tests for both example hierarchies, moving a subtree, bulk set movement, root placement, empty-only deletion, duplicate sibling names, valid slash labels, prototype-like keys, missing parents, cycles, and subtree moves exceeding eight levels.
- [ ] Add state tests proving old version-2 states load unchanged with an empty library; valid metadata survives save/load; invalid metadata is reported and original stored text remains recoverable.
- [ ] Implement the interfaces above without duplicating validation between server and browser. Use maps or safe own-property dictionaries for externally supplied IDs.
- [ ] Run `node --test tests/library.test.cjs tests/build.test.cjs` and `node scripts/build.cjs --check` after rebuilding. Commit model and persistence together.

**Deliverable:** A validated folder model that cannot corrupt lesson state.

### Task 2: Private server library

**Modify:** `worker/accounts.mjs` table initialization and private-set deletion integration, `worker/service.mjs` routing, `worker/service.test.mjs` fixtures and regressions. The deletion currently lives in the service route; update that exact transaction rather than adding a second deletion path.

**Interfaces:** Implement `getLibrary(identity)` and `saveLibrary(identity, {expectedRevision,library})` on `TeacherAccounts`, using Task 1's validator and the contracts above.

- [ ] Write failing service tests for revision-zero legacy accounts, successful round-trip, 409 with no mutation, same-revision no-op, account revocation, malformed/oversized requests, and foreign set/folder IDs.
- [ ] Test atomic bulk moves, rollback on any invalid placement, deletion cleanup/revision increment, and concurrent deletion versus a stale move.
- [ ] Test that folder moves preserve pack versions, public payloads/URLs, recording bytes and queue entries. Use throwing provider stubs to prove no text/audio generation is invoked.
- [ ] Implement additive table setup, bounded authenticated routes, and transaction behavior. Keep existing `saveSet()` inputs and record rebuilding untouched.
- [ ] Run `node --test worker/service.test.mjs tests/library.test.cjs`. Commit backend and its tests.

**Deliverable:** Account-isolated organization with conflict detection independent of content/audio.

### Task 3: Teacher navigation and synchronization

**Create:** `src/library-ui.js`, `tests/library-ui.test.cjs` using the existing VM harness conventions.
**Modify:** `src/page.html`, `src/styles.css`, `src/app.js` set selector/create/delete handlers, `src/teacher.js` sign-in/reset/recovery hooks, `src/word-list-import.js` and `src/set-transfer.js` import completion paths, `scripts/build.cjs`, relevant `tests/teacher-ui.test.cjs` and `tests/workflow-layout.test.cjs` fixtures.

**Interfaces:** `renderLibrary()` renders from current state; `loadTeacherLibrary()` refreshes metadata without importing content; `saveTeacherLibrary(operation)` serializes server saves and checks identity; `placeCreatedSets(lists, folderId)` runs only after their private saves succeed. Reuse `Library.apply()` rather than duplicating move rules in click handlers.

- [ ] Trace every caller of `addList`, `importPack`, `autosaveTeacherSet`, `restoreTeacherSets`, the create/split form, and private-set deletion before editing. Separate explicit creation/import from automatic recovery so recovery never relocates existing sets.
- [ ] Add failing interaction tests for the example paths, empty folders, global search with paths, creating/importing/splitting into a folder, bulk move, folder reparenting, keyboard dialogs, and duplicate set names.
- [ ] Add races: account switch during load/save, stale revision, lost PUT response, local storage failure after server success, missing destination, and content save completing during library save. Preserve edits and expose a recoverable error.
- [ ] Implement the library using incumbent typography, spacing, light/dark themes, dialogs, and status patterns. Keep library controls hidden on student pages. Keep the existing set selection machinery for practice/workspace integration.
- [ ] Test new-set placement failure leaves exactly one saved set in Unfiled with a retry, and test cached browsing with disabled signed-in offline mutations. Test standalone offline local organization independently.
- [ ] Run `node --test tests/library-ui.test.cjs tests/teacher-ui.test.cjs tests/workflow-layout.test.cjs tests/workspace-editor.test.cjs`. Rebuild and inspect desktop and phone layouts, keyboard focus, long names, and both themes. Run Impeccable's detector once on changed UI sources after the UI is complete.
- [ ] Commit the integrated teacher workflow.

**Deliverable:** Teachers can organize old and new sets without leaving the app or changing lesson behavior.

### Task 4: Backup, restore, and recovery

**Modify:** `src/coach.js` (`exportFullBackup`, `restoreFullBackup`), `src/set-transfer.js`, existing backup/media test fixtures, `tests/library-ui.test.cjs`, `worker/service.test.mjs` where the restored-organization save is exercised.

- [ ] Add failing round-trip tests for JSON and media ZIP full backups, including nested folders, root sets, learning records, recordings/images, and restored local IDs that differ from pack IDs.
- [ ] Verify legacy backups load unfiled; malformed/cyclic/deep trees fail before replacing browser state; cancellation and storage failure roll back; individual exports and public responses omit hierarchy.
- [ ] Implement optional library state in full backup without altering vocabulary pack or media-manifest schemas. On restore, reset server synchronization assumptions and require the explicit reviewed save described above.
- [ ] Test same-account and different-account restore, unresolved placement IDs, a destination library changed during preview, and refusal to overwrite content-conflicted sets. No silent account-wide upload or placement loss.
- [ ] Run `node --test tests/set-transfer.test.cjs tests/vocabulary.test.cjs tests/library.test.cjs tests/library-ui.test.cjs worker/service.test.mjs`. Commit backup behavior and documentation together.

**Deliverable:** Organization survives a browser/device move without crossing account boundaries accidentally.

### Task 5: Release verification and controlled rollout

**Modify:** `README.md`; generated `index.html`, `practice/index.html`, `WordLab v0.2.0.html`, and `release.json` via the existing build only. Add the plan/spec to repository documentation when implementation starts.

- [ ] Re-fetch the canonical branch, reconcile changes since the baseline, and use an isolated implementation checkout. Preserve existing work and credentials.
- [ ] Run `node scripts/build.cjs`, `node scripts/build.cjs --check`, and `node --test`; all must pass. Exercise both supplied hierarchies with synthetic sets in a local browser and the SQLite service fixture.
- [ ] Verify keyboard and phone navigation, reload, second-browser conflict, sign-out/sign-in isolation, backup restore, and the existing public link before/after moving its private set. Confirm moving while audio is preparing leaves completed audio and queue progress intact.
- [ ] Perform an independent review of the completed diff, particularly ownership, revision checks, restore behavior, and public metadata boundaries. Resolve findings against source/tests.
- [ ] Before any authorized deployment, save a full teacher backup and an operator-controlled server-state recovery snapshot using the supported environment procedure. Rehearse recovery in an isolated environment; do not invent unsupported SQL rollback commands.
- [ ] Follow repository `AGENTS.md`: push the tested tree to `feature/vocabulary-engine`; stage with `node scripts/build.cjs --stage`; deploy only with `worker/wrangler.wordlab.jsonc`; run `node scripts/verify-live.cjs`; inspect the changed live workflow. Never force-refresh a tab with unsaved edits.
- [ ] Roll out backend first, then matching generated pages. The old UI must remain compatible with new server metadata, especially set deletion cleanup. For rollback, retain the compatible backend/table and replace UI assets only; old browser code may strip the optional cached library field, so server metadata and recovery copies remain authoritative. Do not drop the table or revert the Durable Object migration identity.

**Acceptance:** Michael can build both example trees, move existing lessons individually or in bulk, refresh/sign in elsewhere and see them organized, and restore the organization from backup. The same public links still open the same published lessons, learning records survive, and folder operations make no provider calls.

## Verification performed for this proposal

The inspected source snapshot passed `node scripts/build.cjs --check` and `node --test`: 417 passed, zero failures. Graphify mapped source relationships; consequential storage/caller claims were checked directly in source. Its graph omits unsupported formats and is not proof of runtime behavior. Impeccable context loading confirmed an existing visual implementation without PRODUCT.md/DESIGN.md; this plan extends that implementation and does not prescribe a redesign.

Independent DeepSeek review covered the plan and selected storage, set-save, recovery, and routing excerpts. Confirmed improvements were incorporated: exact canonical pack identity, explicit operation shapes, separate breadcrumb labels, cache recovery, and serialized organization loading/saving. Its warning about deletion being outside the stated transaction was already addressed in Task 2; source confirms the existing service-route transaction. Its proposed requirement to wait for every existing set's content recovery before metadata-only moves is unnecessary: the server validates owned canonical IDs independently of content versions. Snapshot equality after a lost response proves the requested current state, not which request produced it; the plan intentionally accepts that state without claiming request attribution. Folder and set IDs occupy separate domains, so cross-domain collision prevention is not required. Review was not an execution test and did not include every source file.

No feature code, migration, account data, or deployment was changed. These are baseline checks, not tests of the proposed feature. Live teacher interaction and live database contents were not inspected.
