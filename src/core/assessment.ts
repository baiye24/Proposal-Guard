import type { Research } from './brief.js';
import { evidenceRecords, object, snapshotBytes, snapshotsById } from './evidence.js';
import { readJson, type projectPaths } from './util.js';
import { assessClaims, lookupRuns, planClaims, queryKey } from './claims.js';
import { analyzeInquiry } from './inquiry.js';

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
const defined = (s?: string) => !!s?.trim();
const rated = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 5;

export function assess(paths: Paths, id: string, research = readJson<Research>(paths.research),
  sources = snapshotsById(evidenceRecords(paths.root, id))) {
  const draft = research.innovation;
  const sourceIds = new Set([...sources.keys()].map(String));
  const inquiry = analyzeInquiry(draft?.observations ?? [], draft?.hypotheses ?? [], sourceIds);
  const papers = (draft?.readings ?? []).map(note => {
    const source = object(sources.get(note.fetch_event_id)?.payload);
    const ref = { title: note.title, id: note.fetch_event_id };
    const check = note.assessment;
    if (source.material_kind !== 'full_text' || !check ||
        ![note.locator, note.mechanism, note.assumptions, note.limit, note.result, note.transfer,
          check.variables, check.boundary].every(defined)) {
      return { ...ref, transfer: null, status: '待核对全文和映射' };
    }
    try { snapshotBytes(paths.root, sources.get(note.fetch_event_id)!); }
    catch { return { ...ref, transfer: null, status: '全文快照缺失或已变更' }; }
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
  const lookup = lookupRuns(paths, id);
  const titles = new Map(papers.map(p => [p.id, p.title]));
  const candidates = (draft?.candidates ?? []).filter(c => defined(c.name)).map(c => {
    const hypotheses = (c.hypothesis_ids ?? []).map(key => {
      const links = inquiry.hypotheses.filter(h => h.id === key);
      return { id: key, status: links.length !== 1 ? '假设编号缺失或重复' :
        links[0]!.refute.length ? '存在反例' : links[0]!.support.length ? '有支持记录' : '待解释' };
    });
    let matrix: ReturnType<typeof assessClaims> | undefined;
    if (c.claims?.length) {
      try { matrix = assessClaims(planClaims(c, lookup), complete, titles); }
      catch (error) {
        return { name: c.name, hypotheses, matrix: undefined, eligible: false, innovation: null, status: error instanceof Error ? error.message : String(error) };
      }
    }
    const canTransfer = !!c.source_refs?.length && c.source_refs.every(ref => transferable.has(ref));
    const detail = { name: c.name, matrix, hypotheses, eligible: !!matrix?.ready && (canTransfer || (matrix.reuse && !c.source_refs?.length)) };
    const pending = (status: string) => ({ ...detail, innovation: null, status });
    if (matrix && !matrix.ready) return pending(matrix.pending_queries.length ? '待补查受影响的创新点' : '待逐项核对原文及剩余差异');
    if (matrix?.reuse) return { ...detail, innovation: 0, status: '所列贡献已覆盖，建议复用' };
    if (!canTransfer) {
      return pending('待确认融合来源的可迁移性');
    }
    const revision = c.revision;
    const canRate = revision && [revision.closest, revision.overlap, revision.delta, revision.decision, c.experiment].every(defined)
      && rated(revision.increment);
    if (matrix) {
      if (!canRate) return pending('已逐项对照，未给出完整的整体评价');
      return { ...detail, innovation: 2 * revision.increment!, status: '本轮差异评估',
        runs: [...new Set(matrix.rows.flatMap(r => r.comparisons.map(m => m.run_id)))] };
    }
    const rows = [...new Map((c.recheck ?? []).filter(row => defined(row.query)).map(row => [queryKey(row.query), row])).values()];
    if (!rows.length) return pending('待检索融合后的机制');
    const runs = new Set<string>();
    let hasComparison = false;
    for (const row of rows) {
      if (!row.run_id || !/^[0-9a-f-]{36}$/i.test(row.run_id) || !defined(row.finding)) return pending('待二次检索或判读');
      const run = lookup(row.run_id);
      const result = run?.searches.find(search => queryKey(search.query) === queryKey(row.query) && search.prior !== false);
      if (run?.candidate !== c.name || run.change !== c.change || !result || result.error) return pending('待补查当前方案');
      if (result.hits > 0 && row.evidence_refs?.length) {
        // Old runs predate per-article query provenance. Keep their original interpretation.
        if (result.prior === undefined || run.articles?.some(a => row.evidence_refs!.includes(a.note_id) &&
            a.prior_queries?.some(q => queryKey(q) === queryKey(row.query)))) hasComparison = true;
      }
      runs.add(row.run_id);
    }
    const references = rows.flatMap(row => row.evidence_refs ?? []);
    if (!hasComparison || !references.every(ref => complete.has(ref)) || !canRate) return pending('待精读近邻、说明差异及对照实验');
    return { ...detail, eligible: true, innovation: 2 * revision.increment!, status: '本轮差异评估', runs: [...runs] };
  });
  return { papers, candidates, inquiry };
}
