// Abstract screening only. Match a method or mathematical structure in context,
// never infer that the authors used a technique from the paper title.
export type Profile = { methods?: string[]; structures?: string[]; goals?: string[]; constraints?: string[] };
type Signal = { concept: string; phrase: string; sentence: string; points: number };

const methods = [
  'policy gradient|policy gradients|reinforce algorithm|score function estimator|self critical sequence training|SCST|策略梯度|自批评序列训练',
  'Rao Blackwellization|Rao Blackwell|Rao Blackwellized|marginalization|marginalisation|marginalizing|marginalize|marginalise|边缘化|条件期望',
  'variance reduction|reduce variance|reduce the variance|control variate|control variates|方差缩减|降低方差|控制变量',
  'counterfactual baseline|counterfactual critic|counterfactual advantage|credit assignment|反事实基线|信用分配',
  'relationship proposal|relation proposal|relationship proposals|relation proposals|relation pruning|关系提议|关系筛选|关系候选',
  'message passing|graph convolution|graph convolutional|graph neural network|消息传递|图卷积|图神经网络',
  'greedy algorithm|greedy algorithms|greedy optimization|greedy selection|lazy greedy|贪心算法|贪心选择',
  'stratified sampling|stratified random sampling|分层抽样',
  'dynamic programming|Bellman recursion|动态规划',
  'Bayesian inference|Bayesian updating|Bayesian estimation|贝叶斯推断|贝叶斯估计',
  'parameter estimation|parameter identification|system identification|参数估计|参数辨识',
  'finite element|finite elements|有限元',
  'change point detection|change point analysis|change detection|变点检测',
  'discrete event simulation|离散事件仿真',
  'finite size scaling|有限尺寸标度',
  'experimental design|design of experiments|实验设计',
  'memory invalidation|cache invalidation|记忆失效|缓存失效',
];
const structures = [
  'sampling without replacement|without replacement|Plackett Luce|Gumbel top k|无放回|不放回',
  'conditional expectation|conditional independence|conditionally independent|law of total variance|条件期望|条件独立|全方差',
  'discrete distribution|discrete distributions|discrete random variable|discrete random variables|categorical distribution|离散分布|离散随机变量',
  'submodularity|submodular|diminishing returns|次模|边际递减',
  'maximum coverage|max coverage|probabilistic coverage|coverage function|set cover|最大覆盖|概率覆盖|集合覆盖|重复覆盖',
  'directed graph|directed graphs|directed edges|ordered pairs|subject object pairs|有向图|有向边|有序对',
  'Markov decision process|Markov decision processes|MDP|POMDP|马尔可夫决策',
  'value of information|information gain|expected utility|信息价值|信息增益|期望效用',
  'knapsack|cardinality constraint|cardinality constrained|背包问题|基数约束',
  'queueing model|queuing model|queueing theory|queueing network|排队论|排队模型',
  'transitive closure|graph reachability|传递闭包|可达性',
  'diffusion equation|heat equation|heat conduction|扩散方程|热传导',
  'percolation|critical threshold|phase transition|渗流|临界阈值|相变',
  'inverse problem|inverse problems|identifiability|反问题|参数反演|可辨识',
  'energy release rate|fracture toughness|stress intensity factor|能量释放率|断裂韧度|应力强度因子',
];

function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function contains(text: string, alias: string) {
  return /\p{Script=Han}/u.test(alias) ? text.includes(alias) : (' ' + text + ' ').includes(' ' + alias + ' ');
}

function groups(hints: string[], available: string[], explicit: string[] = []) {
  const group = (entry: string) => [...new Set(entry.split('|').map(normalized).filter(Boolean))];
  const inferred = available.map(group).filter(aliases => aliases.some(term => hints.some(hint => contains(hint, term))));
  return [...inferred, ...explicit.map(group).filter(row => row.length)];
}

