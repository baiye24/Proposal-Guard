import path from 'node:path';
import type { Research } from './brief.js';
import { evidenceRecords, object, snapshotsById } from './evidence.js';
import { readJson, readJsonIfExists, type projectPaths } from './util.js';

// These ratings are supplied by the reader after checking the paper. No abstract
// points are carried forward. The novelty rubric applies to a design, not a paper.
const weights = { structure: 25, technique: 25, mapping: 20, feasibility: 15, evidence: 5 };
export type Transfer = {
  variables: string; boundary: string;
  ratings: Record<keyof typeof weights, number | null>;
};

export function emptyTransfer(): Transfer {
  return { variables: '', boundary: '',
    ratings: { structure: null, technique: null, mapping: null, feasibility: null, evidence: null } };
}

type Paths = ReturnType<typeof projectPaths>;
type Run = { candidate?: string; change?: string; searches: { query: string; hits: number; error?: string }[] };
const defined = (s?: string) => !!s?.trim();
const rated = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 5;

export function assess(paths: Paths, id: string, research = readJson<Research>(paths.research),
  sources = snapshotsById(evidenceRecords(paths.root, id))) {
  const draft = research.innovation;
  const papers = (draft?.readings ?? []).map(note => {
    const source = object(sources.get(note.fetch_event_id)?.payload);
    const ref = { title: note.title, id: note.fetch_event_id };
    const check = note.assessment;
    if (source.material_kind !== 'full_text' || !check ||
        ![note.locator, note.mechanism, note.assumptions, note.limit, note.result, note.transfer,
          check.variables, check.boundary].every(defined)) {
      return { ...ref, transfer: null, status: '待核对全文和映射' };
    }
    let transfer = 0;
    for (const key of Object.keys(weights) as (keyof typeof weights)[]) {
      const rating = check.ratings?.[key];
      if (!rated(rating)) return { ...ref, transfer: null, status: '待完成分项判断' };
      transfer += rating * weights[key] / 5;
    }
    const incompatible = check.ratings.feasibility === 0 || check.ratings.mapping === 0;
    return { ...ref, transfer, ratings: check.ratings, status: incompatible ? '仅作对照' : '已评估' };
  });
  const complete = new Set(papers.filter(p => p.transfer !== null).map(p => p.id));
  const transferable = new Set(papers.filter(p => p.status === '已评估').map(p => p.id));
  const history = new Map<string, Run | null>();
  const candidates = (draft?.candidates ?? []).filter(c => defined(c.name)).map(c => {
    const pending = (status: string) => ({ name: c.name, innovation: null, status });
    if (!c.source_refs?.length || !c.source_refs.every(ref => transferable.has(ref))) {
      return pending('待确认融合来源的可迁移性');
    }
    const rows = [...new Map((c.recheck ?? []).filter(row => defined(row.query)).map(row => [row.query, row])).values()];
    if (!rows.length) return pending('待检索融合后的机制');
    const runs = new Set<string>();
    let hasComparison = false;
    for (const row of rows) {
      if (!row.run_id || !/^[0-9a-f-]{36}$/i.test(row.run_id) || !defined(row.finding)) return pending('待二次检索或判读');
      if (!history.has(row.run_id)) {
        const record = readJsonIfExists<Run>(path.join(paths.directory, 'literature', row.run_id + '.json'));
        history.set(row.run_id, record && { candidate: record.candidate, change: record.change, searches: record.searches });
      }
      const run = history.get(row.run_id);
      const result = run?.searches.find(search => search.query === row.query);
      if (run?.candidate !== c.name || run.change !== c.change || !result || result.error) return pending('待补查当前方案');
      if (result.hits > 0 && row.evidence_refs?.length) hasComparison = true;
      runs.add(row.run_id);
    }
    const references = rows.flatMap(row => row.evidence_refs ?? []);
    const revision = c.revision;
    if (!hasComparison || !references.every(ref => complete.has(ref)) || !revision ||
        ![revision.closest, revision.overlap, revision.delta, revision.decision, c.experiment].every(defined) ||
        !rated(revision.increment)) return pending('待精读近邻、说明差异及对照实验');
    return { name: c.name, innovation: 2 * revision.increment, status: '本轮差异评估', runs: [...runs] };
  });
  return { papers, candidates };
}
