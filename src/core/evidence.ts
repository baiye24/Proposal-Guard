import { isUtf8 } from 'node:buffer';
import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LedgerRecord } from '../types.js';
import type { EvidenceLabel } from './design.js';
import { Ledger } from './ledger.js';
import { ensureProjectDirs, projectPaths, samePath, sha256, uuid, withLock } from './util.js';

const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const sourceKinds = ['empirical_paper', 'review', 'official_documentation', 'source_code', 'readme', 'technical_blog', 'unknown'] as const;
const materialKinds = ['full_text', 'abstract', 'code', 'api_documentation', 'web_page', 'unknown'] as const;
const upstreamArtifacts = ['01_plan.json', '04_fulltext.json', '05_reviews.json', '06_landscape.json', '09_meta_reviews.json', '10_chair.json'] as const;
const gapSources = ['authors_admit', 'inferred'] as const;
const qualityTiers = ['high', 'medium', 'low'] as const;

interface EvidenceMetadata {
  source_kind?: typeof sourceKinds[number];
  material_kind?: typeof materialKinds[number];
  work_id?: string;
  source_version?: string;
  original_sha256?: string;
  original_pages?: string;
  derived_from_work_id?: string;
  upstream_artifact?: typeof upstreamArtifacts[number];
  process_kind?: 'search' | 'skill';
}

export interface EvidenceSource extends EvidenceMetadata {
  id: string;
  url?: string;
  local_path?: string;
  fetch_event_id: string;
  snapshot_path: string;
  snapshot_hash: string;
  content_type: string;
  provenance?: 'retrieved' | 'imported';
}

export const sourceIdentity = ['id', 'url', 'local_path', 'fetch_event_id', 'snapshot_path', 'snapshot_hash',
  'content_type'] as const satisfies readonly (keyof EvidenceSource)[];
export const sourceMetadata = ['source_kind', 'material_kind', 'work_id', 'source_version', 'original_sha256', 'original_pages',
  'derived_from_work_id', 'provenance', 'upstream_artifact', 'process_kind'] as const satisfies readonly (keyof EvidenceSource)[];

type EvidenceInput = EvidenceMetadata & {
  bytes: Buffer;
  content_type: string;
} & (
  | { method: 'import'; url: string }
  | { method: 'import'; local_path: string }
  | { method: 'fetch'; url: string; response_url: string; status: number }
);

function isProjectPath(value: unknown): value is string {
  return typeof value === 'string' && !path.win32.parse(value).root && !value.includes('\\')
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

function webUrl(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('证据 URL 必须使用 HTTP(S) 且不包含用户名或密码');
  }
  return url;
}

function ipv4(value: string): number[] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map(part => /^\d{1,3}$/.test(part) ? Number(part) : Number.NaN);
  return octets.every(octet => Number.isInteger(octet) && octet >= 0 && octet <= 255) ? octets : null;
}

function publicIPv4(value: string): boolean {
  const octets = ipv4(value);
  if (!octets) return false;
  const [a, b, c] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function publicIPv6(value: string): boolean {
  const address = value.toLowerCase().split('%')[0]!;
  if (address === '::' || address === '::1' || address.startsWith('::ffff:')) return false;
  const first = Number.parseInt(address.split(':')[0] || '0', 16);
  if (!Number.isInteger(first) || (first & 0xe000) !== 0x2000) return false;
  if (first === 0x2001 && address.startsWith('2001:db8')) return false;
  if (first === 0x2002) {
    const pieces = address.split(':');
    const embedded = pieces.length >= 3 ? `${Number.parseInt(pieces[1]!, 16) >> 8}.${Number.parseInt(pieces[1]!, 16) & 255}.${Number.parseInt(pieces[2]!, 16) >> 8}.${Number.parseInt(pieces[2]!, 16) & 255}` : '';
    return publicIPv4(embedded);
  }
  return true;
}

function publicAddress(value: string): boolean {
  const family = isIP(value);
  if (family === 4) return publicIPv4(value);
  if (family === 6) return publicIPv6(value);
  return false;
}

async function assertPublicTarget(url: URL, allowPrivate: boolean): Promise<void> {
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('证据 URL 缺少主机名');
  if (isIP(host)) {
    if (!publicAddress(host)) throw new Error('证据 URL 必须指向公网地址');
    return;
  }
  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`无法解析证据 URL 的主机名：${host}`);
  }
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new Error('证据 URL 解析到了非公网地址');
  }
}

