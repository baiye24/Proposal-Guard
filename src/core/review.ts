import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { AXES, type ProjectState } from '../types.js';
import { designEvidenceIds } from './design.js';
import { evidenceRecords, object, researchEvidenceIds, snapshotBytes, snapshotsById } from './evidence.js';
import { now, projectPaths, sha256, withLock, writeJson } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
type ReviewState = Pick<ProjectState, 'proposal_id' | 'review_batch' | 'design_hash'>;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const inputFiles = ['design.pack', 'research.json', 'evidence-manifest.json', 'review-instructions.md'] as const;
const reservedFiles = new Set<string>([...inputFiles, 'design.json', 'chair.json', '09_meta_reviews.json', '10_chair.json']);
const judgments = ['supported', 'partially_supported', 'insufficient', 'contradicted'];
const severities = ['fatal', 'major', 'minor', 'must_verify'];
const reviewDimensions = ['problem', 'novelty', 'method', 'data', 'baseline', 'metrics', 'analysis', 'feasibility',
  'alternatives', 'falsification'];
const matrixJudgments = ['adequate', 'partial', 'inadequate', 'not_applicable'];

export interface FrozenReviewInputs {
  version: 1;
  proposal_id: string;
  review_batch: string;
  design_hash: string;
  input_digest: string;
  created_at: string;
}

export function proposalReviewDir(paths: Paths, state: ReviewState): string {
  if (!state.proposal_id || !uuid.test(state.proposal_id) || !state.review_batch || !uuid.test(state.review_batch) ||
      !state.design_hash || !digest.test(state.design_hash)) throw new Error('缺少当前提案、评审批次或设计版本，请先完成 review');
  return path.join(paths.reviews, state.proposal_id, state.review_batch, state.design_hash);
}

const instructions = `# 评审说明

只使用冻结输入，并核对证据清单及设计中的引句。证据全文位于 .proposal-guard/reviews/.evidence/，文件名为 evidence-manifest.json 的 content_sha256。也可以用 review-report 导出证据全文。在不同会话中独立形成意见，先提交各自的评审，再汇总。

- 核对每条关键主张的结论是否确实由证据和 warrant 支撑，说明力度、范围、反例、失效条件和受影响的依赖。注意有没有漏列关键主张或遗漏必要设计范围。
- 每位评审写一个版本为 2 的 JSON 文件。填入 design.json 中的 proposal_id、review_batch、design_hash、input_digest，以及 reviewer_id、session_id、provider、model、model_family、summary、recommendation（approve / limited / revise / blocked）、created_at。
- information_isolation 填 cold / shared / unknown，并保留实际身份和模型。报告分别列出 session_separation、information_isolation、model_family_diversity；会话唯一性由门禁检查，隔离与模型家族是评审方声明，不合并成“独立评审通过”。
- claim_assessments 覆盖所有关键主张。每项提供 claim_id、judgment（supported / partially_supported / insufficient / contradicted）、rationale 和 evidence_refs（设计证据 ID）。有过度断言时可提供 revised_wording。
- 主张可用 category 标注 load_bearing、background_fact、assumption 或 design_choice。关键主张必须完整评审；背景事实要有证据来源；假设要写 verification；设计选择要列出 alternatives。
- review_matrix 必填，覆盖 problem（问题）、novelty（新意）、method（方法）、data（数据）、baseline（基线）、metrics（指标）、analysis（分析）、feasibility（可行性）、alternatives（替代方案）、falsification（证伪）。每项写 judgment（adequate / partial / inadequate / not_applicable）和 rationale；not_applicable 也要说明理由。
- findings 每项提供 id、severity（fatal / major / minor / must_verify）、可选 claim_id、problem、evidence_refs。claim_id 上的 fatal、major、must_verify 必须给出至少一条属于该主张的有效证据引用；结构性问题写明设计位置、依赖或反例。请具体说明可核对的问题。复核时保留原始文件，在 chair.json 中追加对发现的处理结论。
- core_only 要求逐项核对 artifacts 是否沿依赖链服务于关键主张。发现额外模块、依赖、范围或防御性测试时写入 findings，并说明它删掉后哪个关键目标仍然成立。
- 五轴 0-3 的锚点：relation 0 提及或定义、1 描述性、2 相关性、3 因果；modality 0 可能、1 提示、2 显示、3 证明；scope 0 单个案例、1 部分、2 多数、3 全部；temporality 0 明确时间点、1 当前、2 短期、3 长期或无条件；numeric 0 无数值、1 近似、2 精确、3 精确且带区间。等级是工程约定，不表示统计标定。
- 证据角色：necessary 不可替代，supporting 可替代但任一条力度不明即可质疑，supplementary 只补背景，counter 必须写适用条件。逐轴报告一致与分歧，不合并成单一总分。
- 可附 prompt_text、response_text 原文，工具会计算 SHA-256。只有摘要时可填 prompt_hash、response_hash，视为声明。相同评审内容会提示核对。
- 汇总时检查意见分歧、已有工作和引证、需要核实的事实以及多个 minor 是否共同削弱关键主张。可保留 research-idea-review 的 09_meta_reviews.json、10_chair.json，只导入与本次审查对应的上游记录。
- chair.json 使用本批次 design.json 的 proposal_id、review_batch、design_hash、input_digest，以及 review-report 输出的 validation.reviews_digest。填写 summary、findings、claim_resolutions。findings 的每项写 review_batch、design_hash、reviewer_id、finding_id、status（resolved / open）及 resolution。关闭非 minor 发现时还需给出属于该主张的 evidence_refs，或 design_refs、counterexample、boundary 之一；只有结论理由不算关闭依据。claim_resolutions 的每项写 claim_id、status（resolved / limited / open）、rationale 和 evidence_refs。引用上游材料时，填写 upstream: { proposal_id, mapping }，其中 mapping 说明它与本提案设计、主张和评审记录的对应关系。
`;

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function materialDigest(files: Buffer[]): string {
  return sha256(JSON.stringify(inputFiles.map((name, index) => [name, sha256(files[index]!)])));
}

