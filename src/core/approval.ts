import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import YAML from 'yaml';
import type { DeliveryRecord, ProjectState, Verdict } from '../types.js';
import type { DesignPack } from './design.js';
import { evidenceRecords, object, snapshotBytes, snapshotsById } from './evidence.js';
import { Ledger } from './ledger.js';
import { readFrozenMaterials, validateReviews, verifyLiveReviewInputs } from './review.js';
import { now, projectPaths, sha256 } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
const digest = /^[0-9a-f]{64}$/;
const gitOverrides = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_NAMESPACE'] as const;

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of gitOverrides) delete env[key];
  return env;
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024, env: gitEnv(),
  });
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const real = fs.realpathSync.native(value);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return normalize(left) === normalize(right);
}

function assertRepository(root: string): void {
  const overrides = gitOverrides.filter(key => process.env[key]);
  if (overrides.length) {
    throw new Error(`Git 环境变量 ${overrides.join('、')} 会改变仓库或索引位置，请清除后重试`);
  }
  const top = git(root, ['rev-parse', '--show-toplevel']).trim();
  if (!top || !samePath(top, root)) throw new Error('当前目录不是独立的 Git 仓库根目录，无法核对提交');
}

export function captureDesignManifest(paths: Paths, state: ProjectState, auditDigest?: string): string {
  if (!state.design_path) throw new Error('缺少当前设计文件');
  const frozen = verifyLiveReviewInputs(paths, state, fs.readFileSync(state.design_path));
  return sha256(JSON.stringify({
    proposal_id: state.proposal_id, review_batch: state.review_batch, design_hash: state.design_hash,
    inputs: frozen.input_digest, review: auditDigest ?? validateReviews(paths, state).audit_digest,
  }));
}

export function hasLimitationScope(text?: string): boolean {
  // Older releases stored this generic recommendation in lieu of a scope.
  return !!text?.trim() && text.trim() !== '评审者建议限制使用';
}

export function currentDesignVerdict(paths: Paths, state: ProjectState): Verdict {
  const verdict = state.verdict;
  if (!verdict || !['approved', 'limited'].includes(verdict.status) || verdict.design_hash !== state.design_hash ||
      verdict.proposal_id !== state.proposal_id || verdict.review_batch !== state.review_batch || !digest.test(verdict.manifest_hash ?? '')) {
    throw new Error('缺少当前设计裁决，请运行 review 和 verdict');
  }
  const reviews = validateReviews(paths, state);
  if (reviews.errors.length) throw new Error(reviews.errors.join('；'));
  if (reviews.limited && verdict.status !== 'limited') throw new Error('评审存在使用限制，请重新裁决');
  if (verdict.status === 'limited' && !verdict.limitations?.some(hasLimitationScope)) {
    throw new Error('限用裁决缺少明确适用范围，请重新裁决');
  }
  if (captureDesignManifest(paths, state, reviews.audit_digest) !== verdict.manifest_hash) {
    throw new Error('研究、设计、证据或评审材料已变化，请重新评审');
  }
  assertLedgerAnchor(paths, 'gate.verdict', 'verdict', verdict);
  return verdict;
}

// Keep historical stages and receipts intact. Diagnose affected nodes against the
// frozen graph, never the edited design. Do not infer a cause from an unreadable graph.
export function staleDependencies(paths: Paths, state: ProjectState) {
  try {
    const { design, manifest } = readFrozenMaterials(paths, state);
    const pack: DesignPack = YAML.parse(design);
    const snapshots = snapshotsById(evidenceRecords(paths.root, state.proposal_id!));
    const missing = new Set<string>();
    for (const { record, content_sha256 } of manifest.snapshots) {
      const id = String(object(record.payload).fetch_event_id);
      const live = snapshots.get(id);
      try {
        if (!live || live.hash !== record.hash || sha256(snapshotBytes(paths.root, live)) !== content_sha256) missing.add(id);
      } catch { missing.add(id); }
    }
    if (!missing.size) return { scope: 'approval' };
    const evidence = new Set(pack.evidence.filter(item => missing.has(item.fetch_event_id)).map(item => item.id));
    const affected = new Set<string>();
    for (const claim of pack.claims) {
      const refs = Object.values(claim.evidence_by_axis).flat();
      if (refs.some(id => evidence.has(id)) || claim.counter_evidence?.some(item => evidence.has(item.evidence_id))) {
        affected.add(claim.id);
      }
    }
    const dependents = new Map<string, string[]>();
    for (const item of [...pack.claims, ...pack.artifacts]) {
      for (const id of item.depends_on) {
        const list = dependents.get(id) ?? [];
        list.push(item.id);
        dependents.set(id, list);
      }
    }
    // Set iterators visit newly added entries as well.
    for (const id of affected) for (const next of dependents.get(id) ?? []) affected.add(next);
    return { scope: 'evidence', fetch_event_ids: [...missing], evidence: [...evidence],
      claims: pack.claims.filter(c => affected.has(c.id)).map(c => c.id),
      artifacts: pack.artifacts.filter(a => affected.has(a.id)).map(a => a.id) };
  } catch {
    return { scope: 'unavailable' };
  }
}

