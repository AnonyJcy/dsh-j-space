# dsh-j-space

[![DSH Market 收录](https://raw.githubusercontent.com/2BingLing/dsh-market/master/assets/readme/badge-listed-zh.svg)](https://dsh.market/?q=AnonyJcy%2Fdsh-j-space)
[![npm](https://img.shields.io/npm/v/@anonyjcy/dsh-j-space.svg?color=blue)](https://www.npmjs.com/package/@anonyjcy/dsh-j-space)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green.svg)](<NOTICE.md>)

**简体中文** | [English](<README.en.md>)

> **一句话介绍**：在 DeepSeek Harness (DSH) 里开箱使用 [J-Space Cognition Suite](https://github.com/Tiger3807861189/J-Space-Cognition-Suite) 的原生智能体预设——让 Agent 面对复杂长任务时**有章法、记得住进度、交付前会自查**。

---

## 它解决什么问题？

普通对话模式应付单轮问答很顺手，但在多文件开发、长链路排查或多智能体协作时，很容易出现“做到后面忘了前面”的情况。`dsh-j-space` 把上游 J-Space SV1 完整接入 DSH，在不改动你现有模型与权限配置的前提下，补齐了**结构化思考与状态持久化**能力：

| 常见场景 | 开启 J-Space 预设后的工作方式 |
| --- | --- |
| **简单提问 / 随手改一行** | 判定为 `low` 档，轻量直答，不拖泥带水 |
| **有明确边界的小需求** | 判定为 `medium` 档，按需加载 1–2 个相关模块并在交付前检查 |
| **跨文件重构 / 长周期任务** | 进入 `high` 档，启用 `.jspace/control.json` 与 `CONTROL.md` 记录目标、证据与检查点，抗上下文压缩 |
| **高难度集成 / 需要独立复核** | 进入 `xhigh` 档，配合 DSH 原生子智能体与团队任务板分工，要求独立验证后才验收 |

内部保留了完整的 **13 个专项认知/工程模块**（代码库测绘、深层推理、实证对比、安全分析、防跑偏、协作验收等）和 **7 份参考文档**，按当前任务阶段按需载入。

---

## 3 步上手

**环境要求**：DSH `0.3.0-rc.2`（Cordis `4.2.1`）、Node.js `^24.22.3 || >=26.13.1`；如需运行高强度任务的持久化控制器或校验脚本，需 Python `3.10+`。

**1. 安装插件到 DSH**

```bash
# 如已安装对应版本 DSH 可跳过第一行
npm install -g @deepseek-ai/dsh@0.3.0-rc.2

# 若使用自定义 profile，把 web 替换为你的 profile 名
dsh plugin --profile web add @anonyjcy/dsh-j-space@1.3.0
```

**2. 重启 DSH Web**

让新注册的预设生效（已有部署升级前请先备份自定义配置）。

**3. 新建会话并选择预设**

在新建会话的 **Agent Preset** 中选择 **J-Space Cognition Suite**，即可开始使用。

> 注意：请使用 `dsh plugin add` 注册插件，不要只在普通项目中执行 `npm install`；也无需运行旧版 `install` 命令。

<details>
<summary>从本地源码安装</summary>

```bash
git clone https://github.com/AnonyJcy/dsh-j-space.git
cd dsh-j-space
dsh plugin --profile web add "$PWD"
```

预设通过 [cordis.patch.yml](<cordis.patch.yml>) 注册，技能目录直接指向包内 [preset/skills/j-space/](<preset/skills/j-space/>)，无需手动复制。

</details>

---

## 与 DSH 原生能力的关系

- **模型、工具与权限**：全部沿用你 DSH 里的现有配置，本插件不做接管。
- **标准工具与技能**：预设保留了 `dsh-doc` 和 `dsh-upgrade-plugin`，支持 `apply_patch` 和 `cordis_inspect`。加载 `office` 技能后，DSH 会开放文档渲染、转换和重算工具。
- **官方「智能体团队」**：预设自带 DSH 标准子智能体工具（`subagent`、`subagent_fork`、`list_agents`、`send_message`、`wait_agent`；Web 默认关闭 `interrupt_agent`）。在根会话打开 **Use Agent Teams** 后即可直接使用共享任务板与团队指引；关闭开关也能正常使用常规子智能体。
- **上游原版保真**：本仓库只维护 DSH 适配层，锁定上游 SV1 提交 [b2023124](https://github.com/Tiger3807861189/J-Space-Cognition-Suite/tree/b2023124a1fa08278e3ee82aefa8ed9faeade995)。26 个上游技能文件中 25 个逐字节未改，仅在入口 [SKILL.md](<preset/skills/j-space/SKILL.md>) 添加了可移除的 DSH 适配区块。
- **客观边界**：
  - 安装本预设**不会**自动挂载宿主事件拦截钩子，持久化控制器依赖 Agent 按协议调用。
  - 包内的压缩归档仅用于完整性校验与无损还原，**不会**压缩发送给模型的 token。
  - 上游发布的 [GLM-5.3-Flash 报告](https://github.com/Tiger3807861189/GLM-5.3-Flash-J-Space-Capability-Realization-Report) 与 [DeepSeek-V4 报告](https://github.com/Tiger3807861189/DeepSeek-V4-J-Space-Capability-Realization-Report) 属于上游实验数据，本项目未复现其中的性能或 token 收益。

---

## 更多文档与维护指南

<details>
<summary>智能体团队协作细节</summary>

- 开启团队模式后，通过 `list_agents` 获取的地址发送消息或分配负责人，更新共享任务时请携带最新修订号。参考 [DSH rc.2 官方团队工具文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/team/tool-agent-team/README.md)。
- 原版 [orchestration 模块](<preset/skills/j-space/modules/orchestration.md>) 负责记录成员工作与独立验收证据，而非另建团队系统；控制器里的 `agent add` / `retire` 仅用于记账，不会创建或停止 DSH 成员。
- `workflow` 仅在用户明确要求批量编排时使用；创建队友一律使用标准子智能体工具。完整对照见 [DSH 适配说明](<preset/skills/j-space/integration/dsh.md>)。

</details>

<details>
<summary>从旧版本升级</summary>

在同一个 profile 重新执行安装命令并重启 DSH Web 即可。现有的 `.jspace/control.json` 与任务记录可直接保留。

如存在自定义配置，请核对以下变更：
1. 若覆盖了 `config.plugins`，请合并新版预设 `delegation` 分组下的三项子智能体工具。
2. 若旧版自定义 persona 后缀仍含 `Your working directory is {{cwd}}.`，请将其删除（当前目录改由 DSH 运行时注入）。
3. DSH `0.3.0-rc.2` 已内置团队组件，可移除旧的 `@deepseek-ai/dsh-experimental-agent-team-profile`。

[旧版 CLI](<bin/cli.js>) 和旧的独立 Cordis 部署插件仅用于管理 `$DSH_HOME/.agent-presets/j-space` 文件副本，不能用来判断新版 DSH 的预设注册状态，请以新建会话菜单为准。完整变更记录见 [CHANGELOG.md](<CHANGELOG.md>)。

</details>

<details>
<summary>原版文件校验与还原</summary>

在已安装包的根目录执行，可通过 [canonical.tar.gz](<vendor/j-space/canonical.tar.gz>) 与 [manifest.json](<vendor/j-space/manifest.json>) 校验或还原上游文件：

```bash
python3 -B tools/upstream_integrity.py verify --runtime preset/skills/j-space --adapters vendor/j-space/adapters.json

# 输出目录必须尚不存在
python3 -B tools/upstream_integrity.py expand --output /tmp/j-space-original-restored
```

</details>

<details>
<summary>开发与测试</summary>

需在完整仓库中运行（npm 包仅包含运行文件与 [校验工具](<tools/upstream_integrity.py>)，不含开发测试脚本）：

```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run test:controller
pnpm run test:integrity
pnpm run test:lossless
pnpm run test:upstream
```

配合隔离安装的 DSH 宿主环境，可执行官方配置兼容与真实安装冒烟测试：

```bash
pnpm run test:host /path/to/isolated-host/node_modules 0.3.0-rc.2
pnpm run test:install /path/to/isolated-host/node_modules /absolute/plugin.tgz 0.3.0-rc.2
```

</details>

---

## 许可证

DSH 包装代码采用 [MIT](<LICENSE>)，上游 J-Space 代码与文本采用 [Apache-2.0](<vendor/j-space/LICENSE>)。其中包含的第三方引文与轨迹片段不受上述许可覆盖，适用各自权利条款，详见 [NOTICE.md](<NOTICE.md>) 与 [上游第三方声明](<vendor/j-space/THIRD_PARTY_NOTICES.md>)。
