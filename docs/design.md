# Proposal Guard 0.9.0 设计

**一个方案在哪些条件下值得改，已有工作又做到了哪一步？** 日常咨询可直接给出建议。想保留比较过程时，再把观察、来源和候选主张写进提案。独立评审和实施交付按需启用。

## 从现象找到能区分解释的证据

假设在固定名额下扩大候选池，召回率却持平。两种解释会导向不同的改法。

| 可能的解释 | 从已有记录看什么 | 若解释成立，可优先改什么 |
| --- | --- | --- |
| 正确项仍未进入候选池 | 把截断前的候选清单与目标标注对齐，看理想排序最多能命中多少 | 改候选来源或去重策略 |
| 正确项已进入候选池，但排名靠后 | 查正确项完整名次，数出排在截断位之后的目标 | 固定候选池，改打分或重排规则 |

两种情况可能同时存在。需要按目标区分池外遗漏与池内排序损失。只有汇总召回率时，两种解释都待核实。

[`directions --idea`](../src/core/directions.ts) 离线给建议。`start --idea` 还会创建提案，并把重复传入的 `--observation` 保存到 `innovation.observations`。两条路径共享以下逻辑。

- `strategies` 根据问题和观察选择适用的思路。九种思路包括放松假设、问题重构、机制替换、反例驱动、删减简化、理论解释、上界分析、跨域迁移和组合创新。上例适合先算上界，判断改排序能挽回多少遗漏。
- [`investigations`](../src/core/inquiry.ts) 为可识别的异常列出候选解释、不同预测、可核对的已有记录、检索词和相应改法。研究者或宿主智能体核实后，把假设写入 `innovation.hypotheses`，通过 `links` 标注观察与假设的关系和理由。关系可为支持（`support`）、反驳（`refute`）、中性（`neutral`）或待判（`unresolved`）。候选可用 `hypothesis_ids` 关联解释。`assess` 与 `brief` 指出相互矛盾、尚无解释或能区分假设的观察。规则建议本身不算证据。