function safeUrl(value: string): URL {
  const url = webUrl(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/token|secret|password|credential|signature|session|auth|^key$|api[-_]?key|^sig$|^x-amz-|^x-goog-/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  return url;
}

export async function fetchEvidenceSource(
  url: string, options: { allowPrivate?: boolean; maxBytes?: number } = {},
): Promise<Extract<EvidenceInput, { method: 'fetch' }>> {
  const origin = webUrl(url);
  const allowPrivate = options.allowPrivate === true || process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH === '1';
  let current = origin;
  let response: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicTarget(current, allowPrivate);
    response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (!redirectStatuses.has(response.status)) break;
    const location = response.headers.get('location');
    if (!location) throw new Error(`证据 URL 返回了缺少 Location 的重定向：HTTP ${response.status}`);
    current = webUrl(new URL(location, current).href);
  }
  if (!response) throw new Error('加载证据失败');
  if (redirectStatuses.has(response.status)) throw new Error('证据 URL 重定向次数过多');
  if (!response.ok) throw new Error(`加载证据失败：HTTP ${response.status}`);
  if (!allowPrivate) await assertPublicTarget(webUrl(response.url || current.href), false);
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    const limit = options.maxBytes ?? MAX_SNAPSHOT_BYTES;
    const tooLarge = () => new Error('证据正文超过 ' + limit / 1024 / 1024 + ' MiB');
    if (Number(response.headers.get('content-length')) > limit) throw tooLarge();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > limit) throw tooLarge();
        chunks.push(value);
      }
    }
  } catch (error) {
    await reader?.cancel().catch(() => {});
    throw error;
  } finally {
    reader?.releaseLock();
  }
  return {
    bytes: Buffer.concat(chunks, length),
    url: safeUrl(origin.href).href,
    content_type: response.headers.get('content-type') ?? 'application/octet-stream',
    method: 'fetch',
    response_url: safeUrl(response.url || current.href).href,
    status: response.status,
  };
}

function workIdentity(url: URL): string | undefined {
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'doi.org' || hostname === 'dx.doi.org') return `doi:${decodeURIComponent(url.pathname).slice(1).toLowerCase()}`;
  if (hostname === 'arxiv.org' || hostname === 'www.arxiv.org') {
    const match = url.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:v\d+)?(?:\.pdf)?$/);
    if (match) return `arxiv:${match[1]!.toLowerCase()}`;
  }
  if (['github.com', 'raw.githubusercontent.com', 'api.github.com'].includes(hostname)) {
    const pieces = url.pathname.split('/').filter(Boolean);
    if (hostname === 'api.github.com' && pieces[0] === 'repos') pieces.shift();
    if (pieces.length >= 2) return `github:${pieces.slice(0, 2).join('/').replace(/\.git$/i, '').toLowerCase()}`;
  }
  return undefined;
}

function normalizedMetadata(input: EvidenceMetadata, url: URL | undefined, text: string, html: boolean): EvidenceMetadata {
  const { source_kind, material_kind, work_id, source_version, original_sha256, original_pages, derived_from_work_id,
    upstream_artifact, process_kind } = input;
  if ((source_kind && !sourceKinds.includes(source_kind)) || (material_kind && !materialKinds.includes(material_kind))) {
    throw new Error('来源类型或材料类型无效');
  }
  if ((original_sha256 && !/^[a-f0-9]{64}$/i.test(original_sha256))
    || (original_pages && (!original_sha256 || !/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(original_pages)))) {
    throw new Error('原文件 SHA-256 或页码无效');
  }
  if (upstream_artifact) {
    if (!upstreamArtifacts.includes(upstream_artifact)) throw new Error('未知的上游研究工件');
    const artifact: unknown = JSON.parse(text);
    if (typeof artifact !== 'object' || artifact === null || !Object.keys(artifact).length) {
      throw new Error('上游研究工件必须包含结构化 JSON');
    }
    const problems = validateUpstreamArtifact(upstream_artifact, artifact);
    if (problems.length) throw new Error(problems.join('；'));
  }
  if (process_kind && process_kind !== 'search' && process_kind !== 'skill') throw new Error('过程材料类型必须是 search 或 skill');
  const githubVersion = url?.pathname.match(/\/(?:blob|tree)\/([a-f0-9]{40})(?:\/|$)/i)?.[1]
    ?? (url?.hostname === 'raw.githubusercontent.com' ? url.pathname.split('/')[3]?.match(/^[a-f0-9]{40}$/i)?.[0] : undefined);
  return {
    source_kind: source_kind ?? 'unknown',
    material_kind: material_kind ?? (html ? 'web_page' : 'unknown'),
    work_id: work_id?.trim().toLowerCase() || (url && workIdentity(url)),
    source_version: source_version?.trim() || githubVersion,
    original_sha256: original_sha256?.toLowerCase(),
    original_pages,
    derived_from_work_id: derived_from_work_id?.trim().toLowerCase(),
    upstream_artifact,
    process_kind,
  };
}

