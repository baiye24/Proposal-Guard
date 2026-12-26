import assert from 'node:assert/strict';
import test from 'node:test';
import { suggestDirections } from '../core/directions.js';

test('只在有可测物理量时建议扩散建模，并能关联参数反演', () => {
  const result = suggestDirections('由传热实验的温度场反演热扩散系数');
  assert.match(result.directions[0]!.model, /∇/);
  assert.match(result.directions[1]!.model, /θ/);
  assert.deepEqual(suggestDirections('提升扩散模型的生成效果').directions, []);
  const risk = suggestDirections('预算内复查多个任务的共享证据和重叠覆盖');
  assert.match(risk.directions[0]!.model, /风险/);
  assert.ok(risk.directions.some(d => d.domain === '组合数学'));
});

test('有限核查额度下分别考虑依赖、可行选择和抽样误差', () => {
  for (const idea of [
    '每次预算只能核查50条记忆，依赖可能遗漏',
    'We can only check 50 memories per run and may miss dependencies.',
  ]) {
    const { directions } = suggestDirections(idea);
    assert.match(directions.find(d => d.domain === '图论')!.model, /闭包/);
    assert.match(directions.find(d => d.domain.includes('数学建模'))!.mapping, /x_i ≤ x_j/);
    assert.match(directions.find(d => d.domain === '抽样统计')!.limits, /入样概率/);
  }
});

test('破裂预警区分起裂、网络贯通和时间信号，附可检索的方法名与适用条件', () => {
  for (const idea of [
    '岩石破裂前兆、阈值、应变、裂纹网络与相变',
    'Early-warning precursors of rock failure, strain thresholds and phase transitions in crack networks',
  ]) {
    const { directions } = suggestDirections(idea);
    assert.deepEqual(directions.map(d => d.domain), ['断裂力学', '统计物理', '统计信号处理']);
    assert.match(directions[1]!.mapping, /裂纹/);
    assert.match(directions[1]!.limits, /尺度/);
    for (const { reason, model, mapping, limits, queries } of directions) {
      assert.ok([reason, model, mapping, limits].every(value => value.trim()));
      assert.equal(new Set(queries).size, 2);
      for (const query of queries) assert.match(query, /^[a-zA-Z0-9 -]+$/);
    }
  }
});

test('重叠覆盖按并集计数，有预算时才加入预算约束', () => {
  for (const idea of ['重叠覆盖的组合选择', 'Selecting overlapping sets for maximum coverage']) {
    const { directions } = suggestDirections(idea);
    assert.equal(directions[0]!.domain, '组合数学');
    assert.match(directions[0]!.model, /并集/);
    const capped = suggestDirections('Budget constrained ' + idea).directions;
    assert.match(capped.find(d => d.domain.includes('运筹'))!.mapping, /只在至少一项覆盖/);
  }
});

test('不根据孤立的主题词强套模型，信息不足时先问目标和约束', () => {
  assert.throws(() => suggestDirections('  '), /非空/);
  for (const idea of ['提升体验', '降低对外部工具的依赖', '调整网络请求阈值', 'improve memory and network performance', 'recover lost documents']) {
    const result = suggestDirections('  ' + idea + ' ');
    assert.equal(result.idea, idea);
    assert.deepEqual(result.directions, []);
    assert.match(result.questions.join(''), /指标.*约束/);
  }
  assert.deepEqual(suggestDirections('降低高峰期排队等待时间').directions.map(d => d.domain), ['排队论']);
});

test('非覆盖类预算问题使用独立的检索词，网络连通问题不强加材料假设', () => {
  const { directions } = suggestDirections('Allocate a limited budget to a subset of projects');
  assert.deepEqual(directions.map(d => d.domain), ['数学建模与运筹学']);
  assert.match(directions[0]!.queries.join(' '), /knapsack/);
  const network = suggestDirections('Network connectivity threshold').directions;
  assert.deepEqual(network.map(d => d.domain), ['统计物理']);
  assert.doesNotMatch(network[0]!.mapping, /裂纹/);
});

test('根据问题选用九种思路，缺少问题结构或观察时不填固定清单', () => {
  const cases = [
    ['检查独立同分布假设', '放松假设'],
    ['如何权衡准确率和延迟', '问题重构'],
    ['Replace the ranking mechanism', '机制替换'],
    ['解释已有规则的反例', '反例驱动'],
    ['Remove redundant components', '删减简化'],
    ['推导输入与输出的关系', '理论解释'],
    ['估计固定预算下召回率的上界', '上界分析'],
    ['排队等待时间', '跨域迁移'],
    ['融合互补的规则', '组合创新'],
  ] as const;
  for (const [idea, name] of cases) {
    const { strategies, investigations } = suggestDirections(idea);
    assert.ok(strategies.some(s => s.name === name && s.reason && s.action), name);
    assert.ok(strategies.length < cases.length);
    assert.deepEqual(investigations, []);
  }
  assert.deepEqual(suggestDirections('提升体验').strategies, []);
});

test('同一课题的多条观察分别推导可区分的预测、证据、检索词与改法', () => {
  const observations = ['K 从 10 到 50，召回率仅从 70% 到 71%', 'Latency went from 6.2ms to 10ms after reranking',
    '只在低温工况下失效', 'Accuracy across seeds fluctuates by ±3%'];
  const { investigations, strategies } = suggestDirections('改进检索召回', observations);
  assert.deepEqual(investigations.map(row => row.observation), observations);
  assert.match(investigations[0]!.distinguish, /10 到 50.*70% 到 71%.*候选/);
  assert.match(investigations[1]!.distinguish, /6\.2ms to 10ms.*排队/);
  assert.match(investigations[2]!.distinguish, /组内/);
  assert.match(investigations[3]!.distinguish, /波动/);
  for (const row of investigations) {
    assert.match(row.status, /假设.*未核实/);
    assert.equal(row.hypotheses.length, 2);
    for (const field of ['explanation', 'prediction', 'evidence', 'query', 'change'] as const) {
      assert.equal(new Set(row.hypotheses.map(h => h[field]).filter(Boolean)).size, 2);
    }
  }
  assert.ok(strategies.some(s => s.name === '反例驱动'));
});

test('观察驱动调查，区分资料不足、目标、抽象愿望和可比较的实测现象', () => {
  const { investigations } = suggestDirections('提高质量', [
    '尚无数据', '目标是准确率从 70% 到 80%', '提升体验', 'F1 = 0.75', '偏差 −０．８ → ＋０．２',
  ]);
  assert.ok(investigations.slice(0, 4).every(row => !row.hypotheses.length && /待补/.test(row.status)));
  assert.match(investigations[4]!.distinguish, /−0\.8 → \+0\.2/);
});

test('核查量与决策质量不一致时，从新增覆盖与信息实际使用区分解释', () => {
  for (const observation of ['核查次数增加，错误决策没有减少', 'More checks, same number of decision errors']) {
    const [row] = suggestDirections('核查预算', [observation]).investigations;
    assert.match(row!.hypotheses[0]!.prediction, /重复/);
    assert.match(row!.hypotheses[1]!.evidence, /版本/);
  }
});
