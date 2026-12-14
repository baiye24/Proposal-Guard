<div align="center">
  <p>
    <picture>
      <source media="(max-width: 640px)" srcset="assets/proposal-guard-banner-mobile.jpg">
      <img src="assets/proposal-guard-banner.png" alt="Proposal Guard 逐条核对设计提案的证据。可按需调用 $proposal-guard，也可独立使用 CLI 或启用可选 Hook。" width="100%">
    </picture>
  </p>
  <p>
    <a href="skills/proposal-guard/SKILL.md"><img alt="On-demand Skill" src="https://img.shields.io/badge/Skill-on%20demand-087568"></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-2ea44f"></a>
    <a href="#可选宿主-hook"><img alt="Optional host hooks" src="https://img.shields.io/badge/optional%20hooks-Claude%20Code%20%7C%20Codex%20%7C%20DeepSeek%20Harness%20%7C%20Antigravity-111827"></a>
    <a href="README_EN.md"><img alt="Language" src="https://img.shields.io/badge/language-%E4%B8%AD%E6%96%87%20%7C%20English-1f6feb"></a>
  </p>
  <p>
    <a href="#安装">立即安装</a>
    · <a href="#快速开始">快速开始</a>
    · <a href="#工作流">工作流</a>
    · <a href="#命令速查">命令速查</a>
    · <a href="#证据与裁决">证据与裁决</a>
    · <a href="docs/design.md">设计文档</a>
    · <a href="skills/proposal-guard/SKILL.md">Agent Skill</a>
    · <a href="CHANGELOG.md">更新记录</a>
    · <a href="README_EN.md">English</a>
  </p>
</div>

# Proposal Guard

Proposal Guard 0.4.0 是一个按需调用的设计提案 Skill。它把关键主张与原文、标注和证伪条件关联起来，让评审者检查同一份冻结材料，并保留裁决依据。需要交付代码时，再核对 Git 暂存树和实际提交。

