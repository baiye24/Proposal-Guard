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
  const report = await searchWorks(['graph closure', 'networks'], request, { structures: ['graph closure'] });
  assert.equal(report.stats.duplicates, 2);
  assert.equal(report.shortlist.length, 1);
  const work = report.shortlist[0]!;
  assert.equal(work.abstract, 'Graph closure and closure');
  assert.deepEqual(work.queries, ['graph closure', 'networks']);
  assert.deepEqual(work.query_terms, ['graph', 'closure']);
  assert.deepEqual(work.title_terms, ['graph']);
  assert.deepEqual(work.matched_terms, ['graph', 'closure']);
  assert.equal(work.score, 12.5);
  assert.equal(work.signals.structure[0]?.phrase, 'graph closure');
  assert.equal(work.best_rank, 1);
  assert.equal(work.best_query, 'graph closure');
  assert.deepEqual(work.fulltext_urls, [
    'https://arxiv.org/html/2401.12345', 'https://arxiv.org/pdf/2401.12345', 'https://journal.example/file.pdf',
  ]);
  assert.equal(report.results[1]!.works[1]!.abstract, work.abstract);
});

const abstract = (text: string) => ({ [text]: [0] });

test('跨领域方法与结构由摘要原句触发，标题、排名、重复词、下载和被引量不贡献分数', async () => {
  const sentence = 'We derive a Rao-Blackwellized estimator for discrete random variables.';
  const report = await searchWorks(['scene graph generation'], async () => Response.json({ results: [
    { id: 'W1', title: 'Scene graph generation', cited_by_count: 1000000, doi: '10.48550/arXiv.2401.12345' },
    { id: 'W2', title: 'Signal processing', abstract_inverted_index: abstract(sentence + ' ' + sentence) },
    { id: 'W3', title: 'Scene graph generation with Rao-Blackwellization',
      abstract_inverted_index: abstract('Unlike Rao-Blackwellization we use a different approach.') },
    { id: 'W4', title: 'An alternative', abstract_inverted_index: abstract('We derive a policy gradient estimator.') },
  ] }), { idea: '离散随机变量的条件期望，降低策略梯度方差', methods: ['Rao Blackwellization|Rao Blackwellized'] });
  const [first, second, title, contrast] = report.shortlist;
  assert.equal(first?.title, 'Signal processing');
  assert.deepEqual(first?.matched_terms, []);
  assert.equal(first?.score, 50);
  assert.equal(first?.signals.method[0]?.sentence, sentence);
  assert.equal(first?.signals.structure[0]?.phrase, 'discrete random variables');
  assert.equal(second?.score, 25);
  assert.equal(title?.score, null);
  assert.equal(title?.signals.status, 'missing_abstract');
  assert.equal(contrast?.signals.method[0]?.points, 0);
  assert.equal(contrast?.score, null);
});

test('自定义技术别名和数学结构仅在本地匹配，输入不泄露为公开检索词', async () => {
  const { shortlist } = await searchWorks(['sensor allocation'], async input => {
    assert.doesNotMatch(String(input), /private|cholesky|PSD/i);
    return Response.json({ results: [{ id: 'W1', title: 'Diversification',
      abstract_inverted_index: abstract('We use pivoted Cholesky with a PSD kernel.') }] });
  }, { idea: 'private model', methods: ['带主元的分解|pivoted Cholesky'], structures: ['半正定核|PSD kernel'] });
  assert.equal(shortlist[0]?.score, 50);
  assert.equal(shortlist[0]?.signals.method[0]?.concept, '带主元的分解');
});

