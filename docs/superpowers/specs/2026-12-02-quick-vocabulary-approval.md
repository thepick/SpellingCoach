# Quick vocabulary approval

Requested December 2, 2026 (Asia/Bangkok), from the teacher's word-card and sharing-warning screenshots.

Keep the existing Prepare & share workspace and visual style. Make ordinary review possible without opening the editing form:

- Place Edit and Approve at the top right of each word card. An approved word shows a disabled Approved state. Controls do not toggle the card.
- Put Approve all, with the number of drafts, above the cards. This explicitly approves saved wording for every vocabulary draft in the current set, including unopened cards. Missing vocabulary is not silently invented or approved. No extra confirmation for this explicit workspace action; the existing filtered editor's bulk confirmation remains.
- Keep the definition and main spelling recording visible. Collapse practice/example clips and audio/image settings. Preserve expanded sections and the focused word during audio refresh.
- Name unfinished words beside the sharing warning. Each link opens and focuses the exact card; the legacy dialog opens the exact word without a conflicting filter. Removed/resolved targets and stale set links are harmless.
- Retain the existing editor for changes. Unsaved word, pronunciation, and editor changes block direct approval; navigating to a card preserves pronunciation fields and respects the editor's discard guard.

Approval validates every selected record before the existing private save. Preserve word metadata, images, pronunciation, recordings, and learning progress. Serialize concurrent approvals and check owner, token, selected set, and revision around asynchronous work. Refresh the stored state even if a remote sync fails after the browser save succeeds. Nothing is published until Create/Update student link is explicitly chosen.

Verification includes single/bulk approval, validation failure without partial writes, unsaved-edit and workspace-switch guards, private-save/remote-error recovery, exact links in a 200-word set, legacy dialog filtering, stale links, keyboard focus, and disclosure persistence. Desktop and 390-pixel phone browser checks use a local in-memory service with synthetic audio and no external model requests. Existing public sets are not approved or republished as part of verification.
