import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { designBrief, type Research } from '../core/brief.js';
import { assess, emptyTransfer } from '../core/assessment.js';
import { evidenceRecords, snapshotBytes, snapshotsById } from '../core/evidence.js';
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
