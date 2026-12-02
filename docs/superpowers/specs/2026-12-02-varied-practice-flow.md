# Varied practice flow

Approved in the WordLab chat on December 2, 2026 (Asia/Bangkok).

Replace fixed second-position requeueing in pure spelling and sequential vocabulary/mixed practice with the same device-based scheduling policy. Preserve selected words, spelling round size, whole-set vocabulary stages, grading, audio, and formal tests.

- Shuffle eligible starting words, prioritizing failed mastered words. Randomize ties when selecting a spelling round.
- A wrong or hinted answer resets its word's success streak and replaces any pending confirmation with a retry after one or two other word questions. Urgent misses take precedence over confirmations.
- First unhinted successes target confirmation after three to five other questions. These are preferred gaps, not deadlines that can displace a missed-word retry.
- Free slots use a shuffled rotation, avoiding the last two words when possible. Unseen words rotate through free slots; repeated failures can consume those slots, so coverage is not promised within a fixed total question count.
- Count completed word questions, including failed or hinted responses. Correction copying does not advance the scheduling clock or earn mastery credit. Each word needs two consecutive unhinted correct answers; the word bank remains a scaffold.
- Shorten gaps when only cooling words remain in the current round/stage. Prefer a different word when available. One remaining word may repeat immediately. Do not introduce mastered filler words.
- Save the scheduling clock, pending returns, shuffled rotation, and recent words. Preserve the active question, feedback, and earned progress on resume. Migrate older unfinished queues using the latest result per task, prioritizing recent misses; leave completed history unchanged.

Implementation uses `src/practice-order.js`, shared by `src/app.js` and `src/learning.js`. The existing device shuffle uses the same unbiased crypto draw. No dependencies, provider settings, public pack updates, or new teacher settings are required.

Verification covers chosen retry gaps, competing failed words, confirmation spacing, waiting-word rotation, small sets, failed mastered priority, correction/hint rules, serialized sessions, legacy queues, long sets, stage boundaries, formal tests, and generated teacher/student/offline parity. The independent final review and live deployment checks are recorded in the chat.
