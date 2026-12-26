# 从想法到方案

以下示例用 `pg` 表示 Skill 的 `node "<Skill 目录>/scripts/run.mjs"`。将下文 `<id>` 换成 `start` 返回的提案 ID。

## 从异常现象找到可以区分的解释

假设已有记录显示，固定名额下扩大候选池，召回率持平。仅梳理思路可用下方命令，不会创建提案。

~~~sh
pg directions --idea "有限预算下改进检索召回" --observation "候选数从 10 到 50，召回率持平"
~~~

从 `strategies` 选择适用思路。例如用上界分析判断理想排序还能挽回多少遗漏。查看 `investigations` 中的解释、预测和可用记录。需要留档时可在 `start --idea` 后使用相同参数。新观察在原提案中追加，不重复建档。下面的假设仅演示写法，未核对原始记录的关系标为待判。

~~~json
{
  "observations": [
    {"id":"O1","text":"候选数从 10 到 50，召回率持平","evidence_refs":[]}
  ],
  "hypotheses": [
    {"id":"H1","explanation":"候选来源没有覆盖目标","prediction":"新增候选中缺少此前漏掉的正确项","change":"引入不同的候选来源",
     "links":[{"observation_id":"O1","relation":"unresolved","reason":"需要查看截断前列表"}]},
    {"id":"H2","explanation":"排序没有把新增正确项排到前面","prediction":"正确项已出现但仍在展示名额以外","change":"保持候选池，替换重排规则",
     "links":[{"observation_id":"O1","relation":"unresolved","reason":"需要对照正确项在完整列表中的名次"}]}
  ]
}
~~~

把相应数组写入 `innovation`。若本地已有核对材料，用 `evidence import` 返回的 `source.fetch_event_id` 补充 `evidence_refs`。针对第二个解释设计的候选可写 `"hypothesis_ids": ["H2"]`。相同汇总召回率可能来自不同原因，按实际记录更新判断，不直接把观察转成支持票。

## 场景图生成与无放回选边

~~~sh
pg start --idea "按有向边无放回排序，如何降低谓词策略梯度方差并避免重复覆盖？"
pg study --proposal <id> --query "scene graph generation policy gradient" --analogy "discrete gradient variance reduction" --goal "variance reduction|reduce variance|reduce the variance" --constraint "discrete|categorical" --method "policy gradient|SCST" --structure "without replacement|Plackett Luce" --citations --top 15 --papers 4
~~~

