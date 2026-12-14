interface Work {
  title: string;
  year: number | null;
  url: string;
  doi?: string;
}

export interface RankedWork extends Work {
  abstract?: string;
  fulltext_urls: string[];
  queries: string[];
  score: number;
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

function rankWork(group: Hit[], termsByQuery: Map<string, string[]>) {
  const representative = group.find(hit => hit.abstract) ?? group[0]!;
  const { work, abstract } = representative;
  const doi = work.doi ?? group.find(hit => hit.work.url === work.url && hit.work.doi)?.work.doi;
  const inTitle = containsTerm(work.title);
  const inAbstract = containsTerm(abstract ?? '');
  const scores = group.map(hit => {
    const words = termsByQuery.get(hit.query)!;
    const title_terms = words.filter(inTitle);
    const matched_terms = words.filter(word => inTitle(word) || inAbstract(word));
    // A retrieval heuristic only. Neither access nor citation counts affect the score.
    const score = (60 * title_terms.length + 30 * matched_terms.length) / (words.length || 1) + 10 / hit.rank;
    return { score, best_query: hit.query, best_rank: hit.rank, query_terms: words, title_terms, matched_terms };
  });
  scores.sort((a, b) => b.score - a.score);
  const best = scores.find(item => item.matched_terms.length) ?? scores[0]!;
  const urls = [...new Set(group.flatMap(hit => hit.fulltext_urls))];
  const arxiv = (url: string) => Number(url.startsWith('https://arxiv.org/'));
  const ranked: RankedWork = { ...work, ...(doi ? { doi } : {}), ...(abstract ? { abstract } : {}),
    fulltext_urls: urls.sort((a, b) => arxiv(b) - arxiv(a)), queries: [...new Set(group.map(hit => hit.query))],
    ...best, score: Math.round(best.score * 100) / 100 };
  return { ranked, scores };
}

function shortlistWorks(groups: Hit[][], batches: Batch[], top: number) {
  const termsByQuery = new Map(batches.map(({ query }) => [query, terms(query)]));
  const directions = new Map<string, { score: number; work: RankedWork }[]>();
  const unmatched: RankedWork[] = [];
  for (const group of groups) {
    const { ranked: work, scores } = rankWork(group, termsByQuery);
    if (!work.matched_terms.length) unmatched.push(work);
    for (const { best_query: query, score, matched_terms } of scores) {
      if (!matched_terms.length) continue;
      if (!directions.has(query)) directions.set(query, []);
      directions.get(query)!.push({ score, work });
    }
  }
  // Rank within each query, then interleave by rounds. A shared paper gets only one slot.
  const queues = [...directions.values()].map(rows => rows.sort((a, b) => b.score - a.score).values());
  const selected = new Set<RankedWork>();
  while (selected.size < top) {
    const round = queues.flatMap(queue => {
      for (let next = queue.next(); !next.done; next = queue.next()) {
        if (!selected.has(next.value.work)) return [next.value];
      }
      return [];
    });
    if (!round.length) break;
    for (const { work } of round.sort((a, b) => b.score - a.score)) selected.add(work);
  }
  return [...selected, ...unmatched.sort((a, b) => a.best_rank - b.best_rank)].slice(0, top);
}

// Search results are leads only. No evidence, read or review event is recorded.
export async function searchWorks(queries: string[], request: typeof fetch = fetch,
  options: { limit?: number; top?: number } = {}) {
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
  const shortlist = shortlistWorks(groups, batches, top);
  const results = batches.map(({ hits: rows, ...batch }) => ({ ...batch, works: rows.map(hit => hit.work) }));
  const failed = results.filter(row => row.error !== undefined).length;
  const stats = {
    queries: results.length, successful_queries: results.length - failed, failed_queries: failed,
    retrieved: hits.length, unique: groups.length, duplicates: hits.length - groups.length, shortlisted: shortlist.length,
  };
  return { provider: 'OpenAlex' as const, results, shortlist, stats };
}
