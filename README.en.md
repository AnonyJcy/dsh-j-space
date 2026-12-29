# dsh-j-space

[![DSH Market Listed](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

[简体中文](<README.md>) | **English**

> **J-Space** provides two DeepSeek Harness (DSH) presets. **J-Space Native** enhances `/goal` with milestone guidance, compaction recovery, file-digest revalidation and subagent review. **J-Space Classic** preserves the upstream SV1 protocol and Python controller.

## Using J-Space on DSH 0.4

**Pair DSH `0.4.0-rc.1` with J-Space `2.2.0`.** On DSH 0.3, pin `@anonyjcy/dsh-j-space@2.1.0`. The benchmark below reports results from its original host.

- Native and Classic follow the Standard preset for progress updates and subagent spawn, fork and control. DSH manages Team services. The legacy `workflow` tool has been removed.
- DSH 0.4 may quote recent dialogue inside a compression checkpoint. Native checks the source, compaction ID and event links before restoring a task. Quoted text alone cannot trigger recovery.
- If upgrading a locally patched copy, install the release in the same Web profile and restart. Back up any custom `config.plugins` overrides and remove `workflow-ptc` and `tool-workflow` from them. Start a fresh Native session with `/goal`, record a milestone, run `/compact` and ask the model to call `jspace_status` to confirm progress.

---

## Dual-preset architecture

Both presets build from the same DSH standard baseline, point to isolated skill trees, leave DSH core untouched, and keep `standard` and other presets isolated:

| Preset ID | Display name | Runtime | Skills & modules | Best for |
| --- | --- | --- | --- | --- |
| `j-space` (default) | **J-Space Native** | Native TypeScript plugin `@anonyjcy/dsh-j-space/runtime`, projected from DSH session logs without Python | [Short entry](<native/skills/j-space/SKILL.md>) + 5 on-demand modules + [security skill](<native/skills/j-space-security/SKILL.md>) | Everyday and long-horizon DSH engineering, compaction recovery, evidence & child review |
| `j-space-classic` | **J-Space Classic** | Upstream `control.py` and `.jspace/control.json` ledger protocol | [Original entry](<preset/skills/j-space/SKILL.md>) + 13 modules + 7 reference guides | Continuing existing `.jspace` tasks or reproducing upstream SV1 behavior |

### J-Space Native highlights

- **Risk-based scaling**: `low` answers directly; `medium` verifies the affected behavior locally; `high` persists checkpoints across long chains and compaction; `xhigh` requires discriminating checks and independent review when feasible.
- **Session-isolated projections**: Uses DSH `sessionProjections` (`j-space.native.v2`) folded incrementally from committed events, isolated by `sessionId`, task version, `goal/change`, and fork boundary (`inheritedEventCount`). Does not write `.jspace/` ledgers into the repository by default.
- **Automatic bounded recovery**: Injects a bounded snapshot (default `2000` chars) on cold `resume` or after a verified completed compaction (`compaction/start` → `compaction/summary` → replacement `user/message` → error-free `compaction/end`), deduplicated per recovery key. Closed tasks, pruned-only passes, and failed compactions do not trigger recovery.
- **Three native tools with separated status dimensions**:
  - [`jspace_status`](<src/runtime/tools.ts>): read-only view of the active task, recent tool receipts, child runs, and freshly rechecked checkpoint/review staleness.
  - [`jspace_checkpoint`](<src/runtime/tools.ts>): records milestone summary, next step, optional task closure, up to 8 local workspace-relative SHA-256 file digests (bound to workspace root, `<= 1 MiB`, no symlinks), and verified tool seqs.
  - [`jspace_review`](<src/runtime/tools.ts>): separates `self_checked`, `rejected`, and independent `accepted`. Acceptance requires a completed local child run (`subagent/start` + `subagent/end`), a different author, non-empty file evidence, and—when `strictReview` is enabled—a successful parent test receipt after the child run finished.

---

## Quick start in 3 steps

**Requirements** — DSH `0.4.0-rc.1`, Cordis `4.3.0` and Node.js `^24.22.3 || >=26.13.1`. **J-Space Native** does not require Python; Python `3.10+` is only needed for **J-Space Classic** (`control.py`) or upstream integrity scripts.

**1. Add the plugin to DSH**

```bash
# Skip this if you already have the matching DSH version installed
npm install -g @deepseek-ai/dsh@0.4.0-rc.1

# Replace `web` with your profile name if you use a custom one
dsh plugin --profile web add @anonyjcy/dsh-j-space@2.2.0
```

**2. Restart DSH Web**

Restart your DSH deployment so both presets and the Native runtime take effect (back up any custom overrides before upgrading).

**3. Pick the preset in a new session**

Select **J-Space Native** (or **J-Space Classic** for the original SV1 protocol) under **Agent Preset** in a new session.

> Note: Register the plugin with `dsh plugin add`—running `npm install` inside an ordinary project folder will not register the presets in DSH.

<details>
<summary>Install from a local checkout</summary>

```bash
git clone https://github.com/AnonyJcy/dsh-j-space.git
cd dsh-j-space
pnpm install
npm run build
dsh plugin --profile web add "$PWD"
```

The build generates [cordis.patch.yml](<cordis.patch.yml>) from [preset/agent.cordis.yml](<preset/agent.cordis.yml>) and compiles `src/runtime/` into `lib/runtime/`.

</details>

---

## Runtime options & honest boundaries

Use the profile override `j-space-settings` (`@anonyjcy/dsh-j-space/settings`). Inspect its native schema by package name with `cordis_inspect` → `Config.listConfigs`. Only Native consumes these settings. Disabling the runtime preserves history and DSH's `/goal`. Existing preset-local overrides take priority except for the master switch.

To use `/goal` without recognizing mode tags:

```yaml
- id: j-space-settings
  config:
    modeTags: false
    continuousMode: standard
    goalGuidance: true
```

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable Native runtime hooks and `jspace_*` tools |
| `goalGuidance` | `true` | Add review guidance in the first automatic round without controlling DSH Goal itself |
| `modeTags` | `true` | Interpret bilingual mode tags. When off, tags are plain text and the default mode still applies. |
| `continuousMode` | `standard` | Native default for new requests: `standard`, `auto`, or `continuous`. |
| `recovery` | `true` | Inject bounded task snapshots on resume or completed compaction |
| `snapshotChars` | `2000` | Maximum recovery snapshot length (`512`–`8000` chars) |
| `strictReview` | `true` | Require a successful parent test receipt after child completion for `accepted` |
| `executionGuidance` | `true` | Batch independent lookups, read targeted slices, reuse visible evidence, and verify requested outcomes. Disabling this guidance leaves tools and review requirements intact. |

**Continuous mode:** Use the built-in `/goal Fix imports and run regression tests`. On the first automatic round of each native goal, Native adds one reminder to verify requested outcomes, checkpoint verified milestones and seek independent read-only review for high-impact or disputed work. This does not override the command, force delegation or grant an `accepted` verdict.

Alternatively, override the default for one request with a leading tag followed by whitespace.

| Example | Behavior |
| --- | --- |
| `[standard] Explain this code` | No extra mode prompt or plugin-created goal. DSH's normal Goal behavior remains available. The tag is optional by default. |
| `[auto] Diagnose failing tests and fix if necessary` | The model decides whether to use `create_goal` for multi-turn work. |
| `[continuous] Fix imports and run regression tests` | The plugin creates a native Goal. DSH continues at idle until complete, paused or blocked. |

Chinese aliases: `[标准]`, `[自动]`, `[持续]`. Inspect with `/goal`; use `/goal pause`, `/goal resume` or `/goal clear` to manage the goal. Tags never replace or rearm unfinished goals. Native round limits and session reactivation rules apply. No additional continuous-mode plugin is needed.

The guidance adds a small fixed input cost. It neither forces parallel execution nor replaces DSH tools. Repeated `jspace_status` calls in a turn can return `unchangedSinceSeq` after revalidation if the full reply remains visible. Pass `full: true` for full status. Compact checkpoint and review replies omit hashes; session metadata retains the full evidence.

- **Models, tools, Teams, and permissions**: Controlled by your existing DSH setup. Both presets retain `dsh-doc`, `dsh-upgrade-plugin`, `apply_patch`, `cordis_inspect`, and standard subagent/Team tools.
- **Verified boundaries**:
  - In DSH `0.3.0-rc.2`, persisted `tool/result` events store rendered text rather than raw shell DTOs; Native grants `tested` only from live `tools/result` execution outcomes or DSH `job/settled` records. After a cold process restart, un-jobbed shell results fall back to `unknown` (`tested: false`), marking dependent records stale until re-tested.
  - File revalidation requires a local workspace (`fs` + `workingDirectory`), rejects symlinks and files over 1 MiB, and marks missing/modified/cross-worktree files stale.
  - `agent/turn-stopping` logs failed tool-call diagnostics at turn end; it does not intercept already-streamed assistant replies.
  - The packaged upstream archive remains strictly for Classic integrity verification and lossless restoration; this repository does not generalize unmeasured cross-model claims (see the single-model sample below and pre-2.0 audit notes in [docs/J-SPACE-AUDIT.zh-CN.md](<docs/J-SPACE-AUDIT.zh-CN.md>)).

---

## Reference benchmark (Aider Polyglot sample)

We sampled 8 medium-difficulty problems from [Aider-AI/polyglot-benchmark](https://github.com/Aider-AI/polyglot-benchmark) (Python: `bowling`, `forth`, `sgf-parsing`, `rest-api`; JavaScript: `promises`, `state-of-tic-tac-toe`, `react`, `rectangles`; 198 assertions total) and ran an **AB-BA serial paired** comparison against [dsh-claude-preset](https://github.com/killher1/dsh-claude-preset) (`1.0.4`, `claude-code`) inside an isolated DSH `0.3.0-rc.2` host (16 runs total; model `deepseek-v4.1-flash-sg`, `temperature: 0.3`, 9-round cap, sanitized summary only). All 8 official reference solutions passed in an isolated empty `HOME` before benchmarking.

| Metric | J-Space Native | `dsh-claude-preset` | Notes |
| --- | ---: | ---: | --- |
| Final pass rate | **7 / 8** | 6 / 8 | `dsh-claude-preset` broke a passing `bowling` draft and hit the cap |
| First-draft pass rate | **3 / 8** | 2 / 8 | Evaluated before the first `run_tests` call |
| Total tokens (8 tasks) | **1,000,488** | 1,489,305 | **33% fewer (-488,817)** |
| Total tokens excl. `bowling` (7 tasks) | **933,109** | 1,140,967 | **Still 18% fewer** |
| Mean / median tokens | **125,061 / 120,279** | 186,163 / 182,288 | Lower on **7 / 8** paired tasks |
| Mean round-1 input tokens | **11,115** | 17,712 | ~**6,597** fewer fixed input tokens per round |
| Mean rounds / test runs | **6.25 / 2.00** | 6.50 / 2.38 | — |
| Mean thinking tokens / latency | **9,327 / 57.7s** | 11,447 / 65.4s | Per-task latency varied with API stalls (faster on 3/8) |

<details>
<summary>Per-task breakdown (8 tasks × 2 presets)</summary>

| Task | J-Space Native (tokens / rounds) | 1st→Final | `dsh-claude-preset` (tokens / rounds) | 1st→Final |
| --- | ---: | :---: | ---: | :---: |
| Py `bowling` | **67,379** / 4 | ✅ → ✅ | 348,338 / 9 (cap) | ❌ → ❌ |
| Py `forth` | **120,279** / 6 | ❌ → ✅ | 182,288 / 6 | ❌ → ✅ |
| Py `sgf-parsing` | **67,424** / 5 | ✅ → ✅ | 101,987 / 4 | ✅ → ✅ |
| Py `rest-api` | **102,205** / 6 | ❌ → ✅ | 152,187 / 7 | ❌ → ✅ |
| JS `promises` | **218,130** / 9 (cap) | ❌ → ❌ | 252,945 / 9 (cap) | ❌ → ❌ |
| JS `state-of-tic-tac-toe` | **123,660** / 7 | ❌ → ✅ | 151,904 / 6 | ❌ → ✅ |
| JS `react` | 214,865 / 8 | ❌ → ✅ | **212,992** / 7 | ❌ → ✅ |
| JS `rectangles` | **86,546** / 5 | ✅ → ✅ | 86,664 / 4 | ✅ → ✅ |

</details>

> **Scope & limits**: This reflects a single model and 8 single-file exercises under restricted tools (Python via stdlib `unittest`, JS via `vitest` with all `xtest` enabled) and should not be generalized to all models or large multi-file repositories. `jspace_*` tools were called `0/8` times—single-file exercises stayed at `low/medium` with no extra ledger overhead. Checkpointing, compaction recovery, and strict review are validated separately by unit tests and `test:native-host`.

---

## More guides & maintenance

<details>
<summary>Upgrading from 1.x to 2.x and rollback</summary>

1. **Upgrade**: Run `dsh plugin --profile web add @anonyjcy/dsh-j-space@2.2.0` in the same profile and restart DSH Web.
2. **Preset IDs & existing ledgers**: `j-space` now maps to **J-Space Native**. Existing `.jspace/control.json` files are **not** auto-migrated; finish in-progress Classic tasks under **J-Space Classic** (`j-space-classic`).
3. **Custom overrides**: If you override `preset-j-space`'s `config.plugins`, update `skill-filesystem` to `native/skills` and include `{ id: 'j-space-runtime', name: '@anonyjcy/dsh-j-space/runtime', config: {} }`.
4. Match the plugin to the host when rolling back. Use J-Space `2.1.0` with DSH `0.3.0-rc.2` or `rc.4`. If downgrading DSH, restore data backed up on that host version.

The [legacy CLI](<bin/cli.js>) only manages the legacy `$DSH_HOME/.agent-presets/j-space` file copy and does not reflect modern DSH dual-preset registration. Full release notes are in [CHANGELOG.md](<CHANGELOG.md>).

</details>

<details>
<summary>Verifying and restoring upstream files (Classic)</summary>

Run from the installed package root to verify Classic runtime files against [manifest.json](<vendor/j-space/manifest.json>) or restore the unmodified upstream SV1 tree ([b2023124](https://github.com/Tiger3807861189/J-Space-Cognition-Suite/tree/b2023124a1fa08278e3ee82aefa8ed9faeade995)) from [canonical.tar.gz](<vendor/j-space/canonical.tar.gz>):

```bash
python3 -B tools/upstream_integrity.py verify --runtime preset/skills/j-space --adapters vendor/j-space/adapters.json

# The output directory must not already exist
python3 -B tools/upstream_integrity.py expand --output /tmp/j-space-original-restored
```

</details>

<details>
<summary>Development and tests</summary>

Run from a full Git checkout (the published npm tarball includes `lib/`, `native/`, `preset/`, and [upstream_integrity.py](<tools/upstream_integrity.py>), and omits `tests/`):

```bash
pnpm install
npm run check:presets
npm run build
pnpm run typecheck
pnpm test
pnpm run test:controller
pnpm run test:integrity
pnpm run test:lossless
pnpm run test:upstream
```

Against an isolated DSH `0.4.0-rc.1` installation (`node_modules` directory), run the host-compatibility, real Agent-loop (`/goal`, settings overrides, `/compact`, cold resume, dual-session isolation), and tarball install smoke suites:

```bash
npm run test:host -- /path/to/isolated-host/node_modules 0.4.0-rc.1
npm run test:native-host -- /path/to/isolated-host/node_modules
npm pack
npm run test:install -- /path/to/isolated-host/node_modules /absolute/anonyjcy-dsh-j-space-2.2.0.tgz 0.4.0-rc.1
```

</details>

---

## Licenses

DSH wrapper and Native runtime code is licensed under [MIT](<LICENSE>); upstream-authored J-Space code and text remain under [Apache-2.0](<vendor/j-space/LICENSE>). Third-party quotations and trace excerpts are excluded from these grants and remain subject to their respective rights and terms—see [NOTICE.md](<NOTICE.md>) and the [upstream third-party notices](<vendor/j-space/THIRD_PARTY_NOTICES.md>).