export function saveEvidence(root: string, proposalId: string, input: EvidenceInput): {
  event: LedgerRecord;
  source: EvidenceSource;
} {
  if (input.bytes.length > MAX_SNAPSHOT_BYTES) throw new Error('证据正文超过 5 MiB');
  const content = input.bytes.toString('utf8');
  if (!input.bytes.length || !isUtf8(input.bytes) || !content.trim() || content.includes('\0')) {
    throw new Error('证据快照必须是非空 UTF-8 文本');
  }
  const html = /^(?:text\/html|application\/xhtml\+xml)\b/i.test(input.content_type) || /^\s*(?:<!doctype html|<html\b)/i.test(content);
  if (html) {
    const main = content.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2]
      ?? content.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '';
    const visible = main.replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[^]*?-->|<[^>]*>|&(?:nbsp|#160);/gi, '');
    if (/\b(?:cf-chl-|challenge-platform)\b/i.test(content)
      || /<title[^>]*>\s*(?:just a moment|access denied|(?:sign|log) in|captcha|error|page not found)\b/i.test(content)
      || !/\p{L}/u.test(visible)) throw new Error('网页缺少可辨认的正文或为访问验证页面');
  }
  const paths = ensureProjectDirs(root);
  const eventId = uuid();
  const digest = sha256(input.bytes);
  const file = path.join(paths.evidence, `${digest}.txt`);
  if ('local_path' in input && !isProjectPath(input.local_path)) throw new Error('本地证据必须使用项目相对路径');
  const url = 'url' in input ? safeUrl(input.url) : undefined;
  const responseUrl = input.method === 'fetch' ? safeUrl(input.response_url) : undefined;
  const source = {
    id: uuid(),
    ...('local_path' in input ? { local_path: input.local_path } : { url: url!.href }),
    fetch_event_id: eventId,
    snapshot_path: path.relative(paths.root, file).split(path.sep).join('/'),
    snapshot_hash: digest,
    content_type: input.content_type,
    provenance: input.method === 'fetch' ? 'retrieved' as const : 'imported' as const,
    ...normalizedMetadata(input, responseUrl ?? url, content, html),
  };
  withLock(`${file}.lock`, () => {
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!existing) fs.writeFileSync(file, input.bytes, { flag: 'wx', mode: 0o600, flush: true });
    else if (!existing.isFile() || existing.size !== input.bytes.length || sha256(fs.readFileSync(file)) !== digest) {
      throw new Error('存储中的同哈希证据快照已损坏');
    }
  });
  const details = input.method === 'fetch' ? { response_url: responseUrl!.href, status: input.status } : {};
  const event = new Ledger(paths.ledger).append(`evidence.${input.method}`, {
    proposal_id: proposalId,
    method: input.method,
    ...details,
    ...source,
    snapshot_bytes: input.bytes.length,
    output_digest: source.snapshot_hash,
  });
  return { event, source };
}

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function evidenceRecords(root: string, proposalId?: string): LedgerRecord[] {
  const ledger = new Ledger(projectPaths(root).ledger).snapshot();
  if (!ledger.ok) throw new Error('证据账本哈希链校验失败');
  return ledger.records.filter(({ payload }) => object(payload).proposal_id === proposalId);
}

export function snapshotsById(records: LedgerRecord[]): Map<unknown, LedgerRecord> {
  const result = new Map<unknown, LedgerRecord>();
  for (const record of records) {
    if (record.kind !== 'evidence.fetch' && record.kind !== 'evidence.import') continue;
    const id = object(record.payload).fetch_event_id;
    if (id === undefined) continue;
    if (result.has(id)) throw new Error(`证据快照事件 ID 重复：${id}`);
    result.set(id, record);
  }
  return result;
}

