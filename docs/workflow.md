# 提案流程与 CLI / Proposal workflow and CLI

在提案所在目录运行 `proposal-guard`。源码构建后也可用 `node <绝对路径>/dist/cli.js`。有 Git 工作树时，工具使用工作树根目录。纯设计可在普通目录完成。运行时数据保存在 `.proposal-guard/`，通常应从 Git 中忽略。

Run from the proposal directory or a subdirectory of its Git worktree. Design-only proposals work outside Git. Keep local runtime data in `.proposal-guard/` out of source control.

## 作用范围 / Scope

- `start --kind design` 创建纯设计提案，这是默认值。 `start --kind implementation` 创建需要 Git 交付的提案。
- 在宿主发送独立消息 `proposal-guard: start design` 或 `proposal-guard: start implementation` 可创建并绑定本轮。用 `proposal-guard: attach <id>` 关联已有提案。后续提案轮次用 `proposal-guard: continue`，普通消息会恢复普通轮次。
- 每个提案拥有自己的 `state.json`、`research.json` 和 `designs/`。并行处理时显式传 `--proposal <id>`。只有一个活动提案时允许省略该参数。
- 普通会话和未纳入实施提案的 Git 提交正常放行。Stop 只作用于已绑定的提案轮次。耗尽续行次数时显示未完成，正式结论以结构化裁决为准。

Hook enforcement is opt-in by host session and proposal turn. Keep the ID returned by `start`. A plain prompt leaves the active proposal turn, while `proposal-guard: continue` resumes it.

## 常用命令 / Commands

| Command | Effect |
| --- | --- |
| `status [--proposal <id>]` | 列出提案，或显示当前裁决和有效性 / Inspect proposals and approval validity |
| `start [--kind design\|implementation]` | 创建独立提案 / Start an independent proposal |
| `attach --proposal <id> --host <host> --session-id <session>` | 从 CLI 绑定已知的宿主会话 / Bind a known host session |
| `evidence fetch --url <url>` | 保存有取得记录的响应 / Capture a retrieved source |
| `evidence import --file <file> --url <url>` | 从当前目录导入材料 / Import material relative to the calling directory |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | 交付全文并记下字节范围 / Deliver full text and log its byte range |
| `advance --to design` | 核对研究记录 / Validate research |
| `review [--design <path>]` | 校验提案并冻结评审输入 / Validate and freeze review inputs |
| `review-report [--review-batch <id> --design-hash <sha256>]` | 输出含原始材料、报告和处置记录的 JSON / Export a self-contained review report |
| `verdict --status approved\|limited\|revise\|blocked [--limitation <text>]` | 记录设计裁决 / Record a design verdict |
| `verify --final [--scope <text>]` | 为实施提案核对 Git 暂存树 / Reconcile the staged tree |
| `complete` | 在宿主未提供提交后事件时核对实际提交 / Reconcile a commit when no post-tool event is available |
| `reset --confirm --reason <text>` | 以新批次重新评审 / Reopen with a new review batch |
| `pause`、`resume`、`cancel [--reason <text>]` | 暂停、恢复或结束活动提案 / Pause, resume or cancel |
| `archive --proposal <id>` | 标记终态提案为归档并保留材料 / Mark a terminal proposal archived |
| `recover --proposal <id>` | 从已验证账本重建提案状态 / Rebuild state from the verified ledger |

保留 `start` 返回的提案 ID 和实际路径，再传给其他命令。 `reset --confirm` 表达操作者意图，CLI 无法据此验证身份。有效设计才进入评审轮次，格式校验失败与评审未通过分开计数。

## 研究与材料 / Research and evidence

按问题规模选择 `local`、`comparative` 或 `literature`。将下列字段写入 `start` 返回的 `research` 路径。

| Field | Format |
| --- | --- |
| `proposal_id`、`depth`、`rationale` | 提案、研究深度及选择理由 / Proposal, depth and rationale |
| `uncertainties` | `[{question, fetch_event_ids?, resolution?}]` |
| `prior_work` | `[{fetch_event_id, comparison, relevance, limitations, quality?}]`；文献研究必须给 `quality` 为 high / medium / low |
| `gaps` | `[{id, description, source, evidence_refs, closest_work, check_queries, why_it_matters}]`；对比型和文献研究必填 |
| `search`、`skill` | 可选过程说明和材料引用 / Optional process description and material references |
| `upstream_artifacts` | `[{artifact, fetch_event_id, relevance}]` |

