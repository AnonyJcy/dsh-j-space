# dsh-j-space

[![DSH Market Listed](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

[简体中文](<README.md>) | **English**

> **In short**: A native DeepSeek Harness (DSH) agent preset for [J-Space Cognition Suite](https://github.com/Tiger3807861189/J-Space-Cognition-Suite)—giving your agent a structured way to **plan, track progress on disk, and verify its work** across long, complex tasks.

---

## What problem does it solve?

A standard chat session works great for quick questions, but on multi-file refactors, long debugging sessions, or multi-agent work, it's easy for an agent to drift, forget earlier constraints, or skip verification. `dsh-j-space` brings the full upstream J-Space SV1 suite into DSH—keeping your existing models, tools, and permissions intact while adding **structured reasoning and persistent task state**:

| Task type | How the J-Space preset handles it |
| --- | --- |
| **Quick question / one-line fix** | Runs at `low`—direct answer, no extra ceremony |
| **Small, well-scoped task** | Runs at `medium`—loads 1–2 relevant modules and checks delivery before finishing |
| **Multi-file refactor / long session** | Runs at `high`—maintains `.jspace/control.json` and `CONTROL.md` with goals, evidence, and checkpoints so context compaction won't wipe progress |
| **Complex integration / independent review** | Runs at `xhigh`—works with DSH subagents and Agent Teams, requiring independent verification before accepting results |

All **13 specialized modules** (repository mapping, deep reasoning, empirical comparison, security analysis, drift prevention, review orchestration, etc.) and **7 reference guides** are included and loaded on demand as the task calls for them.

---

## Quick start in 3 steps

**Requirements**: DSH `0.3.0-rc.2` (Cordis `4.2.1`) and Node.js `^24.22.3 || >=26.13.1`. Running the persistent controller or verification scripts requires Python `3.10+`.

**1. Add the plugin to DSH**

```bash
# Skip this if you already have the matching DSH version installed
npm install -g @deepseek-ai/dsh@0.3.0-rc.2

# Replace `web` with your profile name if you use a custom one
dsh plugin --profile web add @anonyjcy/dsh-j-space@1.3.0
```

**2. Restart DSH Web**

Restart your DSH deployment so the new preset is picked up (if upgrading an existing setup, back up any custom settings first).

**3. Pick the preset in a new session**

Open a new session and select **J-Space Cognition Suite** under **Agent Preset**.

> Note: Register the plugin with `dsh plugin add`—running `npm install` inside an ordinary project folder will not register the preset in DSH. There is no separate legacy `install` step anymore.

<details>
<summary>Install from a local checkout</summary>

```bash
git clone https://github.com/AnonyJcy/dsh-j-space.git
cd dsh-j-space
dsh plugin --profile web add "$PWD"
```

DSH registers the preset through [cordis.patch.yml](<cordis.patch.yml>) and reads the skill files directly from [preset/skills/j-space/](<preset/skills/j-space/>)—no manual copying required.

</details>

---

## How it fits with DSH

- **Models, tools, and permissions**: Handled entirely by your existing DSH setup. This preset does not override them.
- **Standard tools and skills** include `dsh-doc`, `dsh-upgrade-plugin`, `apply_patch` and `cordis_inspect`. DSH exposes document rendering, conversion and recalculation after the `office` skill loads.
- **Built-in Agent Teams**: Ships with DSH's standard subagent tools (`subagent`, `subagent_fork`, `list_agents`, `send_message`, `wait_agent`; `interrupt_agent` stays off by default on Web). Turn on **Use Agent Teams** in the root session to unlock the shared task board and Team guidance; with Team mode off, regular subagent tools still work.
- **Faithful to upstream**: Upstream J-Space is maintained by [Tiger3807861189/J-Space-Cognition-Suite](https://github.com/Tiger3807861189/J-Space-Cognition-Suite); this repository maintains the DSH integration, pinned to SV1 commit [b2023124](https://github.com/Tiger3807861189/J-Space-Cognition-Suite/tree/b2023124a1fa08278e3ee82aefa8ed9faeade995). Of the 26 upstream skill files, 25 are byte-for-byte unchanged—only [SKILL.md](<preset/skills/j-space/SKILL.md>) adds a removable DSH binding block.
- **Clear boundaries**:
  - Installing this preset does **not** install host event hooks; the persistent controller relies on the agent invoking it cooperatively per the protocol.
  - The packaged archive is for integrity checks and lossless restoration—it does **not** shrink prompt text or save model tokens.
  - The upstream [GLM-5.3-Flash](https://github.com/Tiger3807861189/GLM-5.3-Flash-J-Space-Capability-Realization-Report) and [DeepSeek-V4](https://github.com/Tiger3807861189/DeepSeek-V4-J-Space-Capability-Realization-Report) reports describe upstream experiments, not measurements of this DSH package; this project has not reproduced their performance or token-efficiency numbers.

---

## More guides & maintenance

<details>
<summary>Working with DSH Agent Teams</summary>

- When Team mode is enabled, use addresses from `list_agents` to message teammates or assign owners, and include the latest revision when updating shared tasks. See the [DSH rc.2 Team tool reference](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/team/tool-agent-team/README.md).
- The original [orchestration module](<preset/skills/j-space/modules/orchestration.md>) stays in place to track participant work and independent acceptance evidence—it is not a separate team manager. Controller commands like `agent add` and `retire` only update the ledger; they do not spawn or stop DSH teammates.
- Reserve `workflow` for explicitly requested batch orchestration; use the standard subagent tools to spin up teammates. See [DSH integration notes](<preset/skills/j-space/integration/dsh.md>) for the full mapping.

</details>

<details>
<summary>Upgrading from older releases</summary>

Re-run the `dsh plugin add` command above in the same profile and restart DSH Web. Existing `.jspace/control.json` files and task records can stay as-is.

If you maintain custom configuration overrides, check these three items:
1. If you override J-Space's `config.plugins`, merge the three subagent tool rows from the updated `delegation` group.
2. If an older custom persona suffix still contains `Your working directory is {{cwd}}.`, remove it—DSH now injects the working directory via runtime context.
3. DSH `0.3.0-rc.2` bundles Agent Teams natively, so you can remove the older `@deepseek-ai/dsh-experimental-agent-team-profile` entry.

The [legacy CLI](<bin/cli.js>) and standalone Cordis deployment plugin are still shipped, but they only manage a legacy file copy under `$DSH_HOME/.agent-presets/j-space` and cannot verify modern preset registration—check the new-session menu instead. Full release history is in [CHANGELOG.md](<CHANGELOG.md>).

</details>

<details>
<summary>Verifying and restoring upstream files</summary>

Run these from the installed package root to verify runtime files against [manifest.json](<vendor/j-space/manifest.json>) or restore the unmodified upstream tree from [canonical.tar.gz](<vendor/j-space/canonical.tar.gz>):

```bash
python3 -B tools/upstream_integrity.py verify --runtime preset/skills/j-space --adapters vendor/j-space/adapters.json

# The output directory must not already exist
python3 -B tools/upstream_integrity.py expand --output /tmp/j-space-original-restored
```

</details>

<details>
<summary>Development and tests</summary>

Run from a full Git checkout (the published npm package includes runtime files and [upstream_integrity.py](<tools/upstream_integrity.py>), but omits the development test harnesses):

```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run test:controller
pnpm run test:integrity
pnpm run test:lossless
pnpm run test:upstream
```

With an isolated DSH host installation, you can also run the host-compatibility check and end-to-end native install smoke test:

```bash
pnpm run test:host /path/to/isolated-host/node_modules 0.3.0-rc.2
pnpm run test:install /path/to/isolated-host/node_modules /absolute/plugin.tgz 0.3.0-rc.2
```

</details>

---

## Licenses

The DSH wrapper code is licensed under [MIT](<LICENSE>); upstream-authored J-Space code and text remain under [Apache-2.0](<vendor/j-space/LICENSE>). Third-party quotations and trace excerpts are excluded from these grants and remain subject to their respective rights and terms—see [NOTICE.md](<NOTICE.md>) and the [upstream third-party notices](<vendor/j-space/THIRD_PARTY_NOTICES.md>).
