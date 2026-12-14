# 从想法到方案

以下示例用 `pg` 表示 Skill 的 `node "<Skill 目录>/scripts/run.mjs"`。设计题目是「一万条记忆只能复查 50 条，怎样发现过期内容？」。

```sh
pg start --idea "每次限查 50 条，减少编程助手使用过期记忆的次数"
pg search --query "agent memory invalidation" --query "incremental build systems" --query "stratified sampling"
```

先找同类方法。比如 [EA-Graph](https://arxiv.org/abs/2608.04278) 已经研究上游变动对旧结论的影响，不能笼统地把追踪依赖当作新意。再借鉴[增量构建](https://bazel.build/reference/skyframe)与[分层抽样](https://www150.statcan.gc.ca/n1/edu/power-pouvoir/ch13/prob/5214899-eng.htm)。对比两个方向：把预算全给最可能过期的记忆，或留部分名额检查依赖图遗漏的记忆。

在已有的 `research.json` 中填写 `prior_work`、`gaps` 和 `innovation`。下面只示范一条候选，数字是待验证的分配假设。实际补查后把结果写进 `finding`，将选用原文的快照事件填入 `evidence_refs`。

```json
{
  "name": "抽查依赖图之外的记忆",
  "baseline": "按风险顺序复查前 50 条",
  "change": "先查前 40 条，另从未标为受影响的记忆中按模块分层抽 10 条",
  "tradeoff": "可能漏掉风险排名第 41 到 50 的过期记忆",
  "recheck": [
    { "query": "agent memory invalidation verification budgets", "finding": "", "evidence_refs": [] }
  ],
  "experiment": "对同一批历史变更回放，对照全量核验结果。在各查 50 条的预算下，若漏掉的过期记忆没有减少，保留原方案。"
}
```

```sh
pg search --query "agent memory invalidation verification budgets" --query "regression test selection random sampling dependency"
pg brief --proposal <id>
```

## 用本地证据填写提案

从目标项目运行。下方 `pg` 是入口命令的简写。尖括号内容由实际输入替换，JSON 中的示意文本不能充当真实记录。

## 一条证据的完整路径

假设要核对某个项目接口在输入为空时的行为。创建提案后从返回值读取提案 ID，保留研究和设计路径。

```sh
pg start --kind design
pg evidence import --file src/parser.ts --source-kind source_code --material-kind code --proposal <id>
pg evidence excerpt --fetch-id <fetch_event_id> --text "if (!input) return [];" --quote "return []" --proposal <id>
```

使用实际文件中的精确原文。重复的上下文需用 `--context-start` 指定从零起算的 UTF-8 字节位置。引句在摘录中应唯一。工具给出半开区间，摘录按 UTF-8 字节计算，引句按 UTF-16 索引计算。将返回的 `source` 放入 `sources`，`evidence` 放入同名数组，`quote` 用于相应轴的引句。相同来源和相同摘录直接复用 ID。

研究模板可以这样填写。

```json
{
  "proposal_id": "<start 返回的 ID>",
  "depth": "local",
  "rationale": "先确定当前解析器的空输入行为，限定于这个版本。",
  "uncertainties": [
    {"question": "空输入时是否直接返回空列表？", "fetch_event_ids": ["<实际 fetch_event_id>"]}
  ],
  "prior_work": [],
  "gaps": []
}
```

写到 `research` 路径后运行 `pg advance --to design --proposal <id>`。使用 `design` 指向的模板，不覆盖已完成的草稿。

## 标注和主张

两位实际标注者分别阅读，使用各自的真实身份和独立会话。

```sh
pg evidence read --fetch-id <fetch_event_id> --reader-id <annotator> --session-id <session> --proposal <id>
```

每人核对全文后，从结果读取 `event.payload.read_event_id`。在证据的 `labels` 数组中各放一个对象，结构如下。

```json
{
  "annotator": "<标注者>",
  "read_event_id": "<该标注者的读取事件>",
  "force_by_axis": {"relation": 1, "modality": null, "scope": null, "temporality": null, "numeric": null}
}
```

数值仅演示结构，应按实际证据判断。主张的 `annotations` 使用相同结构，但将单数 `read_event_id` 改为数组 `read_event_ids`，覆盖该标注者对本主张全部证据的读取事件，避免重复。主张的 `author_force` 由作者独立判断。对于有证据的 relation 轴，填写以下对应关系。

| 字段 | 示例 |
| --- | --- |
| `evidence_by_axis.relation` | 只包含当前摘录 ID 的数组 |
| `axis_quotes.relation` | 工具返回的完整 `quote` 对象 |
| `warrant_by_axis.relation` | 空输入命中短路分支，结论仅涵盖当前函数返回值 |
| `falsifier` | 指明测试数据、基线、指标、失败条件、观察、时限和失败后的决定 |

没有支持材料的轴不可填数值。给出反例时填入 `counter_evidence` 并说明适用条件。不要将单个函数的结果推广到整套系统。

## 送审和继续

```sh
pg review --proposal <id>
pg review-report --summary --proposal <id>
pg status --proposal <id>
pg review-report --summary --proposal <id> --review-batch <batch> --design-hash <hash>
```

评审者依据该批次生成的说明填写各自的 JSON。在真实评审者不足时停在待评审阶段，保留批次和冻结目录。汇总处置同一条发现时只写一次。若主张改名或删除，使用可复核的设计位置、反例或边界说明变化，不能借用别的主张的证据。正式批准后如原始输入发生变化，先检查当前有效性，再决定是否用 `reset --confirm --reason <理由>` 重开。
