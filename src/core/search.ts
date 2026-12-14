interface Work {
  title: string;
  year: number | null;
  url: string;
  doi?: string;
}

interface SearchResult {
  query: string;
  works: Work[];
  error?: string;
}

// Search results are leads only. No evidence, read or review event is recorded.
export async function searchWorks(queries: string[], request: typeof fetch = fetch) {
  const seen = new Set<string>();
  const results: SearchResult[] = [];
  for (const raw of queries) {
    const query = raw.trim().replace(/\s+/g, ' ');
    const key = query.toLowerCase();
    if (!query || seen.has(key)) continue;
    seen.add(key);
    results.push({ query, works: [] });
  }
  if (!results.length) throw new Error('至少需要一个非空检索词');

  // Workers share the iterator so a slow query does not hold up the next batch.
  const queue = results.values();
  async function worker() {
    for (const result of queue) {
      const url = new URL('https://api.openalex.org/works');
      url.searchParams.set('search', result.query);
      url.searchParams.set('per_page', '5');
      url.searchParams.set('select', 'id,title,doi,publication_year');
      try {
        const response = await request(url, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as { results?: unknown[] };
        if (!Array.isArray(data?.results)) throw new Error('OpenAlex 响应缺少结果列表');
        for (const row of data.results.slice(0, 5)) {
          if (!row || typeof row !== 'object') continue;
          const { title, id, publication_year, doi } = row as Record<string, unknown>;
          if (typeof title !== 'string' || !title.trim() || typeof id !== 'string' || !id.trim()) continue;
          result.works.push({
            title: title.trim(), url: id.trim(),
            year: typeof publication_year === 'number' && Number.isInteger(publication_year) ? publication_year : null,
            ...(typeof doi === 'string' && doi.trim() ? { doi: doi.trim() } : {}),
          });
        }
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, results.length) }, worker));
  return { provider: 'OpenAlex' as const, results };
}
