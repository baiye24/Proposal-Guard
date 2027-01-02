# 更新记录 / Changelog

## 0.9.0

- 增加项目级问题与洞察库、精读同步、可选 InsightPro 本地与在线导入。已有项目无需迁移。
- `directions`、`start` 增加六类机会卡片与宿主评议。蓝图可写入待查候选，保留原有检索、评审和交付规则。
- `reconstruct` 支持按年截断、留出贡献与逐卡评分。仓库提供新旧版本同输入回放脚本。

## 0.8.0

- `directions --idea` 和 `start --idea` 可重复接收 `--observation`。按问题选用[九种思路](docs/design.md)，从异常现象提出竞争假设，给出可区分它们的证据线索和备选改法。
- `search` 和 `study` 可用 `--query` 查直接先例、用 `--analogy` 找跨域方法。两路共用候选与全文预算，支持 `--goal`、`--constraint` 本地同义词组、`--citations` 一跳追引和 `--asta` 检索片段。
- 候选可用 `claims` 分开描述组件和组合。`study --candidate` 默认复用有效记录，按主张变化及依赖补查。旧候选仍可使用原流程。
- `assess` 和 `brief` 汇总观察与假设的关系、各项主张的原文对照和剩余差异。日常建议无需建档，正式评审流程不变。

Explore competing explanations for unexpected results and select relevant strategies from nine approaches. Search for direct precedents and analogies under one reading budget, with optional citation tracing and Asta snippets. Recheck changed claims and their dependents, then compare components and combinations separately. Existing proposals and formal review remain supported.

## 0.7.0

- 论文初筛使用摘要中的技术和数学结构，展示命中原句。支持本地同义组。标题、来源排名不再加分，缺证据时 `score` 为 null。
- `assess` 分开汇总精读迁移判断和候选二次检索后的差异。加入选边概率模型、条件期望、[场景图案例](docs/sgg-design.md)及可运行的梯度枚举。
- 保留独立 Skill、CLI 和可选 Hook。原始检索记录增加可用摘要，正文仍只保存在本地提案。

Screen methods and mathematical structure in abstracts, assess transfer from full texts, then check each combined design against its closest prior work.

## 0.6.1

- `brief` 在简报开头列出首选与其他可行方向，对比适用条件、改动和代价。用户可以按编号或名称选择，保留原推荐理由。
- 检索结果新增 `query_terms`，可结合命中词与名次复算初筛分数。排序权重保持不变。

Briefs compare viable options and keep the user's choice separate from the recommendation. Search results expose the query terms used in scoring.

## 0.6.0

- `directions` 从任务约束推荐数学建模、物理学、组合数学等方向，说明变量映射和失效条件。
- `search` 每式默认取 50 条，支持分页至 500 条。基于标题、摘要和检索排名筛选，跨领域轮转，合并重复版本。
- `study` 提取开放 HTML 与 PDF 正文，保留章节或页码。精读结果、模型和候选二次检索记录可随简报导出。独立 Skill 内含解析依赖。
- [ERRAND 设计实例](docs/errand-design.md)演示如何根据先例收窄主张，附可运行的两步核查模型。

The Skill now suggests models across disciplines, ranks papers by query, retrieves open full texts, and rechecks combined designs against earlier work. The ERRAND case includes an executable decision model.

## 0.5.0

- Skill 默认从已有工作出发，跨领域借鉴、比较候选、补查组合并设计最小实验。设计草稿可直接交付，独立评审与 Git 交付按需进行。
- `start --idea` 初始化对比调研，`search` 并行查询 OpenAlex，`brief` 输出带来源的 Markdown。跨领域来源和二次检索引用随正式评审冻结。
- 中英文 README、独立 Skill 示例、桌面和移动版配图同步更新。保留原有本地流程、CLI 和可选 Hook。

Start from prior work, borrow mechanisms across fields, recheck candidate designs and export a Markdown brief. The portable Skill and CLI now support `start --idea`, parallel OpenAlex `search` and `brief`.

