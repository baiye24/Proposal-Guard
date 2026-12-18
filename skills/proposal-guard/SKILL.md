---
name: proposal-guard
description: 按需优化方案设计。按关键技术与数学结构筛选跨领域论文，精读原文评估迁移条件，融合后补查最相似工作，区分可复用机制与待验证创新。Use for proposal design, prior work, modeling, independent reviews and optional Git delivery. Skip routine edits.
---

# Proposal Guard

从用户的目标项目目录运行 Node.js 22+。使用本文件所在目录中的 `scripts/run.mjs` 的绝对路径，保留调用方工作目录。以下以 `pg` 表示 `node "<本 Skill 目录>/scripts/run.mjs"`。无需全局 CLI、联网安装或宿主 Hook。普通讨论和只读复核不创建提案，不自动安装插件。

## 方案设计规范

- **直奔核心目标。** 先给推荐方案、关键改动和执行顺序。每一步都要能推进用户要求的成果，不擅自扩大需求或增加交付物。
- **有正收益即可。** 按相同口径与基线比较，用户关注的核心指标只要有所改善，就认可这项收益。除非用户明确指定，不设增长目标、最低提升幅度或达标线，也不要求统计显著或每次都提升。实测时如实报告差值、波动和代价，尚未实测时只说明预期收益。
- **直接设计正式方案。** 不自行设置审批门禁、冒烟测试、试跑或零散的小实验。需要比较方案时，把关键对照和核心指标纳入正式实施计划，不拆成逐级放行的前置任务。
- **优先推进主线。** 不反复做防御性验证。只处理会阻碍交付或影响核心结论的问题，解决后立即回到主任务。零碎缺陷、无关优化和边角问题不打断进度。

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
   - 写出要找的算法、随机变量、约束和数学等价形式。将同义组写入 `innovation.screening.methods` 与 `structures`，或用 `--method` 和 `--structure` 补充。检查 `signals` 的原句和原始摘要，分辨作者实际采用、仅作背景和相反假设。保留最强基线及反例。标题相近或分数高都不能证明可迁移。
   - 用 `pg study --proposal <id> --url <论文链接>` 精确补读关键来源。材料不足时换词、查引用和后续工作，必要时提高 `--limit` 和 `--top`。开放全文不可得则记录待核实，切勿拿摘要充当全文。
3. **逐篇精读。** 取 `articles[].file` 实际阅读完整正文，长文按章节或页连续读。核对模型与公式、数据范围、基线、关键实验、消融、负结果、局限和相关附录。图表或公式提取不清时回原始 PDF。按 `note_id` 对应 `innovation.readings[].fetch_event_id` 填定位、原理、假设、实测结果、局限和可迁移部分。分开作者结论与自己的推断。未读完的注明所读范围与缺口，下载不等于精读。按[字段说明](references/workflow.md)补齐 `prior_work` 和 `gaps`。
4. **精读后评估迁移，再融合。** 按[分项标准](references/workflow.md)填写每篇的 `assessment`。将原文变量、目标、约束映射到项目，写明反例或失效边界。原文未读完保持空分。运行 `pg assess --proposal <id>`，保留不兼容论文作对照。将能组合的来源 ID 填进候选 `source_refs`，在 `transfers` 解释组合理由，在 `model` 写变量、目标、约束、参数估计和正式方案中的评价方法。
5. **融合后重新检索。** 给每个有希望的候选起不同的名字，把组合后的机制、数学等价形式和可能的反例写进 `candidates[].recheck[].query`，实际运行 `pg study --proposal <id> --candidate "<名称>"`。打开新一轮最接近的原文，读方法与基线，写回 `finding`、`evidence_refs`。检索失败就标出未查项。
   - 把已有方法升级为基线，删除重复主张。精读二次检索的近邻并记录映射，在 `revision` 写最近先例、重合点、剩余可测差异及取舍，再评 `increment`。在 `experiment` 写正式方案的核心对照和评价指标，重跑 `assess`。方法变化则只补查新差异。无命中保留不确定性。已有方案满足目标就推荐复用。
6. **推荐并列出可选方向。** 按目标、硬约束、证据和实际代价比较所有可行方向。每项填 `best_for`、`change`、`tradeoff` 和 `experiment`。用 `option` 标记首选 `recommended`、备选 `alternative`、待判定 `pending` 或排除 `excluded`。在 `recommendation` 解释首选理由。不要把论文迁移分与方案创新分相加。
   - 运行 `pg brief --proposal <id>`。回复先给建议和带编号的方向对比，再说明执行顺序、原文依据、建模假设、同等预算下的最强对照和核心指标。只有一项可行就给一项。保留待判定与排除原因供查阅。见[案例](references/examples.md)。
   - 用户可按编号或名称选择。按上次展示的表格将明确选择对应的原名写入 `innovation.selected_candidate`，保留原推荐，沿所选方向继续。未选择时不代填，也不增加确认步骤。

## 用户要求正式评审时

以下评审与裁决流程仅用于正式评审，不作为日常方案设计的前置条件。

1. 依据关键不确定性选择 local、comparative 或 literature。研究准备好后运行 `pg advance --to design`。将所选方案写入设计包，未证实的改进标为假设。缺少独立参与者时保留草稿，说明现有结论和缺口，不编造身份或评审。
2. 用 `pg evidence excerpt` 定位原文和引句，按 [填表示例](references/examples.md) 组织五轴力度、论据、反例、依赖和可证伪条件。每条证据恰好两人标注，不同会话的标注者各自执行 `pg evidence read` 并核对全文。每条主张也须恰好两位非作者标注者，各自的读记录覆盖所有引用证据。摘录不代替阅读。
3. 在返回的设计路径完成设计包。运行 `pg review` 冻结输入，保存 `review_dir`、`review_batch`、`design_hash` 和 `input_digest`。若不满足校验，先说明证据或标注缺口，保留原始判断。

## 评审和裁决

4. 将同一份冻结输入单独交给至少两位不同会话中的非作者评审者。提供 `design.json`、`design.pack`、`research.json`、`evidence-manifest.json`、对应证据全文和 `review-instructions.md`。隔离上下文时不要传递作者讨论、别人的意见、汇总文件或整份报告。每人按说明独立提交评审 JSON，覆盖所有关键主张和十个维度。如实记录信息隔离与模型家族，不能把不同 ID 当作真实隔离的证明。
5. 先用 `pg review-report --summary` 查 `report.validation` 和未结问题。需要汇总时在 `chair.json` 绑定 `reviews_digest`，逐条核对主张范围和历史发现。保留原始意见。大报告用 `pg review-report` 重定向到评审目录外的本地文件，按需读取。
6. 仅在正式裁决时运行 `pg verdict --status approved|limited|revise|blocked`。限用或隔离不足时用 `--limitation` 给出具体适用边界。检查 `recorded`、`status`、`checks`、`limitations` 和 `stage`。未记录的请求保留当前批次。只有明确决定修订、阻止或重开时才切换批次。

## 可选交付

仅在当前批准有效、适用范围清晰且用户授权时实施。先核对暂存文件，保留无关的用户改动。`pg verify --final` 冻结整个暂存树，`--scope` 只添加说明。提交需要用户授权。没有宿主回执时在提交后运行 `pg complete` 并确认 `matched`。无 Hook 时不会自动阻止写入或提交。将设计裁决、实现测试、Git 对账和宿主实际拦截能力分别报告。
