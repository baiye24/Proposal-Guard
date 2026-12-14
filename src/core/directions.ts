interface Direction {
  domain: string;
  reason: string;
  model: string;
  mapping: string;
  limits: string;
  queries: string[];
}

// Offline hypotheses for a later search. Require structural cues before suggesting a transfer.
export function suggestDirections(idea: string) {
  idea = idea.trim();
  if (!idea) throw new Error('请提供非空的选题描述');
  const text = idea.normalize('NFKC').toLowerCase().replace(/[-_\s]+/g, ' ');
  const budget = /预算|限额|上限|至多|最多|只能|资源有限|\b(budget(s|ed)?|capacity|at most|up to|limited to|only (\w+ )?\d+|top \d+)\b/.test(text);
  const selection = /选择|挑选|抽取|筛选|选取|组合|分配|\b(select\w*|choos\w*|pick\w*|subset\w*|allocat\w*)\b/.test(text);
  const audit = /核查|核验|抽查|抽检|检查|审计|复核|复查|抽样|记忆维护|\b(audit\w*|checks?|rechecks?|checking|inspect\w*|review\w*|sampl\w*|verify|verification|memory maintenance)\b/.test(text);
  const missed = /遗漏|漏检|漏报|漏掉|\b(miss(es|ing|ed)?|omissions?)\b/.test(text);
  const dependency = /依赖|先决|前置|上下游|\b(dependenc(y|ies)|depends? on|prerequisites?|precedence)\b/.test(text);
  const overlap = /重叠|交叠|重复覆盖|交集|\b(overlap\w*|intersection\w*)\b/.test(text);
  const coverage = /集合覆盖|最大覆盖|\b(set cover|maximum coverage|hitting set)\b/.test(text) ||
    (/覆盖|\bcover(s|ing|age)?\b/.test(text) && (overlap || selection || budget));
  const fracture = /破裂|裂纹|断裂|裂缝|微裂隙|\b(fractur\w*|cracks?|cracking|rock failure)\b/.test(text);
  const transition = /临界|相变|突变|贯通|渗流|\b(criticality|critical point|phase transitions?|percolation)\b/.test(text);
  const connected = /连通|连接关系|集群|\b(connectivity|clusters?)\b/.test(text);
  const network = connected || /网络|\bnetworks?\b/.test(text);
  const precursor = /前兆|预警|变点|突变检测|\b(precursors?|early warning|change ?points?)\b/.test(text);
  const directions: Direction[] = [];

  if (/无放回|不放回|without replacement|plackett luce|gumbel top/.test(text)) directions.push({
    domain: '组合概率与排序学习',
    reason: '每次选取都会改变后续动作的可行集合。',
    model: '按剩余总权重归一化，累加每步对数概率。若同组互斥，先按组总质量抽样。',
    mapping: '把候选项、互斥组与有序名额分别对应到动作、屏蔽规则和排序长度。区分训练抽样与部署排序。',
    limits: '若已选标签会改变后续组权重，不能固定组质量后独立处理标签。',
    queries: ['Plackett Luce ranking policy gradient', 'Gumbel top k sampling without replacement'],
  });
  if (/策略梯度|离散采样|方差缩减|降低方差|scst|policy gradient|discrete sampling|variance reduction/.test(text)) directions.push({
    domain: '统计估计与条件期望',
    reason: '离散动作使得同一输入下的梯度随抽样而波动。',
    model: '将动作分解为可采样部分与可精确求和部分，按全方差公式比较条件化前后的梯度。',
    mapping: '固定可观察状态，检查能否对剩余随机变量求期望并保留期望本身的导数。',
    limits: '条件分布与损失必须一致。方差减少不保证部署性能改善。',
    queries: ['Rao Blackwellized stochastic gradients discrete distributions', 'conditional expectation policy gradient variance reduction'],
  });

  if (/扩散|传热|热传导|输运|质量守恒|浓度场|\b(diffusion process|heat (transfer|flow|conduction)|mass transport|transport equation)\b/.test(text)
      && !/扩散模型|diffusion model/.test(text)) directions.push({
    domain: '物理学与连续介质建模',
    reason: '可测量的场量随时间和空间演化，先区分边界通量、内部源项和耗散。',
    model: '守恒方程 ∂u/∂t + ∇·J = s，若满足线性扩散假设，可设 J = −D∇u。',
    mapping: '说明 u 的量纲、边界和初始条件。用不同时空位置的观测估计扩散系数 D，检查特征时间是否随长度平方增长。',
    limits: '显著对流、非均匀材料或非局部传播时，单一常数 D 可能失效。',
    queries: ['diffusion equation inverse parameter estimation', 'conservation law transport model boundary flux'],
  });
  if (/反演|拟合参数|参数估计|参数识别|可辨识|\b(inverse problem|parameter (estimation|identification)|identifiability)\b/.test(text)) directions.push({
    domain: '数学建模与反问题',
    reason: '同一组观测可能由不同参数组合产生。',
    model: '写出观测方程 y = f(θ) + ε，比较不同参数对输出的灵敏度，再选择拟合损失和正则项。',
    mapping: '区分可控输入、待估参数与测量噪声，先用合成数据做参数恢复，再用独立工况预测。',
    limits: '若不同参数产生不可区分的预测，只报告可辨识组合或区间，并说明缺少哪类观测。',
    queries: ['structural practical identifiability parameter estimation', 'inverse problem experimental design sensitivity analysis'],
  });
  if (fracture) directions.push({
    domain: '断裂力学',
    reason: '裂纹扩展可能受局部受力与材料抗裂能力共同约束。',
    model: '比较能量释放率 G 与断裂阻力 R，检验 G 达到 R 时是否出现扩展。',
    mapping: '用载荷、位移和裂纹长度估计 G，用独立试样估计 R，对照实测起裂时刻与固定应变阈值的预测。',
    limits: '需明确试样几何与加载方式。分散损伤或多裂纹相互作用时，单裂纹模型可能失效。',
    queries: ['fracture mechanics energy release rate crack growth', 'fracture resistance curve crack initiation'],
  });
  if ((transition && (network || fracture)) || (connected && /阈值|\bthresholds?\b/.test(text))) directions.push({
    domain: '统计物理',
    reason: '局部连接的增加可能在某个阈值附近形成贯通路径。',
    model: '渗流模型与有限尺寸标度，比较不同尺度下贯通概率随占据率 p 的变化。',
    mapping: fracture
      ? '把裂纹占据的网格记为活跃单元，按实际接触关系判定连通，比较不同试样尺寸下贯通与破裂的先后。'
      : '将可用连接映射为占据边，跟踪最大连通分量和贯通概率，同随机重连的网络比较。',
    limits: '空间相关性会改变阈值。单一尺度上的陡变不足以确认相变。',
    queries: ['percolation threshold finite size scaling', fracture ? 'correlated percolation fracture networks' : 'network percolation critical connectivity'],
  });
  if (precursor) directions.push({
    domain: '统计信号处理',
    reason: '预警需要区分事前变化与背景波动。',
    model: '序贯变点检测，用累积和统计量追踪相对基线的持续偏移。',
    mapping: '选定事件前可连续观测的量，用历史区间定阈值，按时间留出测试段，与单点报警比较提前量、漏报率和误报率。',
    limits: '须有带时间戳的观测与独立事件标签。跨事件混用未来数据会夸大提前量。',
    queries: ['sequential change point detection CUSUM', 'early warning detection delay false alarm rate'],
  });
  if (audit && (dependency || budget) && /共享|相关性|联合|互补|\b(shared|correlated|complementary|joint)\b/.test(text)) directions.push({
    domain: '统计决策与信息价值',
    reason: '一次观测会影响多个决定，下一次检查的收益随上次结果而变。',
    model: '按实际决策计算风险 R(h)，用 R(h) − E[R(h, Y)] 估计观测 Y 的条件价值。',
    mapping: '把证据、动作和受影响的决策分开，在相同预算下比较立即检查、等待新信息和两步条件检查。',
    limits: '共享证据可能重复计分，互补证据又可能使单独检查无效。需估计联合分布和误判代价。',
    queries: ['adaptive value of information dependent tests', 'correlated sources scheduling inference'],
  });
  if (!coverage && dependency && (selection || budget || audit || missed || network || /依赖[图链]|间接依赖|\b(graph|transitive|chain)\b/.test(text))) directions.push({
    domain: '图论',
    reason: '选中一个对象后，可能还要追溯直接和间接依赖。',
    model: '有向图的可达性与传递闭包，先收缩相互依赖的强连通分量。',
    mapping: '从对象向其前置项连边，追踪未纳入的可达节点，在相同成本下与逐项独立选择比较遗漏率。',
    limits: '图中缺失的边无法由闭包恢复。需独立核对依赖清单，并区分强制与可选关系。',
    queries: ['dependency graph transitive closure', 'strongly connected components dependency analysis'],
  });
  if (coverage) directions.push({
    domain: '组合数学',
    reason: '候选项覆盖的目标可能有交集，直接相加会重复计数。',
    model: '最大覆盖模型，以所选集合的并集大小为目标，每轮按新增覆盖量选择。',
    mapping: '把每个候选项写成目标集合，在相同名额下比较边际增益贪心、按集合大小排序和小规模穷举的覆盖量。',
    limits: '若目标是覆盖全部对象且成本最低，应改用集合覆盖。互补收益可能破坏边际收益递减。',
    queries: ['maximum coverage submodular maximization', 'weighted set cover greedy approximation'],
  });
  if (budget && (selection || audit || dependency || coverage)) directions.push({
    domain: '数学建模与运筹学',
    reason: '有限额度要求同时考虑单项收益与整体可行性。',
    model: '用二元变量 x_i 表示是否选取，在 Σ c_i x_i ≤ B 下最大化总收益。',
    mapping: '把额度记为 B，按条计数时每项成本 c_i = 1。' +
      (dependency ? '若 i 必须依赖 j，加入 x_i ≤ x_j。' : '') +
      (coverage ? '为每个覆盖目标设一个计分变量，只在至少一项覆盖它时计分。' : '用独立样本估计单项收益，与按收益排序的结果对照。'),
    limits: '先确认成本和收益能否相加，检查预算变化时方案是否稳定。等成本、收益独立且无其他约束时可直接排序。',
    queries: ['binary integer programming resource allocation', dependency ? 'precedence constrained knapsack problem'
      : coverage ? 'budgeted maximum coverage integer programming' : 'knapsack problem dynamic programming'],
  });
  if (audit && (budget || missed)) directions.push({
    domain: '抽样统计',
    reason: '优先核查高风险对象时，样本命中率难以反映总体遗漏比例。',
    model: '分层随机抽样，按各层总体占比加权估计遗漏比例。',
    mapping: '按风险或来源分层，给每层保留随机核查名额，与同预算简单随机抽样比较估计误差和区间宽度。',
    limits: '需要抽样框、已知入样概率和独立核验结果。若目标仅是发现更多问题，应另比较命中数。',
    queries: ['stratified sampling optimal allocation', 'probability sampling audit estimation'],
  });
  if (/排队|队列|拥塞|积压|等待时间|\b(queu\w*|backlog\w*|waiting times?|congestion)\b/.test(text)) directions.push({
    domain: '排队论',
    reason: '等待与积压可能来自到达速率和处理能力的波动。',
    model: '用离散事件模拟比较不同服务台数量和调度规则下的等待时间分布。',
    mapping: '记录到达、开始和结束时间，按原始到达顺序回放，在相同服务能力下对比先来先服务的尾部等待时间。',
    limits: '需要测量服务时长和到达突发性。长期到达率超过处理能力时，单改队列顺序无法消除积压。',
    queries: ['queueing theory waiting time distribution', 'discrete event simulation queue scheduling'],
  });
  const questions = directions.length ? [] : [
    '可以选择、改变或连续观测哪些对象？它们之间有什么关系？',
    '希望改进哪个可测指标，当前基线是多少？',
    '有哪些硬约束，可用什么数据验证变化？',
  ];
  return { idea, directions: directions.slice(0, 3), questions };
}
