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
