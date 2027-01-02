import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { ProjectState, Verdict } from './types.js';
import {
  captureDesignManifest, completeDelivery, currentDesignVerdict, hasLimitationScope, reconcileDelivery, staleDependencies,
} from './core/approval.js';
import { Ledger } from './core/ledger.js';
import { designBrief } from './core/brief.js';
import { assess } from './core/assessment.js';
import { discovery, discoveryCommand } from './core/discovery.js';
import { searchLiterature, study } from './core/study.js';
import { validateDesign } from './core/design.js';
import { evidenceCommand, evidenceMetadata, fetchEvidenceSource, parseEvidenceOptions, saveEvidence, validateResearch } from './core/evidence.js';
import { loadHealth } from './core/health.js';
import { clearBindings, createProposal, getProposal, isActive, listProposals, recoverProposal, reopenProposal, setBinding, transition } from './core/proposal.js';
import { freezeReviewInputs, proposalReviewDir, reviewAuditReport, reviewSummary, validateReviews, verifyLiveReviewInputs } from './core/review.js';
import { failToDesign } from './core/state.js';
import { ensureProjectDirs, now, projectPaths, proposalPaths, uuid, withLock } from './core/util.js';
import { argv, command, flag, hostArg, print } from './args.js';

type Paths = ReturnType<typeof ensureProjectDirs>;

function researchIssues(paths: Paths, state: ProjectState): string[] {
  return validateResearch(paths.root, state.proposal_id!, paths.research);
}

function review(paths: Paths, state: ProjectState): void {
  if (state.stage !== 'design' && state.stage !== 'review') throw new Error('review 需要 design 或 review 阶段');
  const file = fs.realpathSync.native(path.resolve(process.cwd(), flag('--design') ?? path.join(paths.designs, 'design.yaml')));
  const relative = path.relative(fs.realpathSync.native(paths.designs), file);
  if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) throw new Error('设计包必须位于当前提案的 designs 目录内');
  const issues = researchIssues(paths, state);
  if (issues.length) throw new Error(issues.join('；'));
  const result = validateDesign(file, { root: paths.root, proposalId: state.proposal_id! });
  if (!result.ok || result.soft_violations.length) {
    print(result);
    process.exitCode = 1;
    return;
  }
  if (state.stage === 'review' && result.hash !== state.design_hash) {
    throw new Error('本批次已冻结其他设计。请先使用 reset --confirm --reason <理由> 重开设计。');
  }
  const next: ProjectState = { ...state, stage: 'review', design_hash: result.hash, design_path: file };
  const raw = fs.readFileSync(file);
  const record = freezeReviewInputs(paths, next, raw);
  transition(paths, next, 'design.reviewed', record);
  print({ ...record, review_dir: proposalReviewDir(paths, next), validation: result });
}

function verdict(paths: Paths, state: ProjectState): void {
  if (state.stage !== 'review') throw new Error('verdict 需要 review 阶段');
  const requested = flag('--status');
  if (!requested) throw new Error('请明确给出 verdict --status。只读检查使用 review-report --summary。');
  if (requested !== 'approved' && requested !== 'limited' && requested !== 'revise' && requested !== 'blocked') {
    throw new Error(`未知裁决状态：${requested}`);
  }
  const design = validateDesign(state.design_path!, { root: paths.root, proposalId: state.proposal_id! });
  let versionIssue: string | undefined;
  try { verifyLiveReviewInputs(paths, state, fs.readFileSync(state.design_path!)); }
  catch (error) { versionIssue = error instanceof Error ? error.message : String(error); }
  const versionOK = design.hash === state.design_hash && !versionIssue;
  const proposedApproval = requested === 'approved' || requested === 'limited';
  const reviews = validateReviews(paths, state);
  const scope = flag('--limitation')?.trim();
  const limitations = scope ? [scope] : [];
  const limited = requested === 'limited' || reviews.limited || !!scope;
  const checks = [
    { id: 'design', passed: versionOK && design.ok && !design.soft_violations.length,
      detail: versionOK ? [...design.issues, ...design.hard_violations, ...design.soft_violations].join('；') || '设计与证据校验通过' : versionIssue ?? '当前输入与冻结版本不同' },
    { id: 'reviews', passed: !reviews.errors.length, detail: reviews.errors.join('；') || '评审记录完整' },
  ];
  if (proposedApproval && limited && !hasLimitationScope(scope)) {
    checks.push({ id: 'scope', passed: false, detail: '限用裁决需要 --limitation 明确适用范围。' });
  }
  const status: Verdict['status'] = requested === 'blocked' ? 'blocked'
    : checks.some(check => !check.passed) ? 'revise' : proposedApproval && limited ? 'limited' : requested;
  const eligible = status === 'approved' || status === 'limited';
  const manifestBefore = eligible ? captureDesignManifest(paths, state, reviews.audit_digest) : undefined;
  if (eligible && captureDesignManifest(paths, state) !== manifestBefore) {
    throw new Error('裁决期间审批材料变更，请重新核对');
  }
  const result: Verdict = {
    version: 1, proposal_id: state.proposal_id!, review_batch: state.review_batch, design_hash: state.design_hash!,
    status, checks, external_family: reviews.external, external_family_unknown: reviews.author_family_unknown,
    independence: reviews.independence,
    limitations, limitation_reasons: reviews.limitation_reasons, created_at: now(),
    ...(eligible ? { manifest_hash: manifestBefore } : {}),
  };
  const output = { ...result, reviews_digest: reviews.reviews_digest, review_warnings: reviews.warnings };
  // A failed approval request is not a decision to discard the review batch.
  if (!eligible && proposedApproval) {
    print({ ...output, recorded: false, stage: state.stage });
    process.exitCode = 1;
    return;
  }
  const next: ProjectState = eligible ? { ...state, verdict: result, stage: state.kind === 'design' ? 'completed' : 'implementation' }
    : { ...failToDesign(state, '评审未通过'), verdict: undefined, delivery: undefined, review_batch: uuid() };
  if (status === 'blocked') next.stage = 'blocked';
  transition(paths, next, 'gate.verdict', { verdict: result, review_audit_digest: reviews.audit_digest });
  if (next.stage === 'completed') clearBindings(paths, state.proposal_id!);
  print({ ...output, recorded: true, stage: next.stage });
}

