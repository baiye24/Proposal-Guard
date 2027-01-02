import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprint, ideate } from '../core/ideation.js';
import type { Knowledge } from '../core/knowledge.js';

const target: Knowledge = {
  kind: 'problem', id: 'p', domain: '检索', topic: '重排', tags: ['配额'], status: 'open',
  statement: '候选增多时漏检加剧', sources: ['P'],
};
const positive: Knowledge = {
  kind: 'insight', id: 's', domain: '检索', topic: '重排', statement: '重排改善召回', stance: 'supports',
  sources: ['S'], mechanism: '按置信度分配配额', conditions: '低负载', assumption: '查询独立',
  tradeoff: '召回与延迟', boundary: '高负载下超时',
};
const negative: Knowledge = {
  kind: 'insight', id: 'o', domain: '检索', topic: '重排', statement: '重排降低召回', stance: 'opposes',
  sources: ['O'], conditions: '低负载',
};
const donor: Knowledge = {
  kind: 'insight', id: 'd', domain: '交通', topic: '流量控制', tags: ['配额'], statement: '按排队长度配时',
  sources: ['D'], mechanism: '按队长分配绿灯时间', conditions: '队长可观测',
};

test('六类机会均从结构化记录生成，保留条件、反例与跨域桥接依据', () => {
  const { cards } = ideate('降低漏检', [target, positive, negative, donor], 10);
  assert.deepEqual(cards.map(c => c.type).sort(), ['assumption', 'boundary', 'contradiction', 'mechanism', 'tradeoff', 'transfer']);
  const conflict = cards[0]!;
  assert.equal(conflict.type, 'contradiction');
  assert.deepEqual(conflict.sources, ['P', 'S', 'O']);
  assert.match(conflict.conditions, /低负载/);
  const transfer = cards.find(c => c.type === 'transfer')!;
  assert.match(transfer.mechanism, /配额.*交通.*绿灯时间.*检索/);
  assert.deepEqual(transfer.precedents, ['D']);
  assert.match(transfer.conditions, /队长可观测/);
  const plan = blueprint(transfer);
  assert.ok(plan.algorithm.includes(transfer.mechanism));
  assert.ok(plan.controls.some(c => c.includes('置换')));
  assert.ok(plan.claims[0]!.queries.includes('检索 按队长分配绿灯时间'));
  assert.equal(plan.claims[0]!.delta, undefined);
  assert.match(plan.delta, /待核实/);
});

test('仅有标签交集不构成相反主张，未建立桥接、缺少机制或已解决的问题不生成迁移', () => {
  const entries: Knowledge[] = [
    target, { ...negative, stance: 'supports' }, { ...negative, id: 'x', topic: '配额' },
    { ...donor, tags: [] }, { ...donor, id: 'y', mechanism: undefined },
    { ...target, id: 'z', status: 'resolved', assumption: '独立' },
  ];
  assert.deepEqual(ideate('检索', entries, 10).cards, []);
  assert.deepEqual(ideate('检索', [], 10).cards, []);
});

test('按问题关联多个目标，同内容合并来源，限制数量前去重并保留稳定 ID', () => {
  const other = { ...target, id: 'p2', statement: '排序耗时过高' };
  const copy = { ...donor, id: 'd2', sources: ['D2'] };
  const rows = [target, other, donor, copy];
  const { cards } = ideate('改进检索', rows, 10);
  assert.deepEqual(cards.map(c => c.problem), [target.statement, other.statement]);
  assert.deepEqual(cards[0]!.sources, ['P', 'D', 'D2']);
  assert.equal(cards[0]!.id, ideate('改进检索', [target, copy], 1).cards[0]!.id);
  assert.deepEqual(ideate('改进检索', rows, 1).cards, cards.slice(0, 1));
  assert.ok(cards[0]!.score > cards[1]!.score);
  assert.equal(ideate('改进检索', [positive], 1).cards[0]!.problem, '改进检索');
});

test('条件不同只提示边界，条件缺失或跨领域同名命题不推断矛盾', () => {
  const support = { ...positive, assumption: undefined, mechanism: undefined, boundary: undefined, tradeoff: undefined };
  const changed = { ...negative, conditions: '高负载' };
  const differing = ideate('检索', [target, support, changed], 5).cards;
  assert.deepEqual(differing.map(c => c.type), ['boundary']);
  assert.match(differing[0]!.conditions, /低负载.*高负载/);
  assert.deepEqual(ideate('检索', [target, support, { ...negative, conditions: undefined }], 5).cards, []);
  assert.deepEqual(ideate('检索', [target, support, { ...negative, domain: '交通' }], 5).cards, []);
});

test('前排兼顾多种机会，跨域机制优先于单一边界，保留问题的具体瓶颈', () => {
  const p = { ...target, boundary: '配额耗尽' };
  const cards = ideate('检索', [p, donor, { ...donor, id: 'd3', mechanism: '按车速配时' }], 2).cards;
  assert.deepEqual(cards.map(c => c.type), ['transfer', 'boundary']);
  assert.match(cards[0]!.problem, /配额耗尽/);
});