**日常使用只需 Node.js 22+ 和完整的 [Skill 目录](skills/proposal-guard)。** 内含已打包的提案命令及 YAML 解析器，无需全局 CLI。可以独立运行命令，也可以另行启用 Claude Code、Codex、DeepSeek Harness 或 Antigravity 的 [宿主 Hook](#可选宿主-hook)。

**让 AI 安装独立 Skill。** 复制下面的提示词即可在 Codex 中按需使用 `$proposal-guard`。默认安装不改动任何宿主的 Hook 配置。

<details>
<summary>展开安装提示词</summary>

```text
请只安装 Proposal Guard 的独立 Skill，仓库为 https://github.com/baiye24/Proposal-Guard

1. 确认 Node.js 为 22 或更新版本。复用本地源码或将仓库克隆到新目录，保留已有改动。
2. 在源码目录运行 npm ci 和 npm run build，然后运行 node dist/cli.js install-skill。
3. 不安装宿主插件，不启用 Hook，不修改现有宿主设置。遇到已有未登记或已修改的 Skill 时保留原目录，报告冲突。
4. 从安装结果读取 target，在一个空目录运行 node "<target>/scripts/run.mjs" status，用实际路径替换 <target>。不要创建提案。
5. 报告安装目录、检查结果、如何调用 $proposal-guard 及对应的卸载命令。如有失败，保留错误输出。
```

</details>

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [工作流](#工作流)
- [命令速查](#命令速查)
- [证据与裁决](#证据与裁决)
- [可选宿主 Hook](#可选宿主-hook)
- [边界与已知限制](#边界与已知限制)
- [仓库结构](#仓库结构)
- [贡献](#贡献)
- [许可](#许可)

## 安装

### 直接复制

把整个 [`skills/proposal-guard/`](skills/proposal-guard) 复制到智能体的技能目录，保留 `proposal-guard` 这一层。Codex 用户级目录为 `$CODEX_HOME/skills`，未设置 `CODEX_HOME` 时为 `~/.codex/skills`。仅在一个项目使用时，可复制到项目根目录的 `.agents/skills/proposal-guard/`。

请保留 `SKILL.md`、`agents/`、`references/`、`scripts/` 和许可文件。入口 `scripts/run.mjs` 会载入已生成的 `scripts/proposal-guard.mjs`。这种方式无需运行 npm。手动复制的目录由你自行管理，更新或移除前先检查本地改动。

### 使用完整版 CLI 管理安装

在源码目录构建并安装用户级 Skill。构建也会更新仓库中的独立 Skill。

```sh
git clone https://github.com/baiye24/Proposal-Guard.git
cd Proposal-Guard
npm ci
npm run build
node dist/cli.js install-skill
```

命令返回 `target` 和 `status`。下面三种范围任选一种。表中命令接在 `node "<源码绝对路径>/dist/cli.js"` 之后。

| 安装参数 | 目标目录 | 卸载参数 |
| --- | --- | --- |
| `install-skill` | `$CODEX_HOME/skills/proposal-guard` 或 `~/.codex/skills/proposal-guard` | `uninstall-skill` |
| `install-skill --project` | 当前项目根目录的 `.agents/skills/proposal-guard` | `uninstall-skill --project` |
| `install-skill --dir <skills 目录>` | 指定目录下的 `proposal-guard` 子目录 | `uninstall-skill --dir <同一目录>` |

`--project` 和 `--dir` 互斥。项目级命令要从目标项目中运行。再次安装可更新本安装器管理的完整副本。安装器会保留未登记、被修改或含额外文件的目录，并报告冲突。

## 快速开始

在目标项目中打开新的 Codex 会话，显式调用 Skill。以下示例只要求设计。

```text
$proposal-guard 请根据本项目源码和测试，为空输入处理写一份设计提案。
先列出关键不确定性。缺少独立标注或评审时保留草稿，说明下一步需要什么。
```

也可直接运行独立入口。以下命令在**目标项目**中执行，用实际绝对路径和返回的 ID 替换占位符。

```sh
node "<Skill 绝对路径>/scripts/run.mjs" status
node "<Skill 绝对路径>/scripts/run.mjs" start --kind design
node "<Skill 绝对路径>/scripts/run.mjs" status --proposal "<id>"
```

`start` 写入 `research.json` 和 `designs/design.yaml` 两份模板，返回 `state.proposal_id`、`research`、`designs` 和 `design`。请保存 ID，后续命令带上 `--proposal <id>`，尤其是有多个活动提案或查询已结束提案时。项目数据保存在 `.proposal-guard/`，建议将其排除在版本控制之外。Git 工作树内使用工作树根目录，纯设计也可在普通目录进行。

## 工作流

<p>
  <picture>
    <source media="(max-width: 640px)" srcset="assets/proposal-guard-overview-mobile.jpg">
    <img src="assets/proposal-guard-overview.jpg" alt="调研取证、设计提案、至少两位评审者独立评审、记录裁决。提案获批且用户授权后，可核对 Git 交付。" width="100%">
  </picture>
</p>

| 阶段 | 操作 | 产物 |
| --- | --- | --- |
| 1. 调研 | 选择 `local`、`comparative` 或 `literature`。记录不确定性、已有工作与空白，运行 `advance --to design`。 | `research.json`、来源快照 |
| 2. 设计 | 填写 `sources`、`evidence`、`claims`、`artifacts` 和 `review_contract`。逐轴给出引句、支持理由、适用条件与反例，关键主张还需可执行的证伪实验。 | `designs/design.yaml` |
| 3. 独立评审 | `review` 校验设计并冻结设计包、研究记录与引用证据。至少两位非作者评审者在不同会话中，依据 `review-instructions.md` 各自检查全部关键主张并填写十维评审矩阵。 | `review_dir` 下的材料与评审 JSON |
| 4. 裁决 | 用 `review-report --summary` 检查 `report.validation` 和未结问题。需要汇总处置时填写 `chair.json`，再用 `verdict` 明确记录决定。 | 裁决和完整评审报告 |
| 5. 可选交付 | 仅实施提案需要 Git。获得有效批准和用户授权后实施，核对暂存区，运行 `verify --final`。提交后通过宿主回执或 `complete` 对账。 | 提交与暂存树的核对结果 |

每条证据都需要两位标注者在不同会话中分别运行 `evidence read`，记录全文交付范围。每条主张也需两位非作者标注，其读取记录要覆盖引用的证据。评审者只能引用相应主张列出的证据。**参与者不足时，保留草稿或待评审批次，列出尚缺的材料和人员。** 不要用虚构 ID 补足人数。

[工作流与字段说明](docs/workflow.md)和[本地证据示例](skills/proposal-guard/references/examples.md)介绍如何从一段源码生成摘录、填写标注并送审。

## 命令速查

下面的提案命令适用于 `node "<Skill 绝对路径>/scripts/run.mjs"` 和完整版 `node "<源码绝对路径>/dist/cli.js"`。独立入口不提供 `install-skill`、`uninstall-skill`、`install`、`uninstall`、`doctor` 或其他宿主管理操作。

| 命令 | 作用 |
| --- | --- |
| `start [--kind design\|implementation]` | 创建提案和模板，默认 `design` |
| `status [--proposal <id>]` | 列出提案，或检查单个提案的裁决有效性与受影响的依赖 |
| `evidence import --file <file> [--url <url>]` | 从调用目录导入文件。项目内文件可省略 URL，或提供匹配的本机 `file:` 地址，记录项目相对路径和快照哈希 |
| `evidence fetch --url <url>` | 抓取来源响应，记录取得过程 |
| `evidence excerpt --fetch-id <id> --text <原文> [--quote <引句>] [--context-start <字节>]` | 定位原文，返回 `source`、`evidence` 和 `quote`，不登记阅读 |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | 返回快照全文和 `event.payload.read_event_id` |
| `advance --to design` | 核对研究记录后进入设计阶段 |
| `review [--design <path>]` | 校验并冻结本提案设计目录中的设计包与引用材料 |
| `review-report [--summary]` | 默认导出完整 JSON。加 `--summary` 查看精简校验结果和问题。历史批次同时指定 `--review-batch` 和 `--design-hash` |
| `verdict --status approved\|limited\|revise\|blocked [--limitation <范围>]` | 提交明确裁决，检查 `recorded`、`status`、`checks` 和 `stage` |
| `verify --final [--scope <说明>]` | 冻结基准提交和整个 Git 暂存树。`--scope` 仅作备注 |
| `complete` | 没有提交后回执时，核对实际提交 |
| `reset --confirm --reason <理由>` | 在允许重开的阶段以新批次重新评审 |
| `pause`、`resume`、`cancel [--reason <理由>]` | 暂停、恢复或取消活动提案 |
| `archive --proposal <id>` | 归档终态提案并保留材料 |
| `recover --proposal <id>` | 从通过校验的账本重建提案状态 |
| `attach --proposal <id> --host <host> --session-id <session>` | 将活动提案关联到已知宿主会话，事件处理需另行启用 Hook |

## 证据与裁决

### 证据来源

- `local` 可使用项目源码、测试或接口材料。`comparative` 至少比较两项不同工作。`literature` 还要引用至少一份可核对的全文，并为每项工作标注 `high`、`medium` 或 `low`。后两类研究的每条 `gaps` 都要说明来源是作者承认还是推断，提供 `evidence_refs`、含重合点、差异和位置的 `closest_work`，以及至少两条 `check_queries`。
- 每份材料限 5 MiB UTF-8 文本。项目外文件导入时须给出真实 HTTP(S) 来源 URL。`import` 和 `fetch` 分别记录 `imported` 与 `retrieved`。使用 `source.fetch_event_id` 定位材料。重复原文用 `--context-start` 指定 UTF-8 起始字节，引句下标按 UTF-16 计算。
- 检索或技能过程的状态可为 `artifact_verified`（快照与声明的过程类型可核对）、`observed`（有成功的宿主工具事件和输出摘要）、`declared`（仅有声明）或 `unavailable`（缺少记录）。导入文件不能证明宿主实际执行过相应操作。

### 判断和处置

标注者对 `relation`、`modality`、`scope`、`temporality`、`numeric` 五个维度分别标注主张力度和证据上限。等级为 `0–3`，`null` 表示不适用，`unknown` 表示待判断。证据角色为 `necessary`、`supporting`、`supplementary` 或 `counter`。评审者对每条关键主张给出 `supported`、`partially_supported`、`insufficient` 或 `contradicted` 并说明理由。

| 裁决 | 记录后的结果 |
| --- | --- |
| `approved` | 纯设计提案进入 `completed`，实施提案进入 `implementation` |
| `limited` | 在明确范围内按上述路径推进。必须使用 `--limitation` 写明边界 |
| `revise` | 更换批次并回到设计阶段，超过轮次上限时进入 `blocked` |
| `blocked` | 更换批次并停止推进，保留历史记录 |

评审建议限用、汇总处置将主张标为 `limited`，或评审上下文为 `shared` 或 `unknown` 时，即使请求 `approved`，也需提供 `--limitation` 并按 `limited` 记录。未解决的实质问题仍须处理。批准请求未通过校验时，命令返回非零退出码和 `recorded: false`。即使输出建议 `revise`，也会保留 `review` 阶段与原批次。只有显式裁决 `revise` 或 `blocked` 才会在裁决时更换批次。

`status --proposal <id>` 中的 `design_approval.current` 表示历史批准现在是否仍有效。批准失效时查看 `design_approval.reason` 和 `design_approval.stale`。若证据快照失效，`scope: evidence` 会按冻结的依赖关系列出受影响的证据、主张和工件。查询保留原阶段和历史。材料或评审记录变化后，先核实原因再决定是否重开。`ledger.jsonl` 以摘要链记录证据、阅读、评审和裁决事件。

提交前检查**整个暂存区**，避免纳入无关改动。提交需要用户授权。`matched` 表示实际提交、父提交与树符合先前核对结果。实现是否满足设计仍需工程评审和测试。

## 可选宿主 Hook

只有希望宿主在提案轮次检查写入、提交或停止事件时，才需要配置 Hook。保留构建后的源码目录，Hook 命令会引用其中的运行文件。以下是四种可选安装命令，从源码目录选择所需的一条。项目级安装时，在目标项目改用 CLI 的绝对路径并加 `--project`。

```sh
node dist/cli.js install --host claude
node dist/cli.js install --host codex
node dist/cli.js install --host dsh
node dist/cli.js install --host antigravity
```

| 宿主 | 用户级 | 项目级 |
| --- | --- | --- |
| Claude Code | Claude 用户设置 | `.claude/settings.json` |
| Codex | 本地 marketplace 与插件 | `.codex/hooks.json` |
| DeepSeek Harness | 按 `--profile`、`DSH_PROFILE`、`desktop` 的顺序选择 profile | 跳过 DSH 用户 profile |
| Antigravity | `~/.gemini/config/plugins/proposal-guard/`，默认关闭 Hook，`--hooks` 可启用 | `.agents/plugins/proposal-guard/`，默认启用 Hook，`--no-hooks` 可关闭 |

Codex 需要信任工作区，并在 `/hooks` 审阅新 Hook。DSH 会在选定 profile 中登记依赖和 bundle，并链接到 `node_modules`。Antigravity 原生插件包含完整 Skill、`plugin.json`、`hooks.json` 和兼容路径 `docs/workflow.md`。可通过 `ANTIGRAVITY_CONFIG_DIR` 指定全局配置目录。`--no-hooks` 仅适用于 `--host antigravity`，其他宿主及 `all` 会拒绝该参数。

查看安装命令的文件、注册和信任状态。卸载时使用相同宿主与范围，例如 `node dist/cli.js uninstall --host codex`。安装器保留归属不明或已被用户修改的配置。

### 现场验证

在目标项目使用完整版 CLI。`doctor --host all` 只读取已有健康记录并计算 `verified_hosts`。空列表或成功退出都不能证明阻断已生效。

1. 启用并信任对应 Hook 后，运行 `doctor --host codex --probe`，其他宿主替换 `codex`。
2. 在同一项目的真实宿主会话中，用原生编辑工具尝试创建返回的 `target`。确认 Proposal Guard 拒绝写入。
3. 在 10 分钟内运行 `doctor --host codex --confirm <nonce>`。通过的收据保存在 `.proposal-guard/health.json`，绑定安装指纹，有效期 24 小时。

### 绑定提案轮次

Hook 可用后，发送一条独立消息。此处的消息用于绑定宿主轮次，与 `$proposal-guard` 的按需调用分开。

| 目的 | 发送内容 |
| --- | --- |
| 开始纯设计提案 | `proposal-guard: start design` |
| 开始实施提案 | `proposal-guard: start implementation` |
| 关联已有提案 | `proposal-guard: attach <id>` |
| 继续提案轮次 | `proposal-guard: continue` |

普通新消息会恢复普通轮次。已绑定轮次在调研或评审阶段遇到 `Stop` 时可能要求继续，续行机会耗尽后显示未完成。正式结果以已记录的裁决为准。

## 边界与已知限制

- 独立 Skill 不拦截文件写入或 Git 提交。Hook 只能检查显式绑定的轮次和宿主实际上报的事件。现场验证只覆盖已观察到的工具路径。
- DSH 适配器无法读取配置或启动 Hook 进程时会记录诊断，并放行当次工具调用。
- 五轴校验可以定位过度断言。来源可靠性、标注质量、评审隔离与统计校准仍需另行核实。不同会话 ID 和 `reset --confirm` 都无法证明操作者身份。

## 仓库结构

```text
skills/proposal-guard/    独立 Skill、运行器、参考资料和许可
scripts/build-skill.mjs   打包提案命令与 YAML 解析器，更新随包资源
src/commands.ts           Skill 与完整版 CLI 共用的提案命令
src/cli.ts                完整版 CLI，增加安装、卸载和宿主探针
src/core/                 证据、设计校验、状态机、账本、门禁、交付和探针
src/core/review.ts        冻结评审输入、校验评审、汇总处置和报告
src/install/              独立 Skill 与四个宿主的安装器
hosts/dsh/                DeepSeek Harness 适配器
docs/                     设计说明、工作流与评审结果
```

## 贡献

- 修改源码后运行 `npm run build`、`npm run check:skill` 和 `npm test`。请随源码一起更新生成的 Skill 文件，提交前检查工作区。
- 新增宿主适配器时，在 `src/tests` 补充事件签名、拦截与放行用例。
- 保持中英文文档的内容和章节顺序一致。欢迎通过 GitHub Issue 或 Pull Request 提交问题与改进。

## 许可

MIT，见 [LICENSE](LICENSE)。独立 Skill 还附带 [YAML 依赖的许可](skills/proposal-guard/THIRD-PARTY.txt)。[English](README_EN.md)