## 0.4.0

- 独立 Skill 内含可移动的 Node.js 22+ 运行时脚本、YAML 依赖、填表示例与工作流。新增 `install-skill` 和 `uninstall-skill`，默认不配置宿主 Hook。完整版 CLI 和四个可选宿主适配器继续提供。
- 新建提案写出研究和设计模板。项目文件可直接按相对路径与内容哈希导入。`evidence excerpt` 定位引文，`review-report --summary` 精简输出。修复仅在研究空白中引用的证据收集、未使用过程的状态识别及 Hook 续行判断。
- 重大问题保留主张范围，历史处置按当时的冻结材料复核。限用裁决分别记录原因与明确范围。申请批准失败保留当前批次，显式修订或阻止才结束该轮。查询时复核历史批准并列出失效证据关联的主张和工件。
- 发布前构建 CLI 与独立资源，增加离线迁移和无 Hook 交付回归。非 Antigravity 宿主拒绝不适用的 `--no-hooks`。

The portable skill runs on Node.js 22+ without a global CLI or host hooks. This release adds local evidence and compact reports, revalidates historical dispositions and keeps unsuccessful approval requests in the current batch. Use the full CLI for managed installation and optional host integration.


- 新增 Antigravity 宿主适配：支持 `SessionStart`、`PreInvocation`、`PreToolUse`、`PostToolUse`、`Stop` 生命周期钩子协议与原生工具识别；兼容 `cwd` 为空时回退 `workspacePaths` 与无工作区会话放行。
- 新增 `install/uninstall/doctor --host antigravity`：用户级 `~/.gemini/config/plugins/proposal-guard/` 默认采用按需技能模式（`hooks.json` 默认 `"enabled": false`，不干涉普通会话），项目级 `.agents/plugins/proposal-guard/` 默认启用精确工具匹配的门禁钩子，支持 `--hooks` / `--no-hooks` 显式开关及安装指纹校验。
- 修复 `projectPaths` 在临时目录与主目录边界越界定位、只读 `doctor`/`status` 创建 `.proposal-guard/` 及跨宿主 Windows 路径大小写与原生真实路径一致性问题。

## 0.3.0

- 按提案、宿主会话和轮次隔离工作。普通会话与提交按原工作流运行，取消和归档保留历史。
- 设计裁决独立于 Git 和宿主探针。实施对账保存暂存树，并比较实际提交的 SHA、父提交和树。
- 调研深度按关键不确定性选择。材料保存来源类型、获得方式、工作实体与全文交付范围。
- 五轴区分适用性和证据角色。冻结引用材料，评审覆盖关键主张的整体论证，并保存跨批次意见和处置。
- Doctor 输出宿主、写入路径和安装指纹。改进 DSH 异步适配、Codex 迁移、配置所有权与安装结果。
- 新增 Agent Skill、可导出的提案报告以及账本状态恢复。

Legacy 0.2.0 files remain historical. Create a 0.3 proposal to use scoped research, review and delivery.

## 0.2.0

- 研究准入要求三份不同来源的比较，证据抓取、导入、全文读取和设计标注绑定到当前提案。
- 裁决绑定冻结的设计、研究、证据和有效评审。提交前核对 Git HEAD、工作树、暂存树及账本中的最终对账凭证。
- Codex 使用原生阻断输出，识别多文件补丁。DSH 接入启动、提示与续行。Doctor 通过现场写入挑战登记宿主。
- 账本以摘要记录新事件并串行追加。新提案清理旧审批关联，连续三次评审失败进入阻塞。
- 项目级 Codex 安装使用 `.codex/hooks.json`。安装保留原有配置，卸载只移除归属明确的改动。
- 历史研究材料集中在 `research/archive/`。新版命令和数据格式见[工作流与 CLI](docs/workflow.md)。

Existing 0.1.0 approvals are historical. Start a new proposal to generate version-bound reviews and a final receipt. Statistical calibration and independent identity attestation remain open.
