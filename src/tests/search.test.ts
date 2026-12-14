import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { searchWorks } from '../core/search.js';

test('OpenAlex 检索去重、限制并发且保留部分失败时的有序结果', async () => {
  const requests: URL[] = [];
  let active = 0;
  let peak = 0;
  const request: typeof fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    peak = Math.max(peak, ++active);
    await setImmediate();
    active--;
    const query = url.searchParams.get('search');
    if (query === '水文') return new Response(null, { status: 429 });
    if (query === '教育') throw new Error('offline');
    if (query === '地质') return Response.json({ results: [] });
    return Response.json({ results: [
      { id: 'https://openalex.org/W1', title: 'Study', publication_year: 2025, doi: 'https://doi.org/10.1234/a' },
      { id: 'https://openalex.org/W2', title: 'Undated', publication_year: null, doi: null },
      { id: 'https://openalex.org/W3', title: null },
    ] });
  };
  await assert.rejects(searchWorks([' ', ''], request), /检索词/);
  assert.equal(requests.length, 0);
  const report = await searchWorks([' AI & data ', '水文', 'ai  & Data', '', '教育', '地质', '水文'], request);
  assert.equal(peak, 3);
  assert.deepEqual(requests.map(url => url.searchParams.get('search')), ['AI & data', '水文', '教育', '地质']);
  for (const url of requests) {
    assert.equal(url.origin + url.pathname, 'https://api.openalex.org/works');
    assert.equal(url.searchParams.get('per_page'), '5');
    assert.equal(url.searchParams.get('select'), 'id,title,doi,publication_year');
  }
  assert.deepEqual(report, { provider: 'OpenAlex', results: [
    { query: 'AI & data', works: [
      { title: 'Study', year: 2025, url: 'https://openalex.org/W1', doi: 'https://doi.org/10.1234/a' },
      { title: 'Undated', year: null, url: 'https://openalex.org/W2' },
    ] },
    { query: '水文', works: [], error: 'HTTP 429' },
    { query: '教育', works: [], error: 'offline' },
    { query: '地质', works: [] },
  ] });
});
