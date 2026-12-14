import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import YAML from 'yaml';
import { designEvidenceIds, validateDesignText } from '../core/design.js';
import { evidenceCommand, evidenceExcerpt, evidenceRecords, fetchEvidenceSource, object, saveEvidence, validateResearch } from '../core/evidence.js';
import { Ledger } from '../core/ledger.js';
import { freezeReviewInputs, reviewAuditReport, verifyLiveReviewInputs } from '../core/review.js';
import { projectPaths, proposalPaths, sha256, uuid, writeJson } from '../core/util.js';

test('抓取和导入绑定来源，全文读取返回 UTF-8 内容与字节范围', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const retrieved = '正文😀\r\n';
  const server = http.createServer((request, response) => {
    if (request.url === '/redirect') response.writeHead(302, { location: '/reference' }).end();
    else response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(retrieved);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  await assert.rejects(fetchEvidenceSource(`${baseUrl}/redirect`), /公网/);
  await assert.rejects(fetchEvidenceSource('http://10.0.0.1/private'), /公网/);
  const fetched = saveEvidence(root, 'proposal', await fetchEvidenceSource(`${baseUrl}/redirect`, { allowPrivate: true }));
  assert.equal(fetched.event.kind, 'evidence.fetch');
  assert.equal(fetched.source.url, `${baseUrl}/redirect`);
  assert.equal(object(fetched.event.payload).response_url, `${baseUrl}/reference`);
  assert.equal(fetched.source.snapshot_hash, sha256(Buffer.from(retrieved)));
  assert.deepEqual(evidenceExcerpt(root, 'proposal', fetched.source.fetch_event_id, retrieved).source,
    JSON.parse(JSON.stringify(fetched.source)));

  const local = path.join(root, 'local.txt');
  fs.writeFileSync(local, '本地导入');
  const imported = object(evidenceCommand(root, 'proposal', ['import', '--file', local, '--url', 'https://example.org/reference']));
  assert.equal(object(imported.event).kind, 'evidence.import');
  assert.equal(object(object(imported.event).payload).status, undefined);

  const args = ['read', '--fetch-id', fetched.source.fetch_event_id, '--reader-id', 'reader', '--session-id', 'session'];
  const read = object(evidenceCommand(root, 'proposal', args));
  const record = object(object(read.event).payload);
  assert.equal(read.content, retrieved);
  assert.equal(record.read_end, Buffer.byteLength(retrieved));
  assert.equal(record.reader_id, 'reader');
  assert.equal(record.full_text_delivered, true);
  assert.throws(() => evidenceCommand(root, 'another-proposal', args), /当前提案没有/);

  fs.writeFileSync(path.join(root, fetched.source.snapshot_path), 'changed');
  assert.throws(() => evidenceCommand(root, 'proposal', args), /快照大小、编码或哈希/);
});

test('离线导入记录项目真实相对路径及快照，原文件变动后仍可追溯', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-local-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'project');
  const cwd = path.join(root, 'src');
  const outside = path.join(parent, 'external');
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'test.txt'), '外部');
  fs.symlinkSync(outside, path.join(cwd, 'other'), process.platform === 'win32' ? 'junction' : 'dir');
  const load = (file: string, ...args: string[]) =>
    evidenceCommand(root, 'proposal', ['import', '--file', file, ...args], cwd) as ReturnType<typeof saveEvidence>;
  assert.throws(() => load('../../external/test.txt'), /项目内/);
  assert.throws(() => load('other/test.txt'), /项目内/);
  assert.equal(load('../../external/test.txt', '--url', 'https://example.org/work').source.url, 'https://example.org/work');
  const file = path.join(cwd, '示例.ts');
  fs.writeFileSync(file, '版本一');
  const fileSource = load('示例.ts', '--url', pathToFileURL(file).href).source;
  assert.equal(fileSource.local_path, 'src/示例.ts');
  assert.equal(fileSource.url, undefined);
  assert.throws(() => load('示例.ts', '--url', pathToFileURL(path.join(cwd, 'other.ts')).href), /相同/);
  assert.throws(() => load('../../external/test.txt', '--url', pathToFileURL(path.join(outside, 'test.txt')).href), /项目内/);
  const { source, event } = load('示例.ts', '--source-version', 'v1', '--source-kind', 'source_code');
  assert.equal(source.local_path, 'src/示例.ts');
  assert.equal(source.url, undefined);
  assert.equal(source.snapshot_hash, sha256('版本一'));
  assert.equal(source.source_version, 'v1');
  assert.equal(source.provenance, 'imported');
  assert.equal(JSON.stringify(event).includes(path.basename(parent)), false);
  fs.writeFileSync(file, '版本二');
  const updated = load('示例.ts', '--source-version', 'v2').source;
  fs.unlinkSync(file);
  assert.equal(evidenceExcerpt(root, 'proposal', source.fetch_event_id, '版本一').source.local_path, source.local_path);
  const research = projectPaths(root).research;
  writeJson(research, { proposal_id: 'proposal', depth: 'local', rationale: '验证版本关联',
    uncertainties: [{ question: '是否重复？', resolution: '对比文件归属' }],
    prior_work: [source, updated].map(item => ({
      fetch_event_id: item.fetch_event_id, comparison: '版本比较', relevance: '同一文件', limitations: '局部',
    })) });
  assert.match(validateResearch(root, 'proposal', research).join(' '), /同一工作/);
});

