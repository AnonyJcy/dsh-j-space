# dsh-j-space

[![DSH Market 收录](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

**简体中文** | [English](<README.en.md>)

> **一句话介绍**：DeepSeek Harness (DSH) 的 J-Space 2.0 双预设插件——**J-Space Native** 直接接入 DSH 会话日志、上下文压缩恢复、文件指纹复验与子智能体复核；**J-Space Classic** 完整保留上游 SV1 协议与 Python 控制器。

---

## 2.0 双预设架构

2.0 在同一份官方工具基线上提供两个预设，各自指向独立的技能目录，不修改 DSH 核心，也不影响 `standard` 等其他预设：

| 预设 ID | 菜单名称 | 运行方式 | 技能与模块 | 适用场景 |
| --- | --- | --- | --- | --- |
| `j-space`（默认） | **J-Space Native** | 原生 TypeScript 插件 `@anonyjcy/dsh-j-space/runtime`，由 DSH 会话日志实时投影，无需 Python | [精简入口](<native/skills/j-space/SKILL.md>) + 5 个按需模块 + [独立安全技能](<native/skills/j-space-security/SKILL.md>) | 日常与长周期 DSH 开发、压缩恢复、证据与子智能体复核 |
| `j-space-classic` | **J-Space Classic** | 保留上游 `control.py` 账本与 `.jspace/control.json` 协议 | [原版入口](<preset/skills/j-space/SKILL.md>) + 13 个模块 + 7 份参考文档 | 续跑已有 `.jspace` 任务、复现或对照上游 SV1 行为 |

### J-Space Native 核心能力

- **按风险分级，轻任务零开销**：`low` 档直接回答；`medium` 档做局部验证；`high` 档用检查点维持跨步/跨压缩连续性；`xhigh` 档要求针对性检验与独立复核。
- **会话级状态隔离与投影**：通过 DSH `sessionProjections`（`j-space.native.v2`）从已提交日志增量折叠，按 `sessionId`、任务版本、`goal/change` 与分叉边界（`inheritedEventCount`）隔离状态，默认不在仓库生成 `.jspace/` 账本。
- **自动恢复快照**：在冷重启恢复（`resume`）或确认成功的压缩周期（`compaction/start` → `compaction/summary` → 替换 `user/message` → 无错误 `compaction/end`）后，向下一有效步骤注入有界快照（默认上限 `2000` 字符），且按恢复世代去重；失败压缩、仅裁剪或已关闭任务不会触发恢复。
- **三个原生工具与分层验收状态**：
  - [`jspace_status`](<src/runtime/tools.ts>)：只读查看当前任务、工具执行回执、子智能体运行索引及最新检查点/复核新鲜度。
  - [`jspace_checkpoint`](<src/runtime/tools.ts>)：记录阶段结论、下一步、可选任务关闭，以及最多 8 个本地工作树文件的 SHA-256 指纹（绑定当前工作区根目录，单文件 ≤ 1 MiB，拒绝符号链接）和工具序号。
  - [`jspace_review`](<src/runtime/tools.ts>)：区分自查（`self_checked`）、拒绝（`rejected`）与独立验收（`accepted`）。仅当完成态本地子运行（`subagent/start` + `subagent/end`）作者与当前复核者不同、附带文件证据且在 `strictReview` 开启时提供子运行结束后的父会话成功测试回执，才允许记录 `accepted`。

---

## 3 步上手

**环境要求**：DSH `0.3.0-rc.2`（Cordis `4.2.1`）、Node.js `^24.22.3 || >=26.13.1`。使用 **J-Space Native** 不再需要 Python；仅运行 **J-Space Classic** 控制器或上游完整性脚本需要 Python `3.10+`。

**1. 安装插件到 DSH**

```bash
# 如已安装对应版本 DSH 可跳过第一行
npm install -g @deepseek-ai/dsh@0.3.0-rc.2

# 若使用自定义 profile，把 web 替换为你的 profile 名
dsh plugin --profile web add @anonyjcy/dsh-j-space@2.0.0
```

**2. 重启 DSH Web**

让新注册的双预设与 Native 运行时生效（升级前请备份自定义配置）。

**3. 新建会话并选择预设**

在新建会话的 **Agent Preset** 中选择 **J-Space Native**（或需要原版协议时选择 **J-Space Classic**）。

> 注意：请使用 `dsh plugin add` 注册插件，不要只在普通项目中执行 `npm install`。

<details>
<summary>从本地源码安装</summary>

```bash
git clone https://github.com/AnonyJcy/dsh-j-space.git
cd dsh-j-space
pnpm install
npm run build
dsh plugin --profile web add "$PWD"
```

构建脚本会从 [preset/agent.cordis.yml](<preset/agent.cordis.yml>) 生成 [cordis.patch.yml](<cordis.patch.yml>)，并将 `src/runtime/` 编译到 `lib/runtime/`。

</details>

---

## 运行时配置与 DSH 适配边界

可在 profile 的插件配置覆盖中为 `j-space-runtime`（`@anonyjcy/dsh-j-space/runtime`）调整以下选项：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 是否启用 Native 运行时钩子与工具 |
| `recovery` | `true` | 是否在恢复会话或成功压缩后注入任务快照 |
| `snapshotChars` | `2000` | 恢复快照字符上限（`512`–`8000`） |
| `strictReview` | `true` | 是否要求 `accepted` 复核绑定子运行结束后的父会话测试成功回执 |

- **模型、工具、团队与权限**：沿用 DSH 现有配置。两个预设均保留 `dsh-doc`、`dsh-upgrade-plugin`、`apply_patch`、`cordis_inspect` 与标准子智能体/团队工具；Team 开关仍由根会话控制。
- **可核验边界（按实测与源码声明）**：
  - 在 DSH `0.3.0-rc.2` 中，日志里 `tool/result` 仅保存渲染文本；Native 仅依据运行时 `tools/result` 实测退出码或 DSH `job/settled` 账本判定测试成功。冷重启后，未由后台作业记录的早期 Shell 结果会保守降级为 `unknown`（`tested: false`），依赖它的旧检查点/复核会标为过期直到重新验证。
  - 文件证据仅支持本地工作区，不支持跨工作树或远端主机；工作区变更、文件缺失、符号链接或内容修改都会使相关证据失效。
  - `agent/turn-stopping` 仅记录回合失败调用诊断，不拦截已经流式输出的普通对话文本。
  - 压缩归档仍只用于 Classic 上游完整性校验与无损还原；本仓库不将未实测的跨模型基准收益当作 Native 结论（设计审计记录见 [docs/J-SPACE-AUDIT.zh-CN.md](<docs/J-SPACE-AUDIT.zh-CN.md>)）。

---

## 更多文档与维护指南

<details>
<summary>从 1.x 升级到 2.0 及回退方式</summary>

1. **升级**：在原 profile 执行 `dsh plugin --profile web add @anonyjcy/dsh-j-space@2.0.0` 并重启 DSH Web。
2. **预设切换与旧任务**：`1.x` 的 `j-space` 在 `2.0.0` 升级为 **J-Space Native**，不会自动改写或迁移已有 `.jspace/control.json`。如果仓库里有正在进行中的旧任务，请先在 **J-Space Classic**（`j-space-classic`）会话中继续完成。
3. **自定义覆盖检查**：若你在 profile 中覆盖了 `preset-j-space` 的 `config.plugins`，请同步更新 `skill-filesystem` 指向 `native/skills`，并保留 `{ id: 'j-space-runtime', name: '@anonyjcy/dsh-j-space/runtime', config: {} }`。
4. **回退到 1.3.1**：执行 `dsh plugin --profile web add @anonyjcy/dsh-j-space@1.3.1` 并重启 DSH Web，已有 `.jspace/` 记录可继续保留使用。

[旧版 CLI](<bin/cli.js>) 仅用于兼容管理 `$DSH_HOME/.agent-presets/j-space` 文件副本，不能反映现代 DSH 的双预设注册状态。完整变更见 [CHANGELOG.md](<CHANGELOG.md>)。

</details>

<details>
<summary>上游原版校验与无损还原（Classic）</summary>

在已安装包的根目录执行，可通过 [canonical.tar.gz](<vendor/j-space/canonical.tar.gz>) 与 [manifest.json](<vendor/j-space/manifest.json>) 校验或还原锁定提交 [b2023124](https://github.com/Tiger3807861189/J-Space-Cognition-Suite/tree/b2023124a1fa08278e3ee82aefa8ed9faeade995) 的上游原版文件：

```bash
python3 -B tools/upstream_integrity.py verify --runtime preset/skills/j-space --adapters vendor/j-space/adapters.json

# 输出目录必须尚不存在
python3 -B tools/upstream_integrity.py expand --output /tmp/j-space-original-restored
```

</details>

<details>
<summary>开发与完整测试</summary>

在完整仓库中运行（npm 包包含运行产物 `lib/`、`native/`、`preset/` 与校验工具，不含 `tests/`）：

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

配合隔离安装的官方 DSH `0.3.0-rc.2` 宿主（`node_modules` 目录），可运行预设兼容、真实 Agent loop（含 `/compact`、冷重启恢复、跨会话隔离）与 tarball 安装冒烟测试：

```bash
npm run test:host -- /path/to/isolated-host/node_modules 0.3.0-rc.2
npm run test:native-host -- /path/to/isolated-host/node_modules
npm pack
npm run test:install -- /path/to/isolated-host/node_modules /absolute/anonyjcy-dsh-j-space-2.0.0.tgz 0.3.0-rc.2
```

</details>

---

## 许可证

DSH 包装与 Native 运行时代码采用 [MIT](<LICENSE>)，上游 J-Space 代码与文本采用 [Apache-2.0](<vendor/j-space/LICENSE>)。其中包含的第三方引文与轨迹片段不受上述许可覆盖，适用各自权利条款，详见 [NOTICE.md](<NOTICE.md>) 与 [上游第三方声明](<vendor/j-space/THIRD_PARTY_NOTICES.md>)。
