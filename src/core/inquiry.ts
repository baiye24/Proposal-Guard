export type Observation = { id: string; text: string; evidence_refs?: string[] };
const relations = { support: '支持', refute: '反驳', neutral: '中性', unresolved: '待判' };
type Relation = keyof typeof relations;
export type Hypothesis = {
  id: string; explanation: string; prediction: string; change: string;
  links: { observation_id: string; relation: Relation; reason: string }[];
};

// Offline suggestions have no evidence IDs or judgments. Only the researcher's
// recorded links below can say whether an observation supports a hypothesis.
function possible(explanation: string, prediction: string, evidence: string, query: string, change: string) {
  return { explanation, prediction, evidence, query, change };
}
type Possibility = ReturnType<typeof possible>;

// Keep the reported contrast intact. Do not subtract unlike units, or infer a
// minimum useful gain from two values.
const value = String.raw`[+−-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+−-]?\d+)?`;
const measured = value + String.raw`(?:\s*(?:%|‰|个百分点|毫秒|秒|分钟|倍|°c|ms|s|gb|mb|hz|mpa|pp|x))?`;
const readings = new RegExp('(?<![a-z0-9@])' + measured, 'gi');
const contrast = new RegExp(measured + String.raw`\s*(?:→|->|⇒|=>|降至|升至|降到|增至|提高到|下降到|到|至|vs\.?|to)\s*` + measured, 'gi');
const shift = /增[加长大]|[增降升]至|上[涨升]|下降|下滑|减少|变[小大好差慢快]|提高|提升|降低|翻倍|持平|不变|无变化|无效|失效|失败|反而|仅在|只在|超过|落后|异常|漏[报检]|波动|饱和|突变|[↑↓]|\b(rose|rises?|grew|gains?|improv\w*|increas\w*|decreas\w*|drops?|dropped|falls?|fell|higher|lower|worse|better|faster|slower|unchanged|flat|same (?:number|rate|value|result)|no (?:effect|change|gain)|failed|fails?|only (?:on|in|when)|doubled|plateau\w*|varies|fluctuat\w*)\b/;
const conditions = /只有|仅在|只在|换成|切换|改为|相比|分组|子群|长尾|头部|尾部|工况|域外|分布|训练集|验证集|测试集|高温|低温|[开启关停]用|关闭|开启|移除|去掉|加入|添加|条件下|时.{0,12}(?:而|但)|\b(only|when|versus|vs|with(?:out)?|after|before|under|switch\w*|enabl\w*|disabl\w*|subgroups?|cohorts?|domain shift|long tail|rare|common|train|test|validation)\b/;
const ranking = /召回|排序|检索|候选[池集]|命中率|\b(recall|rank\w*|rerank\w*|retriev\w*|top ?k|hit rate|m?r@\d+)\b/;

