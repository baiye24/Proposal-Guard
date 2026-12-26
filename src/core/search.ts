import { makeScreen, type Profile } from './screen.js';

type Screen = ReturnType<typeof makeScreen>;
type Route = 'prior' | 'analogy';
type RouteQueries = Record<Route, string[]>;
type Direction = 'references' | 'citing';
type CitationPath = { seed: string; direction: Direction; queries: string[] };

interface Work {
  title: string;
  year: number | null;
  url: string;
  doi?: string;
  abstract?: string;
}

export interface RankedWork extends Work {
  fulltext_urls: string[];
  queries: string[];
  routes: Route[];
  route_queries: RouteQueries;
  direct_queries: string[];
  citation_paths: CitationPath[];
  auto_read: boolean;
  analogy?: ReturnType<Screen['analogy']>;
  score: number | null;
  signals: ReturnType<Screen['evaluate']>;
  best_query: string;
  best_rank: number;
  query_terms: string[];
  matched_terms: string[];
  title_terms: string[];
}

interface Location {
  is_oa?: boolean;
  pdf_url?: string;
  landing_page_url?: string;
}

interface OpenAlexWork {
  id: string;
  title: string;
  publication_year?: number;
  doi?: string;
  ids?: { arxiv?: string };
  abstract_inverted_index?: Record<string, number[]>;
  open_access?: { is_oa?: boolean; oa_url?: string };
  best_oa_location?: Location;
  locations?: Location[];
  referenced_works?: string[];
}

interface Hit {
  work: Work;
  abstract?: string;
  fulltext_urls: string[];
  rank: number;
  query: string;
  references?: string[];
  paths?: CitationPath[];
}

interface Batch {
  query: string;
  hits: Hit[];
  error?: string;
}

function restoreAbstract(index: OpenAlexWork['abstract_inverted_index']) {
  if (!index) return;
  const words = new Map<number, string>();
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) if (Number.isSafeInteger(position) && position >= 0) words.set(position, word);
  }
  return [...words].sort(([a], [b]) => a - b).map(([, word]) => word).join(' ') || undefined;
}