function readBytes(directory: string, name: string): Buffer {
  const file = path.join(directory, name);
  if (!fs.lstatSync(file).isFile()) throw new Error(`评审材料必须为普通文件：${name}`);
  return fs.readFileSync(file);
}

function evidenceObjectPath(paths: Paths, hash: string): string {
  if (!digest.test(hash)) throw new Error('证据内容地址无效');
  return path.join(paths.reviews, '.evidence', hash);
}

function checkStoredEvidence(file: string, hash: string): void {
  if (sha256(readBytes(path.dirname(file), path.basename(file))) !== hash) throw new Error('评审证据内容地址与原始字节不一致');
}

function storeEvidence(paths: Paths, hash: string, bytes: Buffer): void {
  const file = evidenceObjectPath(paths, hash);
  withLock(`${file}.lock`, () => {
    if (fs.existsSync(file)) {
      checkStoredEvidence(file, hash);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = fs.mkdtempSync(path.join(path.dirname(file), '.snapshot-'));
    const copy = path.join(temporary, 'content');
    try {
      fs.writeFileSync(copy, bytes, { flag: 'wx', mode: 0o600, flush: true });
      try {
        fs.linkSync(copy, file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
    checkStoredEvidence(file, hash);
  });
}

export function freezeReviewInputs(paths: Paths, state: ReviewState, designBytes: Buffer): FrozenReviewInputs {
  const directory = proposalReviewDir(paths, state);
  if (!isUtf8(designBytes) || sha256(designBytes) !== state.design_hash) throw new Error('冻结期间设计包发生变化，请重试');
  const researchBytes = fs.readFileSync(paths.research);
  const research = object(JSON.parse(researchBytes.toString('utf8')));
  if (!isUtf8(researchBytes) || research.proposal_id !== state.proposal_id) {
    throw new Error('研究材料必须与当前提案一致');
  }
  const records = evidenceRecords(paths.root, state.proposal_id!);
  const references = new Set([...designEvidenceIds(YAML.parse(designBytes.toString('utf8'))), ...researchEvidenceIds(research)]);
  const byId = snapshotsById(records);
  const snapshots = [...references].sort().map(id => {
    const record = byId.get(id);
    if (!record) throw new Error(`找不到冻结评审引用的证据：${id}`);
    const bytes = snapshotBytes(paths.root, record);
    const hash = sha256(bytes);
    storeEvidence(paths, hash, bytes);
    return { record, content_sha256: hash };
  });
  const manifest = { snapshots, reads: records.filter(record => {
    const id = object(record.payload).fetch_event_id;
    return record.kind === 'evidence.read' && typeof id === 'string' && references.has(id);
  }) };
  const guidance = research.innovation
    ? instructions + '\n在 novelty、alternatives 和 falsification 中对照 research.json 的 innovation 逐项说明：哪些已有先例，跨领域方法的适用条件是否成立，候选组合补查发现了什么，和直接复用相比可测的改进是什么。把未查到、未验证与已有证据分开。\n'
    : instructions;
  const files = [designBytes, researchBytes, jsonBytes(manifest), Buffer.from(guidance)];
  const inputDigest = materialDigest(files);
  if (fs.existsSync(directory)) {
    const frozen = readFrozenReviewInputs(paths, state);
    if (frozen.input_digest !== inputDigest) throw new Error('已经冻结此批次。请使用新评审批次记录变更后的材料');
    return frozen;
  }
  const frozen: FrozenReviewInputs = {
    version: 1, proposal_id: state.proposal_id!, review_batch: state.review_batch!, design_hash: state.design_hash!,
    input_digest: inputDigest, created_at: now(),
  };
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  const temporary = fs.mkdtempSync(path.join(path.dirname(directory), '.freeze-'));
  try {
    for (const [index, name] of inputFiles.entries()) {
      fs.writeFileSync(path.join(temporary, name), files[index]!, { flush: true, mode: 0o600 });
    }
    writeJson(path.join(temporary, 'design.json'), frozen);
    fs.renameSync(temporary, directory);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  return frozen;
}

interface EvidenceManifest {
  snapshots: Array<{ record: ReturnType<typeof evidenceRecords>[number]; content_sha256: string }>;
  reads: ReturnType<typeof evidenceRecords>;
}

export function readFrozenMaterials(paths: Paths, state: ReviewState) {
  const directory = proposalReviewDir(paths, state);
  const [design, research, evidenceManifest, reviewInstructions] = inputFiles.map(name => readBytes(directory, name)) as
    [Buffer, Buffer, Buffer, Buffer];
  const frozen = JSON.parse(readBytes(directory, 'design.json').toString('utf8')) as FrozenReviewInputs;
  if (frozen.version !== 1 || frozen.proposal_id !== state.proposal_id || frozen.review_batch !== state.review_batch ||
      frozen.design_hash !== state.design_hash || sha256(design) !== frozen.design_hash ||
      materialDigest([design, research, evidenceManifest, reviewInstructions]) !== frozen.input_digest) {
    throw new Error('冻结的评审输入已变更，请重新发起评审');
  }
  return { directory, frozen, design: design.toString('utf8'), research: research.toString('utf8'),
    evidenceManifest: evidenceManifest.toString('utf8'), reviewInstructions: reviewInstructions.toString('utf8'),
    manifest: JSON.parse(evidenceManifest.toString('utf8')) as EvidenceManifest };
}

function frozenEvidence(paths: Paths, manifest: EvidenceManifest, includeContent = false) {
  return [...new Set(manifest.snapshots.map(snapshot => snapshot.content_sha256))].map(hash => {
    const file = evidenceObjectPath(paths, hash);
    const bytes = readBytes(path.dirname(file), path.basename(file));
    if (sha256(bytes) !== hash) throw new Error(`冻结的证据内容已变更：${hash}`);
    return { sha256: hash, ...(includeContent ? { content: bytes.toString('utf8') } : {}) };
  });
}

export function readFrozenReviewInputs(paths: Paths, state: ReviewState): FrozenReviewInputs {
  const materials = readFrozenMaterials(paths, state);
  frozenEvidence(paths, materials.manifest);
  return materials.frozen;
}

export function verifyLiveReviewInputs(paths: Paths, state: ReviewState, currentDesignBytes: Buffer): FrozenReviewInputs {
  const { frozen, research, manifest } = readFrozenMaterials(paths, state);
  if (sha256(currentDesignBytes) !== frozen.design_hash || !fs.readFileSync(paths.research).equals(Buffer.from(research))) {
    throw new Error('设计或研究输入与冻结版本不一致，请重新发起评审');
  }
  const snapshots = snapshotsById(evidenceRecords(paths.root, frozen.proposal_id));
  for (const { record, content_sha256 } of manifest.snapshots) {
    const current = snapshots.get(object(record.payload).fetch_event_id);
    if (!current || current.hash !== record.hash || sha256(snapshotBytes(paths.root, current)) !== content_sha256) {
      throw new Error('证据记录与冻结版本不一致，请重新发起评审');
    }
  }
  return frozen;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function oneOf(value: unknown, choices: string[]): boolean {
  return typeof value === 'string' && choices.includes(value);
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function refs(value: unknown, knownIds: Set<unknown>): boolean {
  return Array.isArray(value) && value.every(id => nonempty(id) && knownIds.has(id)) && new Set(value).size === value.length;
}

function bound(record: Record<string, unknown>, frozen: FrozenReviewInputs): boolean {
  return ['proposal_id', 'review_batch', 'design_hash', 'input_digest'].every(key => record[key] === frozen[key as keyof FrozenReviewInputs]);
}

function transcript(row: Record<string, unknown>, key: 'prompt' | 'response') {
  const original = row[`${key}_text`];
  const claimed = row[`${key}_hash`];
  if (claimed !== undefined && (typeof claimed !== 'string' || !digest.test(claimed))) throw new Error(`${key}_hash 格式有误`);
  if (original === undefined) return claimed === undefined ? { status: 'missing' } : { status: 'declared', sha256: claimed };
  if (!nonempty(original) || Buffer.from(original).toString('utf8') !== original) throw new Error(`${key}_text 缺少有效的 UTF-8 原文`);
  const hash = sha256(original);
  if (claimed !== undefined && claimed !== hash) throw new Error(`${key} 原文与声明 SHA-256 不符`);
  return { status: 'recomputed', sha256: hash };
}

function registeredFiles(directory: string) {
  return fs.readdirSync(directory).filter(name => name.toLowerCase().endsWith('.json') && !reservedFiles.has(name)).sort();
}

function readDocuments(directory: string, names: string[]) {
  return names.map(name => {
    const bytes = readBytes(directory, name);
    if (!isUtf8(bytes)) throw new Error(`${name} 必须使用 UTF-8 编码`);
    return { name, sha256: sha256(bytes), content: bytes.toString('utf8') };
  });
}

type ReviewDocument = ReturnType<typeof readDocuments>[number];
type Finding = {
  review_batch: string; design_hash: string; reviewer_id: string; finding_id: string; severity: string; claim_id?: string;
};

function reviewsDigestFor(documents: ReviewDocument[]): string {
  return sha256(JSON.stringify(documents.map(doc => [doc.name, doc.sha256])));
}

function findingKey(finding: Record<string, unknown>): string {
  return JSON.stringify([finding.review_batch, finding.design_hash,
    typeof finding.reviewer_id === 'string' ? normalize(finding.reviewer_id) : null, finding.finding_id]);
}

function findingRefs(record: Record<string, unknown>) {
  if (!Array.isArray(record.findings) || !nonempty(record.reviewer_id)) return [];
  return record.findings.map(object).filter(item => nonempty(item.id) && oneOf(item.severity, severities)).map(item => ({
    review_batch: record.review_batch, design_hash: record.design_hash, reviewer_id: record.reviewer_id,
    finding_id: item.id, severity: item.severity, ...(nonempty(item.claim_id) ? { claim_id: item.claim_id } : {}),
  })) as Finding[];
}

function historicalReviews(paths: Paths, frozen: FrozenReviewInputs) {
  const history = [];
  const seen = new Set<string>();
  for (const { kind, payload } of evidenceRecords(paths.root, frozen.proposal_id)) {
    if (kind !== 'design.reviewed') continue;
    const row = object(payload);
    if (!nonempty(row.review_batch) || !uuid.test(row.review_batch) || !nonempty(row.design_hash) || !digest.test(row.design_hash)) continue;
    if (row.review_batch === frozen.review_batch && row.design_hash === frozen.design_hash) break;
    const identity = `${row.review_batch}/${row.design_hash}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const material = readFrozenMaterials(paths, { proposal_id: frozen.proposal_id, review_batch: row.review_batch, design_hash: row.design_hash });
    const { directory, frozen: anchor } = material;
    if (anchor.input_digest !== row.input_digest) throw new Error('历史评审批次与账本冻结记录不一致');
    const documents = readDocuments(directory, [...registeredFiles(directory),
      ...['chair.json', '09_meta_reviews.json', '10_chair.json'].filter(name => fs.existsSync(path.join(directory, name)))]);
    history.push({ anchor, documents, material });
  }
  return history;
}

function synthesis(documents: ReviewDocument[], frozen: FrozenReviewInputs, reviewsDigest: string) {
  const chair = object(JSON.parse(documents.find(doc => doc.name === 'chair.json')?.content ?? 'null'));
  if (documents.length && (!bound(chair, frozen) || chair.reviews_digest !== reviewsDigest || !nonempty(chair.summary) ||
      !Array.isArray(chair.findings) || !Array.isArray(chair.claim_resolutions))) {
    throw new Error('chair.json 缺少当前批次、评审摘要哈希、综合意见或处理记录');
  }
  if (documents.some(doc => doc.name !== 'chair.json')) {
    const upstream = object(chair.upstream);
    if (!nonempty(upstream.proposal_id) || !nonempty(upstream.mapping)) throw new Error('请说明上游记录与当前评审批次的对应关系');
    for (const doc of documents.filter(doc => doc.name !== 'chair.json')) {
      const rows: unknown = JSON.parse(doc.content);
      const data = doc.name === '10_chair.json' ? 'summary' : 'review';
      if (!Array.isArray(rows) || !rows.filter(item => object(item).proposal_id === upstream.proposal_id)
          .some(item => Object.keys(object(object(item)[data])).length > 0)) {
        throw new Error(`${doc.name} 缺少与上游 proposal_id 对应的有效结果`);
      }
    }
  }
  return { chair, documents };
}

function readRecord(doc: ReviewDocument): Record<string, unknown> {
  return object(JSON.parse(doc.content));
}

function reviewScope(material: ReturnType<typeof readFrozenMaterials>) {
  const pack = object(YAML.parse(material.design));
  const claims = Array.isArray(pack.claims) ? pack.claims.map(object) : [];
  const claimIds = new Set(claims.map(claim => claim.id));
  const requiredClaims = claims.filter(claim => claim.load_bearing === true).map(claim => claim.id);
  const frozenEvidenceIds = new Set(material.manifest.snapshots.map(item => object(item.record.payload).fetch_event_id));
  const evidenceIds = new Set(Array.isArray(pack.evidence) ? pack.evidence.map(object)
    .filter(item => frozenEvidenceIds.has(item.fetch_event_id)).map(item => item.id) : []);
  const claimEvidence = new Map<string, Set<string>>();
  for (const claim of claims) {
    const allowed = new Set<string>();
    const axes = object(claim.evidence_by_axis);
    for (const axis of AXES) {
      const ids = axes[axis];
      for (const id of Array.isArray(ids) ? ids : []) if (nonempty(id) && evidenceIds.has(id)) allowed.add(id);
    }
    for (const counter of Array.isArray(claim.counter_evidence) ? claim.counter_evidence : []) {
      const id = object(counter).evidence_id;
      if (nonempty(id) && evidenceIds.has(id)) allowed.add(id);
    }
    if (nonempty(claim.id)) claimEvidence.set(claim.id, allowed);
  }
  return { claims, claimIds, requiredClaims, evidenceIds, claimEvidence };
}

// 同一份综合评审必须完整通过校验，避免重复或互相矛盾的记录只生效一部分。
function applyDispositions(chair: Record<string, unknown>, scope: ReturnType<typeof reviewScope>,
  findings: Map<string, Finding>, resolved: Set<string>) {
  const changes = new Map<string, boolean>();
  const errors: string[] = [];
  for (const item of Array.isArray(chair.findings) ? chair.findings.map(object) : []) {
    const key = findingKey(item);
    const target = findings.get(key);
    if (!target || changes.has(key) || !oneOf(item.status, ['resolved', 'open']) || !nonempty(item.resolution)) {
      errors.push('chair.json 的发现处理记录引用有误、重复或缺少结论理由');
      continue;
    }
    const allowed = target.claim_id === undefined ? scope.evidenceIds : scope.claimEvidence.get(target.claim_id) ?? new Set<string>();
    if (item.evidence_refs !== undefined && !refs(item.evidence_refs, allowed)) {
      errors.push('chair.json 的发现处理记录必须引用属于该主张的有效证据');
      continue;
    }
    if (item.status === 'resolved' && target.severity !== 'minor'
      && !(Array.isArray(item.evidence_refs) && item.evidence_refs.length)
      && !(Array.isArray(item.design_refs) && item.design_refs.length && item.design_refs.every(nonempty))
      && !nonempty(item.counterexample) && !nonempty(item.boundary)) {
      errors.push('chair.json 关闭实质发现必须给出属于该主张的证据、设计位置、反例或可复核边界');
      continue;
    }
    changes.set(key, item.status === 'resolved');
  }
  const claimResolutions = Array.isArray(chair.claim_resolutions) ? chair.claim_resolutions.map(object) : [];
  const adjudicatedClaims = new Set<unknown>();
  for (const item of claimResolutions) {
    const allowedEvidence = scope.claimEvidence.get(item.claim_id as string) ?? new Set<string>();
    if (!scope.claimIds.has(item.claim_id) || adjudicatedClaims.has(item.claim_id) || !oneOf(item.status, ['resolved', 'limited', 'open']) ||
        !nonempty(item.rationale) || !refs(item.evidence_refs, allowedEvidence) ||
        (item.status === 'resolved' && !(item.evidence_refs as string[]).length)) {
      errors.push('chair.json 的关键主张处理记录有误，或缺少属于该主张的有效理由和证据');
      continue;
    }
    adjudicatedClaims.add(item.claim_id);
  }
  if (errors.length) throw new Error(errors.join('；'));
  for (const [key, closed] of changes) {
    if (closed) resolved.add(key);
    else resolved.delete(key);
  }
  return claimResolutions;
}

function activeFindings(history: ReturnType<typeof historicalReviews>, warnings: string[]) {
  const findings = new Map<string, Finding>();
  const resolved = new Set<string>();
  for (const { anchor, documents, material } of history) {
    const reviews = documents.filter(doc => !reservedFiles.has(doc.name));
    for (const document of reviews) {
      try {
        const record = readRecord(document);
        if (record.version !== 2 || !bound(record, anchor)) continue;
        for (const finding of findingRefs(record)) findings.set(findingKey(finding), finding);
      } catch {
        // 无法解析的旧文件仍保留原文供审计。
      }
    }
    const synthesisDocuments = documents.filter(doc => reservedFiles.has(doc.name));
    if (!synthesisDocuments.length) continue;
    try {
      const { chair } = synthesis(synthesisDocuments, anchor, reviewsDigestFor(reviews));
      // 使用作出处置时的冻结设计，后续修改不能追认已有的无效处置。
      applyDispositions(chair, reviewScope(material), findings, resolved);
    } catch (error) {
      warnings.push(`历史批次 ${anchor.review_batch} 未应用综合评审处置：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { findings, resolved };
}

function assessReviews(paths: Paths, state: ReviewState, includeContent = false) {
  const material = readFrozenMaterials(paths, state);
  const { directory, frozen } = material;
  const evidence = frozenEvidence(paths, material.manifest, includeContent);
  const scope = reviewScope(material);
  const { claims, claimIds, requiredClaims, evidenceIds, claimEvidence } = scope;
  const authors = new Set(claims.map(claim => claim.author).filter(nonempty).map(normalize));
  const authorFamilies = new Set(claims.map(claim => claim.author_model_family).filter(nonempty).map(normalize));
  const authorFamiliesKnown = claims.length > 0 && claims.every(claim => nonempty(claim.author_model_family));
  const docs = readDocuments(directory, registeredFiles(directory));
  const reviewsDigest = reviewsDigestFor(docs);
  const errors: string[] = [];
  const warnings: string[] = [];
  const summaries = [];
  const reviewers = new Set<string>();
  const sessions = new Set<string>();
  const families = new Set<string>();
  const contents = new Set<string>();
  const unresolvedClaims = new Set<unknown>();
  const history = historicalReviews(paths, frozen);
  const { findings, resolved } = activeFindings(history, warnings);
  const limitationReasons: string[] = [];
  let allCold = true;
  for (const doc of docs) {
    try {
      const row = readRecord(doc);
      const { version, reviewer_id, session_id, provider, model, model_family, summary, information_isolation, recommendation,
        claim_assessments, review_matrix, findings: rawFindings, created_at } = row;
      if (version !== 2 || !bound(row, frozen) || !nonempty(reviewer_id) || !nonempty(session_id) ||
          !nonempty(provider) || !nonempty(model) || !nonempty(model_family) || !nonempty(summary) ||
          !nonempty(created_at) || !Number.isFinite(Date.parse(created_at)) ||
          !oneOf(information_isolation, ['cold', 'shared', 'unknown']) || !oneOf(recommendation, ['approve', 'limited', 'revise', 'blocked']) ||
          !Array.isArray(claim_assessments) || !Array.isArray(review_matrix) || !Array.isArray(rawFindings)) {
        throw new Error('评审记录的结构或批次有误');
      }
      const matrixSeen = new Set<string>();
      for (const entry of review_matrix.map(object)) {
        if (!oneOf(entry.dimension, reviewDimensions) || matrixSeen.has(entry.dimension as string) ||
            !oneOf(entry.judgment, matrixJudgments) || !nonempty(entry.rationale) ||
            (entry.evidence_refs !== undefined && !refs(entry.evidence_refs, evidenceIds))) {
          throw new Error('评审矩阵的维度、判断、理由或证据定位有误');
        }
        matrixSeen.add(entry.dimension as string);
      }
      if (matrixSeen.size !== reviewDimensions.length) throw new Error('评审矩阵必须覆盖全部十个维度');
      const reviewer = normalize(reviewer_id);
      const session = normalize(session_id);
      const family = normalize(model_family);
      if (authors.has(reviewer) || reviewers.has(reviewer) || sessions.has(session)) throw new Error('评审者参与撰写，或评审者、会话重复');
      const assessedClaims = new Set<unknown>();
      const concerns: unknown[] = [];
      for (const assessment of claim_assessments.map(object)) {
        const allowedEvidence = claimEvidence.get(assessment.claim_id as string) ?? new Set<string>();
        if (!claimIds.has(assessment.claim_id) || assessedClaims.has(assessment.claim_id) ||
            !oneOf(assessment.judgment, judgments) || !nonempty(assessment.rationale) || !refs(assessment.evidence_refs, allowedEvidence) ||
            (oneOf(assessment.judgment, ['supported', 'partially_supported']) && !(assessment.evidence_refs as string[]).length)) {
          throw new Error('主张语义评审缺少有效判断、理由或属于该主张的证据定位');
        }
        assessedClaims.add(assessment.claim_id);
        if (assessment.judgment !== 'supported' && requiredClaims.includes(assessment.claim_id)) concerns.push(assessment.claim_id);
      }
      if (requiredClaims.some(id => !assessedClaims.has(id))) throw new Error('语义评审必须覆盖所有关键主张');
      const findingIds = new Set<string>();
      for (const finding of rawFindings.map(object)) {
        const allowedEvidence = finding.claim_id !== undefined
          ? claimEvidence.get(finding.claim_id as string) ?? new Set<string>() : evidenceIds;
        if (!nonempty(finding.id) || findingIds.has(finding.id) || !oneOf(finding.severity, severities) ||
            (finding.claim_id !== undefined && !claimIds.has(finding.claim_id)) || !nonempty(finding.problem) ||
            !refs(finding.evidence_refs, allowedEvidence) ||
            (finding.claim_id !== undefined && finding.severity !== 'minor'
              && !(finding.evidence_refs as unknown[]).length)) {
          throw new Error('发现缺少唯一 ID、问题理由或属于该主张的有效证据定位');
        }
        findingIds.add(finding.id);
      }
      const currentFindings = findingRefs(row);
      if (oneOf(recommendation, ['revise', 'blocked']) && !concerns.length && currentFindings.every(item => item.severity === 'minor')) {
        throw new Error('修订或阻止建议必须有对应的实质发现或关键主张问题');
      }
      const prompt = transcript(row, 'prompt');
      const response = transcript(row, 'response');
      const content = sha256(JSON.stringify([summary.trim(), claim_assessments, review_matrix, rawFindings, recommendation]));
      if (contents.has(content)) warnings.push(`${doc.name} 的评审内容重复，请核对是否经各自判断`);
      contents.add(content);
      reviewers.add(reviewer);
      sessions.add(session);
      families.add(family);
      if (recommendation === 'limited') limitationReasons.push(`评审者 ${reviewer_id} 建议限制使用`);
      if (information_isolation === 'shared') limitationReasons.push(`评审者 ${reviewer_id} 使用共享上下文（shared）`);
      if (information_isolation === 'unknown') limitationReasons.push(`评审者 ${reviewer_id} 的信息隔离状态未知（unknown）`);
      allCold &&= information_isolation === 'cold';
      for (const id of concerns) unresolvedClaims.add(id);
      for (const finding of currentFindings) findings.set(findingKey(finding), finding);
      summaries.push({ file: doc.name, reviewer_id, session_id, information_isolation, model_family,
        same_family_as_author: authorFamilies.has(family) ? true : authorFamiliesKnown ? false : null, prompt, response });
    } catch (error) {
      errors.push(`${doc.name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const synthesisFilenames = ['chair.json', '09_meta_reviews.json', '10_chair.json']
    .filter(name => fs.existsSync(path.join(directory, name)));
  const synthesisDocuments = readDocuments(directory, synthesisFilenames);
  try {
    const { chair } = synthesis(synthesisDocuments, frozen, reviewsDigest);
    for (const item of applyDispositions(chair, scope, findings, resolved)) {
      if (item.status === 'open') unresolvedClaims.add(item.claim_id);
      else unresolvedClaims.delete(item.claim_id);
      if (item.status === 'limited') limitationReasons.push(`主张 ${item.claim_id} 限制使用，${item.rationale}`);
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  for (const finding of findings.values()) {
    if (finding.severity !== 'minor' && !resolved.has(findingKey(finding))) {
      errors.push(`未处理的 ${finding.severity} 发现 ${finding.reviewer_id}/${finding.finding_id}（批次 ${finding.review_batch}）`);
    }
  }
  for (const claimId of unresolvedClaims) errors.push(`关键主张 ${claimId} 仍需核实或处理评审分歧`);
  if (reviewers.size < 2) errors.push('需要至少两份评审，评审者身份和会话必须不同');
  if (!authorFamiliesKnown) warnings.push('设计缺少作者模型家族声明，无法完整比较作者与评审者');
  const external = authorFamiliesKnown && families.size >= 2 && [...families].some(family => !authorFamilies.has(family));
  const independence = {
    session_separation: reviewers.size >= 2 && sessions.size >= 2,
    information_isolation: allCold,
    model_family_diversity: external,
  };
  const auditDigest = sha256(JSON.stringify([frozen, reviewsDigest, synthesisDocuments.map(doc => [doc.name, doc.sha256]),
    history.map(item => [item.anchor, item.documents.map(doc => [doc.name, doc.sha256])])]));
  const validation = { errors, limited: limitationReasons.length > 0, limitation_reasons: limitationReasons,
    external, author_family_unknown: !authorFamiliesKnown, independence, warnings,
    reviews_digest: reviewsDigest, audit_digest: auditDigest };
  return { material, evidence, docs, synthesisDocuments, history, summaries, authorFamilies, families, validation,
    findings: [...findings.values()].map(finding => ({ ...finding, status: resolved.has(findingKey(finding)) ? 'resolved' : 'open' })) };
}

export function validateReviews(paths: Paths, state: ReviewState) {
  return assessReviews(paths, state).validation;
}

function summaryFields(review: ReturnType<typeof assessReviews>) {
  return {
    ...review.material.frozen,
    validation: review.validation,
    findings: review.findings,
    review_conditions: {
      session_separation: { source: 'declared', session_ids: review.summaries.map(row => row.session_id) },
      information_isolation: { source: 'declared', reviewers: review.summaries.map(row => ({
        reviewer_id: row.reviewer_id, information_isolation: row.information_isolation,
      })) },
      model_diversity: { source: 'declared', author_families: [...review.authorFamilies], reviewer_families: [...review.families] },
    },
  };
}

export function reviewSummary(paths: Paths, state: ReviewState) {
  return summaryFields(assessReviews(paths, state));
}

export function reviewAuditReport(paths: Paths, state: ReviewState) {
  const review = assessReviews(paths, state, true);
  const material = review.material;
  const files = (snapshot: typeof material) => ({
    'design.pack': snapshot.design, 'research.json': snapshot.research, 'evidence-manifest.json': snapshot.evidenceManifest,
    'review-instructions.md': snapshot.reviewInstructions,
  });
  const evidence = new Map(review.evidence.map(entry => [entry.sha256, entry]));
  for (const { material: previous } of review.history) {
    const snapshots = previous.manifest.snapshots.filter(snapshot => !evidence.has(snapshot.content_sha256));
    for (const entry of frozenEvidence(paths, { snapshots, reads: [] }, true)) evidence.set(entry.sha256, entry);
  }
  return {
    ...summaryFields(review),
    frozen_inputs: files(material),
    evidence: [...evidence.values()],
    review_records: review.docs,
    synthesis: review.synthesisDocuments,
    history: review.history.map(item => ({ anchor: item.anchor, documents: item.documents, frozen_inputs: files(item.material) })),
    review_provenance: review.summaries,
  };
}
