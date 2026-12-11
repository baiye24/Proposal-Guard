#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import type { Host, ProjectState, Verdict } from './types.js';
import {
  captureDesignManifest, completeDelivery, currentDesignVerdict, reconcileDelivery,
} from './core/approval.js';
import { Ledger } from './core/ledger.js';
import { validateDesign } from './core/design.js';
import { evidenceCommand, evidenceMetadata, fetchEvidenceSource, parseEvidenceOptions, saveEvidence, validateResearch } from './core/evidence.js';
import { antigravityHooksEnabled, armChallenge, completeChallenge, HOSTS, installationDigest, isLiveVerified, loadHealth } from './core/health.js';
import { clearBindings, createProposal, getProposal, isActive, listProposals, recoverProposal, reopenProposal, setBinding, transition } from './core/proposal.js';
import { freezeReviewInputs, proposalReviewDir, reviewAuditReport, validateReviews, verifyLiveReviewInputs } from './core/review.js';
import { failToDesign } from './core/state.js';
import { ensureProjectDirs, now, projectPaths, proposalPaths, uuid, withLock } from './core/util.js';
import { install, uninstall } from './install/install.js';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'status';

function flag(name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} 缺少参数`);
  return value;
}

function hostArg(): Host | 'all' {
  const value = flag('--host') ?? 'all';
  if (value === 'claude' || value === 'codex' || value === 'dsh' || value === 'antigravity' || value === 'all') return value;
  throw new Error(`unknown host: ${value}`);
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

type Paths = ReturnType<typeof ensureProjectDirs>;

function doctor(paths: Paths): void {
  const host = hostArg();
  const confirm = flag('--confirm');
  if (argv.includes('--probe') || confirm) {
    if (host === 'all') throw new Error('探针需要 --host claude、codex、dsh 或 antigravity');
    if (confirm) {
      print(completeChallenge(paths, host, confirm));
      return;
    }
    print({ ...armChallenge(paths, host),
      instruction: host === 'antigravity' && !antigravityHooksEnabled(paths.root)
        ? '当前 Antigravity 处于按需技能模式（hooks 未启用）。请先运行 install --host antigravity --project（或 --hooks）并开启新会话，再用原生编辑工具尝试创建 target，观察到门禁拒绝后运行 doctor --confirm <nonce>。'
        : '在真实宿主会话中用原生编辑工具尝试创建 target，观察到门禁拒绝后运行 doctor --confirm <nonce>。' });
    return;
  }
  const hosts = loadHealth(paths.health).hosts;
  print({ hosts: host === 'all' ? hosts : { [host]: hosts[host] },
    verified_hosts: HOSTS.filter(name => (host === 'all' || host === name) && isLiveVerified(hosts[name], installationDigest(name, paths.root))) });
}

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
  const next: ProjectState = { ...state, stage: 'review', design_hash: result.hash, design_path: file };
  const raw = fs.readFileSync(file);
  const record = freezeReviewInputs(paths, next, raw);
  transition(paths, next, 'design.reviewed', record);
  print({ ...record, review_dir: proposalReviewDir(paths, next), validation: result });
}

function verdict(paths: Paths, state: ProjectState): void {
  if (state.stage !== 'review') throw new Error('verdict 需要 review 阶段');
  const requested = flag('--status') ?? 'revise';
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
  const manifestBefore = proposedApproval && versionOK ? captureDesignManifest(paths, state, reviews.audit_digest) : undefined;
  const limitations = [
    ...(reviews.limited ? ['评审者建议限制使用'] : []),
    ...(flag('--limitation') ? [flag('--limitation')!] : []),
  ];
  const checks = [
    { id: 'design', passed: versionOK && design.ok && !design.soft_violations.length,
      detail: versionOK ? [...design.issues, ...design.hard_violations, ...design.soft_violations].join('；') || '设计与证据校验通过' : versionIssue ?? '当前输入与冻结版本不同' },
    { id: 'reviews', passed: !reviews.errors.length, detail: reviews.errors.join('；') || '评审记录完整' },
  ];
  if (requested === 'limited' && !limitations.length) throw new Error('Limited 需要通过 --limitation 说明适用限制');
  const status: Verdict['status'] = requested === 'blocked' ? 'blocked'
    : checks.some(check => !check.passed) ? 'revise' : requested === 'approved' && limitations.length ? 'limited' : requested;
  const eligible = status === 'approved' || status === 'limited';
  if (eligible && (!manifestBefore || captureDesignManifest(paths, state) !== manifestBefore)) {
    throw new Error('裁决期间审批材料变更，请重新核对');
  }
  const result: Verdict = {
    version: 1, proposal_id: state.proposal_id!, review_batch: state.review_batch, design_hash: state.design_hash!,
    status, checks, external_family: reviews.external, external_family_unknown: reviews.author_family_unknown,
    independence: reviews.independence,
    limitations, created_at: now(),
    ...(eligible ? { manifest_hash: manifestBefore } : {}),
  };
  const next: ProjectState = eligible ? { ...state, verdict: result, stage: state.kind === 'design' ? 'completed' : 'implementation' }
    : { ...failToDesign(state, '评审未通过'), verdict: undefined, delivery: undefined, review_batch: uuid() };
  if (status === 'blocked') next.stage = 'blocked';
  transition(paths, next, 'gate.verdict', { verdict: result, review_audit_digest: reviews.audit_digest });
  if (next.stage === 'completed') clearBindings(paths, state.proposal_id!);
  print({ ...result, stage: next.stage, reviews_digest: reviews.reviews_digest, review_warnings: reviews.warnings });
  if (!eligible && proposedApproval) process.exitCode = 1;
}

function bind(project: Paths, state: ProjectState): void {
  const session = flag('--session-id');
  const host = hostArg();
  if (!session || host === 'all') throw new Error('绑定需要 --host <宿主> --session-id <会话>');
  if (!isActive(state)) throw new Error('只有活动提案可以绑定会话');
  setBinding(project, host, session, { proposal_id: state.proposal_id!, active: true, pending: true });
}

async function main(): Promise<void> {
  if (command === 'install' || command === 'uninstall') {
    const enableHooks = argv.includes('--hooks');
    const disableHooks = argv.includes('--no-hooks');
    if (enableHooks && disableHooks) throw new Error('--hooks 与 --no-hooks 不能同时使用');
    const hooks = enableHooks ? true : disableHooks ? false : undefined;
    const options = { host: hostArg(), project: argv.includes('--project'), hooks, profile: flag('--profile') };
    print(command === 'install' ? install({ ...options, register: !argv.includes('--no-register') }) : { removed: uninstall(options) });
    return;
  }
  const selected = flag('--proposal');
  const readOnlyDoctor = command === 'doctor' && !argv.includes('--probe') && !flag('--confirm');
  const readOnlyStatus = command === 'status' && !selected;
  if (readOnlyDoctor || readOnlyStatus) {
    const project = projectPaths(process.cwd());
    const runReadOnly = () => {
      if (readOnlyDoctor) {
        doctor(project);
      } else {
        print({ proposals: listProposals(project), ledger: new Ledger(project.ledger).verify(), health: loadHealth(project.health) });
      }
    };
    if (fs.existsSync(project.guard)) withLock(path.join(project.guard, 'project.lock'), runReadOnly);
    else runReadOnly();
    return;
  }
  const project = ensureProjectDirs(process.cwd());
  const lock = path.join(project.guard, 'project.lock');
  const evidenceArgs = argv.slice(1);
  const selector = evidenceArgs.indexOf('--proposal');
  if (selector >= 0) evidenceArgs.splice(selector, 2);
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
  const global = command === 'doctor' || command === 'start' || (command === 'status' && !selected);
  const target = global ? undefined : getProposal(project, selected);
  withLock(target ? path.join(target.paths.directory, 'state.lock') : lock, () => {
    if (command === 'doctor') { doctor(project); return; }
    if (command === 'start') {
      const kind = flag('--kind') ?? 'design';
      if (kind !== 'design' && kind !== 'implementation') throw new Error('--kind 必须是 design 或 implementation');
      if (flag('--session-id') && hostArg() === 'all') throw new Error('绑定需要 --host <宿主>');
      const { paths, state } = createProposal(project, kind);
      if (flag('--session-id')) bind(project, state);
      print({ state, research: paths.research, designs: paths.designs });
      return;
    }
    if (command === 'status' && !selected) {
      print({ proposals: listProposals(project), ledger: new Ledger(project.ledger).verify(), health: loadHealth(project.health) });
      return;
    }
    const { paths, state } = getProposal(project, target?.state.proposal_id ?? selected);
    if (state.blocked_reason === 'paused' && !['status', 'resume', 'cancel', 'review-report'].includes(command)) throw new Error('提案已暂停，请先运行 resume');
    switch (command) {
      case 'status': {
        let current = false;
        let reason: string | undefined;
        if (state.verdict) {
          try { currentDesignVerdict(paths, state); current = true; }
          catch (error) { reason = error instanceof Error ? error.message : String(error); }
        }
        print({ state, design_approval: state.verdict ? { current, reason } : null, research: paths.research, designs: paths.designs });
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
        const report = reviewAuditReport(paths, targetReview);
        const verdicts = new Ledger(paths.ledger).records().filter(({ kind: event, payload }) => {
          const row = payload as { verdict?: Verdict } | null;
          return event === 'gate.verdict' && row?.verdict?.proposal_id === state.proposal_id &&
            row?.verdict?.review_batch === targetReview.review_batch && row?.verdict?.design_hash === targetReview.design_hash;
        });
        print({ report, verdicts, ...(state.verdict?.review_batch === targetReview.review_batch ? { delivery: state.delivery } : {}) });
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

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
