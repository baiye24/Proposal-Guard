import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Knowledge } from './knowledge.js';

const api = 'https://insightpro-api.einsia.ai/api/v1';
const maxBytes = 64 * 1024 * 1024;
type Row = Record<string, unknown>;
const object = (x: unknown): x is Row => !!x && typeof x === 'object' && !Array.isArray(x);
const field = (x: unknown) => typeof x === 'string' ? x.trim() : '';
const list = (x: unknown): unknown[] => Array.isArray(x) ? x : [];

function normalize(row: Row): Knowledge {
  // The Hugging Face tables retain the full nested record as a JSON string.
  const nested = typeof row.entry_json === 'string' ? JSON.parse(row.entry_json) : row.entry_json;
  const r = object(nested) ? { ...nested, ...row } : row;
  const id = field(r.id), kind = r.kind, domain = field(r.domain_id) || field(r.unit);
  const statement = field(r.statement);
  if (!id || !domain || !statement || (kind !== 'problem' && kind !== 'insight')) {
    throw new Error('Invalid InsightPro entry. Expected id, unit/domain_id, kind and statement.');
  }
  const papers = new Set(list(r.supporting_paper_ids ?? r.supporting_papers)
    .map(String).filter(p => /^\d+$/.test(p)));
  const tags = list(r.techniques).map(t => field(object(t) ? t.name : t)).filter(Boolean);
  const scope = field(r.scope);
  const conditions = [...new Set([scope, field(r.conditions)].filter(Boolean))].join('\n');
  const mechanism = field(r.mechanism) || undefined;
  // first_seen refers to an individual supporting paper, not to the whole entry.
  return {
    id, kind, domain, topic: scope || tags[0] || statement, statement, origin: 'InsightPro',
    sources: [`${api}/entries/${encodeURIComponent(id)}`, ...Array.from(papers, p => `${api}/papers/${p}`)],
    ...(kind === 'problem' ? { cause: mechanism } : { mechanism }),
    conditions: conditions || undefined, tags: [...new Set(tags)]
  };
}

function* entries(value: unknown): Generator<Knowledge> {
  if (Array.isArray(value)) {
    for (const row of value) yield* entries(row);
  } else if (object(value)) {
    if (value.ok === false) throw new Error('InsightPro API returned an error.');
    if ('data' in value) yield* entries(value.data);
    else if ('rows' in value) yield* entries(value.rows); // Hugging Face dataset viewer
    else if ('row' in value) yield* entries(value.row);
    else if (Array.isArray(value.insights) || Array.isArray(value.problems)) {
      yield* entries(list(value.insights));
      yield* entries(list(value.problems));
    } else yield normalize(value);
  } else throw new Error('Invalid InsightPro JSON.');
}

async function* local(input: string): AsyncGenerator<Knowledge> {
  const files = (await stat(input)).isDirectory()
    ? (await readdir(input, { withFileTypes: true }))
      .filter(f => f.isFile() && /\.jsonl?$/i.test(f.name) && f.name !== 'manifest.json')
      .map(f => join(input, f.name)).sort()
    : [input];
  let remaining = maxBytes;
  for (const file of files) {
    const info = await stat(file);
    if (!info.isFile() || (remaining -= info.size) < 0) throw new Error('Expected InsightPro JSON/JSONL files up to 64 MiB combined.');
    const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    const blocks = /\.jsonl$/i.test(file) ? text.split('\n') : [text];
    for (const block of blocks) if (block.trim()) yield* entries(JSON.parse(block));
  }
}

async function* online(domain: string, limit: number): AsyncGenerator<Knowledge> {
  if (!/^[\w-][\w.-]*$/.test(domain)) throw new Error('Online InsightPro import requires a domain ID.');
  const signal = AbortSignal.timeout(60_000);
  let remaining = maxBytes;
  const pages = ['insight', 'problem'].map(kind => ({ kind, after: '', done: false, cursors: new Set<string>() }));
  let count = 0;
  while (count < limit && pages.some(page => !page.done)) {
    const active = pages.filter(page => !page.done);
    const size = Math.min(100, Math.ceil((limit - count) / active.length));
    for (const page of active) {
      const { kind, after, cursors } = page;
      const url = new URL(`${api}/domains/${domain}/${kind}s`);
      url.searchParams.set('limit', String(Math.min(size, limit - count)));
      if (after) url.searchParams.set('after', after);
      const response = await fetch(url, { signal, redirect: 'error' });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`InsightPro ${domain}/${kind}s HTTP ${response.status}`);
      }
      const chunks: Uint8Array[] = [];
      for await (const chunk of response.body) {
        if ((remaining -= chunk.length) < 0) throw new Error('InsightPro response exceeds 64 MiB.');
        chunks.push(chunk);
      }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!result?.ok || !Array.isArray(result.data) || typeof result.page?.has_more !== 'boolean') {
        throw new Error('Invalid InsightPro API page.');
      }
      for (const entry of entries(result.data)) {
        if (entry.kind !== kind || entry.domain !== domain) throw new Error('Unexpected InsightPro domain or kind.');
        yield entry;
        if (++count === limit) return;
      }
      page.done = !result.page.has_more;
      if (page.done) continue;
      page.after = field(result.page.next_after);
      if (!page.after || cursors.has(page.after) || !result.data.length) throw new Error('Invalid InsightPro pagination cursor.');
      cursors.add(page.after);
    }
  }
}

export async function importInsightPro(input: string, domain: string, limit: number): Promise<Knowledge[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error('InsightPro limit must be 1–1000.');
  const groups: Record<Knowledge['kind'], Knowledge[]> = { insight: [], problem: [] };
  const seen = new Set<string>();
  for await (const entry of input === 'online' ? online(domain, limit) : local(input)) {
    if ((domain && entry.domain !== domain) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const group = groups[entry.kind];
    if (group.length < limit) group.push(entry);
    if (groups.insight.length >= Math.ceil(limit / 2) && groups.problem.length >= Math.floor(limit / 2)) break;
  }
  // The official entries.jsonl places all insights before all problems.
  const out: Knowledge[] = [];
  for (let i = 0; i < limit && out.length < limit; i++) {
    if (groups.insight[i]) out.push(groups.insight[i]!);
    if (groups.problem[i]) out.push(groups.problem[i]!);
  }
  if (!out.length) throw new Error(`No InsightPro entries found for ${domain || input}.`);
  return out.slice(0, limit);
}