function gitHead(root: string): string | null {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).trim();
  } catch (error) {
    if ((error as { status?: number }).status !== 1) throw error;
    return null;
  }
}

function indexTree(root: string): string {
  return git(root, ['write-tree']).trim();
}

export function reconcileDelivery(paths: Paths, state: ProjectState, note?: string): DeliveryRecord {
  if (state.kind !== 'implementation' || !['implementation', 'reconciled'].includes(state.stage)) {
    throw new Error('只有已获设计裁决的实施提案需要 Git 对账');
  }
  assertRepository(paths.root);
  const verdict = currentDesignVerdict(paths, state);
  const base = gitHead(paths.root);
  const tree = indexTree(paths.root);
  const stagedPaths = git(paths.root, ['diff', '--cached', '--name-only', '-z']).split('\0').filter(Boolean);
  if (!stagedPaths.length) throw new Error('请先暂存实施变更');
  if (base !== gitHead(paths.root) || tree !== indexTree(paths.root)) throw new Error('对账期间 Git 暂存区或 HEAD 改变，请重试');
  return {
    proposal_id: state.proposal_id!, verdict_hash: sha256(JSON.stringify(verdict)), approved_design_hash: verdict.design_hash,
    base_commit: base, approved_tree: tree, staged_paths: stagedPaths,
    ...(note ? { scope_note: note } : {}), created_at: now(),
  };
}

export function checkVerifiedApproval(paths: Paths, state: ProjectState): DeliveryRecord {
  const delivery = state.delivery;
  if (state.stage !== 'reconciled' || !delivery || delivery.outcome) throw new Error('请先运行 verify --final 核对当前暂存区');
  assertRepository(paths.root);
  const verdict = currentDesignVerdict(paths, state);
  if (delivery.proposal_id !== state.proposal_id || delivery.approved_design_hash !== state.design_hash ||
      delivery.verdict_hash !== sha256(JSON.stringify(verdict)) ||
      delivery.base_commit !== gitHead(paths.root) || delivery.approved_tree !== indexTree(paths.root)) {
    throw new Error('当前暂存树或 HEAD 与对账记录不同，请重新对账');
  }
  const { attempt: _attempt, ...reconciled } = delivery;
  assertLedgerAnchor(paths, 'gate.verify', 'delivery', reconciled);
  return delivery;
}

function assertLedgerAnchor(paths: Paths, kind: string, field: string, value: object): void {
  const ledger = new Ledger(paths.ledger);
  const { ok, records } = ledger.snapshot();
  if (!ok || !records.some(record => record.kind === kind && record.payload &&
      JSON.stringify((record.payload as Record<string, unknown>)[field]) === JSON.stringify(value))) {
    throw new Error('账本中缺少对应裁决或对账记录');
  }
}

export function completeDelivery(paths: Paths, state: ProjectState): DeliveryRecord {
  const delivery = state.delivery;
  if (state.stage !== 'reconciled' || !delivery || delivery.outcome) throw new Error('没有待确认的 Git 对账记录');
  assertRepository(paths.root);
  const { attempt: _attempt, ...reconciled } = delivery;
  assertLedgerAnchor(paths, 'gate.verify', 'delivery', reconciled);
  const head = gitHead(paths.root);
  if (!head || head === delivery.base_commit) throw new Error('尚未观察到新的 Git 提交');
  const [commit, tree, ...parents] = git(paths.root, ['show', '-s', '--format=%H %T %P', head]).trim().split(/\s+/);
  const parentMatches = delivery.base_commit ? parents.length === 1 && parents[0] === delivery.base_commit : parents.length === 0;
  let approvalInvalidReason: string | undefined;
  try {
    const verdict = currentDesignVerdict(paths, state);
    if (delivery.proposal_id !== state.proposal_id) throw new Error('对账记录不属于当前提案');
    if (delivery.approved_design_hash !== state.design_hash) throw new Error('对账记录的设计版本不是当前设计');
    if (delivery.verdict_hash !== sha256(JSON.stringify(verdict))) throw new Error('对账记录的裁决与当前裁决不同');
  } catch (error) {
    approvalInvalidReason = error instanceof Error ? error.message : String(error);
  }
  return {
    ...delivery, actual_commit: commit!, actual_tree: tree!,
    outcome: approvalInvalidReason ? 'invalid' : parentMatches && delivery.approved_tree === tree ? 'matched' : 'mismatch',
    ...(approvalInvalidReason ? { approval_invalid_reason: approvalInvalidReason } : {}),
  };
}