function fulltextUrls(row: OpenAlexWork) {
  const best = row.best_oa_location;
  const locations = (Array.isArray(row.locations) ? row.locations : []).filter(location => location?.is_oa);
  if (best && best.is_oa !== false) locations.unshift(best);
  const pdfs = locations.map(location => location.pdf_url);
  const pages = [row.open_access?.is_oa !== false ? row.open_access?.oa_url : undefined,
    ...locations.map(location => location.landing_page_url)];
  const arxiv = new Set<string>();
  const other = new Set<string>();
  for (const address of [row.ids?.arxiv, row.doi, ...pdfs, ...pages]) {
    if (typeof address !== 'string') continue;
    const match = address.match(/^(?:https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|html|pdf)\/|(?:https?:\/\/doi\.org\/)?10\.48550\/arxiv\.)(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(v\d+)?(?:\.pdf)?(?:[?#].*)?$/i);
    if (match) {
      const id = match[1]! + (match[2] ?? '');
      arxiv.add('https://arxiv.org/html/' + id);
      arxiv.add('https://arxiv.org/pdf/' + id);
      continue;
    }
    const url = URL.parse(address);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || ['doi.org', 'dx.doi.org'].includes(url.hostname)) continue;
    // An OA landing page may be a DOI resolver or an abstract. Prefer actual document links.
    if (pdfs.includes(address) || /(?:\.pdf$|\/(?:pdf|full|fulltext)(?:\/|$))/i.test(url.pathname)
      || (url.hostname === 'pmc.ncbi.nlm.nih.gov' && url.pathname.startsWith('/articles/'))) other.add(url.href);
  }
  return [...arxiv, ...other];
}

function workId(address: string) {
  return typeof address === 'string' && address.match(/^(?:https?:\/\/openalex\.org\/)?(W\d+)$/i)?.[1]?.toUpperCase() || '';
}

async function collect(batch: Batch, limit: number, request: typeof fetch, references = false, filter?: string) {
  const pageSize = Math.min(limit, 100);
  const url = new URL('https://api.openalex.org/works');
  if (filter) url.searchParams.set('filter', filter);
  else url.searchParams.set('search', batch.query);
  url.searchParams.set('per_page', String(pageSize));
  url.searchParams.set('select', 'id,title,doi,publication_year,abstract_inverted_index,ids,open_access,best_oa_location,locations'
    + (references ? ',referenced_works' : ''));
  for (let offset = 0; offset < limit; offset += pageSize) {
    url.searchParams.set('page', String(1 + offset / pageSize));
    const response = await request(url.href, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json() as { results: OpenAlexWork[]; meta?: { count?: number } };
    if (!Array.isArray(data?.results)) throw new Error('OpenAlex 响应缺少结果列表');
    const rows = data.results.slice(0, Math.min(pageSize, limit - offset));
    for (const [i, row] of rows.entries()) {
      if (typeof row?.title !== 'string' || !row.title.trim() || typeof row.id !== 'string' || !row.id.trim()) continue;
      const work = {
        title: row.title.trim(), url: row.id.trim(),
        year: typeof row.publication_year === 'number' && Number.isInteger(row.publication_year) ? row.publication_year : null,
        ...(typeof row.doi === 'string' && row.doi.trim() ? { doi: row.doi.trim() } : {}),
      };
      batch.hits.push({ work, rank: offset + i + 1, query: batch.query,
        ...(references && Array.isArray(row.referenced_works) && { references: row.referenced_works.map(workId).filter(Boolean) }),
        abstract: restoreAbstract(row.abstract_inverted_index), fulltext_urls: fulltextUrls(row) });
    }
    if (rows.length < pageSize || (data.meta?.count ?? Infinity) <= offset + pageSize) break;
  }
}

function longTitleKey(title: string) {
  const key = normalized(title).replace(/[\s\p{Pd}:,;“”‘’'"]+/gu, ' ').trim().replace(/[.。]$/, '');
  const letters = key.match(/[\p{L}\p{N}]/gu) ?? [];
  const han = key.match(/\p{Script=Han}/gu) ?? [];
  if (han.length >= 14 || (letters.length >= 28 && key.split(' ').length >= 4)) return key;
}

function groupWorks(hits: Hit[]) {
  // Some responses omit the DOI. Merge identifiers first, then exact long titles across versions.
  const doiById = new Map<string, string>();
  for (const { work } of hits) {
    if (work.doi) doiById.set(work.url, work.doi.toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, ''));
  }
  const groups = new Map<string, Hit[]>();
  for (const hit of hits) {
    const key = doiById.get(hit.work.url) ?? hit.work.url;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(hit);
  }
  const titles = new Map<string, Hit[]>();
  for (const [id, group] of groups) {
    const title = longTitleKey(group[0]!.work.title);
    const key = title ? 'title:' + title : id;
    const previous = titles.get(key);
    if (previous) previous.push(...group);
    else titles.set(key, group);
  }
  return [...titles.values()];
}

function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase();
}

function terms(query: string) {
  const words = normalized(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter(term => !/^(?:the|a|an|in|of|to|for|on|and|or|not|with)$/.test(term)))];
}

function containsTerm(text: string) {
  const lower = normalized(text);
  const words = new Set(lower.match(/[\p{L}\p{N}]+/gu));
  return (term: string) => /\p{Script=Han}/u.test(term) ? lower.includes(term) : words.has(term);
}

type Entry = { work: RankedWork; rank: number };
type Queue = Map<string, Entry[]>;
const routes: Route[] = ['prior', 'analogy'];

// One result per query in a round. A shared selection set also removes papers
// already returned by the other route. Break analogy ties by unseen methods.
function* rotate(queues: Queue, selected: Set<RankedWork>, compare: (a: Entry, b: Entry) => number) {
  while (true) {
    const round: Entry[] = [];
    for (const queue of queues.values()) {
      let best: Entry | undefined;
      for (const entry of queue) {
        if (!selected.has(entry.work) && (!best || compare(entry, best) < 0)) best = entry;
      }
      if (best) round.push(best);
    }
    if (!round.length) return;
    for (const { work } of round.sort(compare)) if (!selected.has(work)) yield work;
  }
}

function shortlistWorks(groups: Hit[][], queries: RouteQueries, top: number, screen: Screen) {
  const termsByQuery = new Map([...queries.prior, ...queries.analogy].map(query => [query, terms(query)]));
  const queue = (route: Route): Queue => new Map(queries[route].map(query => [query, []]));
  const prior = queue('prior');
  const inspiration = queue('analogy');
  const pending: Record<Route, Entry[]> = { prior: [], analogy: [] };
  for (const group of groups) {
    const { work, abstract } = group.find(hit => hit.abstract) ?? group[0]!;
    const signals = screen.evaluate(abstract);
    const direct = group.filter(hit => !hit.paths);
    const citation_paths = group.flatMap(hit => hit.paths ?? []);
    const ranks = new Map<string, number>();
    for (const hit of group) {
      for (const query of hit.paths?.flatMap(p => p.queries) ?? [hit.query]) {
        ranks.set(query, Math.min(ranks.get(query) ?? Infinity, hit.rank));
      }
    }
    const origins = [...ranks.keys()];
    const route_queries = { prior: origins.filter(q => prior.has(q)), analogy: origins.filter(q => inspiration.has(q)) };
    const analogy = route_queries.analogy.length
      ? screen.analogy(abstract, route_queries.analogy.map(q => termsByQuery.get(q)!)) : undefined;
    const priorMatch = route_queries.prior.length > 0 && signals.score !== null;
    const analogyMatch = analogy?.status === 'goal_signal';
    const best = (direct.length ? direct : group).reduce((a, b) => a.rank <= b.rank ? a : b);
    const best_query = best.paths?.[0]?.queries[0] ?? best.query;
    const words = termsByQuery.get(best_query)!;
    const inTitle = containsTerm(work.title);
    const inAbstract = containsTerm(abstract ?? '');
    const urls = [...new Set(group.flatMap(hit => hit.fulltext_urls))];
    const arxiv = (url: string) => Number(url.startsWith('https://arxiv.org/'));
    const ranked: RankedWork = { ...work, doi: work.doi ?? group.find(h => h.work.url === work.url && h.work.doi)?.work.doi,
      ...(abstract ? { abstract } : {}), fulltext_urls: urls.sort((a, b) => arxiv(b) - arxiv(a)),
      routes: routes.filter(r => route_queries[r].length), route_queries, queries: origins,
      direct_queries: [...new Set(direct.map(hit => hit.query))], citation_paths,
      auto_read: priorMatch || analogyMatch, ...(analogy && { analogy }), score: signals.score, signals,
      best_query, best_rank: best.rank, query_terms: words,
      title_terms: words.filter(inTitle), matched_terms: words.filter(word => inTitle(word) || inAbstract(word)) };
    if (priorMatch) for (const q of route_queries.prior) prior.get(q)!.push({ work: ranked, rank: ranks.get(q)! });
    if (analogyMatch) for (const q of route_queries.analogy) inspiration.get(q)!.push({ work: ranked, rank: ranks.get(q)! });
    if (!ranked.auto_read) for (const route of ranked.routes) pending[route].push({ work: ranked, rank: best.rank });
  }
  const selected = new Set<RankedWork>();
  const seenMethods = new Set<string>();
  const unseen = (item: NonNullable<RankedWork['analogy']>) => Number(item.mechanism.some(s => !seenMethods.has(s.concept)));
  const compareAnalogy = (a: Entry, b: Entry) => {
    const x = a.work.analogy!, y = b.work.analogy!;
    return x.unverified_constraints.length - y.unverified_constraints.length
      || Number(y.same_sentence) - Number(x.same_sentence)
      || Number(y.comparison === 'other_method') - Number(x.comparison === 'other_method')
      || unseen(y) - unseen(x) || a.rank - b.rank;
  };
  const comparePrior = (a: Entry, b: Entry) => b.work.score! - a.work.score! || a.rank - b.rank;
  function interleave(cursors: Iterator<RankedWork>[]) {
    while (selected.size < top) {
      const before = selected.size;
      for (const cursor of cursors) {
        let next = cursor.next();
        while (!next.done && selected.has(next.value)) next = cursor.next();
        if (next.done) continue;
        selected.add(next.value);
        for (const signal of next.value.analogy?.mechanism ?? []) seenMethods.add(signal.concept);
        if (selected.size >= top) break;
      }
      if (selected.size === before) break;
    }
  }
  interleave([rotate(prior, selected, comparePrior), rotate(inspiration, selected, compareAnalogy)]);
  interleave(routes.map(route => pending[route].sort((a, b) => a.rank - b.rank).map(item => item.work).values()));
  return [...selected];
}

const rawWork = (hit: Hit) => hit.abstract ? { ...hit.work, abstract: hit.abstract } : hit.work;

// One page in each direction. The provider accepts up to 100 IDs joined by |.
// Resolve a multi-seed match from an actual edge, never from batch membership.
async function oneHop(shortlist: RankedWork[], direct: Hit[], limit: number, request: typeof fetch) {
  const perDirection = Math.min(100, limit);
  const seeds = shortlist.map(work => ({ id: workId(work.url), queries: work.queries })).filter(seed => seed.id);
  const references = new Map(seeds.map(seed => [seed.id, new Set<string>()]));
  for (const hit of direct) {
    const set = references.get(workId(hit.work.url));
    if (set) for (const id of hit.references ?? []) set.add(id);
  }
  const ids = new Set<string>();
  const lists = [...references.values()].map(set => set.values());
  while (ids.size < perDirection && lists.length) {
    for (let i = 0; i < lists.length && ids.size < perDirection;) {
      const next = lists[i]!.next();
      if (next.done) lists.splice(i, 1);
      else { ids.add(next.value); i++; }
    }
  }
  async function expand(direction: Direction, filter: string) {
    const batch: Batch = { query: '', hits: [] };
    if (filter) {
      try { await collect(batch, perDirection, request, direction === 'citing', filter); }
      catch (error) { batch.error = error instanceof Error ? error.message : String(error); }
    }
    for (const hit of batch.hits) {
      const id = workId(hit.work.url);
      const cited = new Set(hit.references);
      hit.paths = seeds.filter(seed => direction === 'references'
        ? references.get(seed.id)!.has(id) : cited.has(seed.id) || seeds.length === 1)
        .map(seed => ({ seed: seed.id, direction, queries: seed.queries }));
    }
    const linked = batch.hits.filter(hit => hit.paths!.length);
    const report = { direction, filter, works: batch.hits.map(hit => ({ ...rawWork(hit), citation_paths: hit.paths! })),
      unlinked: batch.hits.length - linked.length, ...(batch.error && { error: batch.error }),
      ...(!filter && { skipped: seeds.length ? '种子未返回可用的参考文献 ID' : '无有效 OpenAlex 种子' }) };
    return { linked, report };
  }
  const batches = await Promise.all([
    expand('references', ids.size ? 'ids.openalex:' + [...ids].join('|') : ''),
    expand('citing', seeds.length ? 'cites:' + seeds.map(seed => seed.id).join('|') : ''),
  ]);
  return { linked: batches.flatMap(batch => batch.linked),
    report: { seeds, limit_per_direction: perDirection, batches: batches.map(batch => batch.report),
      limitations: '仅追溯首轮短名单一跳。每方向一页，参考文献按种子轮取。索引可能缺漏，未能关联种子的结果仅供查看。' } };
}

// Search results are leads only. No evidence, read or review event is recorded.
export async function searchWorks(queries: string[], request: typeof fetch = fetch,
  options: Profile & { limit?: number; top?: number; idea?: string; analogyQueries?: string[]; citations?: boolean } = {}) {
  const { limit = 50, top = 8 } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('--limit 需要 1–500 的整数');
  if (!Number.isInteger(top) || top < 1 || top > 50) throw new Error('--top 需要 1–50 的整数');
  const seen = new Map<string, Batch>();
  function register(values: string[]) {
    const result = new Set<string>();
    for (const raw of values) {
      const query = raw.trim().replace(/\s+/g, ' ');
      if (!query) continue;
      const key = normalized(query);
      if (!seen.has(key)) seen.set(key, { query, hits: [] });
      result.add(seen.get(key)!.query);
    }
    return [...result];
  }
  const route_queries = { prior: register(queries), analogy: register(options.analogyQueries ?? []) };
  const batches = [...seen.values()];
  if (!batches.length) throw new Error('至少需要一个非空检索词');

  const queue = batches.values();
  async function worker() {
    for (const batch of queue) {
      try { await collect(batch, limit, request, options.citations); }
      catch (error) { batch.error = error instanceof Error ? error.message : String(error); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, batches.length) }, worker));
  const hits = batches.flatMap(batch => batch.hits);
  const screen = makeScreen([options.idea ?? '', ...route_queries.prior], options);
  let groups = groupWorks(hits);
  let shortlist = shortlistWorks(groups, route_queries, top, screen);
  const expansion = options.citations ? await oneHop(shortlist, hits, limit, request) : undefined;
  if (expansion?.linked.length) {
    hits.push(...expansion.linked);
    groups = groupWorks(hits);
    shortlist = shortlistWorks(groups, route_queries, top, screen);
  }
  const results = batches.map(({ hits: rows, ...batch }) => ({ ...batch, works: rows.map(rawWork) }));
  const failed = results.filter(row => row.error !== undefined).length;
  const stats = {
    queries: results.length, successful_queries: results.length - failed, failed_queries: failed,
    retrieved: hits.length, unique: groups.length, duplicates: hits.length - groups.length, shortlisted: shortlist.length,
  };
  return { provider: 'OpenAlex' as const, screening: screen.profile, route_queries, results, shortlist, stats,
    ...(expansion && { citations: expansion.report }) };
}