export function snapshotBytes(root: string, record: LedgerRecord): Buffer {
  const data = object(record.payload);
  const id = data.fetch_event_id;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('证据抓取事件编号无效');
  const paths = projectPaths(root);
  if (typeof data.snapshot_hash !== 'string' || !/^[a-f0-9]{64}$/.test(data.snapshot_hash)) {
    throw new Error('证据快照哈希无效');
  }
  const preferred = path.join(paths.evidence, `${data.snapshot_hash}.txt`);
  const relative = (file: string) => path.relative(paths.root, file).split(path.sep).join('/');
  const file = data.snapshot_path === relative(preferred) ? preferred : path.join(paths.evidence, `${id}.txt`);
  const expected = path.relative(paths.root, file).split(path.sep).join('/');
  if (data.snapshot_path !== expected || relative(fs.realpathSync.native(file)) !== expected || !fs.lstatSync(file).isFile()) {
    throw new Error('快照路径与账本不一致');
  }
  const local = record.kind === 'evidence.import' && isProjectPath(data.local_path) && data.url === undefined;
  const web = typeof data.url === 'string' && data.local_path === undefined;
  if ((!local && !web) || typeof data.id !== 'string' || typeof data.content_type !== 'string'
    || (record.kind === 'evidence.fetch' && (data.method !== 'fetch' || typeof data.status !== 'number'
      || !Number.isInteger(data.status) || data.status < 200 || data.status >= 300 || typeof data.response_url !== 'string'))
    || (record.kind === 'evidence.import' && data.method !== 'import')) {
    throw new Error('快照缺少有效来源与获取方式');
  }
  if (typeof data.url === 'string') webUrl(data.url);
  if (typeof data.response_url === 'string') webUrl(data.response_url);
  const stat = fs.statSync(file);
  if (stat.size > MAX_SNAPSHOT_BYTES || stat.size !== data.snapshot_bytes) throw new Error('快照大小、编码或哈希与账本不一致');
  const bytes = fs.readFileSync(file);
  if (!bytes.length || !isUtf8(bytes) || bytes.length !== data.snapshot_bytes
      || sha256(bytes) !== data.snapshot_hash || data.output_digest !== data.snapshot_hash) {
    throw new Error('快照大小、编码或哈希与账本不一致');
  }
  return bytes;
}

export function parseEvidenceOptions(args: string[]): Map<string, string> {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith('--') || options.has(key) || !value?.trim()
      || (value.startsWith('--') && key !== '--text' && key !== '--quote')) {
      throw new Error('证据命令参数必须使用 --选项 值');
    }
    options.set(key, value);
  }
  return options;
}

export function evidenceMetadata(options: Map<string, string>): EvidenceMetadata {
  return {
    source_kind: options.get('--source-kind') as EvidenceMetadata['source_kind'],
    material_kind: options.get('--material-kind') as EvidenceMetadata['material_kind'],
    work_id: options.get('--work-id'),
    source_version: options.get('--source-version'),
    original_sha256: options.get('--original-sha256'),
    original_pages: options.get('--original-pages'),
    derived_from_work_id: options.get('--derived-from-work-id'),
    upstream_artifact: options.get('--upstream-artifact') as EvidenceMetadata['upstream_artifact'],
    process_kind: options.get('--process-kind') as EvidenceMetadata['process_kind'],
  };
}

function loadSnapshot(root: string, proposalId: string, fetchId: string) {
  const record = snapshotsById(evidenceRecords(root, proposalId)).get(fetchId);
  if (!record) throw new Error('当前提案没有该证据快照事件');
  return { data: object(record.payload), bytes: snapshotBytes(root, record) };
}

