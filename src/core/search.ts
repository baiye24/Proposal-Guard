import { makeScreen, type Profile } from './screen.js';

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
  score: number | null;
  signals: ReturnType<ReturnType<typeof makeScreen>['evaluate']>;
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
}

interface Hit {
  work: Work;
  abstract?: string;
  fulltext_urls: string[];
  rank: number;
  query: string;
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

async function collect(batch: Batch, limit: number, request: typeof fetch) {
  const pageSize = Math.min(limit, 100);
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('search', batch.query);
  url.searchParams.set('per_page', String(pageSize));
  url.searchParams.set('select', 'id,title,doi,publication_year,abstract_inverted_index,ids,open_access,best_oa_location,locations');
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

function shortlistWorks(groups: Hit[][], batches: Batch[], top: number, screen: ReturnType<typeof makeScreen>) {
  const termsByQuery = new Map(batches.map(({ query }) => [query, terms(query)]));
  const queues = new Map(batches.map(({ query }) => [query, [] as { work: RankedWork; rank: number }[]]));
  const unverified: RankedWork[] = [];
  for (const group of groups) {
    const { work, abstract } = group.find(hit => hit.abstract) ?? group[0]!;
    const signals = screen.evaluate(abstract);
    const best = group.reduce((a, b) => a.rank <= b.rank ? a : b);
    const words = termsByQuery.get(best.query)!;
    const inTitle = containsTerm(work.title);
    const inAbstract = containsTerm(abstract ?? '');
    const urls = [...new Set(group.flatMap(hit => hit.fulltext_urls))];
    const arxiv = (url: string) => Number(url.startsWith('https://arxiv.org/'));
    const ranked: RankedWork = { ...work, doi: work.doi ?? group.find(h => h.work.url === work.url && h.work.doi)?.work.doi,
      ...(abstract ? { abstract } : {}), fulltext_urls: urls.sort((a, b) => arxiv(b) - arxiv(a)),
      queries: [...new Set(group.map(hit => hit.query))], score: signals.score, signals,
      best_query: best.query, best_rank: best.rank, query_terms: words,
      title_terms: words.filter(inTitle), matched_terms: words.filter(word => inTitle(word) || inAbstract(word)) };
    // Title matches remain visible for auditing. Only abstract signals qualify for automatic reading.
    if (ranked.score === null) unverified.push(ranked);
    else for (const hit of group) queues.get(hit.query)!.push({ work: ranked, rank: hit.rank });
  }
  const order = (a: { work: RankedWork; rank: number }, b: { work: RankedWork; rank: number }) =>
    (b.work.score ?? 0) - (a.work.score ?? 0) || a.rank - b.rank;
  const cursors = [...queues.values()].map(queue => queue.sort(order).values());
  const selected = new Set<RankedWork>();
  while (selected.size < top) {
    const round = cursors.flatMap(queue => {
      for (let next = queue.next(); !next.done; next = queue.next()) {
        if (!selected.has(next.value.work)) return [next.value];
      }
      return [];
    });
    if (!round.length) break;
    for (const { work } of round.sort(order)) selected.add(work);
  }
  return [...selected, ...unverified.sort((a, b) => a.best_rank - b.best_rank)].slice(0, top);
}

// Search results are leads only. No evidence, read or review event is recorded.
export async function searchWorks(queries: string[], request: typeof fetch = fetch,
  options: Profile & { limit?: number; top?: number; idea?: string } = {}) {
  const { limit = 50, top = 8 } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('--limit 需要 1–500 的整数');
  if (!Number.isInteger(top) || top < 1 || top > 50) throw new Error('--top 需要 1–50 的整数');
  const seen = new Set<string>();
  const batches: Batch[] = [];
  for (const raw of queries) {
    const query = raw.trim().replace(/\s+/g, ' ');
    const key = normalized(query);
    if (!query || seen.has(key)) continue;
    seen.add(key);
    batches.push({ query, hits: [] });
  }
  if (!batches.length) throw new Error('至少需要一个非空检索词');

  const queue = batches.values();
  async function worker() {
    for (const batch of queue) {
      try { await collect(batch, limit, request); }
      catch (error) { batch.error = error instanceof Error ? error.message : String(error); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, batches.length) }, worker));
  const hits = batches.flatMap(batch => batch.hits);
  const groups = groupWorks(hits);
  const screen = makeScreen([options.idea ?? '', ...batches.map(row => row.query)], options);
  const shortlist = shortlistWorks(groups, batches, top, screen);
  const results = batches.map(({ hits: rows, ...batch }) => ({ ...batch,
    works: rows.map(hit => hit.abstract ? { ...hit.work, abstract: hit.abstract } : hit.work) }));
  const failed = results.filter(row => row.error !== undefined).length;
  const stats = {
    queries: results.length, successful_queries: results.length - failed, failed_queries: failed,
    retrieved: hits.length, unique: groups.length, duplicates: hits.length - groups.length, shortlisted: shortlist.length,
  };
  return { provider: 'OpenAlex' as const, screening: screen.profile, results, shortlist, stats };
}
