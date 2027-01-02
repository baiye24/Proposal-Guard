import type { Contribution } from './claims.js';
import type { Knowledge } from './knowledge.js';
import { sha256 } from './util.js';

const labels = {
  contradiction: '矛盾辨析', boundary: '边界扩展', transfer: '跨域迁移',
  assumption: '放松假设', mechanism: '机制替换', tradeoff: '权衡重构',
};
type Route = keyof typeof labels;
type Plan = {
  components?: string[]; type: Route; mechanism: string; difference: string; failure: string;
  falsification: string; control: string; query: string;
};

const key = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const unique = (items: string[]) => [...new Set(items.filter(s => s.trim()))];
const concepts = (row: Knowledge) => unique([row.topic, ...row.tags ?? []].map(key));

function routes(anchor: Knowledge, row: Knowledge, bridge: string): Plan[] {
  const { boundary, assumption, tradeoff, mechanism } = row;
  if (key(row.domain) !== key(anchor.domain)) {
    if (!mechanism) return [];
    return [{
      type: 'transfer',
      mechanism: `围绕共同变量「${bridge}」，将${row.domain}的「${mechanism}」映射到${anchor.domain}，用目标域可观测量替代原信号。`,
      difference: `检索${anchor.domain}是否已有同一信号映射与决策规则。`,
      failure: boundary ?? '两域同名变量含义不同，或决策时无法获取对应信号。',
      falsification: '在目标域打乱对应信号后，映射规则的收益不降，或该规则没有带来收益。',
      control: '保留相同计算量，随机置换映射信号。', query: mechanism,
    }];
  }
  const plans: Plan[] = [];
  if (row.kind==='problem' && row.cause) plans.push({
    type:'mechanism', mechanism:`将「${row.cause}」作为候选中介，在输入条件相同的样本内配对，干预中介并比较结果变化。`,
    difference:'核查先例是否已识别该中介并排除共同原因。',
    failure:'无法独立干预中介，或观测过程引入选择偏差。',
    falsification:'操纵检验确认中介已变化，但目标结果没有随之改善。',
    control:'加入同成本的无关干预，并检查原有混杂因素是否平衡。',query:row.cause,
  });
  if (boundary) plans.push({
    type: 'boundary', mechanism: `以「${boundary}」划分适用区和风险区，只在风险区切换到备用规则。`,
    difference: '核查先例是否已经按该边界切换规则，以及风险区如何识别。',
    failure: '边界在决策时不可见，或备用规则在风险区同样失效。',
    falsification: '与固定规则相比，风险区未改善，或计入切换开销后整体无收益。',
    control: '比较始终使用原规则、始终使用备用规则和按边界切换。', query: boundary,
  });
  if (assumption) plans.push({
    type: 'assumption', mechanism: `将「${assumption}」从固定前提改为可检验条件，按偏离程度调整原规则的权重。`,
    difference: '检索先例是否允许同一前提变化，以及如何估计偏离程度。',
    failure: '偏离程度无法由可用输入估计，或偏离时原规则仍然最优。',
    falsification: '前提被破坏时，相对固定权重没有改善，或随机权重取得相同收益。',
    control: '在前提成立与不成立的两组中分别比较固定权重和随机权重。', query: assumption,
  });
  if (mechanism && row.kind==='insight') plans.push({
    type: 'mechanism', mechanism: `固定上下游接口，以「${mechanism}」替换「${anchor.topic}」中的对应步骤，记录逐项输出变化。`,
    difference: `核实「${mechanism}」是否已用于相同环节和输入条件。`,
    failure: boundary ?? '实际瓶颈位于其他步骤，或下游忽略了改变的输出。',
    falsification: '同预算下没有改善，或旁路替换步骤后收益仍然相同。',
    control: '旁路替换步骤，保留其他改动和资源分配。', query: mechanism,
  });
  if (tradeoff) plans.push({
    type: 'tradeoff', mechanism: `针对「${tradeoff}」，将代价项设为约束，在不同预算下分别优化收益项。`,
    difference: '核查已有方法是否在相同的约束区间覆盖候选解。',
    failure: '代价无法单独控制，或改善来自未计入的额外投入。',
    falsification: '全部可比预算下，收益均未超过原有的最优可行解。',
    control: '扫描原方法的权重或预算，逐点对比同等代价下的最佳结果。', query: tradeoff,
  });
  return plans;
}