test('摘录按 UTF-8 字节定位上下文、按 UTF-16 定位引句，不能代替完整读取', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-excerpt-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const context = '甲😀支持中文';
  const prefix = `${context}\r\n--version `;
  const start = Buffer.byteLength(prefix);
  fs.writeFileSync(path.join(root, '说明.txt'), prefix + context);
  const { source } = evidenceCommand(root, 'proposal', ['import', '--file', '说明.txt']) as ReturnType<typeof saveEvidence>;
  const fetchId = source.fetch_event_id;
  const args = ['excerpt', '--fetch-id', fetchId, '--text', context];
  assert.throws(() => evidenceCommand(root, 'proposal', args), /重复/);
  assert.throws(() => evidenceCommand(root, 'proposal', [...args, '--context-start', '-1']), /非负整数/);
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, context, { contextStart: prefix.length }), /字节位置/);
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, '其他文本'), /找不到/);
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, '字'.repeat(2001)), /2000/);
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, prefix + context, { quote: '中文' }), /引句重复/);
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, prefix, { quote: '不存在' }), /非空原文/);
  assert.throws(() => evidenceExcerpt(root, 'another', fetchId, prefix), /当前提案没有/);
  const result = evidenceCommand(root, 'proposal',
    [...args, '--context-start', String(start), '--quote', '支持中文']) as ReturnType<typeof evidenceExcerpt>;
  assert.deepEqual(result.source, JSON.parse(JSON.stringify(source)));
  assert.deepEqual(result.evidence, {
    id: result.quote.evidence_id, source_id: source.id, fetch_event_id: fetchId,
    context_window: context, context_start: start, context_end: start + Buffer.byteLength(context),
    context_hash: sha256(context), labels: [],
  });
  assert.deepEqual(result.quote, { evidence_id: result.evidence.id, quote: '支持中文', quote_start: 3, quote_end: 7 });
  const first = evidenceExcerpt(root, 'proposal', fetchId, context, { contextStart: 0 });
  assert.equal(first.quote.quote, context);
  assert.notEqual(first.evidence.id, result.evidence.id);
  assert.deepEqual(evidenceCommand(root, 'proposal', ['excerpt', '--fetch-id', fetchId, '--text', '--version', '--quote', '--version']),
    evidenceExcerpt(root, 'proposal', fetchId, '--version'));
  assert.equal(evidenceRecords(root, 'proposal').length, 1);
  fs.writeFileSync(path.join(root, source.snapshot_path), '过期');
  assert.throws(() => evidenceExcerpt(root, 'proposal', fetchId, context, { contextStart: 0 }), /哈希/);
});

test('无钩子可明确报告不可用，材料与宿主观察优先于自述', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-process-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = projectPaths(root);
  const research = {
    proposal_id: 'proposal', depth: 'local', rationale: '只需本地材料',
    uncertainties: [{ question: '有无外部检索？', resolution: '未启用' }],
    skill: { status: 'unavailable', reason: '未启用' }, search: { status: 'unavailable' },
  };
  writeJson(paths.research, research);
  assert.deepEqual(validateResearch(root, 'proposal'), []);
  writeJson(paths.research, { ...research, skill: { status: 'observed' } });
  assert.match(validateResearch(root, 'proposal').join(' '), /skill 过程状态应为 declared/);
  const snapshot = saveEvidence(root, 'proposal', { method: 'import', bytes: Buffer.from('检索记录'),
    url: 'https://example.org/search', content_type: 'text/plain', process_kind: 'search' });
  writeJson(paths.research, { ...research, search: { status: 'unavailable', fetch_event_id: snapshot.source.fetch_event_id } });
  new Ledger(paths.ledger).append('action.after', { proposal_id: 'proposal', event: {
    tool_class: 'skill', success: true, output_digest: sha256('skill'),
  } });
  const issues = validateResearch(root, 'proposal').join(' ');
  assert.match(issues, /search 过程状态应为 artifact_verified/);
  assert.match(issues, /skill 过程状态应为 observed/);
});

