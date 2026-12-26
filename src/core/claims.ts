import path from 'node:path';
import type { Candidate } from './brief.js';
import { readJsonIfExists, sha256, type projectPaths } from './util.js';

// The text and conditions describe a contribution. The delta and comparisons
// are findings, so writing them after a search must not invalidate that search.
export type Contribution = {
  id: string; text: string; conditions?: string; depends_on?: string[]; queries: string[]; delta?: string;
};
const labels = { full: '完整覆盖', partial: '部分重合', different: '机制有别', unknown: '证据不足' };
export type Comparison = {
  claim_id: string; ref: string; locator: string; coverage: keyof typeof labels; reason: string; supplement?: boolean;
};
type Run = {
  proposal_id: string; run_id: string; candidate?: string; change?: string;
  signatures?: Record<string, string>;
  searches: { query: string; hits: number; error?: string; prior?: boolean; claim_ids?: string[] }[];
  articles?: { note_id: string; via?: string; source: { fetch_event_id: string };
    direct_queries?: string[]; prior_queries?: string[]; work_id?: string }[];
};
type Paths = ReturnType<typeof projectPaths>;

export function lookupRuns(paths: Paths, id: string) {
  const cache = new Map<string, Run | null>();
  return (key?: string) => {
    if (!key || !/^[0-9a-f-]{36}$/i.test(key)) return null;
    if (!cache.has(key)) {
      const data = readJsonIfExists<Run>(path.join(paths.directory, 'literature', key + '.json'));
      // Drop the potentially large raw abstracts once the provenance is indexed.
      cache.set(key, data?.proposal_id === id && data.run_id === key ? {
        proposal_id: id, run_id: key, candidate: data.candidate, change: data.change,
        signatures: data.signatures, searches: data.searches, articles: data.articles,
      } : null);
    }
    return cache.get(key);
  };
}

export const cleanQuery = (s: string) => s.trim().replace(/\s+/g, ' ');
export const queryKey = (s: string) => cleanQuery(s).normalize('NFKC').toLowerCase();

export function planClaims(candidate: Candidate, lookup: ReturnType<typeof lookupRuns>) {
  const claims = candidate.claims ?? [];
  const byId = new Map(claims.map(c => [c.id, c]));
  const signatures = new Map<string, string>();
  const visiting = new Set<string>();
  function signature(id: string): string {
    const done = signatures.get(id);
    if (done) return done;
    if (visiting.has(id)) throw new Error('创新点依赖成环：' + id);
    const claim = byId.get(id);
    if (!claim) throw new Error('未找到依赖的创新点：' + id);
    visiting.add(id);
    const deps = [...new Set(claim.depends_on)].sort().map(dep => [dep, signature(dep)]);
    const stamp = sha256(JSON.stringify([candidate.baseline, claim.text.trim(), claim.conditions?.trim() ?? '', deps]));
    visiting.delete(id);
    signatures.set(id, stamp);
    return stamp;
  }
  if (byId.size !== claims.length || claims.some(c => !c.id?.trim() || !c.text?.trim())) {
    throw new Error('创新点需要非空且不重复的 id 和非空的 text');
  }
  for (const claim of claims) signature(claim.id);
  const pending = new Map<string, string>();
  const entries = claims.map(claim => {
    const queries = new Map((claim.queries ?? []).filter(q => q.trim()).map(q => [queryKey(q), cleanQuery(q)]));
    const checks = [...queries].map(([key, query]) => {
      // A shared query can be run for a newly added claim. Keep the previous
      // result for siblings when they were not included in the new run.
      const history = (candidate.recheck ?? []).filter(r => {
        if (!r.run_id || queryKey(r.query) !== key) return false;
        const run = lookup(r.run_id);
        return run?.candidate === candidate.name && run.signatures?.[claim.id] === signatures.get(claim.id)
          && run.searches.some(s => queryKey(s.query) === key && s.prior && !s.error && s.claim_ids?.includes(claim.id));
      });
      const row = history.at(-1);
      if (!row) pending.set(key, query);
      return { query, row, history: history.map(r => ({ row: r, run: lookup(r.run_id)! })) };
    });
    return { claim, checks };
  });
  return { entries, signatures: Object.fromEntries(signatures), pending: [...pending.values()] };
}

