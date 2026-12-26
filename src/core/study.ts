import path from 'node:path';
import type { Reading, Research } from './brief.js';
import { saveEvidence } from './evidence.js';
import { fetchPaper, paperUrls } from './paper.js';
import { getProposal } from './proposal.js';
import { searchWorks, type RankedWork } from './search.js';
import { lookupRuns, planClaims, queryKey } from './claims.js';
import { searchSnippets } from './asta.js';
import type { Profile } from './screen.js';
import { emptyTransfer } from './assessment.js';
import { now, type projectPaths, readJson, uuid, withLock, writeJson } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
type SearchOptions = Profile & { analogyQueries?: string[]; limit?: number; top?: number; idea?: string; citations?: boolean; asta?: boolean };
type Options = SearchOptions & { queries: string[]; urls: string[]; papers: number; candidate?: string };

export async function searchLiterature(queries: string[], options: SearchOptions):
    Promise<Awaited<ReturnType<typeof searchWorks>> & { asta?: Awaited<ReturnType<typeof searchSnippets>> }> {
  const report = await searchWorks(queries, fetch, options);
  // Only explicit public search strings leave the project. Snippets are leads,
  // never entries in the reading queue or grounds for a novelty judgment.
  const asta = options.asta ? await searchSnippets(report.results.map(row => row.query),
    Math.min(options.top ?? 8, options.limit ?? 50)) : undefined;
  return { ...report, asta };
}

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
  const plan = design?.claims?.length ? planClaims(design, lookupRuns(paths, id)) : undefined;
  const explicit = !!(options.queries.length || options.analogyQueries?.length || urls.length);
  const queries = explicit ? options.queries : plan?.pending ?? design?.recheck.map(row => row.query).filter(Boolean) ?? [];
  const search = queries.length || options.analogyQueries?.length;
  if (!search && !urls.length) {
    if (plan && plan.entries.every(e => e.checks.length)) {
      return { skipped: true, proposal_id: id, candidate: options.candidate, research: paths.research,
        searches: [], articles: [], failures: [], guidance: '当前创新点已有检索记录。用 assess 查看待判读项，需要刷新时显式指定 --query。',
        record: '', run_id: '', screened: 0, stats: undefined };
    }
    throw new Error('请提供 --query、--analogy、--url 或候选的公开检索式');
  }
  const report = search ? await searchLiterature(queries, { ...options,
    idea: [initial.idea, initial.goal, design?.change].join(' '),
    methods: [...(initial.screening?.methods ?? []), ...(options.methods ?? [])],
    structures: [...(initial.screening?.structures ?? []), ...(options.structures ?? [])],
    goals: [...(initial.screening?.goals ?? []), ...(options.goals ?? [])],
    constraints: [...(initial.screening?.constraints ?? []), ...(options.constraints ?? [])],
  }) : undefined;
  const queue = [
    ...urls.map(url => {
      const fulltext_urls = paperUrls(url);
      const work = report?.shortlist.find(w => w.fulltext_urls.some(link => fulltext_urls.includes(link)));
      return { title: work?.title ?? '', url, fulltext_urls, work, via: 'url' };
    }),
    ...(report?.shortlist ?? []).filter(work => work.auto_read).map(work => ({ ...work, via: 'search', work })),
  ];
  const failures: { work: string; reason: string }[] = [];
  const acquired: { paper: Awaited<ReturnType<typeof fetchPaper>>; title: string; via: string; work?: RankedWork }[] = [];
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
          acquired.push({ paper, title: item.title || paper.title || item.url, via: item.via, work: item.work });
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
    const articles = acquired.map(({ paper, title, via, work }) => {
      const { source } = saveEvidence(project.root, id, paper.evidence);
      const note: Reading = { title, fetch_event_id: source.fetch_event_id, locator: '', mechanism: '',
        assumptions: '', result: '', limit: '', transfer: '', assessment: emptyTransfer() };
      const previous = readings.find(row => row.original_sha256 === source.original_sha256);
      if (!previous) readings.push({ ...note, original_sha256: source.original_sha256 });
      return { title, source, note_id: previous?.fetch_event_id ?? source.fetch_event_id, via,
        work_id: work?.url, prior_queries: work?.route_queries.prior ?? [], analogy_queries: work?.route_queries.analogy ?? [],
        direct_queries: work?.direct_queries ?? [], citation_paths: work?.citation_paths ?? [],
        file: path.join(project.root, source.snapshot_path), pages: paper.pages, sections: paper.sections };
    });
    const searches = report?.results.map(({ query, works, error }) => ({
      query, hits: works.length, error, prior: report.route_queries.prior.includes(query),
      analogy: report.route_queries.analogy.includes(query),
      claim_ids: plan?.entries.filter(e => e.checks.some(check => queryKey(check.query) === queryKey(query) &&
        (explicit || !check.row))).map(e => e.claim.id),
    })) ?? [];
    if (candidate) for (const { query, error, hits, prior } of searches) {
      if (!prior || (error && !hits)) continue;
      candidate.recheck ??= [];
      const pending = candidate.recheck.find(row => queryKey(row.query) === queryKey(query) && !row.run_id && !row.finding);
      if (pending) pending.run_id = runId;
      else candidate.recheck.push({ query, run_id: runId, finding: '', evidence_refs: [] });
    }
    const screened = report?.shortlist.filter(work => work.auto_read).length;
    const summary = { skipped: false, proposal_id: id, run_id: runId, candidate: options.candidate, change: design?.change, created_at: now(), screened,
      ...(screened === 0 && { guidance: '未找到符合自动选读条件的摘要。检查原句，补充目标或方法同义词，或用 --url 指定原文。' }),
      routes: report?.route_queries, asta: report?.asta?.map(({query, snippets, error}) => ({query, count: snippets.length, error})),
      citations: report?.citations?.batches.map(({direction, works, error}) => ({direction, count: works.length, error})),
      searches, stats: report?.stats, articles, failures, record, research: paths.research };
    writeJson(record, { ...summary, signatures: plan?.signatures, report });
    writeJson(paths.research, research);
    return summary;
  });
}
