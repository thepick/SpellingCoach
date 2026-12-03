# WordLab

## Organize your sets

Use **My sets** to create nested folders for classes, subjects, units, or individual learners. Open a folder, then create or import a set there. Use a folder’s **Actions** to rename or move it. Select set checkboxes and choose **Move selected** to organize several lessons together. Choose **Delete selected** to remove those private sets after confirming their names. Published student links remain available. If a deletion fails, the remaining sets stay selected for retry. **All sets** searches the whole library; **Unfiled** shows sets saved directly in My sets. Search results include each set’s folder path.

Folders belong to the signed-in teacher account and synchronize separately from lesson content. Moving a folder or set does not change student links, approvals, recordings, pictures, or learning progress, and does not generate paid content. Existing lessons start unfiled. Folders may contain up to eight levels; only empty folders can be deleted. Students continue using individual lesson links.

If another browser changes folders, review the refreshed organization and retry the pending change. If a lesson saves but its placement fails, it remains available with **Retry** and **Choose folder** actions. Reconnect before changing signed-in folders while offline. The standalone offline HTML can organize its own device-local library.

Full JSON and media ZIP backups preserve folders. Restoring a backup first restores organization on this device; **Save restored organization to this account** previews the replacement before changing server folders. Missing/conflicted sets must be resolved first. The previous server organization is preserved locally. **Tools → Export device recovery data** includes diagnostic state and these folder recovery copies; it is not a normal importable full backup. Keep individual set exports before recovering server copies if a complete full backup is unavailable.

For the local synthetic browser check, use an existing Playwright installation (`PLAYWRIGHT_MODULE` may point to it) and run `node scripts/check-library-folders.mjs` after building. It exercises nested folders, creation/import, bulk moves, rename/subtree move/deletion, public-link preservation, two-browser conflicts, JSON/media ZIP restore, account isolation, keyboard cancellation, and responsive themes with provider generation disabled. Screenshots and synthetic backups go to a temporary directory or `WORDLAB_CHECK_OUTPUT`.

## Import terms, definitions, and pictures

Choose **Import Set** from your sets, or from **Prepare & share**. The importer includes a format guide, column examples, a CSV template, and a working example ZIP with pictures.

Use a CSV/TSV with `term` and `definition` columns. An optional `image` column names each picture, including its extension, for example `evaporation.png` or `images/evaporation.png`. Upload the picture files together, or include the terms file and pictures in one ZIP. Pasted spreadsheet rows also work. Up to 200 terms are allowed; images are optional. Native XLSX files and image URLs are not accepted.

Review the image and definition together, correct missing/ambiguous matches, and exclude invalid rows before saving a private draft. Existing terms are preserved unless you explicitly select replacement. The preview counts new, preserved/replaced, and incomplete rows. Imported definitions default to definition questions, without requiring generated sentences or a guessed part of speech. Review and approve them before sharing. Pictures containing answer labels should use **Study only**.

Each picture sits beside its definition on flashcards and vocabulary questions. Tap it to enlarge without losing your answer. Pictures stay hidden during spelling. **Image display** controls study/practice visibility and whether pictures are allowed in formal vocabulary tests. Save privately, then **Update student link** to publish changes. Replacing only a picture reuses unchanged audio and preserves progress. Imported definitions remain intact during optional AI enrichment.

**Import Set** and **Export Set** offer checkboxes for **Terms & definitions**, **Audio**, and **Images**. Set exports use a portable ZIP that preserves full vocabulary, spelling sentences, pronunciation wording, and selected media. Audio exports contain existing prepared recordings only; unavailable recordings are counted and are not regenerated. Importing audio or images without terms requires selecting an existing set; recordings must match its words and spoken prompts exactly. Imported audio remains usable offline and can be published through the usual student-link update. Full backups offer Audio and Images checkboxes and retain progress and history. Older JSON backups and image ZIPs remain supported. **Save pictures on this device** downloads published pictures explicitly; opening a link once does not download the whole collection. The offline HTML can import a full image package without network access.