本地研究可引用项目源码、测试或接口材料。对比研究至少比较两个不同的已有工作。文献研究至少比较两个工作，引用一份可核对的全文材料，并为每项工作标注质量档位。`gaps` 的每条空白必须引用本提案可核对的材料、列出最近似工作、给出至少两条补查检索式，并说明判断来源是作者承认还是推断。最近似工作要写清重合点、差异和定位。过程状态为 `observed`、`artifact_verified`、`declared` 或 `unavailable`。`observed` 表示宿主确实执行过检索或技能调用，`artifact_verified` 表示保存的材料哈希与声明过程类型一致，二者不能互相替代。可以复用 [research-idea-review](https://github.com/saideao/research-idea-review) 检索及提取全文，用 `evidence import --upstream-artifact <文件名>` 登记上游工件。支持 `01_plan.json`、`04_fulltext.json`、`05_reviews.json`、`06_landscape.json`、`09_meta_reviews.json`、`10_chair.json`。登记时检查会影响决策的字段：`04_fulltext.json` 的论文编号与全文状态，`05_reviews.json` 的正文精读、页码证据、质量档位和局限，`06_landscape.json` 的空白证据、最近似工作和补查检索式，`09_meta_reviews.json` 的撞车、失败原因、可行性和证伪实验，`10_chair.json` 的逐篇撞车核对、分歧、首个实验和待核实事项。

每次抓取或导入最多 5 MiB UTF-8 文本。用 `--source-kind` 区分来源类型，例如 `source_code`、`official_documentation`、`empirical_paper`。用 `--material-kind` 标注 `full_text`、`abstract`、`code`、`api_documentation` 或 `web_page`。可用 `--work-id`、`--source-version` 固定工作实体与版本，用 `--derived-from-work-id` 记录来源继承。PDF 转文本可登记 `--original-sha256` 和 `--original-pages`。过程材料可标注 `--process-kind search|skill`。区分检索取得和声明导入。识别相同字节、同一工作及部分常见重定向，来源相关性由评审判断。

`full_text_delivered` 表示命令返回了快照全文和字节范围。标注者在设计中给出引用、适用条件、局限和反例，由评审核对其解释。

## 设计包 / Design pack

默认设计文件为提案 `designs/design.yaml`。沿用 `design`、`sources`、`evidence`、`claims`、`artifacts` 和 `review_contract`。 `sources` 使用证据命令返回的源对象， `review_contract.core_only` 为 `true`。

- 证据使用 `id`、`source_id`、`fetch_event_id`、`context_window`、`context_hash` 和两条 `labels`。上下文摘录从原文确定，显式 `context_start`、`context_end` 使用 UTF-8 字节，主张引句 `quote_start`、`quote_end` 使用 UTF-16 下标。
- 标注使用 `{annotator, read_event_id, force_by_axis}` 和主张级的 `{annotator, read_event_ids, force_by_axis}`。读记录来自 `event.payload.read_event_id`，读者和会话信息属于报名方声明。
- 关键主张应有支持证据和可执行的 `falsifier`，填写 `{observation, dataset, baseline, metric, failure_condition, timebox, decision}` 七项。 `counter_evidence` 写 `{evidence_id, issue, conditions}`。
- `artifacts` 每条写 `id`、`name`、`purpose`、`kind`、`depends_on`、`acceptance_criteria`、`necessity_rationale`，并沿依赖链到达关键主张。删除一个工件时，必须能指出哪个关键目标无法实现。
- 主张可用 `category` 标注 `load_bearing`、`background_fact`、`assumption` 或 `design_choice`。关键主张完整评审；背景事实引用证据；假设写 `verification`；设计选择列出 `alternatives`。
- `relation`、`modality`、`scope`、`temporality`、`numeric` 是诊断维度。等级 `0–3` 表示可比力度， `null` 表示不适用， `unknown` 表示待判断。对有证据的维度用逐轴引句与担保。可以用 `evidence_roles_by_axis.<axis>.<id>` 写 `role`、`warrant`、`conditions` 和可选 `quote`。角色包括 `necessary`、`supporting`、`supplementary`、`counter`。同一证据可用具体引句支持多个维度。
- 五轴用于定位过度断言。评审还要核对来源类型、适用条件、反对证据、组合主张与失效条件。测试通过和合法字段都不能证明论证成立。

## 冻结评审与实际交付 / Review and delivery

`review` 返回评审目录。目录中的 `review-instructions.md` 是评审 JSON 的字段说明。 `design.pack`、研究记录、引用证据清单和内容副本共同构成输入。两份评审分别覆盖全部关键主张，记录 `supported`、`partially_supported`、`insufficient` 或 `contradicted`，并说明原因。每份评审还要填写 `review_matrix`，覆盖 problem、novelty、method、data、baseline、metrics、analysis、feasibility、alternatives、falsification 十个维度，并给出判断和理由。评审引用证据时只能使用该主张列出的证据。材料同时保存文字意见、范围、发现与处置。原始提示或回复存在时可重算其哈希，单独上报的哈希标为声明。模型家族与信息隔离分开报告。

存在分歧或重要问题时，可用 `review-report` 取得评审摘要并在 `chair.json` 中保留处置。综合意见可附上游 `09_meta_reviews.json` 与 `10_chair.json`，同时明确两者和当前提案的对应关系。经修订后，新的评审批次保留此前的材料和意见。

纯设计裁决完成后进入 `completed`。实施提案先取得设计裁决，再编写和暂存代码。 `verify --final` 冻结基准 commit 和 index tree，工作树的未暂存内容属于本地工作。宿主提交后按实际 commit SHA、父提交和 tree 核对。无提交后事件时使用 `complete`。设计级裁决从宿主能力独立产生。交付凭证证明提交树与已核对暂存树相符，代码是否实现设计仍由工程评审判断。

## 安装、探针和边界 / Installation and boundaries

- 项目级安装写到工作树根目录。Claude Code 使用 `.claude/settings.json`，Codex 使用 `.codex/hooks.json`，Antigravity 使用 `.agents/plugins/proposal-guard/`。 `--host all --project` 跳过 DSH 用户 profile。
- Codex 输出区分已配置、仅写文件、注册失败和等待 Hook 信任。项目安装需受信任的工作区，并在原生 `/hooks` 中信任新 Hook。DSH 全局安装按 `--profile`、 `DSH_PROFILE`、 `desktop` 的顺序定位。Antigravity 全局安装写入 `~/.gemini/config/plugins/proposal-guard/`（可通过 `ANTIGRAVITY_CONFIG_DIR` 指定目录），默认处于按需技能模式（`hooks.json` 中 `"enabled": false`），普通会话不触发任何钩子，仅在显式调用 `proposal-guard` 技能时经 CLI 运行；在具体项目执行 `install --host antigravity --project`（或全局加 `--hooks`）时开启生命周期钩子（`PreInvocation`、`PreToolUse`、`PostToolUse`、`Stop`），且 `PreToolUse` / `PostToolUse` 仅匹配文件读写、命令执行与检索工具。
- `doctor --host <host> --probe` 输出一次写入目标。在真实会话用原生编辑工具尝试写入，观察 Proposal Guard 拒绝后运行 `doctor --host <host> --confirm <nonce>`。收据记录所用宿主、会话、工具路径和安装指纹，有效期 24 小时。
- 安装和卸载保留归属不明或被修改的配置。卸载时使用原安装范围参数。备份权限采用平台支持的本地文件权限。
- Hook 只约束显式绑定轮次和宿主实际交付的工具事件。CLI、其他进程及未覆盖事件可能需要人工核对。设计评审与探针均处在同一用户边界，术语、身份和来源质量需要可追溯材料支持。
- DSH 插件通过宿主事件取得轮次。配置文件或 Hook 进程不可用时，插件记录诊断并交由宿主继续处理，相关调用缺少该次提案检查。正常返回的拒绝或确认裁决仍照常执行。使用源码链接时可用 `PROPOSAL_GUARD_DSH_CONFIG` 指向实际安装配置。插件在每次工具调用时启动一次子进程，未做常驻进程复用；需要评估性能时按实际延迟测量。
- 状态包含可重建的审核和交付结果。写入进程异常中止若留下锁文件，核对锁中 PID 已退出后清理对应锁，再用 `recover` 核对。0.2.0 单提案状态保留作历史，使用 `start` 创建 0.3 提案并重新登记需要的材料。

[Codex Hooks](https://learn.chatgpt.com/docs/hooks) · [Claude Code Hooks](https://code.claude.com/docs/en/hooks) · [DSH 上游桥接](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/hooks-codex/src/index.ts) · [Antigravity Hooks](https://antigravity.google/docs/hooks)
