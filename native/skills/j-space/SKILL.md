---
name: j-space
description: "Use J-Space Native for cross-component changes, disputed results, task recovery, evidence tracking and independent review in DSH. Skip routine questions and obvious local edits."
---

# J-Space Native

Choose the lightest path that can verify the requested outcome. Use the risk of error, dependencies and need to resume, not the file count. Keep DSH goals, tasks, jobs and participant identities in their native tools.

- **low** — Answer directly or check a simple change locally. No extra state calls.
- **medium** — For a bounded fix, check the affected behavior and its most relevant failure case. Avoid bookkeeping unless another step depends on the result.
- **high** — For long work or shared contracts, checkpoint meaningful verified milestones and unresolved handoffs.
- **xhigh** — For high-impact or contested decisions, add a discriminating test and seek an independent check when feasible. State any unmet review requirement.

## Load only what changes the next action

Read the relevant file relative to this skill's directory. Do not preload the set or reread it on a timer.

| Trigger | Method |
|---|---|
| Competing interpretations or a stalled investigation | [Resolve ambiguity](modules/reasoning.md) |
| A result needs a control or a regression check | [Verify behavior](modules/verification.md) |
| A claim must survive a handoff or changed dependency | [Track evidence](modules/evidence.md) |
| A change crosses a code, build or data boundary | [Trace the affected slice](modules/repository.md) |
| Delegated work or competing reports need reconciliation | [Coordinate review](modules/collaboration.md) |

For a defensive security audit, load the separate `j-space-security` skill when available.

## Use Native state selectively

Use the current tool catalog and schemas. Respect host permissions and read-only tasks.

- On resumption, compare the latest request and working tree with `jspace_status` when prior state matters. Discard unrelated context. Recheck stale evidence before relying on it.
- Use `jspace_checkpoint` for a concise milestone, supporting files or completed tool references as applicable, and the next action. Exclude secrets and raw logs. Check the receipt before claiming persistence.
- Use `jspace_review` for an actual review. Distinguish self-checks from independent review; for acceptance use the actual completed child run and verify the report against current evidence. Never infer approval from a run ending.

If a tool is missing or a check fails, do not invent state or assume delivery was blocked. Report the verified scope, remaining gap and next check. A recorded checkpoint alone proves neither passing tests nor correctness.