export function investigate(idea: string, observation: string) {
  const normalized = observation.normalize('NFKC');
  const text = normalized.toLowerCase();
  const pairs = normalized.match(contrast) ?? [];
  const conditional = conditions.test(text);
  const numbers = text.match(readings) ?? [];
  const reported = pairs.length || shift.test(text) || numbers.length > 1 || numbers.some(n => /^[+−-]/.test(n));
  if (!reported || /^(?:计划|希望|目标|预期|假设|拟将|想要|如果|能否|aim\b|goal\b|target\b|expect\w*\b|what if\b)/.test(text)
      || /^(?:提升|提高|降低|改进|优化|improve |increase |decrease )/.test(text) && !numbers.length && !conditional) {
    return { observation, status: '待补实际观察', hypotheses: [] as Possibility[],
      distinguish: '在哪些条件下，相对什么基线，哪个可测量的结果发生了变化或保持不变？' };
  }
  const propose = (distinguish: string, ...hypotheses: [Possibility, Possibility]) => ({
    observation, status: '竞争假设，尚未核实', hypotheses,
    distinguish: (pairs.length ? '围绕「' + pairs.join('」「') + '」，' : '') + distinguish,
  });

  // Local cues take precedence over the topic. Latency and recall reported
  // separately for a single ranking system call for different evidence.
  if (/延迟|耗时|时延|排队|积压|等待|吞吐|变慢|\b(latency|throughput|slower|runtime|queue\w*|waiting time)\b/.test(text)) {
    return propose('按请求拆分排队时间和实际处理时间，找出差异集中在哪一段。',
      possible('请求到达更集中，等待时间改变。', '同负载下处理时间接近，变化主要出现在并发高峰。', '到达、开始处理时间和并发数',
        'queueing delay bursty arrivals', '按突发程度调度请求，比较相同处理能力下的尾延迟。'),
      possible('每个请求的关键步骤开销改变。', '在低并发下仍有差异，耗时集中在同一处理阶段。', '分阶段计时和单次请求的工作量',
        'critical path analysis service time profiling', '替换或复用占时最多的步骤，保持请求内容和输出要求一致。'));
  }
  if (/核查|复查|核验|抽检|检查|审计|\b(checks?|audit\w*|inspect\w*|reviews?)\b/.test(text)
      && /决策|错误|遗漏|失误|风险|漏报|\b(decisions?|errors?|miss\w*|risk)\b/.test(text + ' ' + idea.toLowerCase())) {
    return propose('按决策追踪核查覆盖、事实修正和最终动作，区分没有新增信息与有信息却未改变动作。',
      possible('额外核查覆盖了重复或与决策无关的事实。', '重复率高，新增核查很少修正影响决策的事实。', '核查对象、共享依赖、事实版本及其对应决策',
        'redundant information marginal value of inspection', '按新增决策覆盖分配核查额度，合并重复事实。'),
      possible('核查修正了事实，但决策未及时采用新信息。', '关键事实已经更正，最终动作仍依赖旧版本或早于更新。', '核查结果、更新时间、决策时刻及实际引用版本',
        'decision making delayed information updates', '在决策前优先刷新关键依赖，更新时重算受影响的动作。'));
  }
  if (/随机种子|重复运行|方差|波动|不稳定|\b(seeds?|variance|unstable|fluctuat\w*|replicates?)\b/.test(text)) {
    return propose('按相同输入对齐已有重复记录，分开计算同一输入内部和不同输入之间的波动。',
      possible('过程本身对初始状态敏感。', '固定输入后，结果仍随初始化而变化。', '同一输入的种子、初始化和输出记录',
        'variance decomposition random initialization', '控制初始状态或采用多次估计的均值，计入额外开销。'),
      possible('各批次纳入的对象难度不同。', '按同一难度分层并固定比例后，波动缩小。', '批次清单、难度分层和逐项结果',
        'stratified sampling case mix variability', '按难度分层分配样本，沿用总体权重报告结果。'));
  }
  if (/删[除去]|去掉|取消|消融|移除|关闭|加[入上]|新增|替换|\b(remov\w*|ablat\w*|replac\w*|disabl\w*|add(?:ed|ing)?)\b/.test(text)) {
    return propose('在相同输入和资源条件下，比较受改动直接影响的对象与未经过该步骤的对象。',
      possible('该步骤改变了下游实际接收的信息。', '差异集中在中间输出发生变化的对象上。', '改动前后的逐项中间输出、调用记录和最终结果',
        'component ablation mediation analysis', '保留产生有效差异的变换，旁路对结果无贡献的部分。'),
      possible('改动同时改变了其他步骤能用的资源。', '中间输出相同的对象也会变化，按总开销对齐后差异减弱。', '各步骤的工作量、资源分配及未受改动对象的结果',
        'resource matched ablation confounding', '保留原流程，只重分配受限资源，对照相同总开销下的效果。'));
  }
  const grouped = /分组|子群|长尾|头部|尾部|少数|多数|类别|宏平均|微平均|\b(rare|common|head|tail|macro|micro|subgroups?|cohorts?)\b|\bmr@\d+/.test(text);
  if (grouped || (conditional && !ranking.test(text))) {
    return propose('固定各组权重并按相同对象或起始条件配对，比较组内差异与汇总差异。',
      possible('条件改变了同一对象的响应。', '按原比例重算后，差异仍集中在特定条件内。', '同一对象在不同条件下的配对记录、分组结果',
        'effect modification subgroup interaction', '只在受影响条件下切换处理规则，保留其他条件的原策略。'),
      possible('比较组的样本构成或汇总权重不同。', '各组内部差异较小，统一权重后总体差异缩小或逆转。', '各组分母、缺失样本和指标的聚合公式',
        'Simpson paradox composition effect standardization', '对齐抽样框并按目标总体加权，保留各组单独结果。'));
  }
  if (ranking.test(text) || (/\bk\s*(?:=|从|\d)|候选数量/.test(text) && ranking.test(idea.toLowerCase()))) {
    return propose('把漏掉的目标按“从未进入候选”和“已进入但排在截断位之后”分开计数。',
      possible('候选生成限制了可命中的目标。', '即使把池内正确项排到最前，仍有目标无法命中。', '截断前的候选清单、目标标注和池内覆盖率',
        'candidate generation oracle recall coverage', '调整候选来源与去重规则，固定最终名额比较覆盖率。'),
      possible('候选已覆盖目标，但打分使正确项被截断。', '正确项常在截断位之后，池内理想排序能恢复这些命中。', '完整名次、正确项得分和截断位置',
        'ranking cutoff error reranking recall', '固定同一候选池，替换排序目标或重排规则。'));
  }
  if (/平台|饱和|阈值|突变|临界|不再|不变|持平|翻倍|\b(plateau\w*|saturat\w*|threshold|unchanged|flat|doubled)\b/.test(text)) {
    return propose('把原始连续读数、有效输入和汇总结果放在同一尺度上，查找变化在哪一步消失或出现。',
      possible('真实响应在某个输入区间受到限制。', '有效输入仍在变化，原始响应曲线已出现拐点或平台。', '不同输入水平下的未截断读数和约束占用情况',
        'saturation response curve limiting factor', '按响应区间分配投入，改动实际限制响应的环节。'),
      possible('记录或汇总过程压缩了响应范围。', '原始响应连续变化，取整、裁剪或分箱后才出现平台或跳变。', '原始记录、记录精度和汇总规则',
        'measurement ceiling effect quantization bias', '保留连续量并报告分布，同时沿用原口径作对照。'));
  }
  return propose('对齐同一对象、同一条件的原始记录，用统一口径重算，核对差异出现在哪一步。',
    possible('被研究过程本身改变了单个对象的响应。', '同一对象的原始读数也出现相应差异，统一处理后仍能观察到。', '对象标识、输入条件、关键步骤前后的原始读数',
      'paired observations within subject change', '定位读数首次分化的环节，优先改动该处的输入或控制规则。'),
    possible('测量方式或统计口径改变了报告值。', '原始读数相近，差异只在换算或汇总后出现。', '测量版本、单位、分母与原始值到报告值的换算过程',
      'measurement invariance calibration bias', '固定校准与统计口径，保留原始值以分离测量偏差。'));
}