function conflict(a: Knowledge, b: Knowledge): Plan {
  const same = key(a.conditions!) === key(b.conditions!);
  const factor = same ? a.conditions : a.conditions + '、' + b.conditions;
  return {
    type: same ? 'contradiction' : 'boundary',
    mechanism: `核对「${a.topic}」的支持与反对记录是否针对同一命题，再按「${factor}」分层，依据组内效应方向选择规则。`,
    difference: '核查既有解释是否已通过条件分层解释了方向差异。',
    failure: '两条记录的命题或指标不同，或观察差异来自样本构成。',
    falsification: '对齐指标和样本后，各层效应方向一致，或分层选择没有改善结果。',
    control: '在每层重复两种原始设置，对照不分层的统一规则。', query: 'effect modification',
  };
}

function makeCard(idea: string, anchor: Knowledge, plan: Plan, records: Knowledge[], score: number) {
  const problem = anchor.kind === 'problem'
    ? unique([anchor.statement, anchor.remaining ?? '', anchor.boundary ?? '']).join('；') : idea;
  const evidence = [...new Set([...(anchor.kind === 'problem' ? [anchor] : []), ...records])];
  const conditions = unique(evidence.filter(r => r.conditions).map(r => r.domain + ' · ' + r.conditions)).join('；');
  const identity = [idea, anchor.domain, anchor.topic, problem, plan.type, plan.mechanism, conditions];
  const sources = unique(evidence.flatMap(r => r.sources));
  return {
    id: 'idea-' + sha256(JSON.stringify(identity.map(key))).slice(0, 16),
    components:plan.components, type: plan.type, opportunity: labels[plan.type], score, problem,
    motivation: anchor.importance || anchor.cause || `围绕「${idea}」检验${anchor.domain}中「${anchor.topic}」的改进空间。`,
    insight: records.map(r => (records.length === 2 && r.stance ? (r.stance === 'supports' ? '支持' : '反对') : r.domain)
      + ' · ' + r.statement).join('；'),
    mechanism: plan.mechanism, conditions: conditions || '适用条件待核实',
    precedents: unique(records.flatMap(r => r.sources)),
    delta: '待核实。' + plan.difference, failure: plan.failure, falsification: plan.falsification,
    evidence, sources, control: plan.control,
    queries: unique([anchor.topic + ' ' + plan.query, anchor.domain + ' ' + plan.query]),
  };
}

