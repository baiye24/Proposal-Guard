# 提案流程与 CLI / Proposal workflow and CLI

在目标项目中执行命令，保留当前工作目录。独立 Skill 使用 `node "<Skill 绝对路径>/scripts/run.mjs" <命令>`，要求 Node.js 22 或更新版本。完整版使用 `node "<源码绝对路径>/dist/cli.js" <命令>` 或已安装的 `proposal-guard <命令>`。有 Git 工作树时，工具使用工作树根目录。纯设计可在普通目录完成。运行时数据保存在 `.proposal-guard/`，通常应从 Git 中忽略。

Run `node "<skill>/scripts/run.mjs" <command>` from the target project with Node.js 22+. The portable folder includes its own runtime. Only the full CLI manages host installations and probes. Design-only proposals work outside Git. Keep local runtime data in `.proposal-guard/` out of source control.

## 作用范围 / Scope

- 优化方案从 `start --idea "<目标>"` 开始。普通本地提案仍可用 `start`。默认只做设计，需 Git 交付时添加 `--kind implementation`。
- 仅在已安装并启用 Hook 的宿主中，发送独立消息 `proposal-guard: start design` 或 `proposal-guard: start implementation` 可创建并绑定本轮。用 `proposal-guard: attach <id>` 关联已有提案。后续提案轮次用 `proposal-guard: continue`，普通消息会恢复普通轮次。
- `start` 生成 `state.json`、`research.json` 和 `designs/design.yaml` 模板，返回 `state.proposal_id`、`research`、`designs`、`design`。后续命令建议一律传 `--proposal <id>`。只有一个活动提案时才可省略。结案、取消后用 ID 查询。
- 普通会话和未纳入实施提案的 Git 提交正常放行。Stop 只作用于已绑定的提案轮次。耗尽续行次数时显示未完成，正式结论以结构化裁决为准。

Hook enforcement is opt-in by host session and proposal turn. Keep the ID returned by `start`. A plain prompt leaves the active proposal turn, while `proposal-guard: continue` resumes it.

## 常用命令 / Commands

| Command | Effect |
| --- | --- |
| `status [--proposal <id>]` | 列出提案，或显示当前裁决和有效性 / Inspect proposals and approval validity |
| `start [--idea <problem>] [--kind design\|implementation]` | 带想法时生成对比调研和创新设计模板 / Seed a comparative proposal with a design problem |
| `search --query <text> [--query <text> ...]` | 按检索式并行查询 OpenAlex / Find papers by topic, independently of proposals |
| `brief --proposal <id>` | 将本地调研整理为 Markdown 方案简报 / Render the current research as Markdown |
| `attach --proposal <id> --host <host> --session-id <session>` | 从 CLI 绑定已知的宿主会话 / Bind a known host session |
| `evidence fetch --url <url>` | 保存有取得记录的响应 / Capture a retrieved source |
| `evidence import --file <file> [--url <url>]` | 从当前目录导入材料 / Import material relative to the calling directory |
| `evidence excerpt --fetch-id <id> --text <text> [--quote <quote>] [--context-start <byte>]` | 生成含原文、哈希、偏移和空标签数组的摘录 / Locate a verbatim excerpt and quote |
| `evidence read --fetch-id <id> --reader-id <id> --session-id <id>` | 交付全文并记下字节范围 / Deliver full text and log its byte range |
| `advance --to design` | 核对研究记录 / Validate research |
| `review [--design <path>]` | 校验提案并冻结评审输入 / Validate and freeze review inputs |
| `review-report [--summary] [--review-batch <id> --design-hash <sha256>]` | 默认导出原文与历史，`--summary` 只返回核对结果和发现等关键字段 / Export a full or compact review report |
| `verdict --status approved\|limited\|revise\|blocked [--limitation <text>]` | 记录设计裁决 / Record a design verdict |
| `verify --final [--scope <text>]` | 为实施提案核对 Git 暂存树 / Reconcile the staged tree |
| `complete` | 在宿主未提供提交后事件时核对实际提交 / Reconcile a commit when no post-tool event is available |
| `reset --confirm --reason <text>` | 以新批次重新评审 / Reopen with a new review batch |
| `pause`、`resume`、`cancel [--reason <text>]` | 暂停、恢复或结束活动提案 / Pause, resume or cancel |
| `archive --proposal <id>` | 标记终态提案为归档并保留材料 / Mark a terminal proposal archived |
| `recover --proposal <id>` | 从已验证账本重建提案状态 / Rebuild state from the verified ledger |

