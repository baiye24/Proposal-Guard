import { learnReadings, loadKnowledge } from '../core/knowledge.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { designBrief, type Research } from '../core/brief.js';
import { assess, emptyTransfer } from '../core/assessment.js';
import { evidenceRecords, researchEvidenceIds, snapshotBytes, snapshotsById } from '../core/evidence.js';
import { extractPaper } from '../core/paper.js';
import { createProposal } from '../core/proposal.js';
import { study } from '../core/study.js';
import { projectPaths, readJson, sha256, writeJson } from '../core/util.js';

const preview = 'http://localhost/preview.pdf';
const full = 'http://localhost/full/graph';

test('PDF 正文按页输出，保留精读的页码定位', async () => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    ...[6, 7].map(n => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ' + n + ' 0 R >>'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...['Methods', 'Results'].map(section => {
      const body = 'BT /F1 11 Tf 40 720 Td 14 TL (' + section + ') Tj T* ' +
        '(Compare decision costs under the same budget.) Tj T* '.repeat(12) + 'ET';
      return '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream';
    }),
  ];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 8\n0000000000 65535 f \n';
  for (const [i, obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  }
  pdf += xref + 'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF';
  const article = await extractPaper(Buffer.from(pdf));
  assert.equal(article.pages, 2);
  assert.match(article.text, /## Page 1\nMethods[\s\S]*## Page 2\nResults/);
});
const paragraph = '<p>每轮固定核查额度，记录各组的依赖覆盖和未命中计数，保留独立对照组。</p>'.repeat(60);
const abstract = '<article><h1>Graph selection</h1><h2>Abstract</h2>' + paragraph + '</article>';
const paper = '<article><h1>Graph selection</h1><nav>网站导航</nav><h2>Methods</h2>' +
  '<math alttext="x_i ≤ x_j"><mi>x</mi></math>' + paragraph +
  '<h2>Results</h2><p>保留组间差异。</p><aside>推荐阅读</aside></article>';

function fixture(t: TestContext, request: typeof fetch) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-study-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', request);
  const previous = process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH;
  process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH;
    else process.env.PROPOSAL_GUARD_ALLOW_PRIVATE_FETCH = previous;
  });
  const project = projectPaths(root);
  const { state, paths } = createProposal(project, 'design', '有限预算下核查依赖');
  const id = state.proposal_id!;
  return { project, paths, id, research: () => readJson<Research>(paths.research) };
}

test('检索命中摘要页后尝试同一论文的另一地址，仅登记可复核的正文，精读留空', async t => {
  const requested: string[] = [];
  const { project, paths, id, research } = fixture(t, async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.openalex.org') return Response.json({ results: [{
      id: 'https://openalex.org/W1', title: 'Graph selection', doi: '10.1234/graph',
      abstract_inverted_index: { 'We use a greedy algorithm.': [0] },
      best_oa_location: { is_oa: true, pdf_url: preview, landing_page_url: full },
    }, {
      id: 'https://openalex.org/W9', title: 'Unrelated work',
      open_access: { is_oa: true, oa_url: 'http://localhost/full/unrelated' },
    }] });
    requested.push(url.href);
    return new Response(url.href === preview ? abstract : paper);
  });
  const run = await study(project, id, { queries: ['graph selection'], methods: ['greedy algorithm'], urls: [], papers: 2 });
  assert.equal(run.stats?.shortlisted, 2);
  assert.deepEqual(requested, [preview, full]);
  assert.deepEqual(run.failures, []);
  assert.equal(run.articles.length, 1);
  const { source, sections, file } = run.articles[0]!;
  assert.deepEqual(sections, ['Graph selection', 'Methods', 'Results']);
  assert.equal(source.url, full);
  assert.equal(source.material_kind, 'full_text');
  assert.equal(source.provenance, 'retrieved');
  assert.equal(source.original_sha256, sha256(paper));
  const records = evidenceRecords(project.root, id);
  assert.deepEqual(records.filter(r => r.kind.startsWith('evidence.')).map(r => r.kind), ['evidence.fetch']);
  const snapshot = snapshotBytes(project.root, snapshotsById(records).get(source.fetch_event_id)!);
  assert.deepEqual(fs.readFileSync(file), snapshot);
  assert.equal(source.snapshot_hash, sha256(snapshot));
  assert.match(snapshot.toString(), /x_i ≤ x_j[\s\S]*## Results[\s\S]*保留组间差异/);
  assert.doesNotMatch(snapshot.toString(), /网站导航|推荐阅读|Abstract|<article>/);
  assert.deepEqual(research().innovation!.readings, [{
    title: 'Graph selection', fetch_event_id: source.fetch_event_id, original_sha256: source.original_sha256,
    locator: '', mechanism: '',
    assumptions: '', result: '', limit: '', transfer: '', assessment: emptyTransfer(),
  }]);
  const brief = designBrief(paths, id);
  assert.ok(brief.includes(full));
  const filled = research();
  Object.assign(filled.innovation!.readings![0]!, {locator:'Methods',mechanism:'依赖覆盖',result:'保留组间差异',limit:'额度不足'});
  writeJson(paths.research,filled);
  assert.equal(learnReadings(paths,id).imported,2);
  assert.deepEqual(loadKnowledge(paths).map(r=>r.sources),[[full],[full]]);
  assert.equal(learnReadings(paths,id).changed,false);
  assert.match(brief, /Graph selection[\s\S]*已获取正文，待精读/);
});

