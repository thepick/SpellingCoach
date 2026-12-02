# Contextual spelling audio

User request: read each spelling word, its full sentence, then the word again. Hide context during spelling and assess only the typed canonical word. Allow teacher corrections to pronunciation without editing the answer. Michael selected keeping OpenRouter and pronunciation wording, deferring direct Mistral/IPA integration.

Use optional v2 word metadata `spelling: {sentence, pronunciation}` independent of vocabulary. A shared helper composes the complete spoken prompt for saved recordings, private previews, tests, practice, and device fallback. Old packs without metadata retain their exact word-only prompts. Saved sessions snapshot prompt text. New/updated spelling links require sentences; legacy links remain readable/copyable.

Teacher cards offer suggested/custom sentences, optional punctuation or respelling, save, discard, and prepared playback. Bulk preparation reuses examples or the existing generation flow. Private saves do not update public snapshots. Full prompt text remains in the existing owner-scoped audio cache key, so pronunciation edits invalidate only affected clips. Backups retain metadata through pack validation; canonical answers, mastery, credentials, providers, and storage identities stay unchanged.

Validation: plain text only; sentence includes the whole target, case-insensitively, up to 300 characters; pronunciation wording up to 80; composed speech up to 600; no IPA slash notation. Whole-word substitution avoids changing substrings in other words. One clip contains the whole prompt. No new dependencies, audio provider, or bulk production regeneration.

Plan review: DeepSeek reviewed the proposed scope. Its speech-recognition concern does not apply to typed spelling. Clarified legacy word-only fallback, complete-text cache keys, validation limits, whole-word substitution, and explicit publication. Native code review identified flashcard routing, an old length limit, and abandoned-draft refresh handling; targeted fixes and regressions cover those findings.

Verification: targeted regressions first, full Node suite, generated-page consistency, browser fixture with synthetic audio and no external requests, independent final review, then canonical-branch push, Cloudflare deployment, and live release hash/API verification. Real pronunciation quality remains teacher-listened verification.