// Source existence and a researcher's interpretation are independent. Never
// manufacture a support/refutation judgment from free text or score by count.
export function analyzeInquiry(observations: Observation[], hypotheses: Hypothesis[], sources: Set<string>) {
  const issues = new Set<string>();
  const next: string[] = [];
  function ids(rows: { id: string }[], kind: string) {
    const unique = new Set<string>();
    const duplicate = new Set<string>();
    for (const { id } of rows) {
      if (!id?.trim()) issues.add(kind + '缺少编号。');
      else if (unique.has(id)) duplicate.add(id);
      else unique.add(id);
    }
    for (const id of duplicate) {
      issues.add(kind + '编号重复，无法唯一引用 ' + id + '。');
      unique.delete(id);
    }
    return unique;
  }
  const known = ids(observations, '观察');
  const identifiable = ids(hypotheses, '假设');
  const rows = hypotheses.map(h => {
    const judgments = new Map<string, Set<Relation>>();
    for (const link of h.links ?? []) {
      const id = link.observation_id;
      if (!known.has(id)) {
        issues.add(h.id + ' 无法定位观察 ' + id + '。');
        continue;
      }
      const entries = judgments.get(id) ?? new Set<Relation>();
      if (!Object.hasOwn(relations, link.relation) || !link.reason?.trim()) {
        issues.add(h.id + ' 对 ' + id + ' 的判断或理由不完整。');
        entries.add('unresolved');
      } else entries.add(link.relation);
      judgments.set(id, entries);
    }
    const byRelation: Record<Relation, string[]> = { support: [], refute: [], neutral: [], unresolved: [] };
    for (const id of known) {
      const entries = judgments.get(id);
      if (entries && entries.size > 1) issues.add(h.id + ' 对 ' + id + ' 的判断互相矛盾，保留原始记录并待核对。');
      const relation = entries?.size === 1 ? [...entries][0]! : 'unresolved';
      byRelation[relation].push(id);
    }
    const { support, refute } = byRelation;
    if (refute.length) {
      issues.add(h.id + (support.length ? ' 获 ' + support.join('、') + ' 支持，但受到 ' : ' 受到 ') + refute.join('、') + ' 反驳。');
      next.push('核对 ' + h.id + ' 在 ' + refute.join('、') + ' 上的失效条件，保留反例或缩小解释范围。');
    }
    if (!h.explanation?.trim() || !h.prediction?.trim() || !h.change?.trim()) {
      issues.add(h.id + ' 尚缺解释、可区分的预测或对应改法。');
    }
    return { ...h, ...byRelation, unexplained: [...known].filter(id => !support.includes(id)) };
  });
  const usable = rows.filter(row => identifiable.has(row.id) && row.explanation?.trim());
  let contrastFound = false;
  const observed = observations.map(o => {
    const missing_refs = (o.evidence_refs ?? []).filter(ref => !sources.has(ref));
    if (missing_refs.length) issues.add(o.id + ' 找不到来源 ' + missing_refs.join('、') + '。');
    const supporting = usable.filter(h => h.support.includes(o.id)).map(h => h.id);
    const opposing = usable.filter(h => h.refute.includes(o.id)).map(h => h.id);
    if (supporting.length && opposing.length) {
      contrastFound = true;
      next.unshift('优先复核 ' + o.id + ' 的原始记录与适用条件，区分 ' + supporting.join('、') + '（支持）和 ' + opposing.join('、') + '（反驳）。');
    }
    return { ...o, missing_refs, unexplained: !supporting.length };
  });
  const open = observed.filter(o => o.unexplained).map(o => o.id);
  if (usable.length && open.length) next.push(open.join('、') + ' 尚无假设能解释，检查遗漏条件或寻找其他机制。');
  if (usable.length <= 1 && (observed.length || usable.length)) {
    next.push('从已有记录寻找不同机制，对照它们在同一条件下的不同预测。');
  } else if (!contrastFound && usable.length > 1) {
    const predictions = usable.filter(h => h.prediction?.trim());
    const a = predictions[0];
    const b = predictions.find(h => h.prediction.trim() !== a?.prediction.trim());
    next.unshift(a && b ? '在同一条件下查找能区分 ' + a.id + ' 和 ' + b.id + ' 预测的记录，避免仅凭支持条数取舍。'
      : '当前预测无法区分机制，找出使各假设预期不同的条件或观测量。');
  }
  return { observations: observed, hypotheses: rows, issues: [...issues], next };
}