export function ideate(idea: string, entries: Knowledge[], limit: number) {
  const eligible = entries.filter(r => r.kind === 'insight' || r.status !== 'resolved');
  const problems = eligible.filter(r => r.kind === 'problem');
  const anchors = problems.length ? problems : eligible.slice(0, 1);
  const insights = eligible.filter(r => r.kind === 'insight');
  const candidates = new Map<string, ReturnType<typeof makeCard>>();
  for (const [index, anchor] of anchors.entries()) {
    const keys = new Set(concepts(anchor));
    const relevant = insights.filter(row => concepts(row).some(tag => keys.has(tag)));
    const rows = anchor.kind === 'problem' ? [anchor, ...relevant] : relevant;
    function add(plan: Plan, ...records: Knowledge[]) {
      // The input order is retrieval relevance. The score is only a queue
      // priority, never an estimate of novelty, effect size or confidence.
      const score = Math.round(8 / (index + 1)) + Number(records.every(r => key(r.topic) === key(anchor.topic)))
        + Number(records.every(r => r.conditions)) + Number(plan.type === 'transfer') * 3
        + Number(records.length === 2) * 4;
      const card = makeCard(idea, anchor, plan, records, score);
      const prior = candidates.get(card.id);
      if (!prior) candidates.set(card.id, card);
      else {
        prior.sources = unique([...prior.sources, ...card.sources]);
        prior.precedents = unique([...prior.precedents, ...card.precedents]);
        const ids = new Set(prior.evidence.map(r => r.id));
        prior.evidence.push(...card.evidence.filter(r => !ids.has(r.id)));
      }
    }
    // Pair a documented limit with an alternative mechanism. This is a
    // design hypothesis, not a claim that the alternative solves the problem.
    for (const first of relevant.filter(r=>r.boundary && r.mechanism).slice(0,4)) {
      for (const second of relevant.filter(r=>r.mechanism).slice(0,4)) {
        if (first.id===second.id || first.mechanism===second.mechanism ||
          first.domain!==anchor.domain || second.domain!==anchor.domain ||
          first.stance==='opposes' || second.stance==='opposes') continue;
        add({type:'boundary',components:[first.id,second.id],
          mechanism:`以「${first.mechanism}」为基线，用可观测量识别「${first.boundary}」，只对该组改用「${second.mechanism}」。`,
          difference:'分开查两项机制以及按该条件路由的组合。',
          failure:second.boundary || '替代机制也受同一失效条件影响。',
          falsification:'匹配总成本后，条件路由不优于最佳单项方法或随机分配。',
          control:'分别运行两项机制、同频率随机分流以及按条件分流。',query:first.topic+' '+second.topic},first,second);
      }
    }
    for (const row of rows) {
      const bridge = concepts(row).find(tag => keys.has(tag));
      if (!bridge) continue;
      for (const plan of routes(anchor, row, bridge)) add(plan, row);
      if (row.stance !== 'supports') continue;
      for (const other of rows) {
        if (other.stance === 'opposes' && key(other.topic) === key(row.topic)
            && other.id !== row.id && row.conditions?.trim() && other.conditions?.trim()
            && key(other.domain) === key(row.domain) && key(row.domain) === key(anchor.domain)) {
          add(conflict(row, other), row, other);
        }
      }
    }
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score);
  const types = new Set<Route>();
  const problemsSeen = new Set<string>();
  const cards: typeof ranked = [];
  const priority = (c: typeof ranked[number]) =>
    c.score - Number(types.has(c.type)) * 4 - Number(problemsSeen.has(c.problem)) * 2;
  while (ranked.length && cards.length < Math.floor(limit)) {
    const best = ranked.reduce((i, c, j) => priority(c) > priority(ranked[i]!) ? j : i, 0);
    const card = ranked.splice(best, 1)[0]!;
    types.add(card.type);
    problemsSeen.add(card.problem);
    cards.push(card);
  }
  return {
    idea, cards, status: cards.length ? '候选假设，先例及差异待核实' : '没有匹配的机会，请补充问题条件或相关洞察。',
    ranking: '按问题检索顺序、主题匹配、条件记录、跨域机制和相反立场评分，优先展示不同类型和问题。分数仅供排序。',
  };
}

export function blueprint(card: ReturnType<typeof ideate>['cards'][number]) {
  const claims: Contribution[] = [{
    id: card.id, text: card.mechanism, conditions: card.conditions, queries: card.queries,
  }];
  const parts=card.evidence.filter(r=>card.components?.includes(r.id));
  if (parts.length>1) {
    const components=parts.map((r,i)=>({id:card.id+'-'+(i+1),text:r.mechanism!,conditions:r.conditions,queries:[r.topic+' '+r.mechanism]}));
    claims[0]!.depends_on=components.map(c=>c.id);
    claims.unshift(...components);
  }
  return {
    card_id: card.id, problem: card.problem, conditions: card.conditions,
    algorithm: [
      `在「${card.conditions}」下记录原流程的输入、决策和结果，限定可用信号。`,
      card.mechanism,
      '保留相同输入下的基线输出，逐项记录决策差异、目标指标及新增成本。',
    ],
    experiment: `针对「${card.problem}」，预先确定主指标和改善方向，用独立留出样本配对比较，报告分组差值、整体差值和不确定性。重点检查「${card.failure}」。`,
    controls: ['固定数据、输入、资源预算与评价口径，复现原方法。', card.control],
    falsification: card.falsification, claims, sources: card.sources, delta: card.delta,
  };
}
