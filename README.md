**用 AI 自动安装。** 把下面的提示词复制给当前会话的编码智能体，它会完成克隆、构建、宿主安装与 `doctor` 自检。

<details>
<summary>展开 AI 自动安装提示词（Claude Code / Codex / DeepSeek Harness / Antigravity）</summary>

```text
请在这台电脑上安装 Proposal Guard，并完成自检。

仓库：https://github.com/baiye24/Proposal-Guard
当前宿主：<Claude Code / Codex / DeepSeek Harness / Antigravity，按实际会话填写>

步骤：
1. 把仓库克隆到稳定目录（例如 ~/tools/Proposal-Guard），不要放在临时目录。
2. 确认 Node.js 版本不低于 22，运行 npm ci 与 npm run build。
3. 按宿主运行安装命令：
   Claude Code：node dist/cli.js install --host claude
   Codex：node dist/cli.js install --host codex
   DeepSeek Harness：node dist/cli.js install --host dsh
   Antigravity（按需技能模式，全局默认关闭钩子、不干涉普通会话）：node dist/cli.js install --host antigravity
   需要在当前项目启用强门禁钩子拦截时，加 --project；需要全局启用 Antigravity 钩子时，加 --hooks。
4. 运行 node dist/cli.js doctor --host all，把每个宿主的配置写入、注册状态与阻断结果原样报告。
5. Codex 出现待信任提示时，列出需要在 /hooks 审阅并信任的条目，由我确认；DSH 安装后确认当前 profile 的依赖与 bundle 已写入；Antigravity 默认全局安装为按需技能模式（hooks.json 中 enabled: false），确认插件未被 config.json 停用后开启新会话即可。不要改动无关配置。
6. 报告安装目录、宿主、doctor 结果和卸载命令。

约束：不要用模拟配置替代真实安装；doctor 失败时保留原始错误输出并停止。
```

</details>

<div align="center">
  <p>
    <img src="assets/proposal-guard-overview.jpg" alt="Proposal Guard：跨宿主事件的提案门禁" width="100%">
  </p>
  <p>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-2ea44f"></a>
    <a href="#安装"><img alt="Hosts" src="https://img.shields.io/badge/hosts-Claude%20Code%20%7C%20Codex%20%7C%20DeepSeek%20Harness%20%7C%20Antigravity-111827"></a>
    <a href="docs/workflow.md"><img alt="Workflow" src="https://img.shields.io/badge/workflow-design%20%E2%86%92%20review%20%E2%86%92%20verdict-0ea5e9"></a>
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

Proposal Guard 是面向编码智能体的设计提案门禁，覆盖 Claude Code、Codex、DeepSeek Harness 与 Antigravity。它把关键主张绑定到可核对的原文与标注，冻结评审输入，要求两份独立评审覆盖全部关键主张，并用结构化裁决决定提案能否进入实施。实施完成后，另行核对 Git 暂存树与实际提交，把设计批准和代码交付分开报告。

## 目录