Uploads accept still JPEG, PNG, and WebP originals up to 10 MB/20 megapixels, then store bounded JPEG/PNG copies up to 1600 px and 1 MB each. Sets allow 50 MB of saved images, and each teacher initially has 250 MB of server image storage. ZIP imports allow 50 MB compressed/100 MB expanded and 6,500 entries. A private R2 binding is required for online sharing; see [image storage setup](worker/README.md#image-storage).

Spelling and vocabulary practice for lists of up to 200 words. The app runs in the browser and keeps learning records on the device.

- **Spelling** reads a word aloud and checks the typed spelling.
- **Vocabulary** practices meanings and usage with six question types across the learning modes.
- **Mixed practice** covers both skills in one session.
- **Flashcards** support pronunciation, definition-first study, and a filter for unfamiliar words.

Choose **Test** for a fixed set of questions with results at the end. Only approved vocabulary can appear on a test. Dictation tests require speech synthesis. This is a classroom practice tool and students can access local browser data.

## Open the app

Open [WordLab](https://wordlab.mtomlinson.ca/). For the offline build, open `WordLab v0.2.0.html` in a current browser. Offline speech depends on the installed voice. The app version appears at the bottom of **Tools**.

The **Theme** menu defaults to **System** and follows device appearance changes. Choose **Light** or **Dark** to save a manual preference.

Use **Try the sample list** for a Grade 5 vocabulary draft. Its definitions use selected senses because the source passage was unavailable. Review them against the intended text before using the pack for a test.

Teacher access is invitation-only. The site owner creates a private, single-use invitation link. The invited teacher chooses a username and password, then opens **Tools → API keys**. The same **API keys** form is also available under **Teacher settings**. Groq supplies vocabulary text; OpenRouter is required for Paul audio and can also supply backup vocabulary text. Keys are encrypted on the server and excluded from backups and student links. The hosting operator is trusted to handle these keys. Teachers can replace or remove their keys and test authentication without generating text or audio. The owner can revoke invitations or teacher access. See the [Worker setup](worker/README.md) for the encryption secret and deployment requirements.

Open **Grade defaults** to customize reusable presets for grades 3 through 12. Each starts with its grade as the reading level, one example and one practice sentence per word, and plain-English definitions. These are starting settings, not a curriculum alignment. Preset changes apply to future selections; existing sets keep their own copies. Textbook context belongs to the individual set and is never copied into a reusable preset.

Create a set, choose its grade preset, paste the words, and save. WordLab saves a private server copy and automatically prepares a Paul WAV for each word. Paul (`en_paul_neutral`, Voxtral Mini TTS) through OpenRouter is the only voice used for new speech generation. Speech generation uses paid OpenRouter credits. **Prepared recordings** shows progress, recording previews, and errors; retry prepares only missing recordings. Matching Paul clips can reuse the same teacher's saved audio. Background preparation continues after the browser closes. Another teacher's generation never falls back to the owner's API keys. Older published recordings remain available; deployment does not bill a bulk replacement.

Optionally prepare vocabulary sentences and audio for the set. Check the set's own reading level, sentence counts and context before generating. Drafts save automatically and appear immediately as expandable word rows in Prepare & share, with Listen buttons for prepared Paul recordings and inline editing, saving, and approval. WordLab prepares complete example sentences for studying and separate recordings that say "blank" for practice questions. Review and approve vocabulary before sharing it. Editing settings alone does not rewrite approved content. Sentence edits prepare matching recordings while preserving unchanged Paul clips. Paid vocabulary text backup has a separate permission from audio generation.

For spelling, open **Prepare & share → Sentences & pronunciation → Prepare spelling sentences**. Existing example sentences are reused; words without a sentence use the existing vocabulary-generation workflow. You can also enter a custom sentence under each word's **Spelling audio & pronunciation** section without adding vocabulary questions. Spelling links require a saved sentence for every word. Audio reads “word, sentence, word”; the sentence stays hidden during spelling, and only the canonical word is assessed.

Use **Pronunciation wording** only when the voice mispronounces a word. Try punctuation such as `demote,` or an ordinary respelling such as `dee-moat`, save, then listen to the prepared clip. The wording applies to complete occurrences of the target in that spelling prompt; it never changes the accepted spelling. IPA is not supported through this integration. Saving prepares changed audio privately; **Update student link** publishes it. Existing published links retain their earlier recordings until updated. Regeneration uses paid audio credits; unchanged clips are reused.

Open **Prepare & share**, select the practice mode, and adjust **Practice options** only when needed. Each word card has **Edit** and **Approve** at the top right. Use **Approve all** above the cards to approve every saved vocabulary draft in the set. Extra sentences, recordings, and audio/image settings stay collapsed until needed. If sharing is blocked, select a named word in the warning to jump straight to its card. Unsaved edits are protected. The full vocabulary editor still supports reviewing drafts in sequence. Vocabulary and Mixed sharing need approved content and matching recordings; spelling-only links need matching spelling recordings and sentences. Choose **Create student link** and copy the link when ready. Students can open it without a class code and replay stored audio without a provider request. Vocabulary assignments also offer flashcard study. **Preview draft (device voice)** opens the unpublished draft with temporary progress; **Preview shared set** opens the current published link. Private edits and approvals reach students only after **Update student link**. Older published sets retain device speech when recordings were not prepared. Public links offer **Continue practice** for an unfinished session.

New and updated links save their teaching rules with the assignment. Student device preferences cannot override those explicit rules, including during missed-word follow-up practice. Correction retyping applies to spelling/dictation; vocabulary keeps its guided correction steps. The variant setting keeps its existing vocabulary/test scope and does not relax pure spelling answers. Older links still work; choose **Update student link** to attach explicit teaching rules.

Mixed practice runs through the whole set in three stages: spelling, vocabulary with a word bank, then vocabulary without choices. Spelling and independent vocabulary recall each require two consecutive unhinted correct answers per word. The word-bank stage remains a scaffold and does not count as independent recall. Both practice modes vary the starting order and intervening words on the device. Missed or hinted words return after one or two other eligible word questions. After an unhinted correct answer, confirmation targets a varied gap of three to five other questions; urgent retries take priority. A shuffled rotation gives waiting words a turn between retries. Gaps shorten near the end of a round or stage, and a single remaining word repeats immediately. Correction copying neither advances these gaps nor counts toward mastery. A missed mastered word stays due for immediate review until two independent correct answers restore mastery. Vocabulary-only practice uses the two vocabulary stages. Saved sessions retain their chosen schedule and progress; older unfinished sessions keep their successful answers and receive the new scheduling rules when resumed. Finished history and formal test order are preserved.

Use **Tools → Export full backup** before clearing browser data or moving to a different web address or offline file. Browser storage is tied to the address or file. Import the backup in WordLab to carry over your lists and progress. The app accepts older list-only JSON files, new vocabulary packs, and full backups. The first upgrade keeps a copy of the original spelling state in the browser under `spell.state.v1.backup`.

Tools keeps **Backup and restore** prominent, followed by a separate **API keys** section for Groq and OpenRouter. Student pages hide teacher controls. Teachers can open **Grade defaults** here; **Recover saved sets** is collapsed because it replaces browser copies with server copies. **Test saved keys** checks the keys already stored on the server; replacement and removal options are collapsed. Failed saves retain typed keys for retry. API keys require **Save keys**; local practice preferences save automatically.

The parent access PIN has been removed. Older saved PIN settings are ignored without deleting lists or progress. Offline Tools retains collapsed local teaching rules, round size and feedback delays. Device voice and local playback speed appear where they apply; shared recordings use their own slow-play control. New online recordings use Paul. Shared-set practice rules belong to each set under **Prepare & share → Practice options**.

Choose **Shuffle word order** or **Shuffle cards** to shuffle immediately on your device, including offline. **Undo shuffle** restores the previous order. Shuffling preserves the selected words, vocabulary, recordings and progress; saved teacher sets sync the new order privately. A randomized test can still import an optional completed RANDOM.ORG permutation receipt; tests otherwise use their prepared order.

Practice pages show how many words are fully mastered, with a progress bar that reaches 100% only when every word meets the session’s mastery requirements. Pausing and resuming preserves that progress. Published recordings download completely before playing; Replay reuses the most recent completed clip, and navigation cancels unfinished playback.

In **Create a set** or **Edit words**, expand **Upload word list** to extract a workbook screenshot or text. Choose JPEG, PNG, or still WebP (up to 10 MB and 20 megapixels), a UTF-8 TXT/CSV/TSV file (with or without a UTF-8 BOM), or paste source text. Text is limited to 20000 UTF-16 code units; invalid encoding, binary controls, and oversized sources are rejected before paid extraction. Images are resized to at most 1600 pixels per edge and 1 MB for analysis.

**Extract words** sends the source to Gemini 3.8 Flash through OpenRouter using that teacher's saved key and paid credits. Each retry may cost credits. Review the extracted draft against the screenshot, correct uncertain readings, then choose **Add words to list**. This only changes the editor draft; use **Create set** or **Save changes** to save. Existing student links update only through the usual explicit publishing action. Extraction removes workbook numbering and unrelated text, preserves term order and spelling, and rejects more than 200 terms rather than truncating. Screenshots are not saved with a set. Manual entry and the existing words-only CSV import remain available.

Sentence generation saves completed drafts privately after each batch. If the provider imposes a cooldown, keep the tab open: WordLab waits for the server's retry interval and continues the same job with only unfinished words. Reopening and signing in restores that job and its saved progress. **Pause** stops automatic continuation; **Resume** continues the remaining work. Prepared recordings are reused, including an unchanged recording that finishes while another sentence batch updates the set. Student links still require an explicit update.

If a request or save is interrupted, the preparation button changes to **Continue sentences and audio**. Continue reloads the existing job and saves any completed drafts before requesting unfinished words. A failed server sync is retried without changing completed wording or starting a new generation job. Cancelling removes the continuation state; an interrupted job in another set names the set that needs attention.

## Build and verify

Use Node.js 24 or later.

```sh
node scripts/build.cjs
node scripts/build.cjs --check
node --test
```

Open a built page with `?selftest` to run the isolated browser regression checks. The teacher, student and offline HTML files are generated from `src/`; edit the source files and then rebuild. Tools shows a build identifier; `release.json` records the exact generated assets.

The QR encoder is the MIT-licensed browser distribution from [qrcode-generator v2.0.4](https://github.com/kazuhikoarase/qrcode-generator/tree/83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8). It generates images locally.

## Optional online tools

Invited teachers can generate and review vocabulary and distribute their own approved packs once the [Cloudflare Worker](worker/README.md) is configured. The owner manages invitations, class codes, and service settings. Manual editing, imports, practice, tests, and reports work without the Worker.

Student generation ships disabled. Enable it only after the provider and school approve the intended use. Review generated content before sharing; paid audio and any enabled paid vocabulary models use the teacher's provider credits.

## Website cutover

The WordLab configuration hosts the teacher page, `/practice/`, and `/api/` on one Cloudflare Workers custom domain. Stage the static files from the repository root with `node scripts/build.cjs --stage`, then use `worker/wrangler.wordlab.jsonc` when deploying and configuring Worker secrets. The separate Spelling Coach site can keep its existing hosting. Saved browser data can move across domains through a full backup. [Cloudflare Workers custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

The current branch is `feature/vocabulary-engine`; `master` is the legacy app. Follow [AGENTS.md](AGENTS.md) for releases. Push and deploy the same tested tree, then run `node scripts/verify-live.cjs` to compare the live teacher, student and offline pages and check the API. Refresh an already-open tab after saving work to load the new build.

Phones and tablets use a dedicated practice layout that keeps Listen, the answer field, and Check answer together inside the visible screen, including when the on-screen keyboard changes the available height.

For the optional upload browser regression, use an existing Playwright installation (set `PLAYWRIGHT_MODULE` to its module path if it is outside this checkout, and `PLAYWRIGHT_BROWSERS_PATH` to the matching browser cache). No dependency installation is required by the app. Run `node scripts/check-word-list-upload.mjs --boundaries-only` for actual clipboard paste, failed retry and delayed CSV checks, then `node scripts/check-word-list-upload.mjs` for synthetic screenshot/text review at desktop and phone widths. These runs use a local in-memory database and a stub provider. Screenshots go to a temporary directory, or `WORDLAB_CHECK_OUTPUT` when set. An explicit `--real-provider` run uses the locally supplied `OPENROUTER_API_KEY` and makes two paid synthetic requests without automatic retries; it never saves that key.