test('跨检索式按轮排序，缺少摘要证据的线索只补足空位', async () => {
  const queries = ['maximum coverage', 'graph transitive closure', 'stratified audit sampling', 'no overlap'];
  const request: typeof fetch = async input => {
    const direction = queries.indexOf(new URL(String(input)).searchParams.get('search')!);
    const topic = ['Maximum coverage', 'Transitive closure', 'Stratified sampling', 'Unrelated'][direction]!;
    return Response.json({ results: Array.from({ length: 15 }, (_, i) => ({
      id: 'https://openalex.org/W' + (100 * direction + i), title: topic + ' ' + i,
      abstract_inverted_index: abstract('We use ' + topic),
    })) });
  };
  const { shortlist } = await searchWorks(queries, request, { top: 12, methods: ['stratified sampling'] });
  assert.deepEqual(shortlist.map(row => row.best_query), Array(4).fill(queries.slice(0, 3)).flat());
  assert.deepEqual(shortlist.map(row => row.best_rank), [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
  assert.ok(shortlist.every(row => row.score === 25));
  const small = await searchWorks(queries, request, { top: 3, methods: ['stratified sampling'] });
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

const paper = (id: string, sentence: string) => ({ id, title: 'Paper ' + id, abstract_inverted_index: abstract(sentence) });

test('先例与类比交替，目标和约束匹配时优先不同机制，同等条件下优先尚未覆盖的方法组', async () => {
  const requests: URL[] = [];
  const sentence = 'We use dynamic programming to limit losses under a fixed budget.';
  const request: typeof fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    const query = url.searchParams.get('search');
    if (query === 'domain one' || query === 'domain two') return Response.json({ results: [
      paper(query === 'domain one' ? 'W1' : 'W2', 'We use a greedy algorithm.'),
    ] });
    return Response.json({ results: [
      paper('W3', 'We use a greedy algorithm to limit losses under a fixed budget.'),
      paper('W4', 'We use Bayesian inference to limit losses.'),
      paper('W5', sentence), paper('W6', sentence),
      paper('W7', 'We use stratified sampling to limit losses under a fixed budget.'),
      paper('W8', 'We use Bayesian inference under a fixed budget.'),
    ] });
  };
  const options = { methods: ['greedy algorithm'], analogyQueries: ['sensor networks'],
    goals: ['private goal|limit losses'], constraints: ['private constraint|fixed budget'] };
  const report = await searchWorks(['domain one', 'domain two'], request, options);
  assert.deepEqual(requests.map(url => url.searchParams.get('search')), ['domain one', 'domain two', 'sensor networks']);
  assert.ok(requests.every(url => !/private|limit.losses|fixed.budget|greedy|referenced_works/.test(url.href)));
  assert.deepEqual(report.shortlist.map(w => w.url), ['W1', 'W5', 'W2', 'W7', 'W6', 'W3', 'W4', 'W8']);
  const [first, alternative] = report.shortlist;
  assert.equal(first!.score, 25);
  assert.deepEqual(first!.routes, ['prior']);
  assert.deepEqual(alternative!.routes, ['analogy']);
  assert.equal(alternative!.auto_read, true);
  assert.equal(alternative!.score, null);
  const info = alternative!.analogy!;
  assert.equal(info.comparison, 'other_method');
  assert.equal(info.goal[0]?.sentence, sentence);
  assert.equal(info.mechanism[0]?.phrase, 'dynamic programming');
  assert.equal(info.constraint[0]?.phrase, 'fixed budget');
  assert.deepEqual(report.shortlist[6]!.analogy!.unverified_constraints, ['private constraint']);
  assert.equal(report.shortlist[7]!.auto_read, false);
  const subset = await searchWorks(['domain one', 'domain two'], request, { ...options, top: 3 });
  assert.deepEqual(subset.shortlist, report.shortlist.slice(0, 3));
});

test('类比可独立检索，未给目标时只用本式的同句实词，不能从方法缺词推断差异', async () => {
  const report = await searchWorks([], async () => Response.json({ results: [
    { id: 'W1', title: 'Control the costs' },
    paper('W2', 'Unlike prior work we control costs.'),
    paper('W3', 'We control error. Costs are unknown.'),
    paper('W4', 'We control operational costs.'),
    paper('W5', 'We do not control costs.'),
  ] }), { analogyQueries: ['control the costs'], methods: ['policy gradient'] });
  assert.deepEqual(report.route_queries, { prior: [], analogy: ['control the costs'] });
  assert.deepEqual(report.shortlist.filter(w => w.auto_read).map(w => w.url), ['W4']);
  const match = report.shortlist[0]!.analogy!;
  assert.equal(match.goal_source, 'query');
  assert.equal(match.comparison, 'unknown');
  assert.equal(match.goal[0]?.sentence, 'We control operational costs.');
  assert.deepEqual(match.mechanism, []);
  assert.equal(report.shortlist[1]?.analogy?.status, 'missing_abstract');
});

test('同式仅请求一次，合并版本保留两路归属，否定约束仅作待核线索', async () => {
  const calls: string[] = [];
  const report = await searchWorks(['规划'], async input => {
    const query = new URL(String(input)).searchParams.get('search')!;
    calls.push(query);
    const shared = { ...paper('W1', '采用动态规划提高覆盖率，满足预算。'), doi: '10.10/abc' };
    return Response.json({ results: query === '规划' ? [shared] : [
      { ...shared, id: 'W2' }, paper('W3', '采用分层抽样提高覆盖率。不满足预算。'),
    ] });
  }, { analogyQueries: [' 规划 ', '抽样'], goals: ['提高覆盖率'], constraints: ['预算'], methods: ['动态规划'] });
  assert.deepEqual(calls, ['规划', '抽样']);
  assert.equal(report.shortlist.length, 2);
  const [shared, uncertain] = report.shortlist;
  assert.deepEqual(shared!.route_queries, { prior: ['规划'], analogy: ['规划', '抽样'] });
  assert.deepEqual(shared!.routes, ['prior', 'analogy']);
  assert.equal(shared!.analogy?.comparison, 'shared_method');
  assert.equal(uncertain!.auto_read, false);
  assert.equal(uncertain!.analogy?.constraint[0]?.points, 0);
  assert.deepEqual(uncertain!.analogy?.unverified_constraints, ['预算']);
});

test('一跳追引按实际边归属原始检索式，参考文献轮取，多种子无法归属的引用仅展示', async () => {
  const requests: URL[] = [];
  const report = await searchWorks(['policy gradient'], async input => {
    const url = new URL(String(input));
    requests.push(url);
    const query = url.searchParams.get('search');
    if (query) return Response.json({ results: [query === 'policy gradient'
      ? { ...paper('https://openalex.org/W1', 'We use policy gradient.'), referenced_works: ['https://openalex.org/W3', 'W99'] }
      : { ...paper('W2', 'We use dynamic programming to reduce cost.'), referenced_works: ['W4'] }] });
    if (url.searchParams.get('filter')!.startsWith('ids.openalex:')) return Response.json({ results: [
      paper('W3', 'We use policy gradient.'), paper('W4', 'We use stratified sampling to reduce cost.'),
    ] });
    return Response.json({ results: [
      { ...paper('W5', 'We use policy gradient.'), referenced_works: ['W1', 'W3'] },
      { ...paper('W6', 'We use policy gradient.'), referenced_works: ['W91'] },
    ] });
  }, { analogyQueries: ['public'], goals: ['reduce cost'], citations: true, limit: 2 });
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.slice(2).map(url => url.searchParams.get('filter')), ['ids.openalex:W3|W4', 'cites:W1|W2']);
  assert.ok(requests.slice(2).every(url => !url.searchParams.has('search') && url.searchParams.get('per_page') === '2'));
  assert.deepEqual(report.results.map(row => row.query), ['policy gradient', 'public']);
  assert.equal(report.stats.queries, 2);
  assert.equal(report.stats.unique, 5);
  assert.equal(report.citations?.batches[1]?.unlinked, 1);
  const ref = report.shortlist.find(w => w.url === 'W4')!;
  assert.deepEqual(ref.routes, ['analogy']);
  assert.deepEqual(ref.direct_queries, []);
  assert.deepEqual(ref.citation_paths, [{ seed: 'W2', direction: 'references', queries: ['public'] }]);
  const citing = report.shortlist.find(w => w.url === 'W5')!;
  assert.deepEqual(citing.citation_paths, [{ seed: 'W1', direction: 'citing', queries: ['policy gradient'] }]);
  assert.deepEqual(citing.queries, ['policy gradient']);
  assert.ok(!report.shortlist.some(w => w.url === 'W6'));
});

test('追引默认关闭，开启后单向失败或缺失参考文献不影响原检索和总名额', async () => {
  const requests: URL[] = [];
  const request: typeof fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.searchParams.has('filter')) return new Response(null, { status: 429 });
    return Response.json({ results: [paper('W1', 'We use policy gradient.'), paper('W2', 'We use policy gradient.')] });
  };
  const before = await searchWorks(['policy gradient'], request, { top: 1 });
  assert.equal(requests.length, 1);
  assert.equal(before.citations, undefined);
  const after = await searchWorks(['policy gradient'], request, { citations: true, top: 1, limit: 500 });
  assert.equal(requests.length, 3);
  assert.equal(requests[2]!.searchParams.get('filter'), 'cites:W1');
  assert.equal(requests[2]!.searchParams.get('per_page'), '100');
  assert.ok(after.citations?.batches[0]?.skipped);
  assert.equal(after.citations?.batches[1]?.error, 'HTTP 429');
  assert.deepEqual(after.shortlist, before.shortlist);
  assert.deepEqual(after.results, before.results);
});
