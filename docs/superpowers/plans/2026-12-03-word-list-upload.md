# Upload Word List Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task in the current session.

**Goal:** Turn printed workbook screenshots or pasted/uploaded text into a reviewed word-list draft.

**Architecture:** Add one shared extraction-result validator and a small browser upload controller. A teacher-only endpoint calls the OpenRouter Responses API using that teacher's credentials, with bounded inputs and strict output. Existing list creation and explicit publishing remain unchanged.

**Tech Stack:** Existing vanilla JavaScript, Node test runner, Cloudflare Durable Object and OpenRouter; no new dependencies.

**Spec:** docs/superpowers/specs/2026-12-03-word-list-upload-design.md

## Global Constraints

- Preserve manual typing, pasting, existing CSV import and all existing sets and shared links.
- Reject overflow beyond 200 rather than truncate.
- Credentials stay on the server. Screenshot bytes are transient, never stored with a set.
- Bound text to 20000 characters, processed images to 1 MB/1600px, original images to the existing 10 MB/20 MP limit.
- No automatic provider retries; extraction needs explicit per-request paid-use consent.

## Review Focus

- Multi-column lists retain numbered order and omit surrounding workbook directions.
- Large or corrupt inputs fail without a provider call or lost draft.
- Closing/reopening, source edits and account switches cannot apply late results.
- Uncertain words remain visible for editing, and overflow never discards words silently.
- Invited teachers spend only their own key; malformed provider output is never trusted.

### Task 1: Bounded extraction service

**Files:** src/word-list-import.js; worker/word-list.mjs; worker/service.mjs; tests/word-list-import.test.cjs; worker/service.test.mjs.

**Interfaces:** WordListImport.validateResult(value) -> {words:string[],uncertain:string[]}; extractWordList(service, identity, input) -> validated result. POST /api/teacher/wordlist accepts {consent:true,text} or {consent:true,image,base64}.

- [ ] Write and run failing tests for result validation, deduplication, punctuation, uncertainty and 200-word overflow.
- [ ] Implement shared result validation, teacher endpoint and bounded OpenRouter request. Reuse verifyImage; use service.connectionFetcher for injectable provider transport. Check current account before dispatch and after response, and enforce per-teacher single flight plus 10 attempts/15 minutes using existing login_limits. Meter attempts and successful token usage without logging source.
- [ ] Add service tests for unauthorized/student requests, own key isolation, missing consent/key, corrupt/oversized input, disabled generation, provider failures/incomplete output, in-flight/rate limits and account changes. Run focused tests green.

### Task 2: Reviewed upload panel

**Files:** src/word-list-upload.js; src/app.js; src/page.html; src/styles.css; scripts/build.cjs; tests/word-list-upload.test.cjs.

**Interfaces:** initWordListUpload() binds controls; resetWordListUpload() invalidates work and revokes the preview; validateResult from Task 1 validates API output again. Add words to list merges through Vocabulary.normalizeWords, never saves a set.

- [ ] Add failing behavioral tests for text/image extraction, review/add, error preservation, duplicate clicks, cancellation, reopened editor and account switch. Add layout/build wiring checks.
- [ ] Implement file selection/preprocessing, source preview, explicit extraction, uncertain-reading feedback and editable candidates. Disable conflicting source controls while pending, preserve main draft and check identities/revisions before applying async results. Reset on editor open/close. Keep manual entry/CSV available offline.
- [ ] Run focused tests green. Inspect actual rendered panel at desktop/phone widths, using synthetic sources and a stubbed provider response where needed.

### Task 3: Review and release

**Files:** README.md; generated index.html, practice/index.html, WordLab v0.2.0.html and release.json.

- [ ] Document supported files, paid extraction, review, uncertainty and limits.
- [ ] Run build, build --check and node --test, checking every failure.
- [ ] Run a real synthetic extraction if secure credentials permit; review complete code separately with DeepSeek and a fresh reviewer. Verify findings and fix confirmed defects.
- [ ] Commit/push the tested canonical tree, stage from the same clean checkout and deploy worker/wrangler.wordlab.jsonc. Verify live hashes/API and changed UI. Report any concrete blocker without claiming it live.