/** Locate exact source text without registering a reader or making an assessment. */
export function evidenceExcerpt(root: string, proposalId: string, fetchId: string, text: string,
  options: { quote?: string; contextStart?: number } = {}) {
  if (!isText(text) || text.length > 2000 || Buffer.from(text).toString('utf8') !== text) {
    throw new Error('摘录必须是 1–2000 字符的非空 UTF-8 原文');
  }
  const { data, bytes } = loadSnapshot(root, proposalId, fetchId);
  const encoded = Buffer.from(text);
  const start = options.contextStart ?? bytes.indexOf(encoded);
  const end = start + encoded.length;
  if (!Number.isSafeInteger(start) || start < 0 || end > bytes.length || !bytes.subarray(start, end).equals(encoded)) {
    throw new Error('快照中找不到指定原文，请核对 --text 和 --context-start 的 UTF-8 字节位置');
  }
  if (options.contextStart === undefined && start !== bytes.lastIndexOf(encoded)) {
    throw new Error('快照内原文重复，请用 --context-start 指定 UTF-8 起始字节');
  }
  const quote = options.quote ?? text;
  const quoteStart = text.indexOf(quote);
  if (!isText(quote) || quoteStart < 0 || Buffer.from(quote).toString('utf8') !== quote) {
    throw new Error('--quote 必须是摘录中的非空原文');
  }
  if (quoteStart !== text.lastIndexOf(quote)) throw new Error('摘录内引句重复，请缩小摘录范围或扩充引句');
  const source = Object.fromEntries([...sourceIdentity, ...sourceMetadata]
    .filter(key => data[key] !== undefined).map(key => [key, data[key]])) as unknown as EvidenceSource;
  const id = `E-${sha256(`${fetchId}:${start}:${end}`).slice(0, 16)}`;
  return {
    source,
    evidence: { id, source_id: source.id, fetch_event_id: fetchId, context_window: text, context_start: start,
      context_end: end, context_hash: sha256(encoded), labels: [] as EvidenceLabel[] },
    quote: { evidence_id: id, quote, quote_start: quoteStart, quote_end: quoteStart + quote.length },
  };
}

export function evidenceCommand(root: string, proposalId: string, args: string[], cwd = root): unknown {
  const [action, ...flags] = args;
  const options = parseEvidenceOptions(flags);
  if (action === 'import') {
    const file = options.get('--file');
    let url = options.get('--url');
    if (!file) throw new Error('evidence import 需要 --file <UTF-8 文本> [--url <来源 URL>]');
    const requested = path.resolve(cwd, file);
    if (url && /^file:/i.test(url)) {
      const address = new URL(url);
      if (address.host || address.search || address.hash || !samePath(fileURLToPath(address), requested)) {
        throw new Error('本地 file: 地址必须与 --file 指向相同的项目文件');
      }
      url = undefined;
    }
    const local = fs.realpathSync.native(requested);
    const relative = path.relative(projectPaths(root).root, local).split(path.sep).join('/');
    if (!url && !isProjectPath(relative)) throw new Error('无 --url 时只能导入项目内的本地文件');
    const stat = fs.statSync(local);
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES) throw new Error('导入证据必须是至多 5 MiB 的普通文件');
    return saveEvidence(root, proposalId, {
      bytes: fs.readFileSync(local),
      ...(url ? { url } : { local_path: relative }),
      content_type: options.get('--content-type') ?? 'text/plain; charset=utf-8',
      method: 'import',
      ...evidenceMetadata(options),
    });
  }
  const fetchId = options.get('--fetch-id');
  if (action === 'excerpt') {
    const text = options.get('--text');
    const start = options.get('--context-start');
    if (!fetchId || !text) throw new Error('evidence excerpt 需要 --fetch-id 和 --text');
    if (start !== undefined && !/^\d+$/.test(start)) throw new Error('--context-start 必须是非负整数');
    return evidenceExcerpt(root, proposalId, fetchId, text, {
      contextStart: start === undefined ? undefined : Number(start), quote: options.get('--quote'),
    });
  }
  if (action !== 'read') throw new Error('evidence 需要 import、fetch、excerpt 或 read');
  const readerId = options.get('--reader-id')?.trim();
  const sessionId = options.get('--session-id')?.trim();
  if (!fetchId || !readerId || !sessionId) throw new Error('evidence read 需要 --fetch-id、--reader-id 和 --session-id');
  const { bytes } = loadSnapshot(root, proposalId, fetchId);
  const event = new Ledger(projectPaths(root).ledger).append('evidence.read', {
    proposal_id: proposalId,
    read_event_id: uuid(),
    fetch_event_id: fetchId,
    reader_id: readerId,
    session_id: sessionId,
    parent_session_id: options.get('--parent-session-id') ?? null,
    snapshot_hash: sha256(bytes),
    snapshot_bytes: bytes.length,
    read_start: 0,
    read_end: bytes.length,
    full_text_delivered: true,
  });
  return { event, content: bytes.toString('utf8') };
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export function researchEvidenceIds(input: unknown): string[] {
  const research = object(input);
  const innovation = object(research.innovation);
  const references = [ ...rows(research.gaps), ...rows(innovation.transfers), ...rows(innovation.observations),
    ...rows(innovation.candidates).flatMap(candidate => rows(candidate.recheck)) ];
  return [...new Set([
    ...rows(innovation.candidates).flatMap(c => rows(c.recheck).flatMap(r => rows(r.comparisons).map(item => item.ref))),
    ...rows(innovation.readings).map((item) => item.fetch_event_id),
    ...rows(innovation.candidates).flatMap(item => Array.isArray(item.source_refs) ? item.source_refs : []),
    ...rows(research.prior_work).map((item) => item.fetch_event_id),
    ...rows(research.uncertainties).flatMap((item) => Array.isArray(item.fetch_event_ids) ? item.fetch_event_ids : []),
    ...references.flatMap((item) => Array.isArray(item.evidence_refs) ? item.evidence_refs : []),
    ...rows(research.upstream_artifacts).map((item) => item.fetch_event_id),
    object(research.search).fetch_event_id,
    object(research.skill).fetch_event_id,
  ].filter(isText))];
}