保留 `start` 返回的提案 ID 和实际路径，再传给其他命令。 `reset --confirm` 表达操作者意图，CLI 无法据此验证身份。有效设计才进入评审轮次，格式校验失败与评审未通过分开计数。

## 从已有方案到改进设计 / Designing from prior work

`start --idea` 把目标写进设计包并在 `research.json` 中初始化 `depth: comparative` 和 `innovation`。先对照最相似的工作，再找其他行业解决同类问题的机制。两者都要查原文。候选方案形成后，换术语重新检索组合是否已有先例，必要时直接推荐复用。只需设计草稿时可随时运行 `brief`，无需进入正式评审。

`search` 只把显式给出的检索词发给 [OpenAlex](https://help.openalex.org/api/)。可重复给出 `--query`，同时最多发出三个请求，每个检索式最多返回五条标题、年份和链接。它独立于提案，不接受 `--proposal`，不改动本地文件。各检索式的失败单独显示。用宿主检索项目、产品或专利，按需要用 `evidence fetch` 或 `import` 留存选中的原文。离线时直接用本地资料。

| `research.json` 中的字段 | 写入内容 |
| --- | --- |
| `innovation.idea`、`goal` | 原始想法和可比较的目标、资源约束 |
| `innovation.transfers[]` | `domain` 原领域、`mechanism` 原理、`adaptation` 如何迁移、`limit` 失效条件、`evidence_refs` 来源 |
| `innovation.candidates[]` | `name` 方案名、`baseline` 现有方案、`change` 具体差异、`tradeoff` 代价、`experiment` 最小对照实验与放弃条件 |
| `candidates[].recheck[]` | `query` 实际检索式、`finding` 发现或待查项、`evidence_refs` 相关原文 |
| `innovation.recommendation` | 选哪个方案、理由和下一步，也可建议直接采用已有工作 |

以上列表按需增删条目。`evidence_refs` 保存本提案的 `fetch_event_id` 数组。简报会显示关联地址，正式评审会一并冻结引用的材料。查询未命中不能证明首创。

Use `start --idea` for comparative research. Search multiple fields with repeated `--query` flags. Only these terms are sent to OpenAlex. Treat results as leads, read the original sources and compare alternatives against the closest prior work. Record adaptations and limits in `innovation.transfers`, then search again for each combination in `innovation.candidates[].recheck`. Use `brief --proposal <id>` to print a Markdown draft at any time. The agent writes the design and recommendation. The CLI renders the saved research.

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

从项目子目录执行 `evidence import --file <file>` 时文件相对当前工作目录解析。省略 `--url` 时文件的真实路径必须在项目内，来源记录包含相对项目根的 `local_path` 与内容哈希，必要时用 `--source-version` 标明版本。导入是当时的快照，之后修改原工作文件不会更新快照。要复核新版本需要重新导入。网络资料的 `--url` 应为真实 HTTP(S) 来源。项目内文件也接受与 `--file` 一致的本机 `file:` 地址，自动转换为项目相对路径。没有宿主观察和上游材料时可省略 `skill`、`search`，或注明 `{"status":"unavailable"}`。仅用于 `gaps[].evidence_refs` 的抓取事件也会被核对和冻结。

`evidence excerpt` 使用 `--text` 精确匹配原文，返回 `source`、`evidence`、`quote`。有重复时用 `--context-start` 指定原文位置，或收窄摘录使引句唯一。偏移从零开始，包含起点、不含终点。命令不产生阅读记录，也不填写评审意见。

每次抓取或导入最多 5 MiB UTF-8 文本。用 `--source-kind` 区分来源类型，例如 `source_code`、`official_documentation`、`empirical_paper`。用 `--material-kind` 标注 `full_text`、`abstract`、`code`、`api_documentation` 或 `web_page`。可用 `--work-id`、`--source-version` 固定工作实体与版本，用 `--derived-from-work-id` 记录来源继承。PDF 转文本可登记 `--original-sha256` 和 `--original-pages`。过程材料可标注 `--process-kind search|skill`。区分检索取得和声明导入。识别相同字节、同一工作及部分常见重定向，来源相关性由评审判断。

`full_text_delivered` 表示命令返回了快照全文和字节范围。标注者在设计中给出引用、适用条件、局限和反例，由评审核对其解释。

## 设计包 / Design pack

默认设计文件为提案 `designs/design.yaml`。沿用 `design`、`sources`、`evidence`、`claims`、`artifacts` 和 `review_contract`。 `sources` 使用证据命令返回的源对象， `review_contract.core_only` 为 `true`。

- 证据使用 `id`、`source_id`、`fetch_event_id`、`context_window`、`context_hash` 和两条 `labels`。上下文摘录从原文确定，显式 `context_start`、`context_end` 使用 UTF-8 字节，主张引句 `quote_start`、`quote_end` 使用 UTF-16 下标。
- 每条证据的两条标签由不同会话中的两位标注者提供。每条主张恰有两位不同的非作者标注者，各自的读记录覆盖全部所引证据，作者不能标注自己的支持或反对证据。标注使用 `{annotator, read_event_id, force_by_axis}` 和主张级的 `{annotator, read_event_ids, force_by_axis}`。读记录来自 `event.payload.read_event_id`，读者和会话信息属于报名方声明。
- 关键主张应有支持证据和可执行的 `falsifier`，填写 `{observation, dataset, baseline, metric, failure_condition, timebox, decision}` 七项。 `counter_evidence` 写 `{evidence_id, issue, conditions}`。
- `artifacts` 每条写 `id`、`name`、`purpose`、`kind`、`depends_on`、`acceptance_criteria`、`necessity_rationale`，并沿依赖链到达关键主张。删除一个工件时，必须能指出哪个关键目标无法实现。
- 主张可用 `category` 标注 `load_bearing`、`background_fact`、`assumption` 或 `design_choice`。关键主张完整评审；背景事实引用证据；假设写 `verification`；设计选择列出 `alternatives`。
- `relation`、`modality`、`scope`、`temporality`、`numeric` 是诊断维度。等级 `0–3` 表示可比力度， `null` 表示不适用， `unknown` 表示待判断。对有证据的维度用逐轴引句与担保。可以用 `evidence_roles_by_axis.<axis>.<id>` 写 `role`、`warrant`、`conditions` 和可选 `quote`。角色包括 `necessary`、`supporting`、`supplementary`、`counter`。同一证据可用具体引句支持多个维度。
- 五轴用于定位过度断言。评审还要核对来源类型、适用条件、反对证据、组合主张与失效条件。测试通过和合法字段都不能证明论证成立。

## 冻结评审与实际交付 / Review and delivery

没有合适的标注者时保留设计草稿，缺少评审者时保留冻结材料，列出缺项。不得虚构身份和会话。`review` 仅在 `advance --to design` 后可用，返回评审目录与批次。一个批次只对应一份设计。保留 `review_batch`、`design_hash` 和 `input_digest`。至少两名不同会话中的非作者评审者分别检查同一组冻结材料。目录中的 `review-instructions.md` 是评审 JSON 的字段说明。 `design.pack`、研究记录、引用证据清单和内容副本共同构成输入。两份评审分别覆盖全部关键主张，记录 `supported`、`partially_supported`、`insufficient` 或 `contradicted`，并说明原因。每份评审还要填写 `review_matrix`，覆盖 problem、novelty、method、data、baseline、metrics、analysis、feasibility、alternatives、falsification 十个维度，并给出判断和理由。评审引用证据时只能使用该主张列出的证据。材料同时保存文字意见、范围、发现与处置。原始提示或回复存在时可重算其哈希，单独上报的哈希标为声明。模型家族与信息隔离分开报告。

先运行 `review-report --summary`，查看 `report.validation.errors`、`warnings`、`limitation_reasons`、`reviews_digest` 和 `report.findings`。完整报告可包含多份全文和其他评审意见，按需保存至评审目录外，不要提供给需隔离的评审者。存在分歧或重要问题时在 `chair.json` 中记录处置。重放历史时按作出处置的那一批冻结材料复核依据。同一发现每批只能处置一次，引用的证据必须属于对应主张。主张改名、拆分或删除时可用设计位置、反例或适用边界说明处理依据。综合意见可附上游 `09_meta_reviews.json` 与 `10_chair.json`，同时明确两者和当前提案的对应关系。经修订后，新的评审批次保留此前的材料和意见。

正式裁决必须给出 `--status`。显式申请 `limited`，或因评审者建议、信息隔离为 `shared` / `unknown`、主张限用而降级时，都要用 `--limitation` 说明真实限制。返回的 `limitations` 记录范围，`limitation_reasons` 记录原因。批准条件不满足时命令返回非零，`recorded: false` 表示未写入裁决，当前评审批次不变。显式 `revise` 和 `blocked` 记录裁决并结束本轮。只在决定重新评审时执行 `reset --confirm --reason <理由>`。

`status --proposal <id>` 将历史结果与 `design_approval.current` 分开。快照失效时 `stale` 列出可定位的取得事件、证据、受影响主张与依赖工件。整体批准失效或无法复核时分别标记 `scope: approval` 或 `unavailable`。检查不改写历史阶段，当前批准失效时不得继续交付。

纯设计获批后进入 `completed`。实施提案先取得设计裁决，再编写和暂存代码。 在用户授权范围内核对全部暂存路径，保留其他工作。`verify --final` 冻结基准 commit 和整个 index tree，`--scope` 只记备注，不筛选文件。工作树的未暂存内容属于本地工作。宿主提交后按实际 commit SHA、父提交和 tree 核对。无提交后事件时使用 `complete`。设计级裁决从宿主能力独立产生。交付凭证证明提交树与已核对暂存树相符，代码是否实现设计仍由工程评审判断。

## 安装、探针和边界 / Installation and boundaries

独立 Skill 可直接复制整个 `skills/proposal-guard` 目录，按需调用，不会自动拦截写入和提交。以下安装与自检命令仅在完整版 CLI 提供。

- `install-skill` 默认写入 `$CODEX_HOME/skills`（未设置时使用 `~/.codex/skills`）。`--dir <skills 目录>` 选择其他父目录，`--project` 写入项目根的 `.agents/skills`。卸载使用相同选项和 `uninstall-skill`，仅处理已登记且未修改的目录。
- 可选宿主插件使用 `install --host <host>`，`--no-hooks` 仅支持单独指定 Antigravity。项目级安装写到工作树根目录。Claude Code 使用 `.claude/settings.json`，Codex 使用 `.codex/hooks.json`，Antigravity 使用 `.agents/plugins/proposal-guard/`。 `--host all --project` 跳过 DSH 用户 profile。
- Codex 输出区分已配置、仅写文件、注册失败和等待 Hook 信任。项目安装需受信任的工作区，并在原生 `/hooks` 中信任新 Hook。DSH 全局安装按 `--profile`、 `DSH_PROFILE`、 `desktop` 的顺序定位。Antigravity 全局安装写入 `~/.gemini/config/plugins/proposal-guard/`（可通过 `ANTIGRAVITY_CONFIG_DIR` 指定目录），默认处于按需技能模式（`hooks.json` 中 `"enabled": false`），普通会话不触发任何钩子，仅在显式调用 `proposal-guard` 技能时经 CLI 运行；在具体项目执行 `install --host antigravity --project`（或全局加 `--hooks`）时开启生命周期钩子（`PreInvocation`、`PreToolUse`、`PostToolUse`、`Stop`），且 `PreToolUse` / `PostToolUse` 仅匹配文件读写、命令执行与检索工具。
- `doctor --host all` 只读取已有记录并核对安装指纹。退出成功且 `verified_hosts` 为空，表示没有有效的验证记录。`doctor --host <host> --probe` 输出一次写入目标。在真实会话用原生编辑工具尝试写入，观察 Proposal Guard 拒绝后运行 `doctor --host <host> --confirm <nonce>`。收据记录所用宿主、会话、工具路径和安装指纹，有效期 24 小时。
- 安装和卸载保留归属不明或被修改的配置。卸载时使用原安装范围参数。备份权限采用平台支持的本地文件权限。
- Hook 只约束显式绑定轮次和宿主实际交付的工具事件。CLI、其他进程及未覆盖事件可能需要人工核对。设计评审与探针均处在同一用户边界，术语、身份和来源质量需要可追溯材料支持。
- DSH 插件通过宿主事件取得轮次。配置文件或 Hook 进程不可用时，插件记录诊断并交由宿主继续处理，相关调用缺少该次提案检查。正常返回的拒绝或确认裁决仍照常执行。使用源码链接时可用 `PROPOSAL_GUARD_DSH_CONFIG` 指向实际安装配置。插件在每次工具调用时启动一次子进程，未做常驻进程复用；需要评估性能时按实际延迟测量。
- 状态包含可重建的审核和交付结果。写入进程异常中止若留下锁文件，核对锁中 PID 已退出后清理对应锁，再用 `recover` 核对。0.2.0 单提案状态保留作历史，使用 `start` 创建新版提案并重新登记需要的材料。

[Codex Hooks](https://learn.chatgpt.com/docs/hooks) · [Claude Code Hooks](https://code.claude.com/docs/en/hooks) · [DSH 上游桥接](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/hooks-codex/src/index.ts) · [Antigravity Hooks](https://antigravity.google/docs/hooks)
