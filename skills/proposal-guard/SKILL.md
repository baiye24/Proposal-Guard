---
name: proposal-guard
description: 按需创建、继续或复核循证设计提案，组织证据标注与独立评审，生成裁决并核对可选 Git 交付。Use when the user requests Proposal Guard, an evidence-backed design proposal with structured review, or work on a registered proposal. Skip routine edits and ordinary questions.
---

# Proposal Guard

从用户的目标项目目录运行 Node.js 22+。使用本文件所在目录中的 `scripts/run.mjs` 的绝对路径，保留调用方工作目录。以下以 `pg` 表示 `node "<本 Skill 目录>/scripts/run.mjs"`。无需全局 CLI、联网安装或宿主 Hook。普通讨论和只读复核不创建提案，不自动安装插件。

## 选择任务

- 先用 `pg status` 查已有记录。若宿主已绑定，沿用其提案 ID。多项匹配且无法确定时让用户选择。后续每条命令均附 `--proposal <id>`，包括结案后查询。
- 只复核已有提案时运行 `pg status --proposal <id>`。分别说明历史裁决、`design_approval.current`、过期依据和交付结果。按需读取 `review-report --summary`，不为查看结果更改状态。
- 新建时默认 `pg start --kind design`。仅当用户要求实现和 Git 交付时用 `implementation`。保存返回的 `state.proposal_id`、`research` 和 `design`。按已有状态继续，保留已有材料。
- 只要草稿或暂时没有独立参与者时，交付已完成内容、未解决问题、实际文件位置和继续所需条件。不要编造评审者、会话、阅读行为、证据地址或裁决。

## 研究和设计

1. 依据关键不确定性选择 local、comparative 或 literature。按 [工作流](references/workflow.md) 填写研究模板。导入本地文件用 `pg evidence import --file <路径>`，可附真实来源 URL。保存返回的 source 和 fetch_event_id。研究准备好后运行 `pg advance --to design`。
2. 用 `pg evidence excerpt` 定位原文和引句，按 [填表示例](references/examples.md) 组织五轴力度、论据、反例、依赖和可证伪条件。每条证据恰好两人标注，不同会话的标注者各自执行 `pg evidence read` 并核对全文。每条主张也须恰好两位非作者标注者，各自的读记录覆盖所有引用证据。摘录不代替阅读。
3. 在返回的设计路径完成设计包。运行 `pg review` 冻结输入，保存 `review_dir`、`review_batch`、`design_hash` 和 `input_digest`。若不满足校验，先说明证据或标注缺口，保留原始判断。

## 评审和裁决

4. 将同一份冻结输入单独交给至少两位不同会话中的非作者评审者。提供 `design.json`、`design.pack`、`research.json`、`evidence-manifest.json`、对应证据全文和 `review-instructions.md`。隔离上下文时不要传递作者讨论、别人的意见、汇总文件或整份报告。每人按说明独立提交评审 JSON，覆盖所有关键主张和十个维度。如实记录信息隔离与模型家族，不能把不同 ID 当作真实隔离的证明。
5. 先用 `pg review-report --summary` 查 `report.validation` 和未结问题。需要汇总时在 `chair.json` 绑定 `reviews_digest`，逐条核对主张范围和历史发现。保留原始意见。大报告用 `pg review-report` 重定向到评审目录外的本地文件，按需读取。
6. 仅在正式裁决时运行 `pg verdict --status approved|limited|revise|blocked`。限用或隔离不足时用 `--limitation` 给出具体适用边界。检查 `recorded`、`status`、`checks`、`limitations` 和 `stage`。未记录的请求保留当前批次。只有明确决定修订、阻止或重开时才切换批次。

## 可选交付

仅在当前批准有效、适用范围清晰且用户授权时实施。先核对暂存文件，保留无关的用户改动。`pg verify --final` 冻结整个暂存树，`--scope` 只添加说明。提交需要用户授权。没有宿主回执时在提交后运行 `pg complete` 并确认 `matched`。无 Hook 时不会自动阻止写入或提交。将设计裁决、实现测试、Git 对账和宿主实际拦截能力分别报告。