function workKeys(data: Record<string, unknown>): string[] {
  const keys: string[] = [];
  if (isText(data.work_id)) keys.push(`work:${data.work_id.trim().toLowerCase()}`);
  if (isProjectPath(data.local_path)) keys.push(`local:${process.platform === 'win32' ? data.local_path.toLowerCase() : data.local_path}`);
  for (const address of [data.url, data.response_url]) {
    if (!isText(address)) continue;
    const url = safeUrl(address);
    const id = workIdentity(url);
    if (id) keys.push(`work:${id}`);
    keys.push(`url:${url.href}`);
  }
  if (isText(data.snapshot_hash)) keys.push(`hash:${data.snapshot_hash}`);
  if (isText(data.original_sha256)) keys.push(`original:${data.original_sha256}`);
  return [...new Set(keys)];
}

type ResearchProcessStatus = 'observed' | 'artifact_verified' | 'declared' | 'unavailable';

export function researchProcessStatus(
  records: LedgerRecord[], input: unknown, verifiedMaterials: ReadonlySet<string>,
): Record<'search' | 'skill', ResearchProcessStatus> {
  const research = object(input);
  const status = (kind: 'search' | 'skill'): ResearchProcessStatus => {
    const declaration = object(research[kind]);
    const material = declaration.fetch_event_id;
    if (isText(material) && verifiedMaterials.has(material) && records.some((record) => {
      const data = object(record.payload);
      return (record.kind === 'evidence.fetch' || record.kind === 'evidence.import') && data.fetch_event_id === material
        && (data.process_kind === kind || (kind === 'search' && data.upstream_artifact === '01_plan.json'));
    })) return 'artifact_verified';
    if (records.some((record) => {
      const event = object(object(record.payload).event);
      return record.kind === 'action.after' && event.tool_class === kind && event.success === true
        && isText(event.output_digest);
    })) return 'observed';
    if (declaration.status === 'unavailable' && material === undefined) return 'unavailable';
    return Object.keys(declaration).length ? 'declared' : 'unavailable';
  };
  return { search: status('search'), skill: status('skill') };
}

function structuredRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.map((item) => object(item));
  const fields = object(value);
  for (const key of ['papers', 'reviews', 'fulltext', 'items']) {
    if (Array.isArray(fields[key])) return (fields[key] as unknown[]).map((item) => object(item));
  }
  return Object.values(fields).filter((item) => typeof item === 'object' && item !== null).map((item) => object(item));
}

