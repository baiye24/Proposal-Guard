---
name: proposal-guard
description: 按需优化方案设计。查找已有项目与论文，跨领域寻找可迁移的方法，组合候选方案并二次检索，指出具体改进和最小实验。Use Proposal Guard for prior work searches, cross-domain ideation, design proposals, independent reviews and optional Git delivery. Skip routine edits.
---

# Proposal Guard

从用户的目标项目目录运行 Node.js 22+。使用本文件所在目录中的 `scripts/run.mjs` 的绝对路径，保留调用方工作目录。以下以 `pg` 表示 `node "<本 Skill 目录>/scripts/run.mjs"`。无需全局 CLI、联网安装或宿主 Hook。普通讨论和只读复核不创建提案，不自动安装插件。

## 先交付可用的设计

- 新想法或改进方案默认用 `pg start --idea "<问题与约束>"`，从返回结果保存 `state.proposal_id`、`research` 和 `design` 路径。仅要求本地分析时用 `pg start`。用户还要求实现和 Git 交付时才加 `--kind implementation`。
- 继续已有提案时先用 `pg status` 找到对应记录。宿主已绑定时沿用其 ID。除独立检索 `search` 外，后续提案命令附 `--proposal <id>`。
- 只复核已有提案时运行 `pg status --proposal <id>`。分别说明历史裁决、`design_approval.current`、过期依据和交付结果。按需读取 `review-report --summary`，不为查看结果更改状态。
- 目标是给出能采用的方案。只要思路或设计时，完成下面的方案简报即可。无需等待正式标注、审批或安装 Hook。已有方法满足目标时，直接给复用方案和适用边界。

## 设计与创新

1. **查已有方案。** 先拆出目标指标、限制条件和现有做法。换用同义词、中英文名称与机制描述找最接近的论文、开源项目或产品。用宿主搜索查看项目和原始资料，用 `pg search --query "<领域一的检索式>" --query "<领域二的检索式>"` 并行搜 OpenAlex。只向外部服务发送公开关键词。仅本地或禁止联网时改用本地材料。
2. **找出差距。** 打开候选原文，选择最接近的工作做对照，用 `pg evidence fetch --url <url>` 或 `pg evidence import --file <路径>` 留下来源。按[工作流](references/workflow.md)填写 `prior_work` 与 `gaps`，标明重合点、已有能力、限制和原文位置。分清原作者指出的局限与本次推断。搜索结果标题只是线索。
3. **跨领域找办法。** 把问题概括为「在什么约束下，优化什么指标」，同时搜索几个解决类似矛盾的不同领域，优先包含一个行业外的方向。给每个方向单独写检索词。把机制、可借用的部分和条件不成立时的失败原因记入 `innovation.transfers`。领域由问题决定，避免生搬硬套。
4. **形成候选并复查。** 以最强的现有方案为基线，优先提出两条原理不同的改进路径。逐条写明沿用了什么、改了什么、代价与验证方法。把组合后的机制换个说法再实际检索，将查询和发现记入 `candidates[].recheck`。找到先例就更新基线、缩小改进范围或改为复用。无法检索的内容标为待查，未找到不代表首创。
5. **给出推荐。** 将取舍写入 `innovation.recommendation`，用 `pg brief --proposal <id>` 输出 Markdown。向用户先讲建议与理由，再展示已有工作、跨领域来源、候选差异和最小对照实验。给出同等预算下的基线、指标和放弃条件。未实测的收益写作假设。参考[设计示例](references/examples.md)。

## 需要正式评审时

1. 依据关键不确定性选择 local、comparative 或 literature。研究准备好后运行 `pg advance --to design`。将所选方案写入设计包，未证实的改进标为假设。缺少独立参与者时保留草稿，说明现有结论和缺口，不编造身份或评审。
2. 用 `pg evidence excerpt` 定位原文和引句，按 [填表示例](references/examples.md) 组织五轴力度、论据、反例、依赖和可证伪条件。每条证据恰好两人标注，不同会话的标注者各自执行 `pg evidence read` 并核对全文。每条主张也须恰好两位非作者标注者，各自的读记录覆盖所有引用证据。摘录不代替阅读。
3. 在返回的设计路径完成设计包。运行 `pg review` 冻结输入，保存 `review_dir`、`review_batch`、`design_hash` 和 `input_digest`。若不满足校验，先说明证据或标注缺口，保留原始判断。

## 评审和裁决

4. 将同一份冻结输入单独交给至少两位不同会话中的非作者评审者。提供 `design.json`、`design.pack`、`research.json`、`evidence-manifest.json`、对应证据全文和 `review-instructions.md`。隔离上下文时不要传递作者讨论、别人的意见、汇总文件或整份报告。每人按说明独立提交评审 JSON，覆盖所有关键主张和十个维度。如实记录信息隔离与模型家族，不能把不同 ID 当作真实隔离的证明。
5. 先用 `pg review-report --summary` 查 `report.validation` 和未结问题。需要汇总时在 `chair.json` 绑定 `reviews_digest`，逐条核对主张范围和历史发现。保留原始意见。大报告用 `pg review-report` 重定向到评审目录外的本地文件，按需读取。
6. 仅在正式裁决时运行 `pg verdict --status approved|limited|revise|blocked`。限用或隔离不足时用 `--limitation` 给出具体适用边界。检查 `recorded`、`status`、`checks`、`limitations` 和 `stage`。未记录的请求保留当前批次。只有明确决定修订、阻止或重开时才切换批次。

## 可选交付

仅在当前批准有效、适用范围清晰且用户授权时实施。先核对暂存文件，保留无关的用户改动。`pg verify --final` 冻结整个暂存树，`--scope` 只添加说明。提交需要用户授权。没有宿主回执时在提交后运行 `pg complete` 并确认 `matched`。无 Hook 时不会自动阻止写入或提交。将设计裁决、实现测试、Git 对账和宿主实际拦截能力分别报告。