test('研究校验根据关键不确定性核对材料，识别重复工作', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-research-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const server = http.createServer((_request, response) => response.end('published reference'));
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const fetched = saveEvidence(root, 'proposal', await fetchEvidenceSource(`http://127.0.0.1:${address.port}/reference`, { allowPrivate: true }));
  const imported = ['https://example.org/reference', 'https://example.com/reference'].map((url) =>
    saveEvidence(root, 'proposal', { method: 'import', url, bytes: Buffer.from('prior work'), content_type: 'text/plain' }));
  assert.equal(imported[0]!.source.snapshot_path, imported[1]!.source.snapshot_path);
  const second = saveEvidence(root, 'proposal', {
    method: 'import', url: 'https://example.net/other', bytes: Buffer.from('another prior work'), content_type: 'text/plain',
  });
  const prior = (source: typeof fetched.source) => ({
    fetch_event_id: source.fetch_event_id, comparison: '说明与当前设计的区别。',
    relevance: '与当前设计有相同的目标。', limitations: '环境与目标项目不同。',
  });
  const research = {
    proposal_id: 'proposal',
    depth: 'comparative',
    rationale: '比较现有工作与提案目标的重叠。',
    uncertainties: [{ question: '现有工作是否覆盖当前设计？', fetch_event_ids: [fetched.source.fetch_event_id] }],
    prior_work: [prior(fetched.source), prior(second.source)],
    gaps: [{
      id: 'G1', description: '现有工作没有覆盖当前设计。', source: 'inferred',
      evidence_refs: [fetched.source.fetch_event_id, second.source.fetch_event_id],
      closest_work: [{ work_id: 'reference', overlap: '目标相同。', difference: '环境不同。', locator: '摘要与实验设置' }],
      check_queries: ['reference design comparison', 'prior work environment difference'],
      why_it_matters: '如果已有工作已经覆盖该设计，就没有继续研究的必要。',
    }],
  };
  const researchFile = path.join(projectPaths(root).guard, 'research.json');
  fs.writeFileSync(researchFile, JSON.stringify(research));
  assert.deepEqual(validateResearch(root, 'proposal'), []);
  const looseGap = { ...research, gap: '研究空白说明' } as Record<string, unknown>;
  delete looseGap.gaps;
  fs.writeFileSync(researchFile, JSON.stringify(looseGap));
  assert.ok(validateResearch(root, 'proposal').some((issue) => issue.includes('gaps')));
  fs.writeFileSync(researchFile, JSON.stringify(research));
  const duplicateResearch = {
    ...research,
    prior_work: [...research.prior_work, ...imported.map(({ source }) => ({
      ...research.prior_work[0]!, fetch_event_id: source.fetch_event_id,
    }))],
  };
  fs.writeFileSync(researchFile, JSON.stringify(duplicateResearch));
  assert.ok(validateResearch(root, 'proposal').some((issue) => issue.includes('同一工作')));
  fs.writeFileSync(researchFile, JSON.stringify(research));
  assert.ok(validateResearch(root, 'another-proposal').length > 0);
  fs.rmSync(path.join(root, imported[0]!.source.snapshot_path));
  assert.deepEqual(validateResearch(root, 'proposal'), []);
  fs.rmSync(path.join(root, fetched.source.snapshot_path));
  assert.ok(validateResearch(root, 'proposal').some((issue) => issue.includes(fetched.source.fetch_event_id)));
});

test('只被 gaps 引用的证据也核对并冻结，原快照变动后仍可查阅评审副本', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-gap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const proposalId = uuid();
  const paths = proposalPaths(root, proposalId);
  const sources = ['工作一', '工作二', '补查证据'].map((name) => {
    fs.writeFileSync(path.join(root, name), name);
    return (evidenceCommand(root, proposalId, ['import', '--file', name]) as ReturnType<typeof saveEvidence>).source;
  });
  const gapSource = sources[2]!;
  const research = {
    proposal_id: proposalId, depth: 'comparative', rationale: '比较已有工具',
    uncertainties: [{ question: '有哪些差异？', resolution: '比较两项工作，额外补查' }],
    prior_work: sources.slice(0, 2).map(item => ({
      fetch_event_id: item.fetch_event_id, comparison: '方法不同', relevance: '范围相近', limitations: '仅限本地',
    })),
    gaps: [{ id: 'G', description: '补查资料给出范围', source: 'inferred', evidence_refs: [gapSource.fetch_event_id],
      closest_work: [{ work_id: '工作一', overlap: '部分重叠', difference: '范围不同', locator: '第一行' }],
      check_queries: ['工作一 范围', '工作二 范围'], why_it_matters: '范围决定适用性' }],
  };
  writeJson(paths.research, research);
  assert.deepEqual(validateResearch(root, proposalId, paths.research), []);
  const design = Buffer.from('{}');
  const state = { proposal_id: proposalId, review_batch: uuid(), design_hash: sha256(design) };
  freezeReviewInputs(paths, state, design);
  fs.writeFileSync(path.join(root, gapSource.snapshot_path), '已变更');
  assert.match(validateResearch(root, proposalId, paths.research).join(' '), /哈希/);
  assert.throws(() => verifyLiveReviewInputs(paths, state, design), /哈希/);
  assert.ok(reviewAuditReport(paths, state).evidence.some(entry => entry.content === '补查证据'));
});

