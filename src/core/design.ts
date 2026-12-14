import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { Axis } from '../types.js';
import { AXES } from '../types.js';
import { evidenceRecords, object, snapshotBytes, snapshotsById, sourceIdentity, sourceMetadata, type EvidenceSource } from './evidence.js';
import { sha256 } from './util.js';

type ForceLevel = number | null | 'unknown';
type ForceVector = Record<Axis, ForceLevel>;
type EvidenceRole = 'necessary' | 'supporting' | 'supplementary' | 'counter';
type EvidenceQuote = { evidence_id: string; quote: string; quote_start: number; quote_end: number };

export interface EvidenceLabel {
  annotator: string;
  read_event_id: string;
  force_by_axis: ForceVector;
}

export interface Evidence {
  id: string;
  source_id: string;
  fetch_event_id: string;
  context_start?: number;
  context_end?: number;
  context_window: string;
  context_hash: string;
  labels: EvidenceLabel[];
}

export interface ClaimAnnotation {
  annotator: string;
  read_event_ids: string[];
  force_by_axis: ForceVector;
}

export interface Falsifier {
  observation: string;
  dataset: string;
  baseline: string;
  metric: string;
  failure_condition: string;
  timebox: string;
  decision: string;
}

export type ClaimCategory = 'load_bearing' | 'background_fact' | 'assumption' | 'design_choice';

export interface Claim {
  id: string;
  text: string;
  author: string;
  author_model_family?: string;
  author_force: ForceVector;
  annotations: ClaimAnnotation[];
  category?: ClaimCategory;
  verification?: string;
  alternatives?: string[];
  evidence_by_axis: Record<Axis, string[]>;
  axis_quotes: Partial<Record<Axis, EvidenceQuote>>;
  warrant_by_axis: Partial<Record<Axis, string>>;
  evidence_roles_by_axis?: Partial<Record<Axis, Record<string, {
    role: EvidenceRole; warrant: string; conditions?: string; quote?: EvidenceQuote;
  }>>>;
  counter_evidence?: Array<{ evidence_id: string; issue: string; conditions: string }>;
  falsifier: Falsifier;
  load_bearing: boolean;
  depends_on: string[];
}

export interface Artifact {
  id: string;
  name: string;
  purpose: string;
  kind: string;
  depends_on: string[];
  acceptance_criteria: string[];
  necessity_rationale: string;
}

export interface DesignPack {
  design: { title: string; version: string; problem: string; method: string; scope: string; non_goals: string[] };
  sources: EvidenceSource[];
  claims: Claim[];
  evidence: Evidence[];
  artifacts: Artifact[];
  review_contract: Record<string, unknown>;
}

export interface ValidationResult {
  status: 'pass' | 'needs_review' | 'reject';
  ok: boolean;
  issues: string[];
  hard_violations: string[];
  soft_violations: string[];
  diagnostics: Array<{
    claim_id: string;
    axis: Axis;
    detail: string;
    quote?: string;
    claim_levels: ForceLevel[];
    evidence_levels: Array<{ evidence_id: string; role: EvidenceRole; levels: ForceLevel[]; quote?: string }>;
  }>;
  hash: string;
  core_only: boolean;
}