先检查 `record` 中标出的摘要原句与完整摘要。跨领域来源可以直接用 `--url` 补读。例如 [Liu 等 §2–3](https://proceedings.mlr.press/v97/liu19c/liu19c.pdf#page=2) 的条件期望思路能用于固定选边后的谓词分布。连续流形上的去噪分数即使也用条件期望，仍缺少这里需要的离散变量映射。

在 `readings[]` 记录原文位置、方法、假设、结果、限制和迁移方式，再填下例所示的 `assessment`。评分依据见[工作流](workflow.md)。

~~~json
{
  "variables": "边序列对应保留抽样的变量，谓词对应可求和的条件变量，真值命中并集对应图奖励。",
  "boundary": "若选择谓词会改变下一条边的分布，不能直接按独立概率相乘。",
  "ratings": { "structure": 5, "technique": 5, "mapping": 5, "feasibility": 4, "evidence": 4 }
}
~~~

运行 `pg assess --proposal <id>`。将可用笔记的 `fetch_event_id` 记入候选 `source_refs`，填写名称、适用条件、改动、代价和对照实验。在名为“条件化谓词奖励”的候选中，填入下列 `claims`。同一论文可以对不同主张有不同覆盖程度。

~~~json
[
  {"id":"A","text":"用边缘化构造场景图训练中的反事实基线","queries":["scene graph generation counterfactual marginalization"]},
  {"id":"B","text":"保留采样概率项和奖励函数的直接梯度","queries":["sampling without replacement discrete gradient estimator"]},
  {"id":"C","text":"固定有向边序列后对谓词条件求和，按真值去重计算图级奖励","conditions":"各边标签条件独立，已选谓词不改变后续选边","depends_on":["A","B"],"queries":["scene graph generation conditional expectation predicate reward"]}
]
~~~

~~~sh
pg study --proposal <id> --candidate "条件化谓词奖励"
~~~

[Kool 等式 19](https://arxiv.org/pdf/2002.06043#page=6) 已有概率项和直接梯度项。对比时要区分整张图这个动作和动作内的多条边。若上述第二式实际命中并取得该文，完成笔记后，保留该次 `recheck` 中的 `query` 和 `run_id`，填入以下两个字段。用实际的 `note_id` 替换占位符。若借助指定链接单独补读且未对应命中，加 `"supplement": true`，仍保留本轮检索缺口。

~~~json
{
  "finding":"估计量已有两项梯度，需另核对图奖励的构造。",
  "comparisons":[
    {"claim_id":"B","ref":"<note_id>","locator":"第 6 页，式 19","coverage":"full","reason":"式中同时保留得分函数项和函数自身的导数。"}
  ]
}
~~~

根据原文分别判读 A、C。若对照后仍有差异，在 C 的 `delta` 中写明可检验改动。填写 `revision` 和 `increment` 后再次运行 `assess` 与 `brief`。修改 A 的适用条件时，同一 `study --candidate` 命令补查 A 与 C，复用 B 的有效记录。无命中时不能认定首创，降方差推导也不能证明真实召回提高。

## 从 ERRAND 出发改设计

```sh
pg start --idea "预算有限时，多个任务共享依赖、核查覆盖重叠，怎样减少错误决策？"
pg study --proposal <id> --query "agent memory invalidation" --query "budgeted maximum coverage" --query "dependency graph decisions" --url https://arxiv.org/abs/2609.29545 --limit 50 --top 12 --papers 3
```

按 `articles[].file` 逐篇读全文。比如 [ERRAND §3、附录 E](https://arxiv.org/html/2609.29545v1) 已考虑检查成本、等待、顺路观测、同站核查和相关翻转。把它列为基线。将每步原文位置、假设、结果与局限写回 `innovation.readings`，别覆盖已有的 `fetch_event_id`。

可借鉴预算最大覆盖，但先检查目标能否拆开。若必须同时满足两个条件才能行动，单独确认一个条件可能无法改变决策。把检查过的事实、受影响的任务和实际决策分别建模，按决策计损，每次观察后更新剩余预算和预期损失。缺少记录时先用简化模型分析，注明哪些参数未测。

将下面的示例放入 `innovation.candidates`，用真实的材料引用补充 `prior_work`、`gaps` 与 `transfers`。

```json
{
  "name": "共享事实的条件核查",
  "option": "pending",
  "best_for": "多个条件共同决定一个动作，能估计条件概率",
  "baseline": "ERRAND 及仅合并重复证据的简化方案",
  "change": "估计任务决策损失，比较先等、单次检查和根据第一次结果决定是否再查一次",
  "tradeoff": "需要联合概率与额外调度时间",
  "recheck": [
    { "query": "adaptive submodular value of information", "finding": "", "evidence_refs": [] },
    { "query": "correlated sources scheduling inference", "finding": "", "evidence_refs": [] },
    { "query": "agent memory verification budgets", "finding": "", "evidence_refs": [] }
  ],
  "revision": { "closest": "", "overlap": "", "delta": "", "decision": "" },
  "experiment": "固定任务流和预算，与原方案比较决策错误率。错误率只要下降就记为正收益，同时报告实际花费。"
}
```

```sh
pg study --proposal <id> --candidate "共享事实的条件核查" --top 12 --papers 3
pg brief --proposal <id>
```

先填写检索发现和 `revision`，再以 `brief` 输出最终简报。例如[信息价值代理目标](https://ojs.aaai.org/index.php/AAAI/article/download/9694/9553)已有非短视选择的思路，[相关信息源调度](https://arxiv.org/abs/2509.01926)已有不可分的目标。应缩小到“任务共享依据且会获得免费观测时，什么条件下两步核查值得额外开销”。这仍然是待验证的问题。

假设能估计条件概率，且实际任务有互补条件。在 `recommendation` 写明为何优先测试条件核查，将它的 `option` 改为 `recommended`。如果简化的去重方案也能满足约束，单独记录为 `alternative`。完成补查后可得到这样的对比。

| 编号 | 方向 | 适用条件 | 主要改动 | 代价或限制 |
| --- | --- | --- | --- | --- |
| 1 | **推荐** 共享事实的条件核查 | 多个条件共同决定一个动作，能估计条件概率 | 根据首次结果选择是否继续核查 | 需要估计联合概率和调度时间 |
| 2 | 按决策合并重复证据 | 同一决定常被多个条目重复计入 | 每次实际决策只计一次损失 | 需维护依赖，不能处理全部互补关系 |

用户回复“选 2”时，把 `innovation.selected_candidate` 写为“按决策合并重复证据”。保留原推荐，直接给出去重方案的实施步骤，在正式任务流中比较决策错误和实际花费。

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
