---
name: proposal-guard
description: 按需优化方案设计。跨领域筛选和精读论文，判断能否数学建模，提取可迁移的方法，融合候选后再次检索并对照已有方案。Use Proposal Guard for prior work searches, modeling, cross-domain ideation, design proposals, independent reviews and optional Git delivery. Skip routine edits.
---

# Proposal Guard

从用户的目标项目目录运行 Node.js 22+。使用本文件所在目录中的 `scripts/run.mjs` 的绝对路径，保留调用方工作目录。以下以 `pg` 表示 `node "<本 Skill 目录>/scripts/run.mjs"`。无需全局 CLI、联网安装或宿主 Hook。普通讨论和只读复核不创建提案，不自动安装插件。

## 先交付可用的设计

- 新想法或改进方案默认用 `pg start --idea "<问题与约束>"`，从返回结果保存 `state.proposal_id`、`research` 和 `design` 路径。仅要求本地分析时用 `pg start`。用户还要求实现和 Git 交付时才加 `--kind implementation`。
- 继续已有提案时先用 `pg status` 找到对应记录。宿主已绑定时沿用其 ID。除独立检索 `search` 外，后续提案命令附 `--proposal <id>`。
- 只复核已有提案时运行 `pg status --proposal <id>`。分别说明历史裁决、`design_approval.current`、过期依据和交付结果。按需读取 `review-report --summary`，不为查看结果更改状态。
- 目标是给出能采用的方案。只要思路或设计时，完成下面的方案简报即可。无需等待正式标注、审批或安装 Hook。已有方法满足目标时，直接给复用方案和适用边界。

## 设计与创新

1. **先判断能否建模。** 读 `start` 返回的 `guidance`，已有提案可用离线 `pg directions --idea "<约束与目标>"`。把对象、可控动作、目标量、预算、数据和失效条件说清楚。依据问题结构选择领域，除本领域外优先选几个有不同机制的方向。离线规则只是提示，可按问题改选。
   - 分配、配对、重叠覆盖看运筹学、图论与组合数学。检验收益是否可加、是否存在互补性。
   - 演化、流量、临界转变看动力系统、守恒律与统计物理。先对齐量纲、相互作用和边界，不能只凭名词类比。
   - 噪声、反演与有限观测看统计决策、参数辨识和最优实验设计。写清楚能实际观测什么。
2. **分方向检索并筛选。** 每个方向用机制名、同义词、约束分别组词。按[检索命令](references/workflow.md)用 `pg search --query "<本领域>" --query "<方法领域>"` 预筛或用 `pg study --proposal <id> --query ...` 直接获取全文。只发送公开关键词。用宿主搜索补充项目、产品和原文。若仅限本地或禁止联网，改用已有材料并说明检索范围。
   - 先看摘要和原始问题，核对目标、假设和数据是否兼容。排除同名异义和重复发表。保留最强基线、真正可迁移的方法以及反例。优先确认先例，避免仅挑能下载的论文。词面分数不代表论文质量。
   - 用 `pg study --proposal <id> --url <论文链接>` 精确补读关键来源。材料不足时换词、查引用和后续工作，必要时提高 `--limit` 和 `--top`。开放全文不可得则记录待核实，切勿拿摘要充当全文。
3. **逐篇精读。** 取 `articles[].file` 实际阅读完整正文，长文按章节或页连续读。核对模型与公式、数据范围、基线、关键实验、消融、负结果、局限和相关附录。图表或公式提取不清时回原始 PDF。按 `note_id` 对应 `innovation.readings[].fetch_event_id` 填定位、原理、假设、实测结果、局限和可迁移部分。分开作者结论与自己的推断。未读完的注明所读范围与缺口，下载不等于精读。按[字段说明](references/workflow.md)补齐 `prior_work` 和 `gaps`。
4. **迁移与融合。** 在 `innovation.transfers` 说明原领域机制、变量映射和不能照搬的条件。在 `innovation.model` 写可建模性、变量、目标、约束、假设、参数估计和验证。数据不足就说明缺什么，先用简化模型或反例区分候选。能直接复用就推荐复用。有空间再比较原理不同的改进，标出新增机制和代价。
5. **融合后重新检索。** 给每个有希望的候选起不同的名字，把组合后的机制、数学等价形式和可能的反例写进 `candidates[].recheck[].query`，实际运行 `pg study --proposal <id> --candidate "<名称>"`。打开新一轮最接近的原文，读方法与基线，写回 `finding`、`evidence_refs`。检索失败就标出未查项。
   - 找到相似工作时，先将它升级为基线，删除重合的创新主张。在 `revision` 写清已有部分、剩余差异、直接复用或继续改进的理由。若剩余机制变了，对新差异做针对性补查，已有工作满足目标就结束。未搜到不能证明首创。
6. **推荐并列出可选方向。** 按用户目标、硬约束、已有依据和验证成本比较候选。把满足约束、有明确改动或复用价值、能做最小验证的方向全部列出。每项填写 `best_for`、`change`、`tradeoff` 和 `experiment`。用 `option` 标记首选 `recommended`、备选 `alternative`、待判定 `pending` 或排除 `excluded`。在 `recommendation` 解释首选理由。论文的关键词分数不参与方案选择。
   - 运行 `pg brief --proposal <id>`。回复先给建议和带编号的方向对比，再说明原文依据、建模假设、同等预算下的最强对照和放弃条件。只有一项可行就给一项。保留待判定与排除原因供查阅。见[案例](references/examples.md)。
   - 用户可按编号或名称选择。按上次展示的表格将明确选择对应的原名写入 `innovation.selected_candidate`，保留原推荐，沿所选方向继续。未选择时不代填，也不增加确认步骤。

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
