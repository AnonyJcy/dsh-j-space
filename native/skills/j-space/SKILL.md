---
name: j-space
description: "Use for cross-component changes, task recovery, disputed evidence or independent review. Skip routine edits and Q&A."
---

# J-Space Native

- **low**: Answer directly; no bookkeeping.
- **medium**: Check the affected behavior and key failure case.
- **high**: Checkpoint verified milestones for recovery or handoff, not every step.
- **xhigh**: For high-impact or contested work, seek an independent check when feasible. Report unresolved gaps.

Reuse current evidence within its scope. Read changed ranges; repeat checks only when inputs, requirements or confidence change, or fresh verification is required. Respect user limits.

Use the recovery snapshot first. Call `jspace_status` only for missing references or freshness checks. Keep `jspace_checkpoint` brief; omit duplicate goals and raw logs. Use `jspace_review` for actual reviews only. A checkpoint, self-check or child exit is not independent acceptance.

Read only if it changes the next action: [ambiguity](modules/reasoning.md), [regression checks](modules/verification.md), [evidence](modules/evidence.md), [dependency tracing](modules/repository.md), [delegation](modules/collaboration.md). For security audits use `j-space-security`.