interface ValidationOptions {
  root?: string;
  proposalId?: string;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isId(value: unknown): value is string {
  return isText(value) && value === value.trim();
}

function ids(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every(isId) && new Set(value).size === value.length ? value : undefined;
}

function isForce(value: unknown): value is ForceVector {
  const fields = object(value);
  return Object.keys(fields).length === AXES.length && AXES.every((axis) => {
    const level = fields[axis];
    return level === null || level === 'unknown'
      || (typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 3);
  });
}

function isSpan(start: unknown, end: unknown, length: number): boolean {
  return typeof start === 'number' && typeof end === 'number'
    && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= length;
}

function excerptStart(evidence: Record<string, unknown>, snapshot: Buffer, excerpt: string): number {
  const bytes = Buffer.from(excerpt);
  if (bytes.toString('utf8') !== excerpt) return -1;
  const { context_start: start, context_end: end } = evidence;
  if (start !== undefined || end !== undefined) {
    return isSpan(start, end, snapshot.length) && snapshot.subarray(start as number, end as number).equals(bytes) ? start as number : -1;
  }
  const first = snapshot.indexOf(bytes);
  return first === snapshot.lastIndexOf(bytes) ? first : -1;
}

function validQuote(quote: Record<string, unknown>, evidence: Record<string, unknown> | undefined): boolean {
  const window = evidence?.context_window;
  return isText(quote.quote) && typeof window === 'string' && isSpan(quote.quote_start, quote.quote_end, window.length)
    && window.slice(quote.quote_start as number, quote.quote_end as number) === quote.quote;
}

export function designEvidenceIds(input: unknown): string[] {
  const pack = object(input);
  const references = new Set<string>();
  for (const value of Array.isArray(pack.claims) ? pack.claims : []) {
    const claim = object(value);
    const axes = object(claim.evidence_by_axis);
    for (const axis of AXES) for (const id of ids(axes[axis]) ?? []) references.add(id);
    for (const counter of Array.isArray(claim.counter_evidence) ? claim.counter_evidence : []) {
      const id = object(counter).evidence_id;
      if (isId(id)) references.add(id);
    }
  }
  return [...new Set((Array.isArray(pack.evidence) ? pack.evidence : []).map(object)
    .filter((ev) => isId(ev.id) && references.has(ev.id))
    .map((ev) => ev.fetch_event_id).filter(isId))];
}

function indexRows(rows: unknown[], kind: string, issues: string[]): Map<string, Record<string, unknown>> {
  const entries = new Map<string, Record<string, unknown>>();
  for (const [index, value] of rows.entries()) {
    const row = object(value);
    if (!isId(row.id)) issues.push(`${kind}[${index}] 缺少有效 ID`);
    else if (entries.has(row.id)) issues.push(`${kind} ID 重复：${row.id}`);
    else entries.set(row.id, row);
  }
  return entries;
}

export function loadDesign(file: string): { pack: DesignPack; raw: string; hash: string } {
  const bytes = fs.readFileSync(file);
  if (!isUtf8(bytes)) throw new Error('设计包必须使用 UTF-8 编码');
  const raw = bytes.toString('utf8');
  return { pack: YAML.parse(raw) as DesignPack, raw, hash: sha256(bytes) };
}

function verifyGraph(graph: Map<string, string[]>, issues: string[]): void {
  const parents = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const [id, deps] of graph) {
    const knownDeps = deps.filter((dep) => graph.has(dep));
    incoming.set(id, knownDeps.length);
    for (const dependency of knownDeps) {
      const dependents = parents.get(dependency) ?? [];
      dependents.push(id);
      parents.set(dependency, dependents);
    }
  }
  const pending = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  for (let index = 0; index < pending.length; index += 1) {
    const id = pending[index]!;
    for (const dependent of parents.get(id) ?? []) {
      const count = incoming.get(dependent)! - 1;
      incoming.set(dependent, count);
      if (count === 0) pending.push(dependent);
    }
  }
  if (pending.length !== graph.size) issues.push('主张或工件依赖关系存在循环');
}

