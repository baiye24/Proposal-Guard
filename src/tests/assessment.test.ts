import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assess, emptyTransfer } from '../core/assessment.js';
import { designBrief, type Reading, type Research } from '../core/brief.js';
import { createProposal } from '../core/proposal.js';
import { study } from '../core/study.js';
import { projectPaths, readJson, writeJson } from '../core/util.js';
import { suggestDirections } from '../core/directions.js';

test('无放回和梯度方差引出不同的检索方向', () => {
  const { directions } = suggestDirections('场景图生成的无放回排序与策略梯度，降低方差及重复覆盖');
  assert.deepEqual(directions.slice(0, 2).map(d => d.domain), ['组合概率与排序学习', '统计估计与条件期望']);
});

test('标题命中不能自动触发下载，全文精读与可迁移性先于方案的二次查新', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-assess-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = projectPaths(root);
  const { state, paths } = createProposal(project, 'design', '策略梯度');
  const id = state.proposal_id!;
  const previous = process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH;
  process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH;
    else process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH = previous;
  });
  const downloads: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    const q = url.searchParams.get('search')!;
    if (url.hostname === 'api.openalex.org') return Response.json({ results: [
      { id: 'W1', title: q, best_oa_location: { pdf_url: 'http://localhost/false.pdf' } },
      ...(q === 'empty' ? [] : [{ id: 'W2', title: 'Ranking ' + q,
        abstract_inverted_index: { 'We derive a policy gradient estimator.': [0] },
        best_oa_location: { pdf_url: 'http://localhost/' + q + '.pdf' } }]),
    ] });
    downloads.push(url.pathname);
    return new Response('<article><h1>' + url.pathname + '</h1><h2>Methods</h2>' +
      '<p>Gradient estimates for a fixed list of actions.</p>'.repeat(45) + '<h2>Results</h2>Comparison</article>');
  });
  const run = (query: string, candidate?: string) =>
    study(project, id, { queries: [query], urls: [], candidate, papers: 2 });
  const empty = await run('empty');
  assert.equal(empty.screened, 0);
  assert.ok(empty.guidance);
  await run('first');
  assert.deepEqual(downloads, ['/first.pdf']);
  assert.equal(assess(paths, id).papers[0]?.transfer, null);
  const complete = (row: Reading) => Object.assign(row, {
    locator: '§2', mechanism: '抽样排序', assumptions: '固定权重', result: '比较方差',
    limit: '不可加奖励', transfer: '先选边', assessment: { ...emptyTransfer(),
      variables: '条目映射到边', boundary: '下一步分数不能依赖已抽标签',
      ratings: { structure: 5, technique: 4, mapping: 3, feasibility: 4, evidence: 3 } },
  });
  const initial = readJson<Research>(paths.research);
  const draft = initial.innovation!;
  const source = draft.readings![0]!;
  complete(source);
  const candidate = draft.candidates[0]!;
  Object.assign(candidate, { name: '条件化', change: '谓词求和', source_refs: [source.fetch_event_id],
    recheck: [{ query: 'second', finding: '', evidence_refs: [] }],
    experiment: '固定边序列比较', revision: { closest: '先例', overlap: '抽样', delta: '联合奖励', decision: '保留', increment: 3 } });
  writeJson(paths.research, initial);
  assert.equal(assess(paths, id).papers[0]?.transfer, 72);
  assert.equal(assess(paths, id).candidates[0]?.innovation, null);
  const second = await run('second', candidate.name);
  const doc = readJson<Research>(paths.research);
  const c = doc.innovation!.candidates[0]!;
  const related = doc.innovation!.readings![1]!;
  Object.assign(c.recheck[0]!, { finding: '已有抽样方法', evidence_refs: [related.fetch_event_id] });
  assert.equal(assess(paths, id, doc).candidates[0]?.innovation, null);
  complete(related);
  writeJson(paths.research, doc);
  assert.equal(assess(paths, id).candidates[0]?.innovation, 6);
  assert.ok(designBrief(paths, id).includes('6/10'));
  c.recheck[0]!.run_id = 'not-a-run';
  assert.equal(assess(paths, id, doc).candidates[0]?.innovation, null);
  c.recheck[0]!.run_id = second.run_id;
  c.change = '改为另一种方法';
  assert.equal(assess(paths, id, doc).candidates[0]?.innovation, null);
  c.change = candidate.change;
  doc.innovation!.readings![0]!.assessment!.ratings.feasibility = 0;
  assert.equal(assess(paths, id, doc).papers[0]?.status, '仅作对照');
  assert.equal(assess(paths, id, doc).candidates[0]?.innovation, null);
});