export function inquiryBrief(idea: string, observations: Observation[], hypotheses: Hypothesis[], sources: Set<string>): string[] {
  if (!observations.length && !hypotheses.length) return [];
  const report = analyzeInquiry(observations, hypotheses, sources);
  const lines = ['', '## 观察与竞争假设', ''];
  for (const o of report.observations) {
    const refs = o.evidence_refs?.length ? '来源 ' + o.evidence_refs.join('、') : '未附来源';
    lines.push('- ' + o.id + '　' + o.text + '（' + refs + '）');
    if (!report.hypotheses.some(h => h.links?.some(link => link.observation_id === o.id))) {
      const hint = investigate(idea, o.text);
      if (hint.hypotheses.length) lines.push('  - 待检验　' + hint.hypotheses.map(h => h.explanation).join(' '));
      lines.push('  - 区分方向　' + hint.distinguish);
    }
  }
  for (const h of report.hypotheses) {
    lines.push('', '**' + h.id + '（假设）**　' + h.explanation);
    if (h.prediction) lines.push('- 预测　' + h.prediction);
    if (h.change) lines.push('- 对应改法　' + h.change);
    for (const link of h.links ?? []) {
      lines.push('- ' + link.observation_id + ' ' + (relations[link.relation] ?? '待判') + '　' + link.reason);
    }
    if (h.unexplained.length) lines.push('- 尚未解释　' + h.unexplained.join('、'));
  }
  if (report.issues.length || report.next.length) lines.push('', '**待核对与区分方向**', '',
    ...[...report.issues, ...report.next].map(item => '- ' + item));
  return lines;
}
