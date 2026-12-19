# Preserve only actionable evidence

For a conclusion needed after a handoff or interruption, retain the claim, the relevant source or artifact version, what was observed, the verification scope, and the next unresolved decision. Prefer a stable reference over copied output. Omit credentials, raw logs, personal data, and private reasoning.

For handoff, put the verified change and remaining blocker in `summary`, the next discriminating action in `next`, and supporting paths and receipt IDs in their own fields. Do not copy the host's compaction summary. An `unchangedSinceSeq` reply refers to an earlier status in this turn; use `full: true` only if that result is unavailable.

Distinguish these questions rather than collapsing them into a single pass flag:

- **Recorded:** Is there a receipt for the observation?
- **Current:** Do the dependencies and task requirements still match?
- **Tested:** Which assertion passed, on which version?
- **Reviewed:** Who actually checked it, by what method?
- **Accepted:** Do those checks satisfy the current request?

Treat a changed, missing, or unverifiable dependency as a reason to reopen the affected claim. Preserve unrelated results. A matching hash proves byte identity, not correctness. If a record says “passed” but the cited run was cancelled, mark the check unresolved and inspect the actual run before reusing it.
