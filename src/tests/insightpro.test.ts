import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importInsightPro } from '../core/insightpro.js';

const insight = { id: 'demo-I1', kind: 'insight', unit: 'demo', unit_name: 'Example', statement: 'Observation',
  mechanism: 'Feedback', scope: 'Local', techniques: [{ name: 'Adaptation' }], supporting_papers: [5, 5] };
const problem = { ...insight, id: 'demo-P1', kind: 'problem', statement: 'Question' };

test('InsightPro 离线导入兼容官方客户端目录和 HF 行，限定领域、交替选取、去重并保留来源', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'insightpro-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'manifest.json'), '{}');
  const rows = [{...problem, unit: 'other'}, insight, insight, {...insight, id: 'demo-I2'},
    { id: problem.id, kind: 'problem', domain_id: 'demo', supporting_paper_ids: ['41'],
      entry_json: JSON.stringify({ statement: 'Question', first_seen: { year: 2018 } }) }];
  await writeFile(join(dir, 'entries.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
  const result = await importInsightPro(dir, 'demo', 3);
  assert.deepEqual(result.map(r => r.id), ['demo-I1', 'demo-P1', 'demo-I2']);
  assert.equal(result[0]?.conditions, 'Local');
  assert.equal(result[0]?.topic, 'Local');
  assert.equal(result[0]?.boundary, undefined);
  assert.equal(result[0]?.mechanism, 'Feedback');
  assert.deepEqual(result[0]?.tags, ['Adaptation']);
  assert.equal(result[1]?.year, undefined);
  assert.deepEqual(result[1]?.sources, ['https://insightpro-api.einsia.ai/api/v1/entries/demo-P1',
    'https://insightpro-api.einsia.ai/api/v1/papers/41']);
  await assert.rejects(importInsightPro(dir, 'missing', 1), /No InsightPro/);
});

test('InsightPro 在线按领域读取两类结果并使用官方游标', async t => {
  const urls: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.ok(options.signal);
    assert.equal(options.redirect, 'error');
    urls.push(url);
    const next = url.searchParams.has('after');
    const insights = url.pathname.endsWith('/insights');
    return Response.json({ ok: true, data: [insights ? (next ? {...insight, id: 'demo-I2'} : insight) : problem],
      page: { has_more: insights && !next, next_after: 'cursor+1' } });
  });
  const result = await importInsightPro('online', 'demo', 3);
  assert.deepEqual(result.map(r => r.kind), ['insight', 'problem', 'insight']);
  assert.equal(result[1]?.cause, 'Feedback');
  assert.equal(result[1]?.mechanism, undefined);
  assert.ok(urls.some(u => u.searchParams.get('after') === 'cursor+1'));
  assert.ok(urls.every(u => u.href.startsWith('https://insightpro-api.einsia.ai/api/v1/domains/demo/')));
});

test('InsightPro 拒绝非法域、条数和 API 错误，不返回部分结果', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(importInsightPro('online', '../bad', 1), /domain ID/);
  await assert.rejects(importInsightPro('online', 'demo', 1001), /limit/);
  await assert.rejects(importInsightPro('online', 'demo', 10), /HTTP 503/);
});