test('五轴区分适用性、零等级、必要证据和辅助证据', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-claim-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const windows = ['当前版本正式支持该行为。', '旧版本个案中观察到了该行为。'];
  fs.writeFileSync(path.join(root, 'project.txt'), windows.join('\n'));
  const { source } = evidenceCommand(root, 'proposal', ['import', '--file', 'project.txt']) as ReturnType<typeof saveEvidence>;
  const axisLevels = (relation: number | 'unknown') => ({ relation, modality: null, scope: null, temporality: null, numeric: null });
  const labels = ['alice', 'bob'].map((annotator) => {
    const read = object(evidenceCommand(root, 'proposal', [
      'read', '--fetch-id', source.fetch_event_id, '--reader-id', annotator, '--session-id', `read-${annotator}`,
    ]));
    return { annotator, read_event_id: object(object(read.event).payload).read_event_id };
  });
  const evidence = windows.map((context_window, index) => ({
    ...evidenceExcerpt(root, 'proposal', source.fetch_event_id, context_window).evidence, id: `E${index + 1}`,
    labels: labels.map((label) => ({ ...label, force_by_axis: axisLevels(index === 0 ? 2 : 0) })),
  }));
  const role = (entry: typeof evidence[number], role: string) => ({
    role, warrant: '版本与主张的关系。', conditions: '按该版本核对。',
    quote: { evidence_id: entry.id, quote: entry.context_window, quote_start: 0, quote_end: entry.context_window.length },
  });
  const claim = {
    id: 'C1', text: '当前版本支持该行为。', author: 'author', author_force: axisLevels(2),
    annotations: labels.map((label) => ({
      annotator: label.annotator, read_event_ids: [label.read_event_id], force_by_axis: axisLevels(2),
    })),
    evidence_by_axis: { relation: ['E1', 'E2'] },
    evidence_roles_by_axis: { relation: { E1: role(evidence[0]!, 'supporting'), E2: role(evidence[1]!, 'supplementary') } },
    falsifier: {
      observation: '在当前版本复测该行为',
      dataset: '本仓的最小复现用例',
      baseline: '未应用该设计的同一用例',
      metric: '行为是否复现',
      failure_condition: '行为不可复现',
      timebox: '一个验证批次',
      decision: '不可复现即停止该主张',
    },
    load_bearing: true, depends_on: [],
  };
  const pack = {
    design: { title: '设计', version: '1', problem: '问题', method: '方法', scope: '范围', non_goals: [] },
    sources: [source], evidence, claims: [claim], artifacts: [], review_contract: { core_only: true },
  };
  const validate = () => validateDesignText(YAML.stringify(pack), { root, proposalId: 'proposal' });
  assert.deepEqual(designEvidenceIds(pack), [source.fetch_event_id]);
  assert.equal(validate().status, 'pass');
  source.local_path = 'other.txt';
  assert.match(validate().issues.join(' '), /元数据/);
  source.local_path = 'project.txt';
  claim.evidence_roles_by_axis.relation.E2.role = 'necessary';
  const result = validate();
  assert.deepEqual(result.hard_violations, ['C1/relation']);
  assert.equal(result.diagnostics[0]?.evidence_levels.find(({ evidence_id }) => evidence_id === 'E2')?.levels[0], 0);
  claim.evidence_roles_by_axis.relation.E2.role = 'counter';
  claim.annotations[0]!.force_by_axis.relation = 'unknown';
  assert.deepEqual(validate().soft_violations, ['C1/relation']);
});

test('不把验证页面存为证据，URL 令牌不进入账本', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-source-quality-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = { method: 'import' as const, url: 'https://example.com/work?token=private&version=1' };
  assert.throws(() => saveEvidence(root, 'proposal', {
    ...input, bytes: Buffer.from('<html><title>Just a moment...</title></html>'), content_type: 'text/html',
  }), /正文/);
  const saved = saveEvidence(root, 'proposal', {
    ...input, bytes: Buffer.from('A source'), content_type: 'text/plain',
  });
  assert.equal(saved.source.url, 'https://example.com/work?version=1');
  assert.doesNotMatch(JSON.stringify(saved.event), /private/);
});
