# dsh-j-space

[![DSH Market 收录](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

**简体中文** | [English](<README.en.md>)

> **J-Space** 为 DeepSeek Harness (DSH) 提供两个预设。**J-Space Native** 增强官方 `/goal`，支持上下文压缩恢复、文件指纹复验与子智能体复核；**J-Space Classic** 保留上游 SV1 协议与 Python 控制器。

## 在 DSH 0.4 上使用 J-Space

**DSH `0.4.0-rc.1` 配合 J-Space `2.2.0` 使用。** 仍在使用 DSH 0.3 的用户请固定 `@anonyjcy/dsh-j-space@2.1.0`。下方基准测试保留原测试环境的数据。

- Native 和 Classic 都沿用官方 Standard 的进度更新、子代理创建、分叉和控制工具。团队功能由宿主管理。旧版 `workflow` 工具已移除。
- DSH 0.4 压缩时可以在摘要里引用近期对话。Native 按检查点来源、压缩编号和事件关联判断是否恢复任务，避免把引用内容当成新指令。
- 从本地补丁版升级时，在原 Web profile 安装下方的发布包并重启。若自行覆盖了 `config.plugins`，先备份，再对照新版预设删除 `workflow-ptc` 和 `tool-workflow`。新建 Native 会话，用 `/goal` 开始任务，记录里程碑后执行 `/compact`，再让模型调用 `jspace_status` 核对进度。

---

## 双预设架构

两个预设共享官方工具基线，各自指向独立的技能目录，不修改 DSH 核心，也不影响 `standard` 等其他预设：

| 预设 ID | 菜单名称 | 运行方式 | 技能与模块 | 适用场景 |
| --- | --- | --- | --- | --- |
| `j-space`（默认） | **J-Space Native** | 原生 TypeScript 插件 `@anonyjcy/dsh-j-space/runtime`，由 DSH 会话日志实时投影，无需 Python | [精简入口](<native/skills/j-space/SKILL.md>) + 5 个按需模块 + [独立安全技能](<native/skills/j-space-security/SKILL.md>) | 日常与长周期 DSH 开发、压缩恢复、证据与子智能体复核 |
| `j-space-classic` | **J-Space Classic** | 保留上游 `control.py` 账本与 `.jspace/control.json` 协议 | [原版入口](<preset/skills/j-space/SKILL.md>) + 13 个模块 + 7 份参考文档 | 续跑已有 `.jspace` 任务、复现或对照上游 SV1 行为 |

### J-Space Native 核心能力

- **按风险分级**：`low` 档直接回答；`medium` 档做局部验证；`high` 档用检查点维持跨步/跨压缩连续性；`xhigh` 档要求针对性检验与独立复核。
- **会话级状态隔离与投影**：通过 DSH `sessionProjections`（`j-space.native.v2`）从已提交日志增量折叠，按 `sessionId`、任务版本、`goal/change` 与分叉边界（`inheritedEventCount`）隔离状态，默认不在仓库生成 `.jspace/` 账本。
- **自动恢复快照**：在冷重启恢复（`resume`）或确认成功的压缩周期（`compaction/start` → `compaction/summary` → 替换 `user/message` → 无错误 `compaction/end`）后，向下一有效步骤注入有界快照（默认上限 `2000` 字符），且按恢复世代去重；失败压缩、仅裁剪或已关闭任务不会触发恢复。
- **三个原生工具与分层验收状态**：
  - [`jspace_status`](<src/runtime/tools.ts>)：只读查看当前任务、工具执行回执、子智能体运行索引及最新检查点/复核新鲜度。
  - [`jspace_checkpoint`](<src/runtime/tools.ts>)：记录阶段结论、下一步、可选任务关闭，以及最多 8 个本地工作树文件的 SHA-256 指纹（绑定当前工作区根目录，单文件 ≤ 1 MiB，拒绝符号链接）和工具序号。
  - [`jspace_review`](<src/runtime/tools.ts>)：区分自查（`self_checked`）、拒绝（`rejected`）与独立验收（`accepted`）。仅当完成态本地子运行（`subagent/start` + `subagent/end`）作者与当前复核者不同、附带文件证据且在 `strictReview` 开启时提供子运行结束后的父会话成功测试回执，才允许记录 `accepted`。

---

## 3 步上手

**环境要求**　DSH `0.4.0-rc.1`、Cordis `4.3.0`、Node.js `^24.22.3 || >=26.13.1`。使用 **J-Space Native** 不再需要 Python；仅运行 **J-Space Classic** 控制器或上游完整性脚本需要 Python `3.10+`。

**1. 安装插件到 DSH**

```bash
# 如已安装对应版本 DSH 可跳过第一行
npm install -g @deepseek-ai/dsh@0.4.0-rc.1

# 若使用自定义 profile，把 web 替换为你的 profile 名
dsh plugin --profile web add @anonyjcy/dsh-j-space@2.2.0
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

在 profile 的插件配置覆盖中设置 `j-space-settings`（`@anonyjcy/dsh-j-space/settings`）。可通过 `cordis_inspect` → `Config.listConfigs` 按包名查看原生配置结构。仅 Native 读取这些设置；关闭运行时不会删除历史记录，也不影响官方 `/goal`。已有预设内部的局部设置仍可覆盖默认值，但不能绕过总开关。

例如只用官方 `/goal`，不识别消息前缀：

```yaml
- id: j-space-settings
  config:
    modeTags: false
    continuousMode: standard
    goalGuidance: true
```

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 是否启用 Native 运行时钩子与工具 |
| `goalGuidance` | `true` | 原生 Goal 首个自动回合的验收指引，不控制 Goal 本身 |
| `modeTags` | `true` | 识别下方中英文前缀。关闭时按普通文本处理，默认模式仍生效 |
| `continuousMode` | `standard` | 新任务的默认模式：`standard`、`auto` 或 `continuous`。仅影响 Native。 |
| `recovery` | `true` | 是否在恢复会话或成功压缩后注入任务快照 |
| `snapshotChars` | `2000` | 恢复快照字符上限（`512`–`8000`） |
| `strictReview` | `true` | 是否要求 `accepted` 复核绑定子运行结束后的父会话测试成功回执 |
| `executionGuidance` | `true` | Native 执行指引：合并独立查询、按需读取、复用证据、避免重复探索与无效重试；关闭不影响工具或复核规则 |

**持续模式**：直接使用官方 `/goal 修复导入流程并运行回归测试`。Native 仅在每个原生目标的首个自动续跑回合加入一次验收指引：逐项核对证据、保存已验证的里程碑，高影响或有争议的工作请求独立只读复核。此指引不强制派生子智能体，不自动签发 `accepted`，不替换官方命令。

也可以用以下前缀单次覆盖配置。前缀与任务之间留空格或换行。

| 示例 | 行为 |
| --- | --- |
| `[标准] 解释这段代码` | 不追加模式提示，不主动创建目标；保留 DSH 自带的 Goal 行为。默认可省略前缀。 |
| `[自动] 检查测试失败原因，必要时修复` | 由模型决定任务是否需要通过 `create_goal` 续跑。 |
| `[持续] 修复导入流程并运行回归测试` | 插件自动创建原生 Goal，由 DSH 在空闲时续跑，直到完成、暂停或阻塞。 |

也支持 `[standard]`、`[auto]`、`[continuous]`。用 `/goal` 查看状态，`/goal pause` 暂停，`/goal resume` 继续，`/goal clear` 清除。前缀不替换或恢复未完成的目标。轮次上限沿用宿主配置；恢复会话后遵守原生重新激活规则。不需要另装持续模式插件。

执行指引会增加少量固定输入，不会强制并行或替换 DSH 工具。同轮重复查询 `jspace_status` 时，若复验结果一致且完整回执仍在当前上下文中，可返回 `unchangedSinceSeq`；传入 `full: true` 可取完整状态。检查点与复核的简短回复不含文件指纹，完整证据仍保存在会话元数据中。

- **模型、工具、团队与权限**：沿用 DSH 现有配置。两个预设均保留 `dsh-doc`、`dsh-upgrade-plugin`、`apply_patch`、`cordis_inspect` 与标准子智能体/团队工具；Team 开关仍由根会话控制。
- **可核验边界（按实测与源码声明）**：
  - 在 DSH `0.3.0-rc.2` 中，日志里 `tool/result` 仅保存渲染文本；Native 仅依据运行时 `tools/result` 实测退出码或 DSH `job/settled` 账本判定测试成功。冷重启后，未由后台作业记录的早期 Shell 结果会保守降级为 `unknown`（`tested: false`），依赖它的旧检查点/复核会标为过期直到重新验证。
  - 文件证据仅支持本地工作区，不支持跨工作树或远端主机；工作区变更、文件缺失、符号链接或内容修改都会使相关证据失效。
  - `agent/turn-stopping` 仅记录回合失败调用诊断，不拦截已经流式输出的普通对话文本。
  - 压缩归档仍只用于 Classic 上游完整性校验与无损还原；本仓库不将未实测的跨模型基准收益当作通用结论（单模型抽样见下方实测参考，设计审计记录见 [docs/J-SPACE-AUDIT.zh-CN.md](<docs/J-SPACE-AUDIT.zh-CN.md>)）。

---

## 实测参考（Aider Polyglot 抽样）

基于公开题库 [Aider-AI/polyglot-benchmark](https://github.com/Aider-AI/polyglot-benchmark) 抽取 8 道中等难度题（Python：`bowling`、`forth`、`sgf-parsing`、`rest-api`；JavaScript：`promises`、`state-of-tic-tac-toe`、`react`、`rectangles`，共 198 条断言），在隔离 DSH `0.3.0-rc.2` 宿主下与同生态预设 [dsh-claude-preset](https://github.com/killher1/dsh-claude-preset)（`1.0.4`，`claude-code`）做 **AB-BA 串行配对**对照，共 16 次运行（模型 `deepseek-v4.1-flash-sg`、`temperature: 0.3`、单题上限 9 轮，脱敏仅保留汇总与题目维度数据）。正式测试前，8 题官方参考解均在隔离空 `HOME` 下通过验证。

| 指标 | J-Space Native | `dsh-claude-preset` | 说明 |
| --- | ---: | ---: | --- |
| 终版通过率 | **7 / 8** | 6 / 8 | `bowling` 参考预设在通过后再次修改导致超限 |
| 首版通过率（首次 `run_tests` 前） | **3 / 8** | 2 / 8 | — |
| 8 题总 Token | **1,000,488** | 1,489,305 | **少 33%（-488,817）** |
| 剔除 `bowling`（7 题）总 Token | **933,109** | 1,140,967 | **仍少 18%** |
| 平均 / 中位 Token | **125,061 / 120,279** | 186,163 / 182,288 | 逐题更省 **7 / 8** |
| 首轮平均输入 Token | **11,115** | 17,712 | 每轮固定少约 **6,597** 输入 Token |
| 平均轮次 / 测试调用 | **6.25 / 2.00** | 6.50 / 2.38 | — |
| 平均推理 Token / 耗时 | **9,327 / 57.7s** | 11,447 / 65.4s | 耗时受单轮接口波动影响（逐题更快 3/8） |

<details>
<summary>逐题明细（8 题 × 2 预设）</summary>

| 题目 | J-Space Native（总 Token / 轮次） | 首版→终版 | `dsh-claude-preset`（总 Token / 轮次） | 首版→终版 |
| --- | ---: | :---: | ---: | :---: |
| Py `bowling` | **67,379** / 4 | ✅ → ✅ | 348,338 / 9（超限） | ❌ → ❌ |
| Py `forth` | **120,279** / 6 | ❌ → ✅ | 182,288 / 6 | ❌ → ✅ |
| Py `sgf-parsing` | **67,424** / 5 | ✅ → ✅ | 101,987 / 4 | ✅ → ✅ |
| Py `rest-api` | **102,205** / 6 | ❌ → ✅ | 152,187 / 7 | ❌ → ✅ |
| JS `promises` | **218,130** / 9（超限） | ❌ → ❌ | 252,945 / 9（超限） | ❌ → ❌ |
| JS `state-of-tic-tac-toe` | **123,660** / 7 | ❌ → ✅ | 151,904 / 6 | ❌ → ✅ |
| JS `react` | 214,865 / 8 | ❌ → ✅ | **212,992** / 7 | ❌ → ✅ |
| JS `rectangles` | **86,546** / 5 | ✅ → ✅ | 86,664 / 4 | ✅ → ✅ |

</details>

> **口径与边界**：仅代表单模型、单批 8 道单文件编程题在当前工具限制下的表现（Python 用标准库 `unittest`，JS 用 `vitest` 并启用全部 `xtest`），不能外推为全模型或大型多文件仓库结论。8 题中 `jspace_*` 调用次数均为 `0/8`——单文件任务停留在 `low/medium` 档，未引入额外账本开销；检查点、压缩恢复与严格复核由单元测试和 `test:native-host` 单独验证。

---

## 更多文档与维护指南

<details>
<summary>从 1.x 升级到 2.x 及回退方式</summary>

1. **升级**：在原 profile 执行 `dsh plugin --profile web add @anonyjcy/dsh-j-space@2.2.0` 并重启 DSH Web。
2. **预设切换与旧任务**：`1.x` 的 `j-space` 在 `2.0.0` 升级为 **J-Space Native**，不会自动改写或迁移已有 `.jspace/control.json`。如果仓库里有正在进行中的旧任务，请先在 **J-Space Classic**（`j-space-classic`）会话中继续完成。
3. **自定义覆盖检查**：若你在 profile 中覆盖了 `preset-j-space` 的 `config.plugins`，请同步更新 `skill-filesystem` 指向 `native/skills`，并保留 `{ id: 'j-space-runtime', name: '@anonyjcy/dsh-j-space/runtime', config: {} }`。
4. 回退插件前先匹配宿主。DSH `0.3.0-rc.2` 和 `rc.4` 使用 J-Space `2.1.0`。回退 DSH 时请恢复同版本的数据备份。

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

配合隔离安装的官方 DSH `0.4.0-rc.1` 宿主（`node_modules` 目录），可运行预设兼容、真实 Agent loop（含 `/goal`、开关覆盖、`/compact`、冷重启恢复、跨会话隔离）与 tarball 安装冒烟测试：

```bash
npm run test:host -- /path/to/isolated-host/node_modules 0.4.0-rc.1
npm run test:native-host -- /path/to/isolated-host/node_modules
npm pack
npm run test:install -- /path/to/isolated-host/node_modules /absolute/anonyjcy-dsh-j-space-2.2.0.tgz 0.4.0-rc.1
```

</details>

---

## 许可证

DSH 包装与 Native 运行时代码采用 [MIT](<LICENSE>)，上游 J-Space 代码与文本采用 [Apache-2.0](<vendor/j-space/LICENSE>)。其中包含的第三方引文与轨迹片段不受上述许可覆盖，适用各自权利条款，详见 [NOTICE.md](<NOTICE.md>) 与 [上游第三方声明](<vendor/j-space/THIRD_PARTY_NOTICES.md>)。