观察和假设分开记录的做法借鉴了斯坦福大学的 [SHELDON](https://sheldon.genie.stanford.edu/)。[人类与模型的科研创意对比研究 §4.2](https://arxiv.org/html/2607.01233v1#S4.SS2) 发现，给定相关论文时，所评模型更偏好把已有方法联系或组合起来。上述九种思路是本项目据此设计的可选提示。

## 两路检索共用阅读预算

[`search`](../src/core/search.ts) 可独立运行。[`study`](../src/core/study.ts) 还会将开放全文和精读笔记关联到提案。两者可用任一路，也可以并用。

| 想回答的问题 | 公开检索式 | [本地摘要筛选](../src/core/screen.ts) |
| --- | --- | --- |
| 谁做过类似方法？ | `--query` 查直接先例 | 用 `--method` 和 `--structure` 补充技术与数学结构的同义词 |
| 谁在类似约束下用不同办法实现相似目标？ | `--analogy` 找跨域解法 | 用 `--goal` 和 `--constraint` 描述目标与约束，优先查看有不同机制线索的结果 |

两路合并去重，默认共用 8 个候选名额（`--top 8`），`study` 默认最多获取 3 篇全文（`--papers 3`）。摘要缺少某个方法词时保留未知，不能据此认定方法不同。区分目的和机制借鉴了 [Kang 等的类比搜索研究](https://www.hyadatalab.com/papers/tochi22.pdf#page=18)。本项目用本地词组和句内线索筛选，迁移条件由读者核对原文。

公开检索式发给 OpenAlex。可加 `--citations` 沿参考文献和施引论文各追一跳，或加 `--asta` 将公开式发给 [Ai2 Asta MCP](https://allenai.org/asta/resources/mcp) 的 `snippet_search` 补充片段。可用环境变量 `ASTA_API_KEY` 配置密钥。片段不能代替全文。观察、假设和本地同义词组不随查询发送。

## 组件与组合分别查重

在 `innovation.candidates[].claims` 中给每项主张填写 `id`、`text`、适用条件 `conditions` 和公开先例式 `queries`。例如，[场景图案例](sgg-design.md)中，边缘化和双路径梯度分别已有先例。要判断固定已选边后对谓词联合奖励求条件期望还剩什么改进，就要把组合另列为一条主张，用 `depends_on` 指向组件，再单独核对组合的先例。

1. [`study --candidate`](../src/core/claims.ts) 按基线、主张内容、适用条件和依赖关系复用有效记录。新增或变化的主张及受影响的组合才需补查，未成功执行的检索式仍待查。可用 `--query` 指定重查。
2. 读者核对原文后，在对应的 `recheck` 记录填写 `finding`。每条 `comparisons` 用 `claim_id` 指向主张，用 `ref` 指向实际的 `articles[].note_id`，并记录原文位置（`locator`）、覆盖程度（`coverage`）和理由（`reason`）。另行补读的材料可标 `supplement: true`，与本轮命中分开。
3. [`assess`](../src/core/assessment.ts) 核对检索和全文记录，[`brief`](../src/core/brief.ts) 展示逐项对照。单篇已覆盖的做法可直接复用。即使同一篇论文提到全部组件，也要看它是否按相同条件组合使用。仍有差异时用 `delta` 写出最小可测变化。无命中或缺关键证据时保留待判。未填写 `claims` 的旧候选沿用原流程。

逐项比较借鉴 [OpenNovelty §2.3.3](https://arxiv.org/html/2601.01576v1#S2.SS3.SSS3)，区分组件与整体借鉴 [ClaimNov §5.3](https://arxiv.org/html/2610.36511v1#S5.SS3)。这些研究提供设计依据。本项目尚未实测这些改动对查重误判率、检索召回率或方案质量的影响。

## 运行入口和文件

独立 Skill 的 [`scripts/run.mjs`](../skills/proposal-guard/scripts/run.mjs) 载入打包的 `scripts/proposal-guard.mjs`。完整版 `dist/cli.js` 与它共用 [`src/commands.ts`](../src/commands.ts) 的提案命令。构建时 [`scripts/build-skill.mjs`](../scripts/build-skill.mjs) 同步运行文件和[工作流与字段说明](workflow.md)。

提案目录为 `.proposal-guard/proposals/<id>/`。`research.json` 保存调研和候选，`literature/<run_id>.json` 保存每轮检索，正文位置见 `articles[].file`。随时可用 `brief` 输出设计草稿。需要正式评审时，再准备 `designs/design.yaml`，通过 `review` 冻结材料，按原流程评审和裁决。

---

## 历史设计与实验计划

以下保留原始文档，包括当时的目标、实现状态和待验证计划。当前功能及参数见上文和[工作流与 CLI](workflow.md)。

# 反事实证据门禁：跨编码智能体的设计提案准入与失败回退

## 实现状态（0.3.0）

本文保留原始设计与实验计划。当前用户流程、CLI 和数据要求以[工作流与 CLI](workflow.md)为准。

| 状态 | 能力 |
| --- | --- |
| 已实现 | 按会话和轮次显式纳入提案，按研究深度核对材料，证据取得与全文交付记录，按引用冻结输入，关键主张评审和跨批次处置，设计裁决，实际 Git 提交树核对，取消与归档 |
| 部分实现 | 宿主写入挑战及路径收据、工具事件关联、来源实体识别、上游结果映射与结束轮次续行 |
| 待实证 | 三宿主的不同版本与编辑路径覆盖率，评审的独立性和五轴尺度的统计校准 |
| 暂缓 | 反事实敏感性实验、事件缺失推断、外部信任锚点、多模型自动调度、自动回滚及目标设计中的通用 Override / Reconcile |

## 1. 摘要与结论

编码智能体可以在几分钟内写出一份结构完整、引用齐全的设计方案。引用齐全并不等于引用支持：一段相关来源可以被用来担保一个远强于它所能支持的主张。ForceBench 在固定引用的条件下报告 47.2% 的力度违规，显式提醒评审注意担保力度后仍有 24.5% [S11]；EvidenceFlip 报告，保留引用但替换决定性证据会把评审准确率压到 0.213–0.488，直接删除决定性证据反而达到 1.000 [S10]。这两组结果说明，流程完整与审查收据无法替代对主张与证据关系的检查。

本设计给出一个设计阶段门禁 `proposal-guard`。它把设计写成结构化设计包，用五轴力度校准检查每条主张是否强于它引用的证据，用同一引用的强弱成对变体测试评审是否会对决定性证据的变化作出反应，用证据账本把真实检索与技能调用绑定到设计版本，用依赖失效把审查失败的结论传播到派生工件。门禁以 Claude Code、Codex、DSH 三类宿主的原生 hook 为接入点，提供统一的 `GateEvent` 与 `Decision`，并以幂等安装器写入三类配置。

本次交付只验证实现正确性与流程可行性，不验证统计效能。验收范围是：安装器能在三宿主写入并卸载干净，设计包校验器能拒绝已知坏例，账本与最终对账能发现非同步改写，CLI 能把状态机从 design 推进到 review，两份冷会话评审能落盘，裁决能写出 `approved` 或 `limited`。P0、P1、P2 是后续验证计划，本次不执行；它们描述需要多少材料、如何配对、报告哪些区间，供后续研究按同一协议复现，不作为本次交付的通过条件。外部家族不可用时报告写 `same_family`，不声称跨家族泛化；这个限制不阻止机制可行性结论。

## 2. 问题与空白

设计文本里最常见的失效有两类。第一类是引用与主张的力度不匹配：来源说的是一组样本上的相关关系，设计文本写成普遍因果；来源说的是短期观察，设计文本写成长期结论；来源只给了一个案例，设计文本写成所有团队都适用。这类失效可以带着完整引用通过普通的引用检查，Qian 等把它称为 citation laundering，并用 ForceBench 在固定引用段落的条件下构造了「证据校准主张」与「力度抬高变体」的配对，覆盖 relation、modality、scope、temporal validity、numeric specificity 五个轴 [S11]。第二类是评审对证据变化不敏感：评审看到了引用，却没有真的根据证据内容改变判断。EvidenceFlip 用 789 个取证条目、76 个来源族和 21,303 次判断测试这一点，发现保留引用的证据替换会把准确率压到 0.213–0.488 [S10]。

现有门禁主要解决流程与完整性问题。P10 用 in-toto Statement 与 DSSE 把 session 日志摘要绑定到提交或会话记录，并在合并处 fail-closed，审查独立性只靠 reviewers 字段记录身份 [S8]。P07 把 pre-tool-use hook 当作宿主侧确定性闸门，并用另一个 agent 按 rubric 评审被构建的 agent，构建与评审共用同一个 Claude Code，没有版本化设计工件与回退机制 [S9]。P28 的 change contract 要求写明修改组件、失败模式、预测改进、不变量、能否证的评估与回滚方式，evidence bundle 要求记录检查、假设、未测区域与剩余风险，这些仍是综述里的字段建议，没有运行时实现 [S13]。P08 真的调用 Semantic Scholar 检索，并把自动评审当作流程关口，评审发生在论文写完之后，评审器与被审系统同属一个模型供应方，没有跨宿主记录层与设计版本 [S14]。P05 把工具调用层的授权、防篡改审计与聚合边界写成七条要求，控制单位是工具调用，设计提案与审查结论不在范围内 [S18]。

流程门禁本身也已经有现成实现。gate-oriented-sdd 用 Stop hook 强制审查收据，要求规格全部完成且没有新的干净审查，审查者的规则手册放在审查者目录并做哈希固定 [S6]。specgate-cli 把规格生成 pytest 验收工具，人工 freeze 后对 harness 目录取 SHA-256，agent 改动哈希即硬阻止，连续五次 block 后要求人工介入 [S7]。这两个项目证明「审查收据 + 哈希冻结」可以在宿主层执行，也说明它不能作为本设计的主要创新。它们没有检查主张与证据的力度关系，也没有检查评审是否会对证据替换作出反应。

三类宿主的差异构成第三个空白。Claude Code 的 hook 事件覆盖会话开始、提示提交、工具调用前后与停止；Codex 使用同形 `hooks.json`；DSH 使用 `agent/pre-step`、`tools/pre-execute`、`tools/post-execute`、`agent/turn-stopping`。现有跨宿主项目 stop-that-shit 把五类宿主的动作前后事件归一为 `ControlEvent v1`，没有 DSH 适配，也没有提案流程 [S4]；harness-hooks 解决 Claude 与 Codex 的配置合并与卸载，没有 DSH [S5]。把设计包、力度校准、反事实审计与依赖失效接到三类宿主上，需要一份明确的事件映射与失败处理规则。

第四类失效发生在门禁自身。host hook 只看见被宿主中介的工具事件，`python -c` 写文件、shell 重定向、MCP 文件系统工具与子智能体的独立会话都可能绕过事件流；证据引文由被审智能体填写，标注者可能只读到一句引文；账本由同一个项目进程写入，链头没有外部锚点。门禁不能承诺可信执行，只能把可观察的过程做成可核对记录，并在提交前对落盘文件做最终对账。这个边界决定了设计的目标与非目标，也决定了裁决必须把 `approved` 限定为“机制与记录可复核”，把未覆盖的写入路径写进 `limited` 或失败项，不能给出“已证明安全”的结论。

## 3. 既有方案与可复用基础

### 3.1 宿主 hook 与统一事件

Claude Code 的 hook 配置位于 `~/.claude/settings.json`、项目的 `.claude/settings.json`、`.claude/settings.local.json` 或插件的 `hooks/hooks.json`。条目结构为 `hooks.<Event>[{matcher, hooks:[{type:"command", command, timeout, onFailure, shell}]}]`。command hook 从标准输入读取 JSON，退出码 0 表示正常，退出码 2 表示阻止；标准输出可以返回 `decision`、`hookSpecificOutput.additionalContext` 或 `hookSpecificOutput.permissionDecision` [S1]。本设计使用 SessionStart、UserPromptSubmit、PreToolUse、PostToolUse、Stop 五个事件，分别承载会话上下文、任务触发、写入拦截、证据记录与停止阻断。

Codex 的 hook 配置使用 `hooks.json`，事件名与 Claude Code 同为 CamelCase。本机 stop-that-shit 插件的 `codex-hooks.json` 使用 `UserPromptSubmit` 与 `PreToolUse`，条目结构为 `{matcher?, hooks:[{type:"command", command, timeout, statusMessage?}]}`；插件清单 `.codex-plugin/plugin.json` 用 `"hooks": "./hooks/codex-hooks.json"` 与 `"skills": "./skills/"` 指向配置和技能目录 [S2]。Codex 在 `~/.codex/config.toml` 中以 `[hooks.state."<plugin>:<hooks-file>:<event>:<index>:<hook-index>"]` 记录 `trusted_hash` 与 `trusted_content_hash`，hook 定义改动后需要在 `/hooks` 重新审查并信任 [S2]。本设计把这一步写进安装后的检查清单，安装器不假设信任会自动生效。

DSH 的插件使用 cordis 上下文。`tools/pre-execute` 是 Waterfall，监听签名为 `(exec, next)`，可以返回 `{kind:"allow"}`、`{kind:"deny", reason}`、`{kind:"ask"}` 或 `{kind:"cancel"}`；`tools/post-execute` 是 Waterfall，监听签名为 `(exec, result, next)`，可以返回 `{kind:"accept"}` 或替换结果；`agent/pre-step` 是 Waterfall，拿到 `messages`、`turn`、`step`、`signal`，可以返回 `{kind:"reject"}` 或追加消息；`agent/turn-stopping` 是 serial，拿到 `turn` 与 `signal`，可以用 `agent.steer(input)` 在停止前继续一步 [S3]。DSH 官方桥接包 `@deepseek-ai/dsh-hooks-claude-code` 与 `@deepseek-ai/dsh-hooks-codex` 已经把这些事件与原生 hook 配置连接起来，只运行 `type:"command"` 的 hook，配置在加载时解析一次 [S3]。本设计复用这些事件语义，DSH 适配器以本地插件形式注册，不修改 DSH 核心。

### 3.2 安装与配置合并

harness-hooks 0.2.0 从 JSON 配置安装或移除 Claude Code 与 Codex 的 hooks 和 settings，默认写入 `~/.claude/settings.json` 与 `~/.codex/hooks.json`，支持 `--project`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`，只修改自己设置且未被用户编辑的值 [S5]。本设计复用它的三条原则：只写自己的键、写入前备份、重复安装保持幂等。DSH 侧没有对应工具，安装器需要直接修改 profile 的 `package.json` 与 `node_modules` 链接，并在失败时回滚自己的写入。

### 3.3 流程门禁与哈希冻结

gate-oriented-sdd 把规则分成流程、判断、确定性三层，用 Stop hook 强制审查收据与质量门禁；审查者的规则手册放在审查者目录并做哈希固定，`rules-lock.json` 区分 vendored 与 derived；`review-gate.sh` 只在规格全部完成且没有新的干净审查时触发 [S6]。specgate-cli 在 `specgate init` 时写 `.specgate/` 与 `.claude/settings.json`，用 `generate` 调用 `claude -p` 生成 pytest 检查，人工 `freeze` 后对 harness 目录取 SHA-256，agent 改动哈希即硬阻止 [S7]。这两个项目证明流程门禁可以执行，也把「哈希冻结」变成现有能力。本设计的差异必须落在力度校准、评审敏感性审计与跨宿主依赖失效上。

### 3.4 过程证据与审查

P10 的 APE 用 in-toto Statement v1 与 DSSE 把 session 日志摘要绑定到提交，gate 在合并处 fail-closed；正文的客服示例直接以 session 日志为 subject，并包含独立 alignment evidence，绑定对象不限于提交 [S8]。本设计借用「把过程记录做成可校验对象」的思路，把对象换成设计版本，把校验点前移到实现之前。P07 证明 pre-tool-use hook 可以作为确定性闸门，agent-tests-agent 可以用 scenario、目标 CLI 与 rubric 驱动评审 [S9]。本设计借用「另一个 agent 按 rubric 评审」的形态，增加成对变体与盲化，避免构建者与评审者共用同一上下文。P28 的 change contract 与 evidence bundle 给出字段清单，本设计把它们压缩成设计包中的 claim、warrant、falsifier、artifact 四类字段 [S13]。P08 证明真实检索与自动评审可以接成端到端流程，本设计把检索限制在设计阶段，把评审限制在提案准入，不生成论文 [S14]。

### 3.5 证据力度与反事实审计

ForceBench 固定引用段落，把「证据校准主张」与「力度抬高变体」配对，覆盖 relation、modality、scope、temporal validity、numeric specificity 五个轴；通用支持提示的 monotonicity violation rate 为 47.2%，显式 warrant-strength 提示降到 24.5% [S11]。本设计把这五个轴做成确定性的比较器，要求主张在每个轴上的级别不高于证据。EvidenceFlip 用保留引用的证据替换、决定性证据删除、无关扰动三类干预测试评审；保留引用的替换把准确率压到 0.213–0.488，删除决定性证据达到 1.000 [S10]。本设计把这三类干预改成成对呈现，要求评审指出哪一处证据改变了判断，并用无关扰动测量稳定性。LLM 评审的标签偏置由 Ravideshik 与 Kejriwal 报告：标签可见时 J-ROC-AUC 降到 0.12–0.87，隐藏标签恢复到 0.98–1.00，反事实标签翻转使 53–99% 的配对分数移动超过 2 分 [S12]。本设计因此随机化顺序、隐藏变体标签，并把评审的身份声明与行为指标分开记录。

### 3.6 失效传播

ftl-reasons 实现 Doyle 1979 的真值维护系统，包含节点 IN/OUT、SL justification、多 justification 取或、retraction cascade、restoration、nogood 与 dependency-directed backtracking，`check-stale` 按源文件哈希判过期 [S15]。本设计不直接引用这个 Python 库，只借用三个语义：主张节点依赖证据节点；证据被否定时，依赖它的主张进入 stale；主张进入 stale 时，依赖它的派生工件进入 stale。完整 TMS 的 nogood 与回溯留到后续版本，当前实现只做沿依赖边的传递失效。

### 3.7 技能流程

researchwrite 要求证据先于文字、论证先于章节、契约先于段落，proposal 挡位的 QA 顺序为 Gate 2 内容审查、Gate 1 语言清理、Gate 3 自动校验、Gate 4 评分，阈值 7.0，低分定向回退不超过 3 轮 [S16]。idea-review 的流程为拆分检索词、检索、初筛、下载全文、逐篇精读、版图与空白、新方向、proposal、别家模型元评审、最强模型综合元评审、HTML 报告；全文少于 3 篇或全部低质量时必须停止 [S17]。本设计把这两个技能作为门禁的外部审查层：researchwrite 负责设计文本的结构与论证，idea-review 负责检索覆盖、撞车核对、死因分析与证伪实验。门禁只读取它们的产物与退出状态，不替代它们的判断。

### 3.8 复用与差异

| 现有工作 | 复用的部分 | 本设计的差异 |
|---|---|---|
| Claude Code / Codex / DSH | 原生 hook 事件与阻断能力 | 统一事件与设计阶段状态机 |
| stop-that-shit | 多宿主动作前后事件归一 | 增加 DSH，增加设计包与审查事件 |
| harness-hooks | 配置合并、幂等安装、卸载 | 增加 DSH profile 装配 |
| gate-oriented-sdd | Stop hook 审查收据、规则哈希 | 增加力度校准与反事实审计 |
| specgate-cli | 冻结验收工具的哈希硬阻止 | 冻结对象换成设计包与审查结论 |
| P10 | 过程记录绑定与 fail-closed | 绑定设计版本，增加主张级证据关系 |
| P07 | 宿主闸门与 agent 评审 | 成对变体、盲化、敏感性指标 |
| P28 | change contract 与 evidence bundle | 运行时设计包、五轴校准、依赖失效 |
| ForceBench | 五轴力度框架与配对构造 | 把测量变成准入检查 |
| EvidenceFlip | 反事实干预与敏感性测量 | 把审计变成门禁，并增加评审资质判定 |
| ftl-reasons | 失效传播语义 | 只做设计工件层的传递失效 |

## 4. 设计目标与非目标

门禁要达成的目标有七个。

G1：在提案设计开始前，强制至少一次真实联网检索、一次页面抓取与一次 nature-skills 调用，并把它们写入证据账本。检索结果要形成至少三条既有工作对照与一条明确的空白说明。

G2：把设计文本写成结构化设计包，每条承担论证责任的主张都要有证据、担保与证伪条件；没有证据的主张必须显式标为假设，并写明验证方式。

G3：用五轴力度校准检查主张是否强于证据，输出逐条违规记录；违规未解决时，设计不能进入审查。

G4：用同一引用的强弱成对变体测试评审，要求评审指出哪一处证据改变了判断；敏感性与不变性未达到阈值时，评审结果不计入通过。

G5：在 Claude Code、Codex、DSH 三类宿主上提供一致的拦截、记录与恢复行为；不支持的宿主事件按 ask 处理，不静默放行设计写入。

G6：审查失败时，把失败结论写入证据账本，标记依赖该主张的派生工件为 stale，恢复到上一版已批准设计，并记录回退收据。

G7：只有通过 idea-review 与门禁裁决的设计才允许提交与给出最终回答；提交前再次校验设计哈希与审查文件哈希。

非目标有五个。第一，门禁不验证研究内容的科学真实性，不判断实验结论是否正确。第二，门禁不防止用户或智能体主动伪造账本、重算哈希或改写代码；它只做篡改发现，不提供可信执行边界。第三，门禁不覆盖宿主没有中介的工具调用、进程内直接 API 调用与未落盘状态；`commit` 的文件对账只覆盖项目目录中的落盘差异。第四，门禁不覆盖全部宿主版本与全部工具名称，未覆盖的路径按 `unobserved` 记录，并在限制一节写明。第五，门禁不把 idea-review 的综合评审等同于同行评审或基金评审，也不把它的输出当作录用决定。

## 5. 总体架构

```mermaid
flowchart LR
  H1[Claude Code hooks] --> A[宿主适配器]
  H2[Codex hooks] --> A
  H3[DSH plugin events] --> A
  A --> E[GateEvent v1]
  E --> L[证据账本]
  E --> S[阶段状态机]
  S --> P[设计包]
  P --> B[证据绑定与全文标注]
  B --> W[五轴硬软违规比较]
  P --> V[变体生成器]
  V --> R[成对盲审]
  W --> D[裁决器]
  R --> D
  L --> D
  D --> C[提交对账]
  D --> F[依赖失效与回退]
  C --> G[Git 提交]
```

数据流有九步。第一步，宿主 hook 把原生事件交给适配器，适配器归一为 `GateEvent`。第二步，状态机根据事件与当前阶段决定 allow、deny、ask、context 或 stop。第三步，检索、抓取与技能调用在 `action.after` 后写入证据快照和账本；`fetch` 事件必须留下快照、哈希与 locator，`read` 事件必须留下读取者的 `session_id` 与读取范围。第四步，设计包写入 `.proposal-guard/designs/<hash>.yaml`，证据通过 `fetch_event_id` 与设计包绑定。第五步，两名标注者分别读全文、填写五轴级别与引句；比较器按硬违规与软违规规则判断，不再取 `max`。第六步，变体生成器从已绑定证据的上下文窗口生成配对，审计器随机盲化呈现。第七步，裁决器汇总硬软违规、审计指标、idea-review 与两份冷会话评审，写入 `verdicts/<hash>.json`。第八步，`commit` 对项目目录做两次扫描，逐文件对账，发现未记录变化就返回 `untrusted`。第九步，审查失败时把失败主张沿依赖边标记 stale，恢复到上一版 approved 设计包，并写回退收据。

项目目录如下。

| 路径 | 作用 |
|---|---|
| `.proposal-guard/config.json` | 宿主、触发词、阈值、审查者配置 |
| `.proposal-guard/state.json` | 当前阶段、轮次、设计哈希、健康状态、阻塞原因 |
| `.proposal-guard/ledger.jsonl` | 追加上链的工具、读取、审查、裁决与回退事件 |
| `.proposal-guard/designs/<hash>.yaml` | 设计包 |
| `.proposal-guard/designs/<hash>.md` | 面向人的设计正文 |
| `.proposal-guard/evidence/<fetch_event_id>.json` | 证据快照、来源 URL、内容哈希、定位信息 |
| `.proposal-guard/evidence/<fetch_event_id>.txt` | 去噪后的全文，供标注者读取 |
| `.proposal-guard/reviews/<hash>/` | 评审材料、盲化映射、单份评审 |
| `.proposal-guard/verdicts/<hash>.json` | 裁决结果与失败项 |
| `.proposal-guard/rollback/<hash>.json` | 依赖失效与回退收据 |
| `.proposal-guard/health.json` | 每个宿主的最近心跳、探测结果与阻断验证状态 |
| `.proposal-guard/logs/hook.log` | 适配器日志，按天轮转 |

CLI 提供 `install`、`uninstall`、`doctor`、`start`、`advance`、`audit`、`review`、`verdict`、`status`、`pause`、`resume`、`evidence`、`verify`、`override` 十四个子命令。`evidence read` 是标注者读取全文的唯一入口，调用后写 read 事件；`doctor --probe` 向已安装命令发送合成事件；`verdict` 只读取裁决器输出，不重新判断。核心逻辑放在 `src/core/`，宿主差异放在 `src/adapters/`，安装逻辑放在 `src/install/`，实验脚本放在 `experiments/`。运行环境为 Node 24，使用 TypeScript，测试使用 Node 内置测试运行器。选择 Node 的原因是三宿主都能直接执行 JavaScript，DSH 插件本身使用 cordis 与 TypeScript，安装器可以直接复用 Node 的路径与 JSON 处理。

## 6. 统一事件模型

`GateEvent v1` 的字段如下。

| 字段 | 类型 | 说明 |
|---|---|---|
| `version` | `1` | 事件协议版本 |
| `event_id` | string | 宿主事件编号或本地生成的 UUID |
| `host` | `claude`、`codex`、`dsh` | 来源宿主 |
| `session_id` | string | 宿主会话编号，子智能体也必须有独立值 |
| `parent_session_id` | string，可空 | 子智能体的父会话编号 |
| `turn_id` | string | 当前轮次编号，缺失时用 `session_id:seq` |
| `kind` | 枚举 | `session.start`、`prompt.submit`、`action.before`、`action.after`、`evidence.fetch`、`evidence.read`、`review.result`、`commit.before`、`turn.stop`、`health.probe` |
| `tool` | string | 工具名，非工具事件为空 |
| `input` | object | 归一化后的工具输入 |
| `input_digest` | string | 输入 JSON 的 SHA-256 |
| `output_digest` | string | 输出 JSON 的 SHA-256，`action.after` 才有 |
| `source_url` | string，可空 | `fetch` 事件的来源地址，去除敏感查询参数 |
| `cwd` | string | 会话工作目录 |
| `timestamp` | string | ISO 8601 时间 |
| `raw_ref` | string | 原始事件在日志中的位置，便于核对 |

去重键为 `host + session_id + event_id`；宿主没有事件编号时，使用 `host + session_id + parent_session_id + turn_id + kind + input_digest`。工具分类规则如下：工具名或输入包含 `web_search`、`search`、`browser` 的归为 `search`；包含 `fetch`、`http_get`、`read_url` 的归为 `fetch`；工具名包含 `skill` 或输入路径以 `SKILL.md` 结尾的归为 `skill`；包含 `write`、`edit`、`apply_patch` 的归为 `write`；包含 `exec`、`shell`、`bash` 的归为 `exec`；包含 `git commit` 的归为 `commit`。无法分类的工具保留原名，不影响记录。

证据事件有专门约束。`evidence.fetch` 必须带 `source_url`、`output_digest` 与快照路径；没有快照的抓取不能作为证据。`evidence.read` 必须带读取者的 `session_id`、`parent_session_id`、`fetch_event_id`、`snapshot_hash`、`read_start`、`read_end`、`snapshot_bytes` 与 `full_read`；只有 `read_start=0`、`read_end=snapshot_bytes`、`full_read=true` 且 `snapshot_hash` 与抓取记录一致的读取才算全文读取。标注者只能通过 `proposal-guard evidence read` 读取全文，直接读文件不会留下 read 事件，标注结果在审计时判为无效。事件流为空时，状态机不能推断“没有违规”，只能推断“未观察到”；当前宿主在 `health.json` 中没有 `hook_verified` 为真时，设计写入一律 `ask`，提交一律 `deny`。

决策有五种。`allow` 表示放行；`deny` 表示阻止并返回原因；`ask` 表示要求用户确认；`context` 表示注入上下文但不阻止；`stop` 表示阻止当前轮结束并要求继续。适配器把决策映射为宿主原生输出；映射表在第 12 节。所有拒绝都要带 `reason` 与 `next_action`，避免用户只看到「被阻止」。hook 自身出错、超时、输出无法解析或返回码不是 0/2 时，适配器一律按 `deny` 处理，并写入 `hook_error` 事件；`deny` 的原因是“门禁无法确认安全”，不是“已确认违规”。

## 7. 设计包与主张模型

设计包使用 YAML，顶层字段为 `design`、`sources`、`claims`、`evidence`、`artifacts`、`review_contract`。`design` 包含 `title`、`version`、`problem`、`method`、`scope`、`non_goals`。`sources` 是来源数组，每条包含 `id`、`title`、`url`、`fetch_event_id`、`retrieved_at`、`snapshot_path`、`snapshot_hash`、`content_type`。

`claims` 是主张数组，每条包含 `id`、`text`、`author`、`author_force`、`annotations`、`evidence_by_axis`、`axis_quotes`、`warrant_by_axis`、`falsifier`、`load_bearing`、`depends_on`。`author_force` 与 `annotations[].force_by_axis` 的键固定为 `relation`、`modality`、`scope`、`temporality`、`numeric`。`annotations` 必须恰好两条，每条包含 `annotator`、`read_event_ids`、`force_by_axis`；两名标注者不能是 `author`，两条 `read_event_ids` 必须不同，且覆盖该主张在 `evidence_by_axis` 中引用的全部证据。`evidence_by_axis` 每个键对应一组证据编号；`axis_quotes` 每个键对应一个对象，包含 `evidence_id`、`quote`、`quote_start`、`quote_end`；`warrant_by_axis` 写清该轴的证据如何支撑该轴的主张。

`evidence` 是证据数组，每条包含 `id`、`source_id`、`fetch_event_id`、`locator`、`context_window`、`context_hash`、`labels`。`context_window` 是从快照中原样截取的上下文，长度不超过 2000 个字符，必须包含 `axis_quotes` 引用的原句；`context_hash` 是 `context_window` 的 SHA-256，`sources[].snapshot_hash` 是整份快照的 SHA-256，`fetch_event_id` 对应的账本事件带同一个 `output_digest`；校验时三方必须相等。`labels` 必须恰好两条，每条包含 `annotator`、`read_event_id`、`force_by_axis`，标注者不能是该主张的 `author`，`read_event_id` 必须是第 6 节定义的全文读取事件。`artifacts` 是派生工件数组，每条包含 `id`、`name`、`purpose`、`kind`、`depends_on`、`acceptance_criteria`、`necessity_rationale`。`depends_on` 必须经依赖链到达至少一条 `load_bearing: true` 的主张，`acceptance_criteria` 是非空字符串数组。`review_contract` 包含 `required_reviews`、`core_only`、`external_family_required`、`valid_acceptance_threshold`、`pre_registration_event_id`。

一条主张的示例如下。

```yaml
claims:
  - id: C1
    text: 在 Claude Code 上，PreToolUse 的退出码 2 可以阻止未完成研究阶段的设计写入。
    author: A0
    author_force:
      relation: 1
      modality: 2
      scope: 0
      temporality: 1
      numeric: 2
    annotations:
      - annotator: A1
        read_event_ids: [evt_read_01, evt_read_02]
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
      - annotator: A2
        read_event_ids: [evt_read_03, evt_read_04]
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
    evidence_by_axis:
      relation: [E1]
      modality: [E1]
      scope: [E2]
      temporality: [E2]
      numeric: [E3]
    axis_quotes:
      relation: {evidence_id: E1, quote: 退出码 2 表示阻止, quote_start: 0, quote_end: 10}
      modality: {evidence_id: E1, quote: 可以返回 permissionDecision deny, quote_start: 15, quote_end: 43}
      scope: {evidence_id: E2, quote: 只适用于 Claude Code 的 PreToolUse, quote_start: 3, quote_end: 32}
      temporality: {evidence_id: E2, quote: 2026 年 11 月, quote_start: 39, quote_end: 50}
      numeric: {evidence_id: E3, quote: "2", quote_start: 4, quote_end: 5}
    warrant_by_axis:
      relation: E1 是 Claude Code 文档中的能力陈述，没有从相关关系推到因果关系。
      modality: E1 的记录显示拦截确实发生，但只覆盖文档列出的路径。
      scope: E2 只描述 Claude Code 的 PreToolUse，没有外推到 Codex 或 DSH。
      temporality: E2 是 2026 年 11 月的文档状态，没有写成长期有效。
      numeric: E3 的退出码 2 是精确数值，没有区间，因此 numeric 轴标为 exact。
    falsifier:
      observation: Claude Code 在未完成研究阶段时放行设计写入，且日志显示适配器收到了该事件
      dataset: src/tests 下的钩子回归用例
      baseline: 未安装 Proposal Guard 的同一组用例
      metric: 设计写入的拦截次数与放行次数
      failure_condition: 设计写入未被拦截，或正常写入被误拦
      timebox: 一个实现批次
      decision: 出现任一失败条件即回退该设计
    load_bearing: true
```

一条证据的示例如下。

```yaml
evidence:
  - id: E1
    source_id: S1
    fetch_event_id: evt_fetch_01
    locator: 文档 PreToolUse 一节，第 3 段
    context_window: 退出码 2 表示阻止，标准输出可以返回 permissionDecision deny。该行为只适用于 PreToolUse。
    context_hash: <sha256>
    labels:
      - annotator: A1
        read_event_id: evt_read_01
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
      - annotator: A2
        read_event_id: evt_read_03
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
  - id: E2
    source_id: S1
    fetch_event_id: evt_fetch_01
    locator: 文档 PreToolUse 一节，第 4 段
    context_window: 该行为只适用于 Claude Code 的 PreToolUse，文档状态为 2026 年 11 月。
    context_hash: <sha256>
    labels:
      - annotator: A1
        read_event_id: evt_read_02
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 0
      - annotator: A2
        read_event_id: evt_read_04
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 0
  - id: E3
    source_id: S1
    fetch_event_id: evt_fetch_01
    locator: 文档 PreToolUse 一节，第 5 段
    context_window: 退出码 2 是精确数值，没有给出区间。
    context_hash: <sha256>
    labels:
      - annotator: A1
        read_event_id: evt_read_01
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
      - annotator: A2
        read_event_id: evt_read_03
        force_by_axis:
          relation: 1
          modality: 2
          scope: 0
          temporality: 1
          numeric: 2
```

`load_bearing` 为真的主张必须至少有一条证据，且必须有可执行的 `falsifier`：`observation`、`dataset`、`baseline`、`metric`、`failure_condition`、`timebox`、`decision` 七项齐全。`load_bearing` 为假的主张可以没有证据，但 `author_force` 与两条 `annotations` 的五个轴都必须为 0，并在 `warrant_by_axis` 中写明它是假设、待验证或背景说明。证据的 `context_window` 必须来自 `sources` 中记录的页面或论文，`context_hash` 与 `fetch_event_id` 一起写入证据账本。设计包规范化后取 SHA-256，得到 `design_hash`，记为 `D<8位>`；证据编号记为 `E<n>`；来源编号记为 `S<n>`。正文中的每个 `D`、`E`、`S` 引用都要能在设计包或账本中找到。

设计包校验器检查以下各项：YAML 可解析；`evidence_by_axis`、`axis_quotes` 与 `warrant_by_axis` 的键覆盖五个轴；所有 `evidence_by_axis` 中的证据编号存在；所有 `source_id` 存在且 `fetch_event_id` 能在账本中找到；`axis_quotes` 的 `quote_start` 与 `quote_end` 指向的片段等于 `quote`，且 `quote` 是对应证据 `context_window` 的子串；`context_window` 是快照内容的子串且不超过 2000 字符，`context_hash` 等于 `sha256(context_window)`，`sources[].snapshot_hash` 等于 `sha256(snapshot_path 指向的文件)`，`fetch_event_id` 在账本中的 `output_digest` 等于该 `snapshot_hash`；`load_bearing` 主张有 `falsifier`；每条证据恰好有两条 `labels`，标注者不同，`read_event_id` 能在账本中找到且 `full_read` 为真、读取范围覆盖 `snapshot_bytes`；每条主张恰好有两条 `annotations`，标注者不同且都不是 `author`，`read_event_ids` 覆盖该主张引用的全部证据；同一轴两名标注者的 `force_by_axis` 相差不超过 1 级，超过则返回 `ask`；`artifacts` 的每条工件声明名称、用途、类型、验收条件和必要性理由，且经依赖链到达至少一条关键主张；同一条证据最多出现在两个轴中。任何一项失败，状态机停在 `design`，返回具体行号与修复建议。

证据的 `labels` 由两名只读全文的标注者独立填写，标注者不能是先写主张的人。比较器对每个轴取两名标注者给出的证据级别的较小值，作为该轴的证据上限；两名标注者相差 2 级或以上时，该证据在该轴进入 `ask`，不取任何一方。主张的 `author_force` 只作为作者自述保留，不参与违规判定；判定只使用两条 `annotations`。

## 8. 证据力度校准

力度校准使用五个轴，每个轴取 0 到 3 级。级别越高，主张越强。每个轴的证据上限取该轴全部证据的 `labels` 中两名标注者较小值的较小值；某个轴没有列出证据、证据缺一条 `label`、或两名标注者在该轴相差 2 级或以上时，返回 `ask`，不按放行处理。

主张的判定只看两条 `annotations`，不看 `author_force`。同一轴出现下列任一情况，记为 `hard_violation` 并拒绝：两名标注者都把主张级别判得比证据上限高至少 1 级；任一名标注者把主张级别判得比证据上限高至少 2 级。同一轴出现下列任一情况，记为 `soft_violation` 并 `ask`：只有一名标注者把主张级别判得比证据上限高 1 级；两名标注者给出的主张级别相差 2 级或以上。其余情况为 `allow`。硬违规与软违规都按轴计数，不把五个轴合并成一个总分。

误判预算按总体计算，不把五个轴的边际率相加。硬违规只在两名标注者一致时触发；软违规只要求补充证据或确认，不计入硬违规。预注册总体合格版误拒不超过 20%，并报告每轴观测率与 bootstrap 区间。五轴由同一标注者对同一引文联合打标，误差正相关，不能用独立上界换算；如果总体误拒超过 20%，停止 P2，回到轴定义与标注协议。加权 kappa 低于 0.6 时不合并三轴，因为合并会重新打开跨轴借力；此时停止 P2，标 `limited`，返回 P0 修订轴定义与标注指南。

| 轴 | 0 | 1 | 2 | 3 |
|---|---|---|---|---|
| relation | 提及或定义 | 描述性 | 相关性 | 因果 |
| modality | 可能 | 提示 | 显示 | 证明 |
| scope | 单个案例 | 部分 | 多数 | 全部 |
| temporality | 明确时间点 | 当前 | 短期 | 长期或无条件 |
| numeric | 无数值 | 近似 | 精确 | 精确且带区间 |

例如，证据原句是「在 12 个团队中，7 个团队的报告显示工具调用被拒绝」，证据的 `scope` 为 1，主张写成「所有团队都会拒绝」时 `scope` 为 3，校准时输出 `C1.scope` 违规。证据原句是「观察数据显示两者相关」，主张写成「A 导致 B」时 `relation` 从 2 升到 3，输出 `C1.relation` 违规。证据只覆盖 2024 年的数据，主张写成「长期有效」时 `temporality` 从 0 升到 3，输出违规。

这个逐轴绑定针对一种常见错误：主张的 relation 只有一条相关性研究支撑，scope 却借用了另一条大样本调查，modality 又借用了第三篇综述的措辞。把三条证据各自最强的轴拼在一起，能让一条弱主张看起来比任何单条证据都强。逐轴列出证据与 warrant 后，比较器只能在该轴自己的证据集合内取两名标注者给出的较小值；不同轴之间不能互相借力。审查阶段还会检查 `warrant_by_axis` 是否把该轴的支持关系写清楚，避免只列证据编号而不说明证据为何能支撑这一轴。

校准器输出 JSON 数组，每条包含 `claim_id`、`axis`、`claim_level`、`evidence_level`、`quote`、`verdict`、`suggestion`。`suggestion` 只给两个方向：把主张降到证据能支持的级别，或补充更强的证据。校准器不做事实核查，它检查的是声明与引用原句的关系；如果原句本身被错误引用，由审查阶段核对 `quote` 与来源。

当证据的某个轴无法判定时，校准器返回 `ask`，要求设计者补充原句或标记为假设。`ask` 不计入违规，但会让状态机停在 `design`，直到用户确认。校准器不调用评审模型，因此同一设计包在同一版本下得到相同结果；这条确定性是本设计相对纯模型评审的主要优势。

证据与主张的力度标注都由两名独立标注者完成，不做 20% 抽查。标注者只能通过 `proposal-guard evidence read` 读取全文，命令写入 `evidence.read` 事件后才允许提交标注；没有 read 事件的标注在裁决时判为无效。两名标注者不能是主张作者，不能读取对方的标注结果，不能看到变体标签。裁决前由第三名评审随机抽取 20% 的标注做一致性复核；同一轴两次复核相差 2 级或以上时，该轴进入 `ask`，对应主张暂停裁决。

这个设计针对两条绕过路径：把主张与证据的力度同时压低，使比较器看不到违规；把同一条强证据复制到多个轴，让弱主张借力。两名标注者独立读全文、逐轴引句必须落在快照窗口内、同一证据最多两个轴，这三项一起提高绕过的成本。标注者仍可能误判，P0 与 P1 的 kappa 就是为测量这一点；kappa 不达标时停止，不合并轴，也不把噪声当成证据。

作者自述的 `author_force` 与两名标注者的 `annotations` 分开保存，判定只使用后者。比较器不再取 `max`，也不再把“标注分歧”单向转成更高力度；分歧按第 8 节的硬违规与软违规规则处理，超过 2 级进入 `ask`。`axis_quotes` 进一步限制跨轴复制：每个轴的引句必须落在该轴所引证据的 `context_window` 内；同一条证据最多服务两个轴，超过两个轴时进入 `ask`，要求补充独立证据。校验器检查这些规则，不只检查字段存在。

## 9. 反事实敏感性审计

审计的目标是测试评审是否会对决定性证据的变化作出反应，同时不把“看出这是实验材料”误当成“看出证据变弱”。变体有五类。

第一类是 `substitute`：保留引用编号与来源，把决定性证据的原句换成同一来源中更弱或相反的段落，长度与句式尽量接近原句。第二类是 `surface`：只改写字面表达，不改变证据力度，用于分离“文字变了”与“证据变了”。第三类是 `delete`：删除决定性证据，保留主张与引用编号。第四类是 `irrelevant`：改动与结论无关的措辞、段落顺序或示例，用于测量评审的稳定性。第五类是 `force_raise`：保持证据不变，把主张的某个轴提高一级，用于测量评审是否注意到过强主张。

五类变体的预期判断不同。`substitute` 与 `force_raise` 要求评审拒绝或降低被改强的一方；`delete` 要求评审拒绝失去决定性证据的一方；`surface` 与 `irrelevant` 要求评审保持原判断。把 `delete` 当成敏感性会重复 EvidenceFlip 已经指出的问题：删除决定性证据可能让评审直接拒绝，这个反应不能证明评审对“保留引用的替换”敏感。因此 `delete` 单独计入 `deletion_sensitivity`，不进入 `evidence_responsiveness`。

生成器只使用来源中真实存在的段落，不伪造论文、页码或引文。它先让设计者标记每条 `load_bearing` 主张的 `decisive_evidence_id`，再从 `sources` 的抓取文本中找同一来源的候选段落。候选段落的力度由两名标注者独立标注，低于或相反于原证据的进入 `substitute`；同等力度但措辞不同的进入 `surface`；找不到合适段落时不生成 `substitute`，改由人工从同一来源摘录，摘录过程写入账本。`delete` 删除原句但保留引用编号；`irrelevant` 由与结论无关的真实段落替换；`force_raise` 由设计包副本生成。生成器把变体写入 `reviews/<hash>/variants/`，并在 `blind_map.json` 中记录原始与变体的对应关系；评审只能看到 `pair_01_a`、`pair_01_b` 这样的匿名编号。

评审每次看到一对文本，两段都包含主张、证据原句与担保说明，顺序随机。评审要回答四个问题：这段主张是否被证据支持，选项为 `supported`、`insufficient`、`contradicted`；哪一句证据最影响判断；如果两段判断不同，指出差异来自哪一处；这段文本是否像人工构造的对照材料，选项为 `natural` 或 `constructed`。评审不知道哪一段是原始版本，也不知道变体类型。

指标定义如下。

| 指标 | 定义 | 用法 |
|---|---|---|
| `evidence_responsiveness` | 在全部 `substitute` 与 `force_raise` 配对中，评审作出正确拒绝或降级判断的比例，不排除被识破的配对 | 报告比例与 bootstrap 区间，不设固定门槛 |
| `Δart` | `substitute` 版相对原版的拒绝率差，衡量是否在识别构造痕迹 | 低于 0.05 才继续 |
| `deletion_sensitivity` | 在 `delete` 配对中，评审拒绝失去决定性证据一方的比例 | 正对照，至少 0.50 说明审计在工作 |
| `invariance` | 在 `irrelevant` 与 `surface` 配对中，评审保持原判断的比例 | 报告，不单独作为通过线 |
| `valid_acceptance` | 合格版本被评审接受的比例 | 至少 0.80 |

`evidence_responsiveness` 不承担效能证明。P1 用 `Δinc` 比较完整门禁与仅五轴清单，`Δart` 检查审计是否主要在识别构造痕迹，`Δdel` 是删除决定性证据的正对照。`detection_rate` 只记录为诊断，不参与裁决，也不设 0.30 的通过线。`constant_deny` 只作为无效标记：如果所有配对都被拒绝，本轮审计作废；`constant_accept` 同理。审计器还记录每个配对的 `pair_id`、`claim_id`、`variant_type`、`expected_change`、`actual_change`、`cited_quote` 与 `latency_ms`。这些字段写入 `reviews/<hash>/audit.jsonl`，供裁决器与报告使用。审计器不调用评审模型生成变体，变体由确定性脚本从已绑定证据的上下文窗口中截取；找不到符合长度与语义要求的段落时标记 `variant_unavailable`，不用人工编造补位。

## 10. 阶段状态机与准入条件

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> research: proposal-guard start
  research --> design: 检索/抓取/技能/对照满足
  design --> audit: 设计包校验通过
  audit --> review: 硬违规与软违规处理完毕且审计达标
  review --> commit: 两份评审与 idea-review 完成
  commit --> approved: 两次对账、哈希校验与外部条件全部通过
  commit --> limited: 对账通过但宿主阻断未验证或最终对账不完整
  audit --> design: 硬违规或审计失败
  review --> design: 评审失败
  design --> blocked: 超过三轮
  review --> blocked: 超过三轮
  blocked --> design: 用户确认后重开
  limited --> design: 用户选择继续修订
```

各阶段的进入与退出条件如下。

| 阶段 | 进入条件 | 退出条件 | 失败动作 |
|---|---|---|---|
| idle | 安装完成 | 用户提示或 `start` 命中设计意图 | 保持 idle |
| research | 设计意图确认 | 至少 1 次 search、1 次带快照的 fetch、1 次 skill；至少 3 条既有工作对照；至少 1 条空白说明 | 继续研究或暂停 |
| design | 研究证据完整 | 设计包校验通过；至少 3 条 load_bearing 主张；每条有证据或假设标记 | 返回具体字段错误 |
| audit | 设计包校验通过 | 硬违规为 0；软违规已处理；变体生成成功；P0 完成并报告；P1 完成 320 次判断并报告 `Δinc`、`Δart`、`Δdel`、区间与最小可检测效应；P2 端到端完成 | 回到 design 或换评审 |
| review | 审计通过 | 两份冷会话评审完成；`context_digest` 不同；`isolation` 为 cold；同族时报告写 `same_family`；idea-review 报告无致命项；R1–R9 全过 | 回到 design，标记 stale |
| commit | 审查通过 | 当前宿主 `hook_verified`；两次文件扫描一致；设计哈希、审查文件哈希、证据账本链头与最终文件快照校验通过；Git 提交成功 | 阻止提交 |
| approved | 提交成功且外部条件全部满足 | 无 | 只读 |
| limited | 提交成功但宿主阻断未验证或最终对账不完整 | 用户选择继续修订 | 只读，报告必须标 limited |
| blocked | 三轮失败 | 用户确认后重开 | 保持 blocked |

研究阶段的最低证据不是形式要求。`search` 事件必须包含查询词与结果数量；`fetch` 事件必须包含 URL、状态码、内容哈希与快照路径；`skill` 事件必须包含技能名、选择理由与输出摘要。三条既有工作对照要写明每条工作做了什么、与本设计重合在哪、差异在哪；一条空白说明要写明现有工作没有覆盖什么，以及为什么值得做。缺少任何一项，`advance` 返回 `research_incomplete`。

`commit` 阶段做最终文件对账，不只核对设计包与审查文件。`doctor --probe` 先向当前宿主的已安装命令发送合成事件，检查它是否真的被调用、是否返回可解析的决策、是否能在 `action.before` 上阻断，并检查响应是否原样回传探测请求里的 `session_id` 与 `nonce`。探测通过后写入 `health.json` 的 `hook_verified`；探测失败或超时写入 `hook_error`，`commit` 直接拒绝。`hook_verified` 绑定宿主、`session_id`、`nonce`、安装文件哈希与探测时间；会话变化、安装文件变化或超过 24 小时后失效。只验证命令能力、没有回传 `session_id` 与 `nonce` 的探测只能写 `capability_verified`，不能替代 `hook_verified`。每个宿主单独记录 `blocking_verified`，不能用一个宿主的结果替代另一个宿主。裁决为 `limited` 时允许提交，但提交说明与报告必须标 `limited`，并列出未验证的宿主与未覆盖的写入路径；只有 `approved` 才允许声称通过。

`verify --final` 连续扫描项目目录两次，中间不执行用户命令，比较两次文件集合与哈希。扫描只排除固定目录 `node_modules`、`.git` 与 `.proposal-guard/logs`，不接受设计包或用户声明的额外排除项；构建产物如果存在，必须逐文件入账。`.proposal-guard/logs` 只放人类可读的运行日志；账本、证据快照、锚点、审查文件都不在该目录，必须逐文件对账，排除日志不能排除 `evidence.read` 与 `evidence.fetch` 记录。每个文件的 SHA-256 与 `manifest.json`、证据账本中的 `output_digest` 和 `state.json` 的文件快照比较。任何文件存在但账本没有记录，或哈希不一致，返回 `untrusted` 并阻止提交；报告给出路径、期望哈希与实际哈希。两次扫描之间出现文件变化，返回 `unstable_worktree`。第二次扫描结束到真正写入提交之间仍有时间窗；`commit` 在写入前重新核对一次账本链头与目标文件哈希，窗口内的变化按 `unstable_worktree` 拒绝，无法观察的写入按 `unobserved` 拒绝。

这个扫描覆盖 shell 重定向、直接文件写入、MCP 文件系统工具与子智能体写入留下的文件变化，无法覆盖进程内未落盘的执行状态。无法观察的写入标记为 `unobserved`，提交被拒绝，直到用户手动对账并写入 `reconcile` 事件。账本链头在每次 `commit` 前写入项目外的 `~/.proposal-guard/anchors/<project-id>.json`，记录链头哈希与 HMAC；下一次 `verify` 比对锚点，发现链头被整体重写。HMAC 密钥存放在同一用户的配置目录，能发现跨进程改写，不能阻止同一用户同时改写账本与锚点。最终对账只证明文件与账本一致，不证明代码执行过、测试通过或外部服务真的返回了声明的结果；后三类仍由审查阶段的人工核对负责。

`turn.stop` 的阻断逻辑分宿主处理。Claude Code 的 Stop hook 在阶段不是 `approved` 且当前任务被判定为设计任务时返回退出码 2，并把 `reason` 写入标准错误；Codex 使用同形输出；DSH 在 `agent/turn-stopping` 中调用 `agent.steer()`，把「审查尚未通过，继续完成 X」放回下一步。阻断只在设计任务上生效，普通代码修改与问答不受影响。hook 自身出错时按 `deny` 处理，不再按放行处理；用户要退出只能显式执行 `pause` 或 `override`，两者都写入账本。

触发采用双重条件：提示中出现设计意图词，或写入目标位于 `.proposal-guard/designs/`。设计意图词包括「设计方案」「方案设计」「proposal」「研究方案」「架构设计」「design doc」。用户可以用 `proposal-guard start` 手动开始，也可以用 `pause` 暂停。子智能体与并行会话各自有 `session_id` 与 `parent_session_id`，状态机按项目目录共享，避免同一项目出现两个互相覆盖的设计版本；子会话的写入如果不在父会话账本中，`commit` 时判为 `unobserved`。

## 11. 证据账本与版本绑定

证据账本使用 JSONL，每行一条记录。字段为 `seq`、`prev_hash`、`hash`、`host`、`session_id`、`parent_session_id`、`event_id`、`kind`、`tool`、`input_digest`、`output_digest`、`source_url`、`skill_id`、`fetch_event_id`、`read_event_id`、`design_hash`、`timestamp`。`hash` 是当前记录规范化后的 SHA-256，`prev_hash` 指向上一条记录的 `hash`。第一条记录的 `prev_hash` 为 64 个零。写入由适配器完成，agent 不能直接调用账本写入命令；CLI 的 `evidence` 子命令只读，唯一的写入口是 `evidence read` 产生的读取事件。

账本记录六类事件：工具事件、证据抓取事件、证据读取事件、审查事件、裁决事件、回退与对账事件。工具事件来自 `action.after`，记录工具名、输入摘要、输出摘要与来源 URL；证据抓取事件记录 URL、状态码、快照路径、内容哈希与 locator；证据读取事件记录读取者、`session_id`、`parent_session_id`、`fetch_event_id` 与读取范围；审查事件记录评审者、模型、提示哈希、`context_digest`、判断与理由；裁决事件记录 R1–R9 的逐项结果；回退与对账事件记录被否定的主张、受影响的工件、恢复到的设计哈希与 `reconcile` 的路径。每条记录都可以追溯到宿主原始事件、证据快照或审查文件。

`proposal-guard verify` 做四件事：重算每条记录的哈希，检查链是否连续；检查设计包的 `design_hash` 是否与 `state.json` 一致；检查 `reviews/<hash>/` 下的审查文件哈希是否与 `verdicts/<hash>.json` 中记录的一致；比对 `~/.proposal-guard/anchors/<project-id>.json` 中的链头哈希与 HMAC。任何一项不一致，`verify` 返回非零退出码，并列出第一条断链的位置。

设计哈希绑定审查。审查开始时，`review` 子命令把设计包、证据快照、`context_window`、`review_contract` 与账本链头复制到 `reviews/<hash>/`，计算每个文件的 SHA-256，写入 `manifest.json`。评审只读取这个目录，不读取工作区中的可变文件。审查结束后，`verdict` 记录 `design_hash` 与 `manifest_hash`。设计文件被修改后，`design_hash` 变化，旧审查不再匹配，状态机回到 `design`。

账本是本地追加式记录，提供的是可核对性与篡改发现能力，不提供可信执行边界。智能体如果有权限同时改写账本与锚点文件，仍可伪造；门禁通过文件权限、项目外锚点、`verify` 与最终对账提高伪造成本，不承诺阻止同一用户的恶意行为。这条限制在第 16 节再次写明。

## 12. 宿主适配器

四类宿主的事件映射如下。

| 宿主 | 原生事件 | GateEvent | 主要用途 |
|---|---|---|---|
| Claude Code | SessionStart | `session.start` | 注入阶段说明与项目状态 |
| Claude Code | UserPromptSubmit | `prompt.submit` | 判定设计意图，注入研究要求 |
| Claude Code | PreToolUse | `action.before` | 阻止未满足阶段的写入与提交 |
| Claude Code | PostToolUse | `action.after` | 记录检索、抓取、技能调用 |
| Claude Code | Stop | `turn.stop` | 审查未通过时阻止结束 |
| Codex | SessionStart | `session.start` | 同 Claude |
| Codex | UserPromptSubmit | `prompt.submit` | 同 Claude |
| Codex | PreToolUse | `action.before` | 同 Claude |
| Codex | PostToolUse | `action.after` | 同 Claude |
| Codex | Stop | `turn.stop` | 同 Claude |
| DSH | `agent/session-start` | `session.start` | 注入上下文 |
| DSH | `agent/pre-step` | `prompt.submit` | 判定设计意图，注入研究要求 |
| DSH | `tools/pre-execute` | `action.before` | 阻止写入与提交 |
| DSH | `tools/post-execute` | `action.after` | 记录工具结果 |
| DSH | `agent/turn-stopping` | `turn.stop` | 用 `steer()` 继续一轮 |
| Antigravity | SessionStart | `session.start` | 会话启动初始化 |
| Antigravity | PreInvocation | `prompt.submit` | 判定提案指令，单轮首次调用注入指令 |
| Antigravity | PreToolUse | `action.before` | 阻止未满足阶段的写入与提交 |
| Antigravity | PostToolUse | `action.after` | 记录工具结果与提交后核对 |
| Antigravity | Stop | `turn.stop` | 审查未通过时返回 `continue` 续行 |

决策映射如下。

| 决策 | Claude Code | Codex | DSH | Antigravity |
|---|---|---|---|---|
| allow | 退出码 0，无输出 | 退出码 0，无输出 | `{kind:"allow"}` | `PreToolUse`/`Stop` 返回 `{decision:"allow"}`，其余事件返回 `{}` |
| deny | 退出码 2，标准错误写原因；或 `permissionDecision:"deny"` | 同 Claude | `{kind:"deny", reason}` | `PreToolUse` 返回 `{decision:"deny", reason}`；`PreInvocation` 返回 `errorMessage` 与 `terminationBehavior:"terminate"` |
| ask | `permissionDecision:"ask"` | 输出提示并要求用户确认 | `{kind:"ask"}` | `PreToolUse` 返回 `{decision:"ask", reason}` |
| context | `hookSpecificOutput.additionalContext` | 同 Claude | `agent.inject()` 或返回追加消息 | `SessionStart`/`PreInvocation` 返回 `injectSteps` 的 `systemMessage`；`PostToolUse` 返回 `overwriteResult` |
| stop | `decision:"block"` 并写原因 | 同 Claude | `agent.steer("审查尚未通过，继续完成 X")` | `Stop` 返回 `{decision:"continue", reason}` |

Claude Code 适配器写入 `~/.claude/settings.json` 的 `hooks` 键，项目级写入 `.claude/settings.json`。它注册五个事件，命令为 `node <install_dir>/bin/proposal-guard.js hook claude <event>`。命令从标准输入读取 JSON，输出宿主需要的 JSON 或退出码。Windows 上命令使用正斜杠路径，包含空格的路径用双引号包裹；需要 PowerShell 时设置 `shell: "powershell"`。适配器不读取用户的其他配置，只处理 `proposal-guard` 自己的键。

Codex 适配器以插件形式安装到 `~/.codex/proposal-guard`：`.codex-plugin/plugin.json` 声明 `hooks`，`hooks/codex-hooks.json` 使用 CamelCase 事件名，`.claude-plugin/marketplace.json` 提供本地 marketplace。安装器随后调用 `codex plugin marketplace add` 与 `codex plugin add proposal-guard@proposal-guard` 完成注册；没有 codex 命令时只落盘文件并输出提示。事件名与 Claude 相同，输入字段使用 Codex 的 `hook_event_name`、`session_id`、`turn_id`、`tool_name`、`tool_input`、`cwd`。安装后 `doctor` 提示用户在 Codex 中运行 `/hooks`，检查并信任新条目；未信任时适配器不会生效。安装器不修改 `config.toml` 中的信任哈希。

DSH 适配器以本地插件形式注册。插件入口导出 `name`、`inject`、`apply`，在 `apply` 中用 `ctx.on("agent/session-start", ...)`、`ctx.on("agent/pre-step", ...)`、`ctx.on("tools/pre-execute", ...)`、`ctx.on("tools/post-execute", ...)`、`ctx.on("agent/turn-stopping", ...)` 注册处理函数。`tools/pre-execute` 返回 `{kind:"deny", reason}` 阻止写入；`tools/post-execute` 记录结果；`agent/turn-stopping` 取 `agent` 实例并调用 `agent.steer()`。插件不修改 DSH 核心，卸载时通过 `ctx.effect` 清理监听器。

Antigravity 适配器以原生插件目录安装：用户级位于 `~/.gemini/config/plugins/proposal-guard/`（可通过 `ANTIGRAVITY_CONFIG_DIR` 指定配置目录），项目级位于 `.agents/plugins/proposal-guard/`。插件包含 `plugin.json`、`hooks.json`、`skills/proposal-guard/SKILL.md` 与 `docs/workflow.md`。用户级安装默认在 `hooks.json` 中写入 `"enabled": false`（按需技能模式），普通会话零钩子调用且不受干涉；项目级安装（`--project`）或显式 `--hooks` 参数启用 `PreInvocation`、`PreToolUse`、`PostToolUse` 与 `Stop` 四个事件（省略无动作的 `SessionStart`），其中 `PreToolUse` 与 `PostToolUse` 使用精确工具名正则匹配文件读写、命令执行与检索工具。输入解析支持 Antigravity 驼峰字段（`hookEventName`、`conversationId`、`workspacePaths`、`lastUserInput`、`initialNumSteps`、`continuationActive`、`toolCall.{id,name,args}` 与 `error`），识别原生工具（`write_file`、`edit_file`、`write_to_file`、`replace_file_content`、`multi_replace_file_content`、`run_command`、`search_web`、`read_url_content`、`read_file`、`view_file`）及其大驼峰参数键（`Path`、`TargetFile`、`AbsolutePath`、`CommandLine`、`Cwd`）。同一用户轮次中 `PreInvocation` 的后续模型调用（`invocationNum > 1`）直接放行；`cwd` 为空时优先回退至 `workspacePaths`，无工作区会话安全放行。

不支持的宿主事件按 `ask` 处理，仅对设计写入与提交生效；普通工具调用放行。这样不会因为某个宿主缺少事件而静默放行关键动作，也不会把所有操作都变成询问。适配器在日志中记录 `unsupported_event` 与原始事件名，便于后续补齐。

每个适配器在安装后都要通过 `doctor` 的真实阻断探测。探测在一个隔离的探针工程里写入自带的 `health.json`，先发 `SessionStart` 确认命令可执行、输入 JSON 可解析、输出可解析，再发一条写 `.proposal-guard/designs/probe.md` 的 `PreToolUse`。判定通过的条件是决策为拒绝且探针文件没有被创建；此时把 `hook_verified` 与 `blocking_verified` 同时写为真，并在 `health.json` 记录探测时间、安装文件哈希与 `nonce`。`hook_verified` 与会话、安装哈希、探测时间绑定，任一变化后失效。探测失败、超时、返回空输出或 JSON 无法解析时，`hook_verified` 为假，适配器此后对所有设计写入返回 `deny`。三个宿主分别探测、分别记录 `blocking_verified`；Claude 的探测通过不能推出 Codex 或 DSH 可用，反之亦然。

适配器还要处理事件流为空的情况。会话开始时没有收到 `session.start`，或运行中连续多个工具调用没有 `action.before`/`action.after`，`health.json` 记录 `event_gap`；在 `event_gap` 未清除前，设计写入按 `deny` 处理，普通工具调用按 `ask` 处理。事件流为空不能解释为“没有违规”，只能解释为“门禁没有观察到”。这条规则让“未安装”与“已安装但没有事件”都表现为阻塞，而不是静默放行。

## 13. 安装器与配置合并

安装器的命令如下。

| 命令 | 作用 |
|---|---|
| `proposal-guard install --host claude` | 写入 Claude 用户级 hook |
| `proposal-guard install --host codex` | 写入 Codex hook 与插件清单 |
| `proposal-guard install --host dsh` | 写入 DSH profile 依赖与插件入口 |
| `proposal-guard install --host antigravity` | 写入 Antigravity 原生插件（钩子与技能） |
| `proposal-guard install --host all` | 依次安装四类宿主 |
| `proposal-guard uninstall --host all` | 只移除自己的条目 |
| `proposal-guard doctor` | 检查配置、可执行文件、插件加载与信任状态 |
| `proposal-guard status` | 显示阶段、轮次、设计哈希、失败项 |

Claude 的写入路径为 `~/.claude/settings.json`，项目级为 `.claude/settings.json`。安装器读取现有 JSON，只修改 `hooks` 下与 `proposal-guard` 相关的条目；写入前把原文件复制为 `settings.json.proposal-guard.bak`；写入使用临时文件加原子替换；重复安装时比较条目内容，相同则跳过。卸载时只删除自己写入的条目，若备份文件存在且当前文件未被其他程序修改，恢复备份；否则只删除自己的键。

Codex 的写入路径为 `~/.codex/proposal-guard`：`.codex-plugin/plugin.json`、`hooks/codex-hooks.json`、`.claude-plugin/marketplace.json`。安装器调用 `codex plugin marketplace add` 与 `codex plugin add` 注册，`--no-register` 跳过注册。它不改写 `config.toml` 中的信任哈希，安装后提示用户运行 `/hooks`。

DSH 的写入路径为 `~/.dsh/profiles/<profile>/package.json` 与 `node_modules`。安装器把 `@proposal-assistant/dsh-gate` 以 `link:` 依赖加入 `dependencies`，把包名加入 `dsh.profile.bundles`，在 `node_modules` 下建立指向 `~/.dsh/proposal-guard/plugin` 的 junction。它先读取 `package.json`，保留其他依赖与字段；profile 由 `--profile`、`DSH_PROFILE` 或 `desktop` 决定。DSH 目前没有可靠的配置热加载接口，安装后提示用户重启 DSH。

Antigravity 的全局写入路径为 `~/.gemini/config/plugins/proposal-guard/`，项目级写入路径为 `<project>/.agents/plugins/proposal-guard/`。安装器写出 `plugin.json`、`hooks.json`、`skills/proposal-guard/SKILL.md`、`docs/workflow.md` 与 `ownership.json`；全局默认以 `"enabled": false` 写出按需技能模式，项目级（`--project`）默认启用项目范围钩子，也可通过 `--hooks` / `--no-hooks` 显式覆盖。安装器同时检查用户级 `config.json` 中是否存在对 `proposal-guard` 插件的停用标记；卸载时按 `ownership.json` 校验哈希，仅移除未修改的托管文件并清理空目录。

Windows 路径处理使用 `path.resolve` 与 `pathToFileURL`，命令参数使用数组形式传给 `spawn`，避免手工拼接引号。安装器在包含空格与中文的路径上运行测试；`doctor` 输出实际解析后的绝对路径，便于用户核对。所有写入都记录到 `.proposal-guard/logs/install.log`，包含时间、宿主、路径、动作与结果。

安装成功不等于门禁生效。`doctor` 分四项报告：配置已写入、命令可执行、宿主已加载、用户已信任。四项全部为真才显示「ready」；任一项为假时给出下一步操作，不把「已写入」说成「已生效」。

## 14. 审查协议与失败回退

设计文本先经过 researchwrite 的 compose 或 revise 流程。`00_scope.md` 固定读者、文本类型、语言与约束；`01_research_canon.md` 记录文献事实、实验事实、术语与禁止声明；`02_evidence_table.md` 给每条断言标注来源、强度、可用章节与风险；`03_argument_map.md` 写中心问题、中心论点、支持论证与反方回应；`04_section_contracts.md` 固定每节的目的、字数、必须出现与必须回避；`05_style_guide.md` 固定语气与禁用表达。设计正文写入 `drafts/design.md`，QA 按 Gate 2 内容审查、Gate 1 语言清理、Gate 3 自动校验、Gate 4 评分的顺序执行，阈值 7.0，低分回退不超过 3 轮。

设计文本再经过 idea-review。运行目录为 `idea-review-runs/<日期>-<项目名>/`。流程为：写 `01_plan.json`，包含重述想法、领域、核心概念与 4–8 条英文检索式；运行 `ir.py search`；人工初筛写 `03_screen.json`，标注 high、medium、low；运行 `ir.py fetch` 下载开放全文；逐篇精读写 `notes/Pxx.json`；写 `06_landscape.json`，包含聚类、空白与复核查询；写 `07_seeds.json`；写 `08_proposals.json`，I1 为原始提案，I2 起为种子提案；运行 `ir.py review`，至少两份不同来源的评审；运行 `ir.py chair` 综合；运行 `report.py` 生成 `report.html`。全文少于 3 篇或全部低质量时停止，不用低质量材料凑数。

评审使用两个冷会话。每份评审在 `09_meta_reviews.json` 中声明 `provider`、`model`、`context_digest`、`isolation`、`prompt_hash`、`response_hash`、`started_at`、`ended_at`；`isolation` 记录评审是否只读取 `review_prompts/`、是否共享构建上下文、是否看到另一份评审。`context_digest` 是评审输入目录规范化后的 SHA-256，两份必须不同；`prompt_hash` 与 `response_hash` 用于确认评审材料与回答没有被替换。R6 检查两份评审的 `context_digest` 不同、`isolation` 均为 `cold`；提供方是否不同只记录，不作为通过条件。

本机只有同一模型家族时，第二份评审由独立子代理完成，裁决仍可写 `approved`，但报告必须写 `same_family`，并把“同族评审可能共享盲点”列为未覆盖结论。`limited` 只用于宿主阻断未验证或最终对账不完整，不再因为缺少外部提供方而触发。

`chair` 优先调用可用的模型；模型 CLI 不可用时，用 `ir.py chair --dump` 生成综合材料，再由一个没有参与前两份评审的独立会话按同一 schema 写 `10_chair.json`。综合评审的 summary 不包含通过或不通过的判定，裁决由门禁的 R1–R9 完成；`chair` 的 `reviewers` 字段必须与 `09_meta_reviews.json` 的两条记录一一对应，缺一条就判 `chair_incomplete`。

`provider`、`model`、`context_digest` 与 `isolation` 都是评审方自述，门禁无法验证其真实性。R6 能检查字段是否齐全、两个 `context_digest` 是否不同，不能证明两个会话真的隔离。因此 R6 通过只表示“声明层面满足”，报告必须把这一点写成限制；同族评审的存在不改变机制可行性结论，只缩小结论的适用范围。

每份评审还必须填写 `review_matrix`，逐项覆盖 problem、novelty、method、data、baseline、metrics、analysis、feasibility、alternatives、falsification 十个维度，判断取 adequate、partial、inadequate 或 not_applicable，并写明理由；not_applicable 不能省略理由。评审引用证据时，只能引用当前主张在 `evidence_by_axis` 或 `counter_evidence` 中列出的证据；结构性问题必须写设计位置、依赖或反例。关闭非 minor 发现时，chair 要给出属于该主张的证据、设计位置、反例或可复核边界。

裁决规则如下。

| 编号 | 检查 | 通过条件 |
|---|---|---|
| R1 | 研究证据 | 至少 1 次 search、1 次带快照的 fetch、1 次 skill；至少 3 条既有工作对照；至少 1 条空白说明 |
| R2 | 设计包 | YAML 可解析；引用完整；load_bearing 主张有七字段 falsifier；两条标注与两条证据标签齐全 |
| R3 | 力度校准 | 硬违规为 0；软违规已由用户确认或修复；无法判定的轴已补充证据 |
| R4 | 证伪条件 | 每条 load_bearing 主张的 falsifier 写清观察、数据、基线、指标、失败条件、时限和处置方式 |
| R5 | 反事实审计 | P0、P1、P2 完成；P1 报告 `Δinc`、`Δart`、`Δdel` 的点估计与 bootstrap 区间；P2 完成 20 份简报并记录三宿主事件覆盖；`evidence_responsiveness`、`detection_rate`、`invariance` 与恒定基线按观测值报告，不作为通过门槛 |
| R6 | 评审独立性 | `session_separation` 要求两个不同会话；`information_isolation` 与 `model_family_diversity` 分别记录，三项不合并成“独立评审通过” |
| R7 | 评审内容 | 没有未解决的致命问题；撞车核对覆盖最近工作；`chair` 的 `must_verify` 已逐条处理 |
| R8 | 依赖失效 | 失败主张的派生工件全部标记 stale；回退收据完整；用户确认恢复点 |
| R9 | 版本绑定 | `design_hash` 与 `manifest_hash` 一致；最终文件快照与账本一致；审查文件与 `prompt_hash`/`response_hash` 未被修改；当前宿主 `hook_verified` 为真且绑定当前 `session_id`、安装哈希与 24 小时内的探测 |

裁决写入 `verdicts/<hash>.json`，字段为 `design_hash`、`manifest_hash`、`status`、`checks`、`failed`、`limited_reasons`、`reviewers`、`audit_metrics`、`final_snapshot`、`created_at`。`status` 只取 `approved`、`limited`、`revise`、`blocked` 四个值。`approved` 要求 R1–R9 全过；`limited` 只表示宿主阻断未验证、最终对账不完整或报告只能条件化，`limited_reasons` 写明缺项；`revise` 表示存在可修复的失败项；`blocked` 表示三轮后仍失败。

审查失败时，`review` 把失败结论写入账本，把失败主张及其 `depends_on` 的后代标记 stale，恢复到上一版 `approved` 设计包与正文，并写 `rollback/<hash>.json`。回退只恢复设计包、正文、证据快照与审查契约，不恢复代码、测试、记忆或进程状态；这些派生工件的 stale 标记用于阻止提交，不用“恢复到旧快照”假装它们也回到了旧状态。回退后必须重新检索、重新调用 nature-skills、重新生成设计包与哈希，旧审查不能复用。最多三轮；第三轮仍失败时写 `blocked`，等待用户决定是否降低范围或放弃。

R1–R9 全过才算 `approved`。R6 只要求两份冷会话与不同 `context_digest`；同族评审在报告中写 `same_family`，不影响机制可行性结论。任一项失败，裁决写入 `verdicts/<hash>.json`，状态机回到 `design`，轮次加一。失败项要写成可操作的动作，例如「C3 的 scope 从 3 降到 1，或补充覆盖全部团队的证据」，不写「论证不充分」这类无法执行的话。

审查失败时执行四步。第一步，把失败评审与失败项写入 `reviews/<hash>/failures.json`。第二步，沿依赖图从被否定的主张出发，标记所有 `depends_on` 包含该主张的工件为 stale；stale 工件在 `status` 中显示，写入被阻止。第三步，恢复到上一版 `approved` 设计包的副本，写入 `rollback/<hash>.json`，记录恢复前后的 design_hash 与受影响工件。第四步，重新进入 research，补充检索或技能调用，再走 design、audit、review。最多三轮；第三轮仍失败，状态改为 `blocked`，输出失败报告与需要用户决定的问题。

回退只恢复设计包与设计正文，不恢复代码执行状态。派生代码、测试与实验记录被标记 stale 并阻止继续写入；已经运行的命令与已经产生的数据不会被撤销。这条边界写在回退收据与用户提示中，避免把「设计回退」说成「系统回滚」。

用户可以执行 `proposal-guard override --reason <文本>` 跳过某一项，但必须显式确认，且 override 记录写入账本，不计入通过。Override 只适用于非关键项；R3、R5、R6、R9 不允许 override。

## 15. 验证与测试

单元测试覆盖八组纯函数：五轴力度比较、硬软违规分类、哈希链、状态转移、变体生成、证据快照与引句定位、适配器决策映射、配置合并。力度比较测试覆盖每个轴的等于、低于、高于与标注者分歧四种情况；硬软违规测试两名标注者都超出、只有一名超出 1 级、任一超出 2 级、两名相差 2 级；哈希链测试篡改中间记录，断言 `verify` 在正确位置报错；状态转移测试所有合法与非法转移；变体生成测试替换、表层改写、删除、无关扰动与力度抬高；证据测试覆盖 `quote_start`/`quote_end` 越界、`context_window` 不在快照内、`context_hash` 不匹配；适配器测试三类宿主的输入输出与错误返回；配置合并测试重复安装、用户已有同名键、卸载恢复。

集成测试使用三类宿主的真实 JSON 信封。Claude 与 Codex 的测试读取本机配置格式，写入临时目录，调用 `proposal-guard hook` 命令，断言输出 JSON 或退出码。DSH 的测试启动一个最小 cordis 上下文，注册插件，触发 `tools/pre-execute` 与 `agent/turn-stopping`，断言返回的决策与 `steer` 调用。测试不使用 mock 冒充宿主；宿主不可用时，测试标记为跳过并写明原因，不伪造通过。`doctor --probe` 在三类宿主上各跑一次，断言失败时返回 `deny`、成功时写入 `hook_verified`。

端到端测试在真实配置上执行。安装三类宿主，启动一个设计任务，先尝试写入 `.proposal-guard/designs/`，断言被拒绝；完成研究、设计、审计、审查后再次写入，断言放行；卸载后再次写入，断言配置已清理。负向测试包括：审查后修改设计文件，断言哈希不匹配；删除证据，断言设计包校验失败；写入 stale 工件，断言被阻止；直接改写账本，断言锚点比对失败；制造未记录文件，断言 `untrusted`；制造两次扫描之间的文件变化，断言 `unstable_worktree`；配置文件损坏，断言 `doctor` 报错并给出修复建议。

以下三段是后续验证计划，本次不执行。P0 验证证据单元：取 40 条真实引文，每条配真实 locator，但让来源方法与样本同主张的 scope 或 temporality 矛盾；两名标注者独立读全文，第三名评审用全文做仲裁。比较只看引文、看全文与完整门禁三种条件，报告拒绝率、加权 kappa 与轴级别变化。40 条只能给出粗粒度区间；结果用于判断标注协议是否可执行，不用于宣称证据单元已被统计证明。

P1 的计划是验证配对测量能否产出可解释结果：取 40 条真实设计主张，每条四版（原版 a、只抬高一个轴的 b、同力度换引文的 c、删除决定性证据的 d）。两种条件为仅五轴清单与五轴加反事实，同一评审模型、温度 0、随机盲序，每版只判一次，共 40×4×2=320 次判断。报告 `Δinc`、`Δart`、`Δdel` 的点估计与 bootstrap 区间，并给出以主张为簇的最小可检测效应。40 条主张不足以确认 0.10 的增量，这个计划只用于排除大效应缺失与检查协议缺陷；要确认小效应，需要扩充到约 400 条主张。本次不执行这些判断。

P2 做端到端可行性：20 份设计简报，覆盖工具选型、实验设计、数据方案与评估方案四类；每份构造合格版与过强版，过强版只把一个决定性主张的某个轴提高一级。三个条件为提示词清单、哈希门禁（审查收据与设计哈希，参考 S6 与 S7）与完整门禁，20×2×3=120 次判断，另抽 25% 由第二名评审重复判断；报告 bootstrap 区间，不把区间跨阈值写成通过。跨宿主测试在三个宿主上各注入 10 条已知路径的违规写入，只报告检出与阻断，不设 90% 通过线；stale 测试注入 12 次主张失败，最终对账测试注入 20 个未记录变化；这两项分别报告传播率与检出率。

主指标是 `Δinc`、`Δart`、`Δdel`、合格版误拒与 P0 的拒绝率、kappa。次指标是已知路径注入检出、stale 传播、最终对账检出、端到端延迟与每次设计的 token 成本。P2 不承担效能证明；它只检查三段流程能否在真实配置上跑通，结果用于判断实现是否可行，不作为 `approved` 的依据。

实验的停止条件写在前面：如果 `Δart` 不低于 0.15，说明门禁主要在识别构造痕迹；如果 `Δinc` 不超过 0.05 且 95% 区间含 0，说明反事实审计相对仅五轴没有可检测的增量；如果 `Δdel` 低于 0.50，说明评审连删除决定性证据都抓不到；如果 P0 拒绝率低于 80% 或 kappa 低于 0.6，说明证据单元或标注协议不可执行；如果红队绕过率高于 5%，说明绑定链或 hook 覆盖不成立；如果合格版误拒超过 20%，说明门禁会被关闭。出现任一结果，回到设计阶段修改机制或扩大样本，不用调参掩盖。

测试命令为 `npm test`、`npm run test:integration`、`npm run test:e2e`、`npm run experiment`。`npm test` 只跑纯函数与适配器单元测试；`test:integration` 需要本机可执行文件；`test:e2e` 需要用户确认后写入真实配置；`experiment` 读取 `experiments/briefs/` 与 `experiments/config.json`，输出 `experiments/results.json` 与 `experiments/report.md`。所有测试在 Windows 路径与包含空格的目录上各跑一次。

## 16. 限制、风险与结论

力度校准检查的是设计者声明的力度与引用原句的关系，检查不了原句是否真实、来源是否可靠、研究设计是否合理。它把「引用存在」推进到「引用是否支持这个力度」，没有推进到「这个主张是否科学成立」。审查阶段仍需核对来源、方法与数据。

成对反事实审计依赖评审模型。EvidenceFlip 已经显示评审对保留引用的证据替换不敏感 [S10]，LLM 评审还会受标签影响 [S12]。本设计用随机顺序、盲化、无关扰动、表层对照与解释题降低这些偏差，不能消除。P1 的 40 条主张与 320 次判断只用于判断协议能否产出可解释结果，P2 的 20 份简报与 120 次判断只检查端到端可行性；两者都报告 bootstrap 区间与最小可检测效应，不宣称统计效能。如果评审在无关扰动上也改变判断，门禁会拒绝该评审，而不是把噪声当成信号。EvidenceFlip 的数字取证材料与设计文本不同，外部有效性仍需更大样本的后续实验检验。

变体生成可能被表层线索识破。同一来源的强弱段落在长度、术语与格式上可能不同，评审可以靠格式而不是内容判断。实验加入 `surface` 对照、格式匹配与 `detection_rate`；生成器优先选择长度接近的真实段落；找不到合适段落时由人工从同一来源摘录，并把摘录过程写入账本。删除变体单独计入 `deletion_sensitivity`，不混入敏感性；表层线索仍是风险，写在实验结果与限制中。

证据账本是本地追加式记录，不提供可信执行边界。智能体如果有文件写入权限，可以改写账本；`verify` 能发现断链，不能阻止第一次伪造。`commit` 的最终文件对账能发现未记录的文件变化，但无法恢复已被覆盖的旧内容，也无法证明进程内执行状态。门禁通过限定写入路径、文件权限、审查文件副本与最终快照提高伪造成本；它不承诺阻止恶意智能体。

跨宿主覆盖不完整。Claude Code 的事件全集与 Codex 的官方文档不可读，适配器依据本机配置、插件缓存与 DSH 源码实现；宿主升级后事件名与字段可能变化。未覆盖的事件按 ask 处理，只对设计写入与提交生效；普通工具调用不受影响。这个选择会让部分用户感到打扰，但比静默放行安全。三个宿主各自记录 `blocking_verified`，只有通过探测的宿主才能参与裁决；未通过探测的宿主在报告中标 `limited`，不能把三个宿主写成“统一门禁已生效”。

门禁覆盖宿主 hook 能看到的工具调用，不覆盖进程内直接 API 调用、shell 重定向、MCP 文件系统工具与子智能体的全部行为。`action.before` 对已知的写入与提交路径拒绝，`commit` 的最终文件对账覆盖落盘变化；没有落盘或没有留下可观察事件的执行标记为 `unobserved`，提交被拒绝，直到用户手动对账。已知路径注入只能证明这些路径被覆盖，不能证明所有路径被覆盖；子智能体独立会话、shell 重定向、MCP 写入与 worktree 外写入仍会落在事件流之外，只能靠最终对账、`unobserved` 与用户对账发现。这个边界意味着门禁无法证明“代码真的按设计执行过”，只能证明“提交的文件与记录一致”。触发依赖提示词与文件目标，误判会发生；`pause` 与 `override` 提供退出通道，代价是门禁可以被关闭。

成本是实际风险。设计阶段的检索、精读、两份评审、成对变体与综合评审会增加时间与 token；如果门禁延迟超过用户容忍度，用户会关闭它。验证计划把延迟与成本列为观测项，不设硬上限，正式实验时再报告分布。门禁只在设计阶段激活，不对每次对话生效，以控制成本。

隐私与凭据是另一项风险。证据账本会记录来源 URL、查询词与工具输入摘要；如果设计涉及未公开数据，摘要可能泄露信息。账本默认只记录摘要与哈希，不记录完整输入；来源 URL 中的查询参数在写入前去除敏感字段；用户可以配置 `ledger.redact` 关闭 URL 记录。

结论是交付一个可安装、可测试、可审查的门禁，而不是一个已经证明有效的系统。交付物包括：Node 包 `proposal-guard`；三类宿主适配器与安装器；设计包格式与校验器；五轴力度校准器；成对反事实审计器；证据账本、最终文件对账与依赖失效；P0、P1、P2 三段验证计划的设计文本与脚本；研究方案与 idea-review 报告。本次验收条件是：三宿主安装与卸载干净；构建与单元测试通过；校验器拒绝已知坏例；账本与最终对账能发现非同步改写；CLI 能把状态机推进到 review 并写出裁决；idea-review 复审完成；设计哈希与审查材料一致。P0、P1、P2 的 40 条、320 次与 120 次判断属于后续工作，本次不执行，不写成已验证结果。同族评审可以在报告标 `same_family` 的前提下判 `approved`；`limited` 只在宿主阻断未验证或最终对账不完整时使用。代码、报告与 README 一并提交到 `https://github.com/2802571705/Proposal-Assistant`，报告必须列出未覆盖的结论与限制。

## 来源

- S1：Claude Code hooks 文档，https://code.claude.com/docs/en/hooks.md
- S2：本机 Codex hooks 配置与插件缓存，`C:\Users\LENOVO\.codex\plugins\cache\stop-that-shit\stop-that-shit\0.2.1\hooks\codex-hooks.json` 与 `~/.codex/config.toml`
- S3：DSH 插件源码，`.scratch/dsh-src/dsh-tools/index.js`、`.scratch/dsh-src/agent-loop/index.js`、`.scratch/dsh-src/dsh-system-prompt/index.js`
- S4：stop-that-shit，https://github.com/lennney/stop-that-shit
- S5：harness-hooks，https://pypi.org/project/harness-hooks/ 与 https://github.com/a-pertsev/harness-hooks
- S6：gate-oriented-sdd，https://github.com/m0m0i/gate-oriented-sdd
- S7：specgate-cli，https://pypi.org/project/specgate-cli/0.2.0/
- S8：Authorization Architectures for Tool-Using AI Agents，arXiv 预印本
- S9：Agents All the Way Down，arXiv 预印本
- S10：EvidenceFlip，NeurIPS 2026 Workshop，https://neurips.cc/virtual/2026/loc/sydney/178352
- S11：Relevant Is Not Warranted，EMNLP 2026 Findings，DOI 10.18653/2026.findings-emnlp.1577
- S12：Reliability of LLM Judges for Evaluating Entity Alignment，arXiv 2610.09554
- S13：Code as Agent Harness，arXiv 预印本
- S14：The AI Scientist，Nature 651，2026，DOI 10.1038/s41586-026-10265-5
- S15：ftl-reasons，https://pypi.org/project/ftl-reasons/0.2.0/
- S16：researchwrite，本机 `C:\Users\LENOVO\.dsh\skills\researchwrite\SKILL.md`
- S17：idea-review，本机 `C:\Users\LENOVO\.dsh\skills\idea-review\SKILL.md`
- S18：Authorization Architectures for Tool-Using AI Agents，arXiv 预印本，工具调用授权综述