function validateUpstreamArtifact(name: string, value: unknown): string[] {
  let entries: Record<string, unknown>[];
  if (name === '04_fulltext.json') {
    entries = structuredRows(value);
    if (!entries.length || entries.some((row) => !isText(row.paper_id)
      || (!isText(row.status) && !isText(row.text_path) && row.pages === undefined && !isText(row.error)))) {
      return ['04_fulltext.json 必须逐篇记录论文编号、全文状态或失败原因'];
    }
    return [];
  }
  if (name === '05_reviews.json') {
    entries = structuredRows(value);
    if (!entries.length || entries.some((row) => !isText(row.paper_id) || !Object.keys(object(row.quality)).length
      || !Array.isArray(row.limitations) || (row.page_evidence ?? row.pages ?? row.locator ?? row.evidence) === undefined)) {
      return ['05_reviews.json 必须逐篇记录正文精读、页码证据、质量档位和局限'];
    }
    return [];
  }
  if (name === '06_landscape.json') {
    const gaps = rows(object(value).gaps);
    if (!gaps.length) return ['06_landscape.json 必须包含研究空白'];
    for (const gap of gaps) {
      if (!isText(gap.title) || !isText(gap.description) || !gapSources.includes(gap.source as typeof gapSources[number])
        || !isText(gap.why_it_matters) || !rows(gap.evidence).length || !rows(gap.closest_read).length
        || !Array.isArray(gap.check_queries) || gap.check_queries.length < 2
        || gap.check_queries.some((query) => !isText(query))) {
        return ['06_landscape.json 的研究空白必须包含证据、最近似工作、补查检索式和判断来源'];
      }
    }
    return [];
  }
  if (name === '09_meta_reviews.json') {
    entries = structuredRows(value);
    if (!entries.length) return ['09_meta_reviews.json 必须包含元评审记录'];
    for (const row of entries) {
      const review = object(row.review);
      if (!isText(row.proposal_id) || !rows(review.causes_of_death).length || !Object.keys(object(review.feasibility)).length
        || !Object.keys(object(review.cheapest_falsification)).length) {
        return ['09_meta_reviews.json 必须记录撞车、失败原因、可行性和最便宜的证伪实验'];
      }
    }
    return [];
  }
  if (name === '10_chair.json') {
    entries = structuredRows(value);
    if (!entries.length) return ['10_chair.json 必须包含综合评审记录'];
    for (const row of entries) {
      const summary = object(row.summary);
      if (!isText(row.proposal_id) || !Array.isArray(summary.overlap_check) || !Array.isArray(summary.disagreements)
        || !Object.keys(object(summary.first_experiment)).length || !Array.isArray(summary.must_verify)) {
        return ['10_chair.json 必须记录逐篇撞车核对、分歧、首个实验和待核实事项'];
      }
    }
    return [];
  }
  return [];
}