- [它解决什么问题](#它解决什么问题)
- [工作流](#工作流)
- [快速开始](#快速开始)
- [安装](#安装)
- [命令速查](#命令速查)
- [证据与裁决](#证据与裁决)
- [边界与已知限制](#边界与已知限制)
- [仓库结构](#仓库结构)
- [贡献](#贡献)
- [许可](#许可)

## 它解决什么问题

- **主张与证据脱节。** 每条证据记录 `fetch_event_id`、上下文摘录与哈希；每条主张写明支持证据、适用条件、局限与反例，关键主张还要给出可执行的证伪实验。
- **评审互相污染。** `review` 冻结设计包、研究记录与引用证据副本，两份评审分别覆盖全部关键主张，并用十维矩阵记录判断与理由；评审只能引用该主张列出的证据。
- **裁决无法复核。** `verdict` 绑定设计哈希与有效评审。实施提案再用 `verify --final` 冻结基准提交与暂存树，提交后按实际 SHA、父提交与树核对，设计批准不等于代码交付通过。
- **宿主行为不可见。** `doctor` 针对每个宿主发送现场写入挑战，分别报告配置写入、注册状态与真实阻断结果。

## 工作流

| 阶段 | 做什么 | 产物 |
| --- | --- | --- |
| 01 接入 | 宿主 hook 把会话、提示、工具前后与停止事件归一为 `GateEvent`。只有显式绑定的提案轮次受门禁约束，普通会话与普通提交按原工作流运行。 | `state.json`、`ledger.jsonl` |
| 02 结构化设计包 | 按关键不确定性选择 `local`、`comparative` 或 `literature` 调研深度，记录已有工作与研究空白；设计包写入 `sources`、`evidence`、`claims`、`artifacts` 与 `review_contract`。 | `research.json`、`designs/design.yaml` |
| 03 五轴证据校准 | 沿 `relation`、`modality`、`scope`、`temporality`、`numeric` 逐轴标注主张力度与证据上限，等级 `0–3`，`null` 表示不适用，`unknown` 表示待判断；证据角色分 `necessary`、`supporting`、`supplementary`、`counter`。 | 逐轴引句与担保 |
| 04 裁决与推进 | `review` 冻结评审输入并生成评审说明；两份评审给出 `supported`、`partially_supported`、`insufficient` 或 `contradicted`；`verdict` 记录 `approved`、`limited`、`revise` 或 `blocked`。 | 评审目录、裁决、`review-report` |

另有两条贯穿机制。证据账本是带摘要链的 JSONL，记录检索、取得、读取、评审与裁决事件。依赖失效沿证据、主张与工件关系传播过期标记，评审失败或证据失效会触发对应主张与工作状态的回退。

## 快速开始

需要 Node.js 22 或更新版本。Git 只在实施提案的交付核对中使用。

```sh
git clone https://github.com/baiye24/Proposal-Guard.git
cd Proposal-Guard
npm ci
npm run build
node dist/cli.js start --kind design
```

1. `start` 返回提案 ID、`research` 路径与设计目录。保留该 ID，后续命令在多提案并存时用 `--proposal <id>` 指定。
2. 按关键不确定性填写 `research.json`。对比研究与文献研究要在 `gaps` 中逐条写出 `evidence_refs`、`closest_work` 与至少两条 `check_queries`，然后运行 `advance --to design` 核对研究记录。
3. 编写 `designs/design.yaml`，运行 `review`。评审目录中的 `review-instructions.md` 给出评审 JSON 的字段说明，材料副本与冻结哈希同时保存。
4. 两位评审分别写评审 JSON，运行 `verdict` 记录设计裁决。纯设计提案到此完成；实施提案继续实现、暂存并运行 `verify --final`。
5. 用 `review-report` 导出含原始材料、评审意见与处置记录的 JSON；已完成的提案可用 `archive` 归档。

在宿主会话中，可以用独立消息把当前轮次纳入流程：

| 目的 | 发送内容 |
| --- | --- |
| 开始纯设计提案 | `proposal-guard: start design` |
| 开始实施提案 | `proposal-guard: start implementation` |
| 关联已有提案 | `proposal-guard: attach <id>` |
| 继续提案轮次 | `proposal-guard: continue` |

普通消息会恢复普通轮次。`Stop` 事件只作用于已绑定的提案轮次，耗尽续行次数时显示未完成，正式结论以结构化裁决为准。

## 安装

先在源码目录完成构建：

```sh
npm ci
npm run build
```

再按宿主安装。默认写入用户级配置，加 `--project` 写入当前工作树根目录：

```sh
node dist/cli.js install --host claude
node dist/cli.js install --host codex
node dist/cli.js install --host dsh
node dist/cli.js install --host antigravity
node dist/cli.js doctor --host all
```

| 宿主 | 全局 | 项目级 |
| --- | --- | --- |
| Claude Code | Claude 用户设置 | 工作树根目录的 `.claude/settings.json` |
| Codex | 本地 marketplace 与插件 | 工作树根目录的 `.codex/hooks.json` |
| DeepSeek Harness | 由 `--profile`、`DSH_PROFILE` 或 `desktop` 选择的 profile | 项目级安装跳过 DSH 用户 profile |
| Antigravity | `~/.gemini/config/plugins/proposal-guard/`（默认按需技能模式，hooks 关闭；加 `--hooks` 全局启用） | 工作树根目录的 `.agents/plugins/proposal-guard/`（默认启用项目级 hooks；加 `--no-hooks` 关闭） |

Codex 需要在受信任的工作区用 `/hooks` 审阅并信任新 Hook。DSH 安装会把适配器写入当前 profile 的依赖与 bundle 列表，并在 `node_modules` 建立链接；插件读取失败或 Hook 进程启动失败时会记录诊断并放行当次工具调用。Antigravity 安装会写入原生插件包（包含 `plugin.json`、`hooks.json`、`skills/proposal-guard/SKILL.md` 与 `docs/workflow.md`）：全局安装默认在 `hooks.json` 中设置 `"enabled": false`，平时不拉起任何钩子进程、不干涉普通会话，仅在用户显式调用 `proposal-guard` 技能时通过 CLI 执行流程；在具体项目运行 `--project`（或全局追加 `--hooks`）后启用生命周期钩子，且仅监听文件读写、命令执行与检索相关工具，可在 `ANTIGRAVITY_CONFIG_DIR` 指定全局配置目录。

安装结果分别报告配置写入、插件注册与待信任状态。卸载使用与安装相同的宿主和范围参数：

```sh
node dist/cli.js uninstall --host codex
```

归属不明或已被用户修改的配置会保留。`doctor` 的探针使用隔离目录，分别检查四个宿主的配置、注册与真实阻断能力，结果写入 `.proposal-guard/health.json`。

## 命令速查

| 命令 | 作用 |
| --- | --- |
| `start [--kind design\|implementation]` | 创建独立提案 |
| `status [--proposal <id>]` | 列出提案，或显示当前裁决与有效性 |
| `advance --to design` | 核对研究记录后进入设计阶段 |
| `review [--design <path>]` | 校验提案并冻结评审输入 |
| `verdict --status approved\|limited\|revise\|blocked` | 记录设计裁决，`limited` 必须附 `--limitation` |
| `verify --final [--scope <text>]` | 为实施提案核对 Git 暂存树并冻结基准 |
| `complete` | 在宿主没有提交后事件时核对实际提交 |
| `review-report` | 导出含材料、评审与处置的 JSON |
| `reset --confirm --reason <text>` | 以新批次重新评审 |
| `pause`、`resume`、`cancel --reason <text>` | 暂停、恢复或结束活动提案 |
| `archive --proposal <id>` | 归档终态提案并保留材料 |
| `recover --proposal <id>` | 从已验证账本重建提案状态 |
| `evidence fetch --url <url>` | 保存带取得记录的来源响应 |
| `evidence import --file <file> --url <url>` | 从当前目录导入材料 |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | 交付全文并记录字节范围 |

## 证据与裁决

调研深度按问题规模选择。`local` 可引用项目源码、测试或接口材料；`comparative` 至少比较两个不同的已有工作；`literature` 还要引用一份可核对的全文材料，并为每项工作标注 `high`、`medium` 或 `low` 质量档位。`gaps` 的每条空白都要说明判断来源是作者承认还是推断，并给出重合点、差异与定位。

过程状态分 `observed`、`artifact_verified`、`declared` 与 `unavailable`。`observed` 表示宿主确实执行过检索或技能调用，`artifact_verified` 表示保存材料的哈希与声明类型一致，二者不能互相替代。

裁决语义：

| 裁决 | 含义 |
| --- | --- |
| `approved` | 证据与评审覆盖全部关键主张，可以进入实施 |
| `limited` | 有限范围内成立，必须写明限制条件，外部证据需另行核对 |
| `revise` | 需要修订设计或补足证据后重新评审 |
| `blocked` | 关键主张缺少证据或评审未通过 |

设计裁决完成后，纯设计提案进入 `completed`。实施提案在实现并暂存目标文件后运行 `verify --final`，冻结基准提交与 index tree；宿主提交后按实际 SHA、父提交与树核对，没有提交后事件时使用 `complete`。交付凭证只证明提交树与已核对暂存树相符，代码是否实现设计仍由工程评审判断。

## 边界与已知限制

- `doctor` 只验证实际观察到的宿主写入路径与现场挑战，不能证明所有宿主会话都已启用门禁。
- DSH 适配器在配置不可读或 Hook 进程不可用时记录诊断并放行当次调用，该次工具调用不受门禁检查。
- 五轴用于定位过度断言。来源可靠性、评审者信息隔离与统计校准需要外部证据，测试通过和字段合法都不能证明论证成立。
- `reset --confirm` 表达操作者意图，CLI 无法据此验证身份。
- 普通提交与未绑定提案的会话不拦截；安装与卸载只处理归属明确的改动。

## 仓库结构

```text
src/core       事件归一、门禁判定、状态机、账本与失效传播
src/install    四个宿主的安装器、配置合并与探针
src/review     设计包校验、评审冻结与裁决
hosts/dsh      DeepSeek Harness 适配器
skills/        proposal-guard Agent Skill
docs/          设计说明、工作流与评审结果
```

## 贡献

- 改动后运行 `npm run build` 与 `npm test`，提交前保持工作区干净。
- 新增宿主适配器时，在 `src/tests` 补充事件签名、拦截与放行用例。
- 文档保持中英文同步，中文页与英文页的章节顺序一致。
- 问题与改进通过 GitHub Issue 或 Pull Request 提交。

## 许可

MIT，见 [LICENSE](LICENSE)。[English](README_EN.md)
