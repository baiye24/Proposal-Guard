import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeInquiry, inquiryBrief, type Hypothesis, type Observation } from '../core/inquiry.js';

const observations: Observation[] = [
  { id: 'O1', text: '负载翻倍后延迟升至 80ms', evidence_refs: ['E1'] },
  { id: 'O2', text: '并发为 1 时延迟仍增加', evidence_refs: ['E2'] },
  { id: 'O3', text: '吞吐持平' },
  { id: 'O4', text: '重启后恢复' },
];
const queue: Hypothesis = {
  id: 'H1', explanation: '排队等待变长', prediction: '低并发时差异消失', change: '调整调度顺序',
  links: [
    { observation_id: 'O1', relation: 'support', reason: '同一时段积压升高' },
    { observation_id: 'O2', relation: 'refute', reason: '无积压仍变慢' },
    { observation_id: 'O3', relation: 'neutral', reason: '两种机制均可出现' },
  ],
};
const processing: Hypothesis = {
  id: 'H2', explanation: '处理成本增加', prediction: '单请求执行时间增加', change: '复用中间结果',
  links: [{ observation_id: 'O2', relation: 'support', reason: '无等待时执行时间增加' }],
};

test('保留原始判断与反例，分开列出缺失来源、中性和未解释的观察', () => {
  const result = analyzeInquiry(observations, [queue, processing], new Set(['E1']));
  assert.deepEqual(result.observations[1]!.missing_refs, ['E2']);
  assert.deepEqual(result.observations.filter(o => o.unexplained).map(o => o.id), ['O3', 'O4']);
  const h = result.hypotheses[0]!;
  assert.deepEqual(h.support, ['O1']);
  assert.deepEqual(h.refute, ['O2']);
  assert.deepEqual(h.neutral, ['O3']);
  assert.deepEqual(h.unresolved, ['O4']);
  assert.deepEqual(h.unexplained, ['O2', 'O3', 'O4']);
  assert.match(result.issues.join(' '), /H1.*O1.*支持.*O2.*反驳/);
  assert.match(result.next[0]!, /O2.*H2.*H1/);
  const brief = inquiryBrief('延迟', observations, [queue, processing], new Set(['E1'])).join('\n');
  assert.match(brief, /E2/);
  assert.match(brief, /O2 反驳.*无积压仍变慢/);
  assert.match(brief, /O2 支持.*无等待时执行时间增加/);
  assert.match(brief, /尚未解释.*O2、O3、O4/);
  assert.match(brief, /单请求执行时间增加/);
});

test('重复、相互矛盾、未说明理由和悬空的判断不会变成有效支持', () => {
  const conflict: Hypothesis = { ...queue, links: [...queue.links,
    { observation_id: 'O1', relation: 'refute', reason: '另一版本的时间戳不一致' },
    { observation_id: 'O4', relation: 'support', reason: '' },
    { observation_id: 'O5', relation: 'support', reason: '引用不存在' },
  ] };
  const report = analyzeInquiry(observations, [conflict], new Set());
  assert.deepEqual(report.hypotheses[0]!.support, []);
  assert.deepEqual(report.hypotheses[0]!.unresolved, ['O1', 'O4']);
  assert.deepEqual(report.hypotheses[0]!.links, conflict.links);
  const issues = report.issues.join(' ');
  assert.match(issues, /O1.*矛盾/);
  assert.match(issues, /O4.*不完整/);
  assert.match(issues, /O5/);
  const duplicate = analyzeInquiry([...observations, observations[0]!], [queue], new Set());
  assert.match(duplicate.issues.join(' '), /编号重复/);
  assert.deepEqual(duplicate.hypotheses[0]!.support, []);
});

test('无调查时省略简报，未判读时只提示调查方向，预测相同时指出无法区分', () => {
  assert.deepEqual(inquiryBrief('课题', [], [], new Set()), []);
  const brief = inquiryBrief('延迟', observations.slice(0, 1), [], new Set(['E1'])).join('\n');
  assert.match(brief, /待检验.*等待/);
  assert.match(brief, /区分方向.*处理时间/);
  assert.doesNotMatch(brief, /O1 支持/);
  const report = analyzeInquiry(observations, [queue, { ...processing, prediction: queue.prediction, links: [] }], new Set());
  assert.match(report.next.join(' '), /预测无法区分/);
});
