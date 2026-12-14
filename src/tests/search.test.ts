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
  for (const limit of [0, 1.5, 501]) await assert.rejects(searchWorks(['a'], request, { limit }), /--limit/);
  for (const top of [0, 1.5, 51]) await assert.rejects(searchWorks(['a'], request, { top }), /--top/);
  assert.equal(requests.length, 0);
  const report = await searchWorks([' AI & data ', '水文', 'ai  & Data', '', '教育', '地质', '水文'], request);
  assert.equal(peak, 3);
  assert.deepEqual(requests.map(url => url.searchParams.get('search')), ['AI & data', '水文', '教育', '地质']);
  for (const url of requests) {
    assert.equal(url.origin + url.pathname, 'https://api.openalex.org/works');
    assert.equal(url.searchParams.get('per_page'), '50');
    assert.ok(url.searchParams.get('select')?.split(',').includes('abstract_inverted_index'));
  }
  assert.equal(report.provider, 'OpenAlex');
  assert.deepEqual(report.results, [
    { query: 'AI & data', works: [
      { title: 'Study', year: 2025, url: 'https://openalex.org/W1', doi: 'https://doi.org/10.1234/a' },
      { title: 'Undated', year: null, url: 'https://openalex.org/W2' },
    ] },
    { query: '水文', works: [], error: 'HTTP 429' },
    { query: '教育', works: [], error: 'offline' },
    { query: '地质', works: [] },
  ]);
  assert.deepEqual(report.stats, {
    queries: 4, successful_queries: 2, failed_queries: 2, retrieved: 2, unique: 2, duplicates: 0, shortlisted: 2,
  });
});

test('每式以固定页长取到上限，尾页截断，后续页面失败保留已有结果', async () => {
  const pages: number[][] = [];
  const request: typeof fetch = async input => {
    const url = new URL(String(input));
    const size = Number(url.searchParams.get('per_page'));
    const page = Number(url.searchParams.get('page'));
    pages.push([page, size]);
    if (page === 3) return new Response(null, { status: 503 });
    return Response.json({ results: Array.from({ length: size }, (_, i) => ({
      title: 'Similar title', id: 'https://openalex.org/W' + ((page - 1) * size + i + 1),
    })) });
  };
  const limited = await searchWorks(['topic'], request, { limit: 117 });
  assert.deepEqual(pages, [[1, 100], [2, 100]]);
  assert.equal(limited.stats.unique, 117);
  assert.equal(limited.results[0]?.works.at(-1)?.url, 'https://openalex.org/W117');
  assert.equal(limited.shortlist.length, 8);
  const partial = await searchWorks(['topic'], request, { limit: 500, top: 50 });
  assert.equal(partial.results[0]?.error, 'HTTP 503');
  assert.equal(partial.stats.retrieved, 200);
  assert.equal(partial.shortlist.length, 50);
});

test('聚合 DOI 与 OpenAlex ID，按词序还原摘要并将 arXiv 正文排在其他开放链接前', async () => {
  const request: typeof fetch = async input => {
    const query = new URL(String(input)).searchParams.get('search');
    const first = { id: 'https://openalex.org/W1', title: 'Graph methods' };
    const rows = query === 'graph closure' ? [
      { ...first, doi: '10.1234/Graph', best_oa_location: { pdf_url: 'https://journal.example/file.pdf' } },
    ] : [
      first,
      { ...first, id: 'https://openalex.org/W2', doi: 'https://doi.org/10.1234/graph',
        abstract_inverted_index: { closure: [1, 3], Graph: [0], and: [2] },
        ids: { arxiv: 'https://arxiv.org/abs/2401.12345' },
        open_access: { is_oa: true, oa_url: 'https://arxiv.org/pdf/2401.12345.pdf' },
        locations: [{ is_oa: false, pdf_url: 'https://journal.example/closed.pdf' },
          { is_oa: true, landing_page_url: 'https://journal.example/abstract' }] },
    ];
    return Response.json({ results: rows });
  };
  const report = await searchWorks(['graph closure', 'networks'], request);
  assert.equal(report.stats.duplicates, 2);
  assert.equal(report.shortlist.length, 1);
  const work = report.shortlist[0]!;
  assert.equal(work.abstract, 'Graph closure and closure');
  assert.deepEqual(work.queries, ['graph closure', 'networks']);
  assert.deepEqual(work.query_terms, ['graph', 'closure']);
  assert.deepEqual(work.title_terms, ['graph']);
  assert.deepEqual(work.matched_terms, ['graph', 'closure']);
  assert.equal(work.score, 70);
  assert.equal(work.best_rank, 1);
  assert.equal(work.best_query, 'graph closure');
  assert.deepEqual(work.fulltext_urls, [
    'https://arxiv.org/html/2401.12345', 'https://arxiv.org/pdf/2401.12345', 'https://journal.example/file.pdf',
  ]);
  assert.ok(report.results.every(result => result.works.every(row => !('abstract' in row))));
});