export function validateResearch(root: string, proposalId: string, file = projectPaths(root).research): string[] {
  const issues: string[] = [];
  try {
    const research = fs.existsSync(file) ? object(JSON.parse(fs.readFileSync(file, 'utf8'))) : {};
    if (research.proposal_id !== proposalId) {
      return ['在当前提案的 research.json 中记录 proposal_id、研究深度和关键不确定性'];
    }
    const records = evidenceRecords(root, proposalId);
    const snapshots = snapshotsById(records);
    const verified = new Map<string, LedgerRecord>();
    for (const id of researchEvidenceIds(research)) {
      try {
        const record = snapshots.get(id);
        if (!record) throw new Error('当前提案没有该证据快照事件');
        snapshotBytes(root, record);
        verified.set(id, record);
      } catch (error) {
        issues.push(`研究材料 ${id}：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const depth = research.depth;
    const legacy = depth === undefined;
    if (!legacy) {
      if (depth !== 'local' && depth !== 'comparative' && depth !== 'literature') {
        issues.push('depth 必须是 local、comparative 或 literature');
      }
      if (!isText(research.rationale)) issues.push('rationale 必须解释所选研究深度');
      const uncertainties = rows(research.uncertainties);
      if (!uncertainties.length) issues.push('uncertainties 必须列出关键不确定性');
      for (const item of uncertainties) {
        const ids = item.fetch_event_ids;
        const linked = Array.isArray(ids) && ids.length && ids.every((id) => isText(id) && verified.has(id));
        if (!isText(item.question) || (!linked && !isText(item.resolution))
          || (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => isText(id) && verified.has(id))))) {
          issues.push('关键不确定性必须给出问题及可核对材料或处理说明');
        }
      }
    }

    const works = new Set<string>();
    if (research.prior_work !== undefined && !Array.isArray(research.prior_work)) issues.push('prior_work 必须是已有工作列表');
    let comparisons = 0;
    let fullTexts = 0;
    let qualityAssessments = 0;
    for (const item of rows(research.prior_work)) {
      const record = isText(item.fetch_event_id) ? verified.get(item.fetch_event_id) : undefined;
      if (!record || !isText(item.comparison) || (!legacy && (!isText(item.relevance) || !isText(item.limitations)))) {
        issues.push('每项 prior_work 必须引用可核对材料，并说明比较、相关性和限制');
        continue;
      }
      const payload = object(record.payload);
      if (payload.material_kind === 'full_text') fullTexts += 1;
      if (depth === 'literature') {
        if (!qualityTiers.includes(item.quality as typeof qualityTiers[number])) {
          issues.push(`文献研究必须为 ${item.fetch_event_id} 标注 high、medium 或 low 质量档位`);
        } else qualityAssessments += 1;
      }
      const keys = workKeys(payload);
      if (keys.some((key) => works.has(key))) {
        issues.push(`prior_work 重复列出同一工作：${item.fetch_event_id}`);
      } else comparisons += 1;
      for (const key of keys) works.add(key);
    }
    if (legacy && ![...verified.values()].some((record) => record.kind === 'evidence.fetch')) {
      issues.push('旧版研究声明缺少本提案可核对的联网抓取快照');
    }
    if (depth === 'comparative' && comparisons < 2) issues.push('comparative 研究必须比较至少两个不同的已有工作');
    if (depth === 'literature' && comparisons < 2) issues.push('literature 研究必须比较至少两个不同的已有工作');
    if (depth === 'literature' && fullTexts === 0) issues.push('literature 研究必须至少引用一份可核对的全文材料');
    if (depth === 'literature' && qualityAssessments === 0) issues.push('literature 研究必须给出文献质量判断');
    if (!legacy && depth !== 'local') {
      const gaps = rows(research.gaps);
      if (!Array.isArray(research.gaps) || !gaps.length) {
        issues.push('gaps 必须以结构化条目说明本提案拟填补的研究空白');
      }
      const gapIds = new Set<string>();
      for (const [index, gap] of gaps.entries()) {
        const label = isText(gap.id) ? gap.id : `第 ${index + 1} 条`;
        if (!isText(gap.id) || gapIds.has(gap.id)) issues.push(`gaps ${label} 的 id 必须唯一且非空`);
        else gapIds.add(gap.id);
        if (!isText(gap.description)) issues.push(`gaps ${label} 必须说明空白内容`);
        if (!gapSources.includes(gap.source as typeof gapSources[number])) {
          issues.push(`gaps ${label} 的 source 必须是 authors_admit 或 inferred`);
        }
        if (!isText(gap.why_it_matters)) issues.push(`gaps ${label} 必须说明为什么重要`);
        const refs = gap.evidence_refs;
        if (!Array.isArray(refs) || !refs.length || !refs.every((id) => isText(id) && verified.has(id))) {
          issues.push(`gaps ${label} 必须引用本提案可核对的证据`);
        }
        const closest = rows(gap.closest_work);
        if (!closest.length) issues.push(`gaps ${label} 必须列出最近似工作`);
        for (const work of closest) {
          if (!isText(work.work_id) || !isText(work.overlap) || !isText(work.difference) || !isText(work.locator)) {
            issues.push(`gaps ${label} 的最近似工作必须说明重合、差异和定位`);
          }
        }
        const queries = gap.check_queries;
        if (!Array.isArray(queries) || queries.length < 2 || queries.some((query) => !isText(query))) {
          issues.push(`gaps ${label} 必须给出至少两条补查检索式`);
        }
      }
    }

    const statuses = researchProcessStatus(records, research, new Set(verified.keys()));
    for (const kind of ['search', 'skill'] as const) {
      const declaration = object(research[kind]);
      if (declaration.status !== undefined && declaration.status !== statuses[kind]) {
        issues.push(`${kind} 过程状态应为 ${statuses[kind]}`);
      }
    }
    if (research.upstream_artifacts !== undefined && !Array.isArray(research.upstream_artifacts)) {
      issues.push('upstream_artifacts 必须是研究工件列表');
    }
    for (const item of rows(research.upstream_artifacts)) {
      const record = isText(item.fetch_event_id) ? verified.get(item.fetch_event_id) : undefined;
      const artifact = object(record?.payload).upstream_artifact;
      if (!record || !artifact || item.artifact !== artifact || !isText(item.relevance)) {
        issues.push('上游研究工件必须匹配本提案保存的工件类型，并说明与当前提案的关系');
        continue;
      }
      try {
        const data: unknown = JSON.parse(snapshotBytes(root, record).toString('utf8'));
        issues.push(...validateUpstreamArtifact(String(artifact), data));
      } catch (error) {
        issues.push(`${String(artifact)} 无法解析：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  }
  return issues;
}