type Plan = ReturnType<typeof planClaims>;
type Match = Comparison & { query: string; title?: string; origin: string; issue?: string; run_id: string; historical: boolean };
export function assessClaims(plan: Plan, complete: Set<string>, titles: Map<string, string>) {
  const rows = plan.entries.map(({ claim, checks }) => {
    const comparisons: Match[] = [];
    const missing: string[] = [];
    const pending: string[] = [];
    const findings: { query: string; text: string; run_id: string }[] = [];
    for (const { query, row, history } of checks) {
      if (!row) { missing.push(query); continue; }
      if (!row.finding?.trim()) pending.push(query);
      else findings.push({ query, text: row.finding, run_id: row.run_id! });
      // A refresh can return a different shortlist. Do not erase established
      // prior art unless the reader revises the comparison of that source.
      const latest = new Map<string, Match>();
      for (const { row: previous, run } of history) for (const item of previous.comparisons ?? []) {
        if (item.claim_id !== claim.id) continue;
        const same = (q: string) => queryKey(q) === queryKey(query);
        const article = run.articles?.find(a => a.note_id === item.ref && a.prior_queries?.some(same));
        let origin = '未对应本轮命中';
        if (article) {
          origin = article.direct_queries?.some(same) ? '本式命中' : '一跳追引';
          if (article.via === 'url') origin += '、指定链接补读';
          if (article.note_id !== article.source.fetch_event_id) origin += '、复用笔记';
        } else if (item.supplement === true) origin = '另行补读';
        const issue = !article && item.supplement !== true ? origin
          : !complete.has(item.ref) ? '缺少可核对的全文笔记'
          : !item.locator?.trim() || !item.reason?.trim() || !Object.hasOwn(labels, item.coverage) ? '缺少原文位置、覆盖判断或理由'
          : undefined;
        latest.set(item.ref, { ...item, query, title: titles.get(item.ref), origin, issue,
          run_id: run.run_id, historical: previous !== row });
      }
      for (const m of latest.values()) if (!m.historical || m.coverage === 'full') comparisons.push(m);
    }
    const valid = comparisons.filter(m => !m.issue && m.coverage !== 'unknown');
    const full = valid.filter(m => m.coverage === 'full');
    const matched = valid.some(m => m.origin !== '另行补读');
    const ready = checks.length > 0 && !missing.length && !pending.length && matched &&
      !comparisons.some(m => m.issue) && (full.length > 0 || !!claim.delta?.trim());
    return { id: claim.id, text: claim.text, conditions: claim.conditions, depends_on: claim.depends_on ?? [],
      queries: checks.map(c => c.query), missing, pending, comparisons, findings, ready,
      covered_by: [...new Set(full.map(m => m.ref))],
      delta: full.length ? '' : claim.delta?.trim() ?? '',
      status: full.length ? '单篇已覆盖' : !checks.length ? '待填写检索式' : missing.length ? '待补查'
        : pending.length ? '待判读' : !matched ? '证据不足' : ready ? '尚有可测差异' : '待补齐对照或差异' };
  });
  const index = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    if (row.covered_by.length || row.depends_on.length < 2) continue;
    const components = row.depends_on.map(id => index.get(id)!.covered_by);
    if (components.every(refs => refs.length)) {
      const shared = components[0]!.some(ref => components.every(refs => refs.includes(ref)));
      row.status = (shared ? '同一来源含各组件' : '组件分散已有') + '，组合' + row.status;
    }
  }
  const remaining = rows.filter(row => !row.covered_by.length);
  const ready = rows.every(row => row.ready);
  return { rows, pending_queries: plan.pending, ready, reuse: ready && !remaining.length,
    remaining: remaining.filter(row => row.ready).map(r => ({ id: r.id, delta: r.delta })) };
}

export function claimBrief(matrix: ReturnType<typeof assessClaims>, cite: (refs: string[]) => string) {
  const cell = (text: string) => text.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();
  const out = ['', '#### 创新点与先例', '', '| 编号 | 主张与适用条件 | 依赖 | 判读 | 剩余差异 |',
    '| --- | --- | --- | --- | --- |'];
  for (const row of matrix.rows) {
    out.push('| ' + [row.id, [row.text, row.conditions].filter(Boolean).join(' · '), row.depends_on.join('、') || '—',
      row.status, row.covered_by.length ? '复用' : row.ready ? row.delta : '待确认'].map(cell).join(' | ') + ' |');
  }
  out.push('');
  for (const row of matrix.rows) {
    for (const finding of row.findings) out.push('- ' + row.id + ' 补查「' + finding.query + '」　' + finding.text);
    for (const m of row.comparisons) {
      out.push('- ' + row.id + '「' + m.query + '」' + (m.historical ? '历史批次 · ' : '') + m.origin + ' · ' + (m.title || m.ref) + '（' + (m.locator || '位置待补') +
        '）' + (m.issue || labels[m.coverage]) + '　' + m.reason + '　' + cite([m.ref]));
    }
    if (row.missing.length) out.push('- ' + row.id + ' 待补查　' + row.missing.join('、'));
    if (row.pending.length) out.push('- ' + row.id + ' 待判读　' + row.pending.join('、'));
  }
  if (matrix.reuse) out.push('- 已有先例覆盖所列贡献，建议直接复用。');
  else if (matrix.remaining.length) out.push('- 可保留的差异　' + matrix.remaining.map(r => r.id + ' ' + r.delta).join('、'));
  return out;
}
