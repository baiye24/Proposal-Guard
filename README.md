<div align="center">
  <p>
    <picture>
      <source media="(max-width: 640px)" srcset="assets/proposal-guard-banner-mobile.jpg">
      <img src="assets/proposal-guard-banner.png" alt="Proposal Guard 先查已有方案，跨领域寻找创新思路。支持按需调用 Skill、独立 CLI 和可选 Hook。" width="100%">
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

**Proposal Guard 帮你看清一个方案还有哪里值得改。** 给它一个目标，或告诉它哪里和预期不符。Skill 会比较可能的解释，找出能区分它们的证据，再查最接近的先例和其他领域的解法。提出组合方案时，分别核对各个部件和整套做法，把剩下的可验证差异写清楚。

日常问建议无需创建提案。现有方案就够用时，直接建议复用。有多个可行方向时，简报先给推荐理由，再用编号表列出各方向的适用条件、主要改动和代价。回复编号或名称即可沿所选方向继续设计。

**日常使用只需 Node.js 22+ 和完整的 [Skill 目录](skills/proposal-guard)。** 内含已打包的提案命令及 YAML 解析器，无需全局 CLI。可以独立运行命令，也可以另行启用 Claude Code、Codex、DeepSeek Harness 或 Antigravity 的 [宿主 Hook](#可选宿主-hook)。

## v0.9.0 新功能

**[下载 v0.9.0 独立 Skill 压缩包](https://github.com/baiye24/Proposal-Guard/releases/download/v0.9.0/proposal-guard-skill-v0.9.0.zip)** · [更新说明](https://github.com/baiye24/Proposal-Guard/releases/tag/v0.9.0) · [实测报告](research/benchmark-090/REPORT.md)

从一次解释不了的实验结果出发，Proposal Guard 现在可以结合精读笔记和实验记录，找出值得研究的问题，再把候选想法展开成可验证的方案。

- **积累项目知识。** 按主题归纳多篇论文的发现，保留来源、适用条件和相反证据。可选接入 InsightPro，支持在线读取或导入本地 JSON、JSONL 文件。
- **从六个角度找选题。** 检查结论矛盾、失效边界、跨域迁移、可放松的假设、替代机制和性能权衡。候选卡列出已有先例和可以推翻假设的条件。
- **把候选卡展开为研究蓝图。** 汇总宿主提供的独立评议，修订候选，明确实验对照和评价方法。选定后可写入提案，继续分别查重组件与组合。
- **回放历史研究。** 按年份截断知识，逐张检查候选卡能否提出后来论文的关键机制。

可以直接对 Codex 说「用 `$proposal-guard` 从失败实验里找选题，比较可能的机制，设计一个能推翻首选解释的对照实验」。详见[知识与选题流程](docs/workflow.md#knowledge)。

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

### 从发布包安装

**[直接下载最新版 Skill 压缩包（v0.9.0）](https://github.com/baiye24/Proposal-Guard/releases/download/v0.9.0/proposal-guard-skill-v0.9.0.zip)** · [全部版本](https://github.com/baiye24/Proposal-Guard/releases)

需要 Node.js 22 或更高版本。压缩包已包含运行脚本，无需克隆仓库、运行 npm 或自行构建。

1. 将 ZIP 解压到 `$CODEX_HOME/skills/`，默认目录为 `~/.codex/skills/`。仅在当前项目使用时，解压到项目根目录的 `.agents/skills/`。
2. 确认路径为 `skills/proposal-guard/SKILL.md`，只保留一层 `proposal-guard` 目录，脚本、参考文档和许可证一并保留。
3. 打开新的 Codex 会话，输入 `$proposal-guard` 即可调用。

升级前请保留本地改动。此前用 `install-skill` 安装的用户，建议继续使用[完整版 CLI](#使用完整版-cli-管理安装)更新。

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

## 快速开始

在目标项目里打开 Codex，把已有工作、想改进的指标和观察到的现象告诉 Skill。下面用一个假设场景演示。

```text
$proposal-guard 我已经找到 ERRAND。多个任务共享证据，核查次数翻倍，决策错误率却持平。
是重复核查没有带来新信息，还是事实已更正，决策时却仍在用旧版本？先看已有记录能否区分两种解释。
查一下类似系统怎么做，再看看预算有限时其他领域如何分配核查名额。
把单项方法和组合方案分开查重，告诉我还值得改什么、代价多大。
```

[查看两轮检索如何改变设计](docs/errand-design.md) · [复算两步检查的收益](docs/errand-model.mjs)

想先离线梳理问题，可单独运行 `directions`，不会创建提案。用 `--observation` 逐条补充现象，也可以只给 `--idea`。

```sh
node "<Skill 绝对路径>/scripts/run.mjs" directions --idea "固定预算下怎样减少记忆核查后的错误决策？" --observation "核查次数翻倍，决策错误率持平"
```

`strategies` 从[九种思路](docs/design.md)中按需选择。`investigations` 给出候选解释、可区分它们的已有证据线索、检索词和备选改法。上例可以先查新增核查是否覆盖了不同的关键事实，再对照更正时间、决策时间和实际引用的版本。这些线索需要你或智能体核实。

需要保存材料并继续比较时，在目标项目运行 `start`。将 `<id>` 换成返回的 `state.proposal_id`。`--query` 查直接先例，`--analogy` 查其他领域的解法。两者可单独使用，也可分别重复。

```sh
node "<Skill 绝对路径>/scripts/run.mjs" start --idea "固定预算下怎样减少记忆核查后的错误决策？" --observation "核查次数翻倍，决策错误率持平"
node "<Skill 绝对路径>/scripts/run.mjs" study --proposal <id> --query "agent memory invalidation" --analogy "budgeted maximum coverage" --goal "coverage|cover" --constraint "budget|budgeted" --url https://arxiv.org/abs/2609.29545
```

Skill 会引导智能体精读原文。单用 CLI 时，按[字段说明](docs/workflow.md)填写 `research.json`。

1. 阅读 `articles[].file` 并补全精读笔记。记录观察与假设的关系，填写候选名称、基线和各项主张的公开检索式 `claims[].queries`。组合另列一项，用 `depends_on` 指向组成部分。
2. 用实际候选名执行下方第一条命令。核对本轮原文，在相应的 `recheck` 里填写 `finding` 和 `comparisons`。记录剩余差异、取舍和对照方案后，再运行 `assess` 和 `brief`。

```sh
node "<Skill 绝对路径>/scripts/run.mjs" study --proposal <id> --candidate "共享事实的条件核查"
node "<Skill 绝对路径>/scripts/run.mjs" assess --proposal <id>
node "<Skill 绝对路径>/scripts/run.mjs" brief --proposal <id>
```

**检索会发出什么？** 公开检索式发给 [OpenAlex](https://help.openalex.org/api/searching/)，原文从公开来源获取。加 `--citations` 可沿参考文献和引用论文各追一跳。加 `--asta` 会把公开检索式也发给 [Ai2 Asta](https://allenai.org/asta/resources/mcp) 的 `snippet_search`。可通过环境变量 `ASTA_API_KEY` 提供密钥。若服务拒绝访问，结果会注明错误并保留 OpenAlex 记录。片段只供找线索。观察记录和本地同义词组不随检索式发送。提案保存在 `.proposal-guard/`。

**怎样选论文？** 每式默认取 50 条，最多 500 条。两路共用 8 个候选名额和 3 篇开放全文的默认预算。先例看技术和数学结构，类比优先找目标相近、约束对应、机制不同的工作。`--goal`、`--constraint`、`--method`、`--structure` 可组合指定本地同义词组。初筛保留摘要原句和未知项，标题不计分。能否迁移要看全文中的变量、假设和失效条件。

**怎样看查重结果？** 一篇论文已覆盖整个组合，与多篇论文分别用过其中的部件，结论不同。简报列出先例、原文位置和仍可检验的差异。证据不足时保留未知，零命中不能证明首创。已有 `claims` 的方案默认只补查新增、变化及依赖受影响的主张，可用 `--query` 指定重查。未填写 `claims` 的旧方案沿用原有流程。

[场景图生成案例](docs/sgg-design.md)从无放回排序和条件期望提取训练方法，也解释了为什么一篇摘要得满分的论文会被排除。可执行 `node docs/sgg-estimator.mjs` 比较两种梯度估计。

## 工作流

<p>
  <picture>
    <source media="(max-width: 640px)" srcset="assets/proposal-guard-overview-mobile.jpg">
    <img src="assets/proposal-guard-overview.jpg" alt="检索已有方案，跨领域借鉴，设计候选方案，再检索与验证。需要时进入独立评审。" width="100%">
  </picture>
</p>

| 阶段 | 操作 | 产物 |
| --- | --- | --- |
| 1. 对比调研 | 从目标或异常现象出发，比较不同解释。查直接先例和跨域解法，核对原文与适用条件。 | `research.json`、来源快照 |
| 2. 方案设计 | 分别核对单项主张与组合，比较剩余改进和代价，给出实施步骤、核心对照和评价指标。随时运行 `brief`。 | Markdown 设计简报 |
| 3. 独立评审 | 需要正式评审时，运行 `advance --to design` 并写好 `designs/design.yaml`。`review` 校验设计并冻结设计包、研究记录与引用证据。至少两位非作者评审者在不同会话中，依据 `review-instructions.md` 各自检查全部关键主张并填写十维评审矩阵。 | `review_dir` 下的材料与评审 JSON |
| 4. 裁决 | 用 `review-report --summary` 检查 `report.validation` 和未结问题。需要汇总处置时填写 `chair.json`，再用 `verdict` 明确记录决定。 | 裁决和完整评审报告 |
| 5. 可选交付 | 仅实施提案需要 Git。获得有效批准和用户授权后实施，核对暂存区，运行 `verify --final`。提交后通过宿主回执或 `complete` 对账。 | 提交与暂存树的核对结果 |

**正式评审前**，每条证据都需要两位标注者在不同会话中分别运行 `evidence read`，记录全文交付范围。每条主张也需两位非作者标注，其读取记录要覆盖引用的证据。评审者只能引用相应主张列出的证据。**参与者不足时，保留草稿或待评审批次，列出尚缺的材料和人员。** 不要用虚构 ID 补足人数。

[工作流与字段说明](docs/workflow.md)和[本地证据示例](skills/proposal-guard/references/examples.md)介绍如何从一段源码生成摘录、填写标注并送审。

## 命令速查

下面的提案命令适用于 `node "<Skill 绝对路径>/scripts/run.mjs"` 和完整版 `node "<源码绝对路径>/dist/cli.js"`。独立入口不提供 `install-skill`、`uninstall-skill`、`install`、`uninstall`、`doctor` 或其他宿主管理操作。

| 命令 | 作用 |
| --- | --- |
| `start [--idea <问题> [--observation <现象> ...]] [--kind design\|implementation]` | 有想法时初始化对比调研并保存观察，省略时使用本地模板 |
| `knowledge --input records.json` 或 `knowledge --proposal <id>` | 导入本地记录，或同步提案的精读笔记与有来源的观察 |
| `knowledge --insightpro online --domain <id>` | 按领域导入 InsightPro 条目。将 `online` 换成本地文件路径即可离线导入 |
| `directions --idea <问题> [--observation <现象> ...]` | 离线建议思路、竞争假设、跨领域模型和检索词，匹配到相关知识时生成候选卡 |
| `directions --proposal <id> --reviews panel.json` | 根据宿主评议重排候选并应用作者修订 |
| `blueprint --proposal <id> --card <卡片ID>` | 展开研究蓝图，加 `--adopt <名称> --baseline <基线>` 写入候选 |
| `reconstruct --idea <问题> --until <年份> [--target target.json]` | 按年份截断知识，逐卡对照后续研究贡献 |
| `search [--query <先例>] [--analogy <类比>] [--limit 50] [--top 8] [--citations] [--asta]` | 至少给一路检索式，合并去重和筛选，不写提案 |
| `study --proposal <id> [--query <先例>] [--analogy <类比>] [--url <论文>] [--papers 3] [--candidate <方案名>]` | 支持同样的检索选项，获取开放全文并准备精读笔记，或按候选主张补查 |
| `assess --proposal <id>` | 检查观察与假设的联系，分别汇总全文迁移判断、组件和组合的差异 |
| `brief --proposal <id>` | 将当前调研输出为 Markdown 简报 |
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

MIT，见 [LICENSE](LICENSE)。独立 Skill 附带 [YAML、HTML 和 PDF 解析依赖许可](skills/proposal-guard/THIRD-PARTY.txt)。[English](README_EN.md)