test('长摘要没有正文章节时记录失败，不写入证据或精读笔记', async t => {
  const { project, id, research } = fixture(t, async () => new Response(abstract));
  const run = await study(project, id, { queries: [], urls: [preview], papers: 1 });
  assert.deepEqual(run.articles, []);
  assert.equal(run.failures[0]?.work, preview);
  assert.match(run.failures[0]!.reason, /摘要|正文/);
  assert.equal(snapshotsById(evidenceRecords(project.root, id)).size, 0);
  assert.deepEqual(research().innovation!.readings, []);
});

test('查新按组件和组合定位先例，复用笔记，改一个条件仅重查本项及相关组合', async t => {
  const calls: string[] = [];
  const { project, paths, id, research } = fixture(t, async input => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.openalex.org') return new Response(paper.replace('Graph selection', url.pathname));
    const q = url.searchParams.get('search')!;
    calls.push(q);
    const n = q === 'beta' && calls.filter(item => item === q).length > 1
      ? 3 : ['alpha', 'beta', 'joint', 'inspiration'].indexOf(q);
    return Response.json({ results: n < 0 ? [] : [{
      id: 'W' + n, title: q, abstract_inverted_index: { 'We use a greedy algorithm for coverage.': [0] },
      best_oa_location: { pdf_url: 'http://localhost/full/' + n },
    }] });
  });
  const initial = research();
  initial.innovation!.screening = { methods: ['greedy algorithm'], goals: ['coverage'] };
  const c = initial.innovation!.candidates[0]!;
  Object.assign(c, { name: '组合', option: 'recommended', best_for: '有限预算', change: '联合选择', tradeoff: '计算量',
    experiment: '同预算比较覆盖', revision: { closest: 'joint', overlap: '贪心', delta: '条件覆盖', decision: '保留', increment: 3 } });
  c.claims = [
    { id: 'A', text: '排序', queries: ['alpha'] },
    { id: 'B', text: '去重', queries: ['beta'] },
    { id: 'C', text: '联合选择', queries: ['joint'], depends_on: ['A', 'B'], delta: '条件覆盖' },
  ];
  writeJson(paths.research, initial);
  const opts = { queries: [], urls: [], candidate: c.name, papers: 3 };
  const inspiration = await study(project, id, { ...opts, analogyQueries: ['inspiration'] });
  assert.deepEqual(inspiration.articles[0]!.prior_queries, []);
  assert.deepEqual(research().innovation!.candidates[0]!.recheck, c.recheck);
  const run = await study(project, id, opts);
  assert.deepEqual(calls, ['inspiration', 'alpha', 'beta', 'joint']);
  assert.equal(run.articles.length, 3);
  const doc = research();
  const candidate = doc.innovation!.candidates[0]!;
  for (const note of doc.innovation!.readings!) Object.assign(note, {
    locator: 'Methods', mechanism: '贪心', assumptions: '固定额度', result: '比较覆盖',
    limit: '互补', transfer: '选择顺序', assessment: { variables: '目标到集合', boundary: '成本可加',
      ratings: { structure: 5, technique: 4, mapping: 4, feasibility: 4, evidence: 4 } },
  });
  const extra = inspiration.articles[0]!.note_id;
  candidate.source_refs = [extra];
  for (const [i, claim] of candidate.claims!.entries()) {
    const row = candidate.recheck.find(r => r.query === claim.queries[0])!;
    row.finding = '正文比较';
    row.comparisons = [{ claim_id: claim.id, ref: run.articles.find(a => a.title === row.query)!.note_id,
      locator: 'Methods', coverage: i === 2 ? 'partial' : 'full', reason: '核对图约束' }];
  }
  const view = () => assess(paths, id, doc).candidates[0]!;
  assert.equal(view().innovation, 6);
  assert.equal(view().matrix!.rows[2]!.status, '组件分散已有，组合尚有可测差异');
  const joint = candidate.recheck.find(r => r.query === 'joint')!.comparisons![0]!;
  joint.coverage = 'full';
  assert.equal(view().innovation, 0);
  assert.equal(view().matrix!.reuse, true);
  const alpha = candidate.recheck.find(r => r.query === 'alpha')!.comparisons![0]!;
  alpha.coverage = 'partial';
  candidate.claims![0]!.delta = '单项差异';
  assert.deepEqual(view().matrix!.remaining, [{ id: 'A', delta: '单项差异' }]);
  assert.equal(view().matrix!.reuse, false);
  alpha.coverage = 'full';
  joint.coverage = 'partial';
  const original = joint.ref;
  joint.ref = extra;
  assert.equal(view().innovation, null);
  assert.match(view().matrix!.rows[2]!.comparisons[0]!.issue!, /未对应/);
  joint.supplement = true;
  assert.equal(view().innovation, null);
  joint.ref = original;
  delete joint.supplement;
  candidate.source_refs = ['missing'];
  assert.equal(view().eligible, false);
  writeJson(paths.research, doc);
  assert.doesNotMatch(designBrief(paths, id), /\*\*推荐\*\* 组合/);
  candidate.source_refs = [extra];
  writeJson(paths.research, doc);
  assert.match(designBrief(paths, id), /组件分散已有[\s\S]*本式命中[\s\S]*条件覆盖/);
  assert.equal((await study(project, id, opts)).skipped, true);
  assert.equal(calls.length, 4);
  candidate.claims![0]!.conditions = '只允许单次操作';
  candidate.change = '修改 A 的前提';
  assert.deepEqual(view().matrix!.pending_queries, ['alpha', 'joint']);
  assert.equal(view().innovation, null);
  writeJson(paths.research, doc);
  const next = await study(project, id, opts);
  assert.deepEqual(calls.slice(4), ['alpha', 'joint']);
  assert.equal(next.articles.length, 2);
  assert.equal(next.articles[0]!.note_id, run.articles.find(a => a.title === next.articles[0]!.title)!.note_id);
  const updated = assess(paths, id).candidates[0]!.matrix!;
  assert.equal(updated.rows[1]!.ready, true);
  assert.deepEqual(updated.rows[2]!.pending, ['joint']);
  assert.deepEqual(updated.rows[0]!.comparisons, []);
  const refresh = await study(project, id, { ...opts, queries: ['beta'] });
  const refreshed = research();
  const fresh = refreshed.innovation!.candidates[0]!.recheck.at(-1)!;
  fresh.finding = '本次仅重合一部分';
  fresh.comparisons = [{ claim_id: 'B', ref: refresh.articles[0]!.note_id, locator: '§2', coverage: 'partial', reason: '条件不同' }];
  const retained = assess(paths, id, refreshed).candidates[0]!.matrix!.rows[1]!;
  assert.equal(retained.status, '单篇已覆盖');
  assert.equal(retained.comparisons.find(m => m.coverage === 'full')?.historical, true);
  candidate.claims![0]!.depends_on = ['C'];
  assert.match(view().status, /成环/);
  assert.deepEqual(researchEvidenceIds({ innovation: { observations: [{ evidence_refs: ['local'] }],
    candidates: [{ recheck: [{ comparisons: [joint] }] }] } }).sort(), [original, 'local'].sort());
});