test('可从去重后的查询词、命中词和原始名次复算相关度', async () => {
  const { shortlist } = await searchWorks(['The cost of agent memory checks and MEMORY'], async () =>
    Response.json({ results: [
      { id: 'W1', title: 'Unrelated' },
      { id: 'W2', title: 'Agent memory', abstract_inverted_index: { memory: [0], cost: [1, 2] } },
    ] }));
  const work = shortlist[0]!;
  assert.deepEqual(work.query_terms, ['cost', 'agent', 'memory', 'checks']);
  assert.deepEqual(work.title_terms, ['agent', 'memory']);
  assert.deepEqual(work.matched_terms, ['cost', 'agent', 'memory']);
  assert.equal(work.best_rank, 2);
  assert.equal(work.score, 60 * 2 / 4 + 30 * 3 / 4 + 10 / 2);
});

test('名额有限时按每式自身的词项命中保留不同方向，不因被引量或可下载性加分', async () => {
  const shared = { id: 'https://openalex.org/W1', title: 'Fracture mechanics' };
  const second = { id: 'https://openalex.org/W2', title: 'Fracture mechanics in steel' };
  const request: typeof fetch = async input => Response.json({
    results: new URL(String(input)).searchParams.get('search') === 'fracture mechanics'
      ? [shared, second]
      : [shared, { id: 'https://openalex.org/W3', title: '岩体渗流建模' },
        { id: 'https://openalex.org/W4', title: '岩体渗流', cited_by_count: 1000000,
          doi: 'https://doi.org/10.48550/arXiv.2401.12345' }],
  });
  const report = await searchWorks(['fracture mechanics', '渗流 阈值'], request, { top: 2 });
  assert.deepEqual(report.shortlist.map(row => row.title), ['Fracture mechanics', '岩体渗流建模']);
  assert.deepEqual(report.shortlist[1]?.matched_terms, ['渗流']);
  const all = await searchWorks(['fracture mechanics', '渗流 阈值'], request, { top: 4 });
  assert.deepEqual(all.shortlist.slice(0, 2), report.shortlist);
  assert.equal(all.shortlist[2]?.title, second.title);
  assert.equal(all.shortlist[3]?.fulltext_urls[0], 'https://arxiv.org/html/2401.12345');
});

test('首轮优先覆盖各式，随后按式轮转，零命中条目不占优先名额', async () => {
  const queries = ['maximum coverage', 'graph transitive closure', 'stratified audit sampling', 'no overlap'];
  const request: typeof fetch = async input => {
    const direction = queries.indexOf(new URL(String(input)).searchParams.get('search')!);
    const topic = ['Maximum coverage', 'Graph closure', 'Sampling', 'Unrelated'][direction]!;
    return Response.json({ results: Array.from({ length: 15 }, (_, i) => ({
      id: 'https://openalex.org/W' + (100 * direction + i), title: topic + ' ' + i,
    })) });
  };
  const { shortlist } = await searchWorks(queries, request, { top: 12 });
  assert.deepEqual(shortlist.map(row => row.best_query), Array(4).fill(queries.slice(0, 3)).flat());
  assert.deepEqual(shortlist.map(row => row.best_rank), [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
  assert.ok(shortlist.every(row => row.matched_terms.length > 0));
  const small = await searchWorks(queries, request, { top: 3 });
  assert.deepEqual(small.shortlist, shortlist.slice(0, 3));
});

test('完全相同的长题名合并不同 DOI 的链接，短题名、不同主题和原始列表保持独立', async () => {
  const titles = [
    'Approximation algorithms for maximum-coverage problems',
    'APPROXIMATION  ALGORITHMS for maximum coverage problems.',
    'Approximation algorithms for minimum coverage problems',
    'Introduction', 'Introduction',
    '考虑预算约束和集合重叠的最大覆盖问题研究',
    '考虑预算约束和集合重叠的最大覆盖问题研究。',
  ];
  const rows = titles.map((title, i) => ({
    title, id: 'https://openalex.org/W' + i, doi: '10.1234/' + i,
    best_oa_location: { pdf_url: 'https://journal.example/' + i + '.pdf' },
    ...(i === 1 ? { abstract_inverted_index: { coverage: [0] } } : {}),
  }));
  const report = await searchWorks(['coverage'], async () => Response.json({ results: rows }));
  assert.deepEqual(report.results[0]!.works.map(work => work.title), titles);
  assert.equal(report.stats.duplicates, 2);
  assert.equal(report.shortlist.length, 5);
  const combined = report.shortlist.find(work => work.url === rows[1]!.id)!;
  assert.equal(combined.doi, rows[1]!.doi);
  assert.deepEqual(combined.fulltext_urls, ['https://journal.example/0.pdf', 'https://journal.example/1.pdf']);
  assert.ok(report.shortlist.some(work => work.title === titles[2]));
  assert.equal(report.shortlist.filter(work => work.title === 'Introduction').length, 2);
});