const active = /\b(we (?:use|propose|derive|apply|develop|introduce|present|design|formulate|model|adapt|estimate|leverage)|our (?:approach|framework|method|model)|based on|using|via|by applying|we show|we prove)\b|提出|采用|引入|利用|推导|构建|证明/;
const contrast = /\b(compared (?:with|to)|unlike|instead of|without using|rather than|prior work|existing methods|previous work|we do not use)\b|不同于|不采用|未使用|已有工作|此前工作/;
const negative = /\b(not|cannot|never|fails? to|without (?!replacement\b)|no (?:fixed |budget |resource )?constraints?)\b|不满足|不考虑|不适用|无法|不能|未能|不使用|未采用/;

function abstractMatches(abstract?: string, analogy = false) {
  const sentences = (abstract ?? '').split(/(?<=[.!?。！？;；])\s*|\n+/u)
    .map(sentence => ({ sentence: sentence.trim(), lower: normalized(sentence) })).filter(row => row.lower);
  return (concepts: string[][], allTerms = false) => {
    const signals: Signal[] = [];
    for (const aliases of concepts) {
      let match: Signal | undefined;
      for (const { sentence, lower } of sentences) {
        const phrase = allTerms ? aliases.every(word => contains(lower, word)) && aliases.join(' ')
          : aliases.find(word => contains(lower, word));
        if (!phrase) continue;
        const points = contrast.test(lower) || (analogy && negative.test(lower)) ? 0 : active.test(lower) ? 25 : 12.5;
        if (!match || points > match.points) match = { concept: allTerms ? phrase : aliases[0]!, phrase, sentence, points };
      }
      if (match) signals.push(match);
    }
    return signals;
  };
}

export function makeScreen(hints: string[], profile: Profile = {}) {
  const text = hints.map(normalized);
  const technical = groups(text, methods, profile.methods);
  const mathematical = groups(text, structures, profile.structures);
  const goals = groups([], [], profile.goals);
  const constraints = groups([], [], profile.constraints);
  const profileUsed = { methods: technical, structures: mathematical, goals, constraints };
  function evaluate(abstract?: string) {
    const matches = abstractMatches(abstract);
    const method = matches(technical);
    const structure = matches(mathematical);
    // Alternative mechanisms are not a checklist. Repetition and longer abstracts earn no extra points.
    const strongest = (signals: Signal[]) => Math.max(0, ...signals.map(s => s.points));
    const score = strongest(method) + strongest(structure);
    return { method, structure, score: score || null,
      status: score ? 'abstract_signal' : abstract ? 'needs_review' : 'missing_abstract' };
  }
  // Explore beyond the baseline vocabulary, but only identify a different method
  // when an affirmative sentence names one. An absent keyword proves nothing.
  const baseline = new Set(technical.flat());
  const vocabulary = groups([], [], methods);
  const other = vocabulary.filter(aliases => !aliases.some(term => baseline.has(term)));
  function analogy(abstract: string | undefined, queryTerms: string[][]) {
    const matches = abstractMatches(abstract, true);
    const goal = goals.length ? matches(goals) : matches(queryTerms, true);
    const constraint = matches(constraints);
    const positive = (s: Signal) => s.points > 0;
    const goalSentences = new Set(goal.filter(positive).map(s => s.sentence));
    const targetTerms = new Set([...goals.flat(), ...constraints.flat(), ...goal.map(s => s.phrase)]);
    const named = (s: Signal) => s.points === 25 && !targetTerms.has(s.phrase);
    const known = matches(technical).filter(named);
    const different = matches(other).filter(named);
    const mechanism = [...different, ...known];
    const unverified_constraints = constraints.map(group => group[0]!)
      .filter(name => !constraint.some(s => s.concept === name && positive(s)));
    const status = !abstract ? 'missing_abstract' : !goalSentences.size || constraint.some(s => !positive(s))
      ? 'needs_review' : 'goal_signal';
    return { goal, constraint, mechanism, unverified_constraints, status,
      goal_source: goals.length ? 'profile' : 'query',
      comparison: !baseline.size || !mechanism.length ? 'unknown' : different.length ? 'other_method' : 'shared_method',
      same_sentence: mechanism.some(s => goalSentences.has(s.sentence)) };
  }
  return { profile: profileUsed, evaluate, analogy };
}