test('二次检索只回填指定候选的成功检索式，保留首轮笔记、记录和其他方案', async t => {
  const query = 'weighted graph sampling';
  const failed = 'sampling replication';
  const next = 'http://localhost/full/sampling';
  const { project, paths, id, research } = fixture(t, async input => {
    const url = new URL(String(input));
    if (url.href === full) return new Response(paper);
    if (url.href === next) return new Response(paper.replace('Graph selection', 'Weighted graph sampling'));
    if (url.searchParams.get('search') === failed) return new Response(null, { status: 503 });
    return Response.json({ results: [{
      id: 'https://openalex.org/W2', title: 'Weighted graph sampling', open_access: { is_oa: true, oa_url: next },
      abstract_inverted_index: { 'We use weighted graph sampling.': [0] },
    }] });
  });
  const first = await study(project, id, { queries: [], urls: [full], papers: 1 });
  const original = fs.readFileSync(first.record, 'utf8');
  const initial = research();
  const draft = initial.innovation!;
  draft.screening = { methods: [query] };
  const note = draft.readings![0]!;
  Object.assign(note, { locator: 'Methods', mechanism: '核查前置依赖', assumptions: '固定额度',
    result: '保留组间差异', limit: '缺少误差估计', transfer: '保留独立对照组' });
  const other = { ...draft.candidates[0]!, name: '独立核查', recheck: [{ query, finding: '', evidence_refs: [] }] };
  const target = { ...other, name: '分层核查', recheck: [query, failed].map(query => ({ query, finding: '', evidence_refs: [] })) };
  draft.candidates = [other, target];
  writeJson(paths.research, initial);

  const second = await study(project, id, { queries: [], urls: [], papers: 1, candidate: target.name });
  assert.notEqual(second.run_id, first.run_id);
  assert.equal(fs.readFileSync(first.record, 'utf8'), original);
  assert.equal(readJson<typeof second>(second.record).candidate, target.name);
  assert.deepEqual(second.searches.map(row => row.query), [query, failed]);
  assert.match(second.searches[1]!.error!, /503/);
  const updated = research().innovation!;
  assert.deepEqual(updated.candidates[0], other);
  assert.deepEqual(updated.candidates[1]!.recheck, [
    { query, finding: '', evidence_refs: [], run_id: second.run_id }, target.recheck[1],
  ]);
  assert.equal(updated.readings!.length, 2);
  assert.deepEqual(updated.readings![0], note);
  assert.equal(updated.readings![1]!.fetch_event_id, second.articles[0]!.source.fetch_event_id);
  const brief = designBrief(paths, id);
  assert.match(brief, /Methods[\s\S]*核查前置依赖[\s\S]*缺少误差估计[\s\S]*保留独立对照组/);
  assert.match(brief, /Weighted graph sampling[\s\S]*待精读/);
  assert.match(brief, /分层核查[\s\S]*weighted graph sampling」\s*已检索，待判读[\s\S]*sampling replication」\s*待查/);

  const repeated = await study(project, id, { queries: [], urls: [full], papers: 1 });
  assert.equal(repeated.articles[0]!.note_id, note.fetch_event_id);
  assert.deepEqual(research().innovation!.readings, updated.readings);
});