function bind(project: Paths, state: ProjectState): void {
  const session = flag('--session-id');
  const host = hostArg();
  if (!session || host === 'all') throw new Error('绑定需要 --host <宿主> --session-id <会话>');
  if (!isActive(state)) throw new Error('只有活动提案可以绑定会话');
  setBinding(project, host, session, { proposal_id: state.proposal_id!, active: true, pending: true });
}

export async function runProposalCommand(): Promise<void> {
  if (['install', 'uninstall', 'install-skill', 'uninstall-skill', 'doctor'].includes(command)) {
    throw new Error('独立 Skill 不管理宿主或安装配置，请使用完整版 proposal-guard CLI。');
  }
  if (command === '--help' || command === 'help') {
    const search = '[--query <prior> ...] [--analogy <problem> ...] [--goal <aliases>] [--constraint <aliases>] [--method <aliases>] [--structure <aliases>] [--limit 50] [--top 8] [--citations] [--asta]';
    print({ commands: ['start [--idea <problem> [--observation <text> ...]] [--kind design|implementation]', 'directions --idea <problem> [--observation <text> ...]',
      'search ' + search, 'study --proposal <id> ' + search + ' [--url <paper> ...] [--papers 3] [--candidate <name>]',
      'knowledge [--input rows.json | --proposal <id> [--domain <name> --topic <topic>] | --insightpro online|<path> --domain <id>] [--limit N]',
      'directions --idea <problem> [--until YYYY] [--limit N] [--reviews votes.json]',
      'blueprint --card <id> (--idea <problem> | --proposal <id>) [--adopt <name> --baseline <text>]',
      'reconstruct --idea <problem> --until YYYY [--limit N] [--target target.json [--judgments scored.json]]',
      'assess', 'brief', 'status', 'evidence import|fetch|read|excerpt',
      'advance --to design', 'review', 'review-report [--summary]', 'verdict --status approved|limited|revise|blocked [--limitation <text>]',
      'verify --final', 'complete', 'reset --confirm --reason <text>', 'pause', 'resume', 'cancel', 'archive', 'recover', 'attach'],
      selector: '--proposal <id>' });
    return;
  }
  if (['knowledge','directions','blueprint','reconstruct'].includes(command)) {
    print(await discoveryCommand(projectPaths(process.cwd()),command,argv.slice(1)));
    return;
  }
  const input = command === 'start' ? parseArgs({ args: argv.slice(1), options: {
    idea: { type: 'string' }, observation: { type: 'string', multiple: true },
    kind: { type: 'string' }, host: { type: 'string' }, 'session-id': { type: 'string' },
  } }).values : {};
  const observations = input.observation?.map(text => text.trim()) ?? [];
  if (observations.some(text => !text)) throw new Error('--observation 不能为空');
  if (command === 'search' || command === 'study') {
    const { values } = parseArgs({ args: argv.slice(1), options: {
      query: { type: 'string', multiple: true }, limit: { type: 'string' }, top: { type: 'string' },
      proposal: { type: 'string' }, candidate: { type: 'string' }, papers: { type: 'string' },
      url: { type: 'string', multiple: true },
      method: { type: 'string', multiple: true }, structure: { type: 'string', multiple: true },
      analogy: { type: 'string', multiple: true }, goal: { type: 'string', multiple: true },
      constraint: { type: 'string', multiple: true }, citations: { type: 'boolean' }, asta: { type: 'boolean' },
    } });
    const options = { limit: Number(values.limit ?? 50), top: Number(values.top ?? 8),
      methods: values.method, structures: values.structure, analogyQueries: values.analogy,
      goals: values.goal, constraints: values.constraint, citations: values.citations, asta: values.asta };
    if (command === 'study') {
      const result = await study(projectPaths(process.cwd()), values.proposal, {
        ...options, queries: values.query ?? [], urls: values.url ?? [],
        papers: Number(values.papers ?? 3), candidate: values.candidate,
      });
      print(result);
      if (!result.skipped && !result.articles.length && !result.searches.some(row => !row.error || row.hits)) process.exitCode = 1;
    } else {
      if (values.proposal || values.candidate || values.url || values.papers) throw new Error('提案全文检索请用 study');
      const result = await searchLiterature(values.query ?? [], options);
      print(result);
      if (!result.stats.retrieved && result.results.every(row => row.error)) process.exitCode = 1;
    }
    return;
  }
  // Excerpt values can be verbatim CLI documentation, including "--proposal".
  const evidenceArgs = argv.slice(1);
  const selector = command === 'evidence'
    ? evidenceArgs.findIndex((value, i) => value === '--proposal' && (i === 0 || i % 2 === 1)) : -1;
  const selected = command !== 'evidence' ? flag('--proposal') : selector < 0 ? undefined : evidenceArgs[selector + 1];
  if (selector >= 0) {
    if (!selected || selected.startsWith('--')) throw new Error('--proposal 缺少参数');
    evidenceArgs.splice(selector, 2);
  }
  if (command === 'status' && !selected) {
    const project = projectPaths(process.cwd());
    const list = () => print({ proposals: listProposals(project), ledger: new Ledger(project.ledger).verify(), health: loadHealth(project.health) });
    if (fs.existsSync(project.guard)) withLock(path.join(project.guard, 'project.lock'), list);
    else list();
    return;
  }
  const project = command === 'start' ? ensureProjectDirs(process.cwd()) : projectPaths(process.cwd());
  const lock = path.join(project.guard, 'project.lock');
  if (command === 'evidence' && evidenceArgs[0] === 'fetch') {
    const { state, paths } = getProposal(project, selected);
    const url = flag('--url');
    if (!url) throw new Error('evidence fetch 需要 --url');
    const source = { ...await fetchEvidenceSource(url), ...evidenceMetadata(parseEvidenceOptions(evidenceArgs.slice(1))) };
    withLock(path.join(paths.directory, 'state.lock'), () => {
      const current = getProposal(project, state.proposal_id!).state;
      if (!isActive(current) || current.blocked_reason === 'paused') throw new Error('当前提案不可写入证据');
      print(saveEvidence(project.root, state.proposal_id!, source));
    });
    return;
  }
  if (command === 'recover') {
    if (!selected) throw new Error('recover 需要 --proposal <id>');
    const paths = proposalPaths(project.root, selected);
    print({ state: withLock(path.join(paths.directory, 'state.lock'), () => recoverProposal(paths, selected)) });
    return;
  }
  const target = command === 'start' ? undefined : getProposal(project, selected);
  withLock(target ? path.join(target.paths.directory, 'state.lock') : lock, () => {
    if (command === 'start') {
      const kind = input.kind ?? 'design';
      if (kind !== 'design' && kind !== 'implementation') throw new Error('--kind 必须是 design 或 implementation');
      if (flag('--session-id') && hostArg() === 'all') throw new Error('绑定需要 --host <宿主>');
      const idea = input.idea?.trim();
      const guidance = idea ? discovery(project,idea,observations) : undefined;
      const { paths, state } = createProposal(project, kind, idea, observations);
      if (flag('--session-id')) bind(project, state);
      print({ state, research: paths.research, designs: paths.designs, design: path.join(paths.designs, 'design.yaml'),
        guidance });
      return;
    }
    const { paths, state } = getProposal(project, target?.state.proposal_id ?? selected);
    if (state.blocked_reason === 'paused' && !['status', 'resume', 'cancel', 'review-report'].includes(command)) throw new Error('提案已暂停，请先运行 resume');
    switch (command) {
      case 'assess':
        print(assess(paths, state.proposal_id!));
        break;
      case 'brief':
        process.stdout.write(designBrief(paths, state.proposal_id!));
        break;
      case 'status': {
        let current = false;
        let reason: string | undefined;
        if (state.verdict) {
          try { currentDesignVerdict(paths, state); current = true; }
          catch (error) { reason = error instanceof Error ? error.message : String(error); }
        }
        const stale = state.verdict && !current ? staleDependencies(paths, state) : undefined;
        print({ state, design_approval: state.verdict ? { current, reason, stale } : null,
          research: paths.research, designs: paths.designs, design: state.design_path ?? path.join(paths.designs, 'design.yaml') });
        break;
      }
      case 'attach':
        bind(project, state);
        print({ state });
        break;
      case 'advance': {
        if (flag('--to') !== 'design' || state.stage !== 'research') throw new Error('advance --to design 仅适用于研究阶段');
        const errors = researchIssues(paths, state);
        if (errors.length) throw new Error(errors.join('；'));
        const next = { ...state, stage: 'design' as const };
        transition(paths, next, 'gate.advance');
        print({ state: next });
        break;
      }
      case 'review':
        review(paths, state);
        break;
      case 'verdict':
        verdict(paths, state);
        break;
      case 'review-report': {
        const reviewBatch = flag('--review-batch');
        const designHash = flag('--design-hash');
        if (!!reviewBatch !== !!designHash) throw new Error('查阅历史评审需要同时指定 --review-batch 和 --design-hash');
        const targetReview = { ...state, ...(reviewBatch ? { review_batch: reviewBatch, design_hash: designHash } : {}) };
        const report = argv.includes('--summary') ? reviewSummary(paths, targetReview) : reviewAuditReport(paths, targetReview);
        const verdicts = new Ledger(paths.ledger).records().filter(({ kind: event, payload }) => {
          const row = payload as { verdict?: Verdict } | null;
          return event === 'gate.verdict' && row?.verdict?.proposal_id === state.proposal_id &&
            row?.verdict?.review_batch === targetReview.review_batch && row?.verdict?.design_hash === targetReview.design_hash;
        });
        const sameDesign = state.verdict?.review_batch === targetReview.review_batch && state.verdict?.design_hash === targetReview.design_hash;
        print({ report, verdicts, ...(sameDesign ? { delivery: state.delivery } : {}) });
        break;
      }
      case 'verify': {
        if (!argv.includes('--final')) throw new Error('使用 verify --final 核对实施提案');
        const delivery = reconcileDelivery(paths, state, flag('--scope'));
        transition(paths, { ...state, stage: 'reconciled', delivery }, 'gate.verify', { delivery });
        print(delivery);
        break;
      }
      case 'complete': {
        const delivery = completeDelivery(paths, state);
        const next: ProjectState = { ...state, stage: delivery.outcome === 'matched' ? 'committed' : 'implementation', delivery };
        transition(paths, next, 'gate.commit', { delivery });
        if (next.stage === 'committed') clearBindings(project, state.proposal_id!);
        else process.exitCode = 1;
        print({ state: next });
        break;
      }
      case 'evidence':
        if (!isActive(state)) throw new Error('终态提案只保留历史证据');
        print(evidenceCommand(paths.root, state.proposal_id!, evidenceArgs, process.cwd()));
        break;
      case 'pause':
        if (!isActive(state)) throw new Error('只有活动提案可以暂停');
        transition(paths, { ...state, blocked_reason: 'paused' }, 'gate.pause');
        print({ paused: true });
        break;
      case 'resume':
        if (state.blocked_reason === 'paused') transition(paths, { ...state, blocked_reason: null }, 'gate.resume');
        print({ paused: false });
        break;
      case 'cancel':
        if (!isActive(state)) throw new Error('只有活动提案可以取消');
        transition(paths, { ...state, stage: 'cancelled', blocked_reason: flag('--reason') ?? null }, 'gate.cancel');
        clearBindings(project, state.proposal_id!);
        print({ proposal_id: state.proposal_id, stage: 'cancelled' });
        break;
      case 'archive': {
        if (isActive(state)) throw new Error('请先完成或取消提案再归档');
        const next = state.archived_at ? state : { ...state, archived_at: now() };
        if (!state.archived_at) transition(paths, next, 'gate.archive');
        print({ state: next });
        break;
      }
      case 'reset': {
        const reason = flag('--reason');
        if (!reason || !argv.includes('--confirm')) throw new Error('使用 reset --confirm --reason <理由> 重新评审');
        print({ state: reopenProposal(paths, state, reason) });
        break;
      }
      default:
        throw new Error(`unknown command: ${command}`);
    }
  });
}
