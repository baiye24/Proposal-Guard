# 更新记录 / Changelog

## Unreleased

- 新增 Antigravity 宿主适配：支持 `SessionStart`、`PreInvocation`、`PreToolUse`、`PostToolUse`、`Stop` 生命周期钩子协议与原生工具识别。
- 新增 `install/uninstall/doctor --host antigravity`：支持用户级 `~/.gemini/config/plugins/proposal-guard/` 与项目级 `.agents/plugins/proposal-guard/` 原生插件（含 `hooks.json` 与 `proposal-guard` 技能）及安装指纹校验。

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
