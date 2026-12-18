# dsh-j-space

[![DSH Market Listed](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

[简体中文](<README.md>) | **English**

> **In short**: J-Space 2.0 dual-preset plugin for DeepSeek Harness (DSH)—**J-Space Native** integrates directly with DSH session logs, compaction recovery, file-digest revalidation, and subagent review; **J-Space Classic** preserves the upstream SV1 protocol and Python controller.

---

## Dual-preset architecture in 2.0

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

**Requirements**: DSH `0.3.0-rc.2` (Cordis `4.2.1`) and Node.js `^24.22.3 || >=26.13.1`. **J-Space Native** does not require Python; Python `3.10+` is only needed for **J-Space Classic** (`control.py`) or upstream integrity scripts.

**1. Add the plugin to DSH**

```bash
# Skip this if you already have the matching DSH version installed
npm install -g @deepseek-ai/dsh@0.3.0-rc.2

# Replace `web` with your profile name if you use a custom one
dsh plugin --profile web add @anonyjcy/dsh-j-space@2.0.0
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

In profile overrides, `j-space-runtime` (`@anonyjcy/dsh-j-space/runtime`) accepts:

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Enable Native runtime hooks and `jspace_*` tools |
| `recovery` | `true` | Inject bounded task snapshots on resume or completed compaction |
| `snapshotChars` | `2000` | Maximum recovery snapshot length (`512`–`8000` chars) |
| `strictReview` | `true` | Require a successful parent test receipt after child completion for `accepted` |

- **Models, tools, Teams, and permissions**: Controlled by your existing DSH setup. Both presets retain `dsh-doc`, `dsh-upgrade-plugin`, `apply_patch`, `cordis_inspect`, and standard subagent/Team tools.
- **Verified boundaries**:
  - In DSH `0.3.0-rc.2`, persisted `tool/result` events store rendered text rather than raw shell DTOs; Native grants `tested` only from live `tools/result` execution outcomes or DSH `job/settled` records. After a cold process restart, un-jobbed shell results fall back to `unknown` (`tested: false`), marking dependent records stale until re-tested.
  - File revalidation requires a local workspace (`fs` + `workingDirectory`), rejects symlinks and files over 1 MiB, and marks missing/modified/cross-worktree files stale.
  - `agent/turn-stopping` logs failed tool-call diagnostics at turn end; it does not intercept already-streamed assistant replies.
  - The packaged upstream archive remains strictly for Classic integrity verification and lossless restoration; this repository does not claim unmeasured cross-model token or pass-rate benchmarks for Native (see the pre-2.0 audit notes in [docs/J-SPACE-AUDIT.zh-CN.md](<docs/J-SPACE-AUDIT.zh-CN.md>)).

---

## More guides & maintenance

<details>
<summary>Upgrading from 1.x to 2.0 and rollback</summary>

1. **Upgrade**: Run `dsh plugin --profile web add @anonyjcy/dsh-j-space@2.0.0` in the same profile and restart DSH Web.
2. **Preset IDs & existing ledgers**: `j-space` now maps to **J-Space Native**. Existing `.jspace/control.json` files are **not** auto-migrated; finish in-progress Classic tasks under **J-Space Classic** (`j-space-classic`).
3. **Custom overrides**: If you override `preset-j-space`'s `config.plugins`, update `skill-filesystem` to `native/skills` and include `{ id: 'j-space-runtime', name: '@anonyjcy/dsh-j-space/runtime', config: {} }`.
4. **Rollback to 1.3.1**: Run `dsh plugin --profile web add @anonyjcy/dsh-j-space@1.3.1` and restart DSH Web. Existing `.jspace/` records remain intact.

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

Against an isolated DSH `0.3.0-rc.2` installation (`node_modules` directory), run the host-compatibility, real Agent-loop (`/compact`, cold resume, dual-session isolation), and tarball install smoke suites:

```bash
npm run test:host -- /path/to/isolated-host/node_modules 0.3.0-rc.2
npm run test:native-host -- /path/to/isolated-host/node_modules
npm pack
npm run test:install -- /path/to/isolated-host/node_modules /absolute/anonyjcy-dsh-j-space-2.0.0.tgz 0.3.0-rc.2
```

</details>

---

## Licenses

DSH wrapper and Native runtime code is licensed under [MIT](<LICENSE>); upstream-authored J-Space code and text remain under [Apache-2.0](<vendor/j-space/LICENSE>). Third-party quotations and trace excerpts are excluded from these grants and remain subject to their respective rights and terms—see [NOTICE.md](<NOTICE.md>) and the [upstream third-party notices](<vendor/j-space/THIRD_PARTY_NOTICES.md>).