function validateDesignBytes(bytes: Buffer, root: string, proposalId?: string): ValidationResult {
  const issues: string[] = [];
  const hard: string[] = [];
  const soft: string[] = [];
  const diagnostics: ValidationResult['diagnostics'] = [];
  let coreOnly = false;
  const hash = sha256(bytes);
  const result = (): ValidationResult => {
    const status = issues.length || hard.length ? 'reject' : soft.length ? 'needs_review' : 'pass';
    return {
      status, ok: status === 'pass', issues, hard_violations: hard, soft_violations: soft,
      diagnostics, hash, core_only: coreOnly,
    };
  };

  let pack: Record<string, unknown>;
  try {
    if (!isUtf8(bytes)) throw new Error('设计包必须使用 UTF-8 编码');
    pack = object(YAML.parse(bytes.toString('utf8')));
  } catch (error) {
    issues.push(`设计包无法解析：${error instanceof Error ? error.message : String(error)}`);
    return result();
  }
  const design = object(pack.design);
  if (!['title', 'version', 'problem', 'method', 'scope'].every((field) => isText(design[field]))
    || !Array.isArray(design.non_goals) || !design.non_goals.every(isText)) {
    issues.push('design 必须声明 title、version、problem、method、scope 和 non_goals');
  }
  coreOnly = object(pack.review_contract).core_only === true;
  if (!coreOnly) issues.push('review_contract 必须声明 core_only: true');
  if (!Array.isArray(pack.claims) || !pack.claims.length || !Array.isArray(pack.evidence)
    || !Array.isArray(pack.sources) || !Array.isArray(pack.artifacts)) {
    issues.push('顶层必须提供 sources、claims、evidence 和 artifacts，且至少有一条主张');
    return result();
  }

  const sourceRows = indexRows(pack.sources, '来源', issues);
  const evidenceRows = indexRows(pack.evidence, '证据', issues);
  const claims = indexRows(pack.claims, '主张', issues);
  const artifacts = indexRows(pack.artifacts, '工件', issues);
  const verifiedSources = new Map<string, { bytes: Buffer; fetchId: string; hash: string }>();
  const labelsByEvidence = new Map<string, Map<string, EvidenceLabel>>();
  const reads = new Map<unknown, Record<string, unknown>>();
  const excerpts = new Map<string, string>();
  try {
    const records = evidenceRecords(root, proposalId);
    const snapshots = snapshotsById(records);
    for (const record of records) {
      if (record.kind !== 'evidence.read') continue;
      const read = object(record.payload);
      if (!isId(read.read_event_id)) continue;
      if (reads.has(read.read_event_id)) issues.push(`读取事件 ID 重复：${read.read_event_id}`);
      reads.set(read.read_event_id, { ...read, seq: record.seq });
    }
    for (const [id, source] of sourceRows) {
      const record = snapshots.get(source.fetch_event_id);
      const data = object(record?.payload);
      if (!record || !isId(source.fetch_event_id) || !isId(source.snapshot_hash)
        || !sourceIdentity.every(key => source[key] === data[key])
        || !sourceMetadata.every(key => source[key] === undefined || source[key] === data[key])) {
        issues.push(`来源 ${id} 的元数据与本提案抓取或导入事件不一致`);
        continue;
      }
      try {
        verifiedSources.set(id, { bytes: snapshotBytes(root, record), fetchId: source.fetch_event_id, hash: source.snapshot_hash });
      } catch (error) {
        issues.push(`来源 ${id} 无法核对快照：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const [id, ev] of evidenceRows) {
      const source = isId(ev.source_id) ? verifiedSources.get(ev.source_id) : undefined;
      const fetch = snapshots.get(ev.fetch_event_id);
      if (!source || source.fetchId !== ev.fetch_event_id || !fetch) {
        issues.push(`证据 ${id} 必须关联同一个已验证来源和抓取或导入事件`);
        continue;
      }
      const start = isText(ev.context_window) ? excerptStart(ev, source.bytes, ev.context_window) : -1;
      if (!isText(ev.context_window) || ev.context_window.length > 2000 || sha256(ev.context_window) !== ev.context_hash || start < 0) {
        issues.push(`证据 ${id} 的上下文必须与快照截取和 context_hash 一致，且为 1–2000 字符`);
      } else {
        const key = `${source.hash}:${start}:${Buffer.byteLength(ev.context_window)}`;
        const previous = excerpts.get(key);
        if (previous) issues.push(`证据 ${id} 重复使用 ${previous} 的快照原文位置，请直接引用该证据`);
        else excerpts.set(key, id);
      }
      const labels = Array.isArray(ev.labels) ? ev.labels.map(object) : [];
      const accepted = new Map<string, EvidenceLabel>();
      const sessions = new Set<string>();
      if (labels.length !== 2) issues.push(`证据 ${id} 必须恰好两条标签`);
      for (const label of labels) {
        const read = reads.get(label.read_event_id);
        if (!isId(label.annotator) || accepted.has(label.annotator) || !isId(label.read_event_id) || !isForce(label.force_by_axis)) {
          issues.push(`证据 ${id} 标签必须包含不同标注者、读取事件及有效五轴力度`);
        } else if (!read || read.reader_id !== label.annotator || !isId(read.session_id) || sessions.has(read.session_id)
          || Number(read.seq) <= fetch.seq || read.fetch_event_id !== source.fetchId || read.snapshot_hash !== source.hash
          || (read.full_text_delivered ?? read.full_read) !== true || read.read_start !== 0 || read.read_end !== source.bytes.length
          || read.snapshot_bytes !== source.bytes.length) {
          issues.push(`证据 ${id} 的交付事件未绑定该标注者、独立会话及完整快照范围`);
        } else {
          sessions.add(read.session_id);
          accepted.set(label.annotator, {
            annotator: label.annotator, read_event_id: label.read_event_id, force_by_axis: label.force_by_axis,
          });
        }
      }
      labelsByEvidence.set(id, accepted);
    }
  } catch (error) {
    issues.push(`无法核对证据账本：${error instanceof Error ? error.message : String(error)}`);
  }

  const graph = new Map<string, string[]>();
  if (![...claims.values()].some((claim) => claim.load_bearing === true)) issues.push('设计包必须声明至少一条关键主张');
  for (const [id, claim] of claims) {
    const dependencies = ids(claim.depends_on);
    if (!dependencies || dependencies.some((dep) => !claims.has(dep))) issues.push(`主张 ${id} 的依赖必须引用现有主张`);
    graph.set(id, dependencies ?? []);
    if (!isText(claim.text) || !isId(claim.author) || !isForce(claim.author_force)
      || typeof claim.load_bearing !== 'boolean') {
      issues.push(`主张 ${id} 必须声明正文、作者、五轴力度和 load_bearing`);
    }
    const category = claim.category;
    if (category !== undefined && !['load_bearing', 'background_fact', 'assumption', 'design_choice'].includes(String(category))) {
      issues.push(`主张 ${id} 的 category 必须是 load_bearing、background_fact、assumption 或 design_choice`);
    }
    if (category === 'load_bearing' && !claim.load_bearing) issues.push(`主张 ${id} 标为 load_bearing 时必须设置 load_bearing: true`);
    if (claim.load_bearing && category !== undefined && category !== 'load_bearing') {
      issues.push(`关键主张 ${id} 的 category 必须是 load_bearing`);
    }
    if (category === 'background_fact'
      && Object.values(object(claim.evidence_by_axis)).flatMap((value) => ids(value) ?? []).length === 0) {
      issues.push(`背景事实 ${id} 必须引用至少一条证据`);
    }
    if (category === 'assumption' && !isText(claim.verification)) issues.push(`假设 ${id} 必须写明 verification`);
    if (category === 'design_choice' && !(ids(claim.alternatives)?.length)) issues.push(`设计选择 ${id} 必须列出 alternatives`);
    const falsifier = object(claim.falsifier);
    const falsifierFields = ['observation', 'dataset', 'baseline', 'metric', 'failure_condition', 'timebox', 'decision'] as const;
    if (claim.load_bearing && !falsifierFields.every((field) => isText(falsifier[field]))) {
      issues.push(`关键主张 ${id} 的 falsifier 必须说明观察条件、数据、基线、指标、失败条件、时限和处置方式`);
    }

    const annotations: ClaimAnnotation[] = [];
    const rows = Array.isArray(claim.annotations) ? claim.annotations.map(object) : [];
    if (rows.length !== 2) issues.push(`主张 ${id} 必须恰好两条标注`);
    for (const annotation of rows) {
      const readsForAnnotation = ids(annotation.read_event_ids);
      if (!isId(annotation.annotator) || annotation.annotator === claim.author
        || annotations.some((row) => row.annotator === annotation.annotator)
        || !readsForAnnotation || !isForce(annotation.force_by_axis)) {
        issues.push(`主张 ${id} 的标注者必须彼此不同且不是作者，并提交有效的读取事件及五轴力度`);
      } else {
        annotations.push({ annotator: annotation.annotator, read_event_ids: readsForAnnotation, force_by_axis: annotation.force_by_axis });
      }
    }

    const references = new Set<string>();
    let supportsClaim = false;
    const evidenceAxes = object(claim.evidence_by_axis);
    const quotes = object(claim.axis_quotes);
    const warrants = object(claim.warrant_by_axis);
    const rolesByAxis = object(claim.evidence_roles_by_axis);
    for (const axis of AXES) {
      const evIds = evidenceAxes[axis] === undefined ? [] : ids(evidenceAxes[axis]);
      const [a, b] = annotations;
      const authorLevel = isForce(claim.author_force) ? claim.author_force[axis] : undefined;
      const claimLevels = [authorLevel, ...annotations.map((annotation) => annotation.force_by_axis[axis])]
        .filter((level): level is ForceLevel => level !== undefined);
      if (!evIds || evIds.some((evId) => !evidenceRows.has(evId))) {
        issues.push(`主张 ${id} 的 ${axis} 轴证据集合无效或包含不存在的证据`);
        continue;
      }
      const explicitRoles = rolesByAxis[axis] !== undefined;
      const roleRows = object(rolesByAxis[axis]);
      if (explicitRoles && Object.keys(roleRows).some((evidenceId) => !evIds.includes(evidenceId))) {
        issues.push(`主张 ${id} 的 ${axis} 轴证据角色必须引用该轴已有证据`);
      }
      if (!evIds.length) {
        // 兼容旧版无证据背景主张，以 null 显式表示新包的不适用轴。
        const legacyBackground = claim.load_bearing === false && !explicitRoles && isText(warrants[axis]);
        if (quotes[axis] != null || claimLevels.some((level) => typeof level === 'number' && !(level === 0 && legacyBackground))) {
          issues.push(`主张 ${id} 无证据的 ${axis} 轴必须使用 null 或 unknown，且不能包含引句`);
        }
        continue;
      }
      const quote = object(quotes[axis]);
      if ((quotes[axis] !== undefined || !explicitRoles)
        && (!isId(quote.evidence_id) || !evIds.includes(quote.evidence_id) || !validQuote(quote, evidenceRows.get(quote.evidence_id)))) {
        issues.push(`主张 ${id} 的 ${axis} 轴引句必须是所引用证据的非空上下文子串，且偏移一致`);
      }
      if (!explicitRoles && !isText(warrants[axis])) issues.push(`主张 ${id} 的 ${axis} 轴缺少 warrant`);
      const evidenceLevels: ValidationResult['diagnostics'][number]['evidence_levels'] = [];
      for (const evId of evIds) {
        references.add(evId);
        const entry = object(roleRows[evId]);
        const role = explicitRoles ? entry.role : 'supporting';
        if (role !== 'necessary' && role !== 'supporting' && role !== 'supplementary' && role !== 'counter') {
          issues.push(`主张 ${id} 的 ${axis} 轴证据 ${evId} 缺少有效角色`);
          continue;
        }
        const ownQuote = object(entry.quote ?? (quote.evidence_id === evId ? quote : undefined));
        if (explicitRoles && (!isText(entry.warrant) || ownQuote.evidence_id !== evId || !validQuote(ownQuote, evidenceRows.get(evId))
          || (role === 'counter' && !isText(entry.conditions)))) {
          issues.push(`主张 ${id} 的 ${axis} 轴证据 ${evId} 需要核对引句和论据，反对证据还需声明适用条件`);
        }
        evidenceLevels.push({
          evidence_id: evId, role, quote: isText(ownQuote.quote) ? ownQuote.quote : undefined,
          levels: [...(labelsByEvidence.get(evId)?.values() ?? [])].map((label) => label.force_by_axis[axis]),
        });
      }
      const necessary = evidenceLevels.filter(({ role }) => role === 'necessary');
      const supporting = evidenceLevels.filter(({ role }) => role === 'supporting');
      const primary = [...necessary, ...supporting];
      supportsClaim ||= primary.length > 0;
      if (!a || !b || !primary.length || primary.some(({ levels }) => levels.length !== 2)) continue;
      const ceilingFor = ({ levels }: typeof primary[number]): number | undefined => {
        const [first, second] = levels;
        return typeof first === 'number' && typeof second === 'number' && Math.abs(first - second) < 2
          ? Math.min(first, second) : undefined;
      };
      const requiredCeilings = necessary.map(ceilingFor);
      const supportingCeilings = supporting.map(ceilingFor);
      const av = a.force_by_axis[axis];
      const bv = b.force_by_axis[axis];
      const flag = (kind: 'hard' | 'soft', detail: string) => {
        (kind === 'hard' ? hard : soft).push(`${id}/${axis}`);
        diagnostics.push({
          claim_id: id, axis, detail, quote: isText(quote.quote) ? quote.quote : undefined,
          claim_levels: claimLevels, evidence_levels: evidenceLevels,
        });
      };

      if (requiredCeilings.some((value) => value === undefined) || supportingCeilings.some((value) => value === undefined)) {
        flag('soft', '必要证据或任一独立支持证据的标注力度未知、维度不适用或存在分歧');
        continue;
      }
      if (typeof av !== 'number' || typeof bv !== 'number') {
        if (av !== null || bv !== null) flag('soft', '主张标注者未就该轴给出一致的可比较等级');
        continue;
      }
      const supportCeiling = supporting.length
        ? (supportingCeilings as number[]).reduce((highest, level) => Math.max(highest, level), 0) : 3;
      const ceiling = requiredCeilings.reduce<number>((lowest, level) => Math.min(lowest, level ?? lowest), supportCeiling);
      if ((av > ceiling && bv > ceiling) || Math.max(av, bv) >= ceiling + 2) {
        flag('hard', `主张标注超过必要证据和独立支持证据的共同约束 ${ceiling}`);
      } else if ((av > ceiling) !== (bv > ceiling) || Math.abs(av - bv) >= 2) {
        flag('soft', `主张标注存在分歧或超过证据约束 ${ceiling}`);
      }
    }
    if (claim.counter_evidence !== undefined && !Array.isArray(claim.counter_evidence)) {
      issues.push(`主张 ${id} 的 counter_evidence 必须是证据条目列表`);
    }
    for (const counter of Array.isArray(claim.counter_evidence) ? claim.counter_evidence.map(object) : []) {
      if (!isId(counter.evidence_id) || !evidenceRows.has(counter.evidence_id) || !isText(counter.issue) || !isText(counter.conditions)) {
        issues.push(`主张 ${id} 的反对证据必须引用现有证据并说明冲突与适用条件`);
      } else {
        references.add(counter.evidence_id);
      }
    }
    if (claim.load_bearing && !supportsClaim) issues.push(`关键主张 ${id} 必须有必要证据或独立支持证据`);
    for (const annotation of annotations) {
      const expectedReads = new Set([...references].map((evId) => labelsByEvidence.get(evId)?.get(annotation.annotator)?.read_event_id));
      if (expectedReads.has(undefined) || expectedReads.size !== annotation.read_event_ids.length
        || annotation.read_event_ids.some((readId) => !expectedReads.has(readId))) {
        issues.push(`主张 ${id} 标注者 ${annotation.annotator} 的读取事件必须覆盖全部引用证据`);
      }
    }
    for (const evId of references) {
      if (isId(claim.author) && labelsByEvidence.get(evId)?.has(claim.author)) {
        issues.push(`主张 ${id} 的作者不能标注其引用证据 ${evId}`);
      }
    }
  }
  const loadBearingClaims = new Set([...claims.values()]
    .filter((claim) => claim.load_bearing === true).map((claim) => String(claim.id)));
  for (const [id, artifact] of artifacts) {
    if (claims.has(id)) issues.push(`工件 ID 与主张重复：${id}`);
    if (!isText(artifact.name) || !isText(artifact.purpose) || !isText(artifact.kind)
      || !isText(artifact.necessity_rationale) || !Array.isArray(artifact.acceptance_criteria)
      || !artifact.acceptance_criteria.length || !artifact.acceptance_criteria.every(isText)) {
      issues.push(`工件 ${id} 必须声明名称、用途、类型、验收条件和必要性理由`);
    }
    const dependencies = ids(artifact.depends_on);
    if (!dependencies || dependencies.some((dep) => !claims.has(dep) && !artifacts.has(dep))) {
      issues.push(`工件 ${id} 的依赖必须引用现有主张或工件`);
    }
    graph.set(id, dependencies ?? []);
  }
  verifyGraph(graph, issues);
  for (const [id] of artifacts) {
    const pending = [id];
    const visited = new Set<string>();
    let reachesKeyClaim = false;
    while (pending.length) {
      const current = pending.pop()!;
      if (loadBearingClaims.has(current)) {
        reachesKeyClaim = true;
        break;
      }
      if (visited.has(current)) continue;
      visited.add(current);
      pending.push(...(graph.get(current) ?? []));
    }
    if (!reachesKeyClaim) issues.push(`工件 ${id} 必须依赖至少一条关键主张，说明它服务于哪个目标`);
  }
  return result();
}

export function validateDesign(file: string, options: ValidationOptions = {}): ValidationResult {
  try {
    return validateDesignBytes(fs.readFileSync(file), options.root ?? path.dirname(path.resolve(file)), options.proposalId);
  } catch (error) {
    return {
      status: 'reject', ok: false, hash: '', core_only: false, hard_violations: [], soft_violations: [], diagnostics: [],
      issues: [`无法校验设计包：${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

export function validateDesignText(text: string, options: ValidationOptions = {}): ValidationResult {
  return validateDesignBytes(Buffer.from(text), options.root ?? process.cwd(), options.proposalId);
}
