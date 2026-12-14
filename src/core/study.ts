import path from 'node:path';
import type { Reading, Research } from './brief.js';
import { saveEvidence } from './evidence.js';
import { fetchPaper, paperUrls } from './paper.js';
import { getProposal } from './proposal.js';
import { searchWorks } from './search.js';
import type { Profile } from './screen.js';
import { emptyTransfer } from './assessment.js';
import { now, type projectPaths, readJson, uuid, withLock, writeJson } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
type Options = Profile & { queries: string[]; urls: string[]; limit?: number; top?: number; papers: number; candidate?: string };

function draftFor(paths: Paths, candidate?: string) {
  const research = readJson<Research>(paths.research);
  const draft = research.innovation;
  if (!draft) throw new Error('study 用于 start --idea 创建的提案');
  const design = candidate ? draft.candidates.find(item => item.name === candidate) : undefined;
  if (candidate && !design) throw new Error('请用 --candidate 指定 research.json 中的候选方案名称');
  return { research, draft, design };
}

// Keep network and parsing outside the proposal lock. Record each run separately so that
// subsequent searches can refine the baseline without replacing the first-round evidence.
export async function study(project: Paths, proposal: string | undefined, options: Options) {
  const { paths, state } = getProposal(project, proposal);
  const id = state.proposal_id!;
  const editable = () => {
    const live = getProposal(project, id).state;
    if (live.blocked_reason === 'paused' || !['research', 'design'].includes(live.stage)) {
      throw new Error('请在调研或设计阶段运行 study');
    }
    return draftFor(paths, options.candidate);
  };
  const { design, draft: initial } = editable();
  const { papers, urls } = options;
  if (!Number.isInteger(papers) || papers < 1 || papers > 20 || urls.length > papers) {
    throw new Error('--papers 为 1–20 的整数，且不能少于指定的 URL 数');
  }
  const queries = options.queries.length || urls.length ? options.queries
    : design?.recheck.map(row => row.query).filter(Boolean) ?? [];
  if (!queries.length && !urls.length) throw new Error('请提供 --query、--url 或候选方案已填写的 recheck 检索式');
  const report = queries.length ? await searchWorks(queries, fetch, { ...options,
    idea: [initial.idea, initial.goal, design?.change].join(' '),
    methods: [...(initial.screening?.methods ?? []), ...(options.methods ?? [])],
    structures: [...(initial.screening?.structures ?? []), ...(options.structures ?? [])],
  }) : undefined;
  const queue = [
    ...urls.map(url => ({ title: '', url, fulltext_urls: paperUrls(url) })),
    ...(report?.shortlist ?? []).filter(work => work.score !== null),
  ];
  const failures: { work: string; reason: string }[] = [];
  const acquired: { paper: Awaited<ReturnType<typeof fetchPaper>>; title: string }[] = [];
  const tried = new Set<string>();
  for (const item of queue) {
    if (acquired.length >= papers) break;
    const errors: string[] = [];
    let success = false;
    for (const address of item.fulltext_urls) {
      if (tried.has(address)) continue;
      tried.add(address);
      try {
        const paper = await fetchPaper(address);
        if (!acquired.some(entry => entry.paper.evidence.original_sha256 === paper.evidence.original_sha256)) {
          acquired.push({ paper, title: item.title || paper.title || item.url });
        }
        for (const other of item.fulltext_urls) tried.add(other);
        success = true;
        break;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    if (!success && (errors.length || !item.fulltext_urls.length)) {
      failures.push({ work: item.title || item.url, reason: errors.join(' / ') || '没有公开全文链接' });
    }
  }
  const runId = uuid();
  const record = path.join(paths.directory, 'literature', runId + '.json');
  return withLock(path.join(paths.directory, 'state.lock'), () => {
    const { research, draft, design: candidate } = editable();
    const readings = draft.readings ??= [];
    const articles = acquired.map(({ paper, title }) => {
      const { source } = saveEvidence(project.root, id, paper.evidence);
      const note: Reading = { title, fetch_event_id: source.fetch_event_id, locator: '', mechanism: '',
        assumptions: '', result: '', limit: '', transfer: '', assessment: emptyTransfer() };
      const previous = readings.find(row => row.original_sha256 === source.original_sha256);
      if (!previous) readings.push({ ...note, original_sha256: source.original_sha256 });
      return { title, source, note_id: previous?.fetch_event_id ?? source.fetch_event_id,
        file: path.join(project.root, source.snapshot_path), pages: paper.pages, sections: paper.sections };
    });
    const searches = report?.results.map(({ query, works, error }) => ({ query, hits: works.length, error })) ?? [];
    if (candidate) for (const { query, error, hits } of searches) {
      if (error && !hits) continue;
      const pending = candidate.recheck.find(row => row.query === query && !row.run_id && !row.finding);
      if (pending) pending.run_id = runId;
      else candidate.recheck.push({ query, run_id: runId, finding: '', evidence_refs: [] });
    }
    const screened = report?.shortlist.filter(work => work.score !== null).length;
    const summary = { proposal_id: id, run_id: runId, candidate: options.candidate, change: design?.change, created_at: now(), screened,
      ...(screened === 0 && { guidance: '摘要未匹配技术或数学结构。检查 record 里的原始摘要，补充 --method、--structure 同义词或用 --url 指定原文。' }),
      searches, stats: report?.stats, articles, failures, record, research: paths.research };
    writeJson(record, { ...summary, report });
    writeJson(paths.research, research);
    return summary;
  });
}
