import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { saveEvidence } from '../core/evidence.js';
import { Ledger } from '../core/ledger.js';
import { freezeReviewInputs, proposalReviewDir, readFrozenReviewInputs, reviewAuditReport, reviewSummary, validateReviews,
  verifyLiveReviewInputs } from '../core/review.js';
import { proposalPaths, sha256, uuid, writeJson } from '../core/util.js';

function fixture(t: { after: (callback: () => void) => void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-review-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const proposal_id = uuid();
  const paths = proposalPaths(root, proposal_id);
  writeJson(paths.research, { proposal_id, gap: 'Original research gap' });
  const snapshot = saveEvidence(root, proposal_id, {
    bytes: Buffer.from('Source excerpt for C1.'), url: 'https://example.com/source',
    content_type: 'text/plain', method: 'import',
  }).source;
  const ledger = new Ledger(paths.ledger);
  const reviewMatrix = [
    { dimension: 'problem', judgment: 'adequate', rationale: '问题边界清楚。' },
    { dimension: 'novelty', judgment: 'partial', rationale: '与已有工作的差异需要继续核对。' },
    { dimension: 'method', judgment: 'adequate', rationale: '方法与目标一致。' },
    { dimension: 'data', judgment: 'partial', rationale: '数据范围有限。' },
    { dimension: 'baseline', judgment: 'adequate', rationale: '基线可比。' },
    { dimension: 'metrics', judgment: 'adequate', rationale: '指标对应目标。' },
    { dimension: 'analysis', judgment: 'partial', rationale: '分析未覆盖全部条件。' },
    { dimension: 'feasibility', judgment: 'adequate', rationale: '资源与时间可支撑。' },
    { dimension: 'alternatives', judgment: 'inadequate', rationale: '未比较更简单的替代方案。' },
    { dimension: 'falsification', judgment: 'adequate', rationale: '证伪条件可观察。' },
  ];
  function batch(text = 'Original claim', authorFamily: string | null = 'anthropic', primaryEvidence = 'E1') {
    const author = { author: 'Author', ...(authorFamily ? { author_model_family: authorFamily } : {}) };
    const design = Buffer.from(JSON.stringify({
      claims: [
        { id: 'C1', text, ...author, load_bearing: true, evidence_by_axis: { relation: [primaryEvidence] } },
        { id: 'C2', text: 'Background', ...author, load_bearing: false, evidence_by_axis: { relation: ['E2'] } },
      ],
      evidence: ['E1', 'E2'].map(id => ({ id, fetch_event_id: snapshot.fetch_event_id })),
    }));
    const state = { proposal_id, review_batch: uuid(), design_hash: sha256(design) };
    const frozen = freezeReviewInputs(paths, state, design);
    ledger.append('design.reviewed', frozen);
    const directory = proposalReviewDir(paths, state);
    const binding = { proposal_id, design_hash: state.design_hash, review_batch: state.review_batch, input_digest: frozen.input_digest };
    function review(id: string, extra: object = {}) {
      writeJson(path.join(directory, `${id}.json`), {
        ...binding, version: 2, reviewer_id: id, session_id: `session-${id}`, provider: 'host', model: 'model',
        model_family: id === 'first' ? 'anthropic' : 'openai', information_isolation: 'cold',
        summary: 'The source supports the bounded design claim.', recommendation: 'approve', created_at: new Date().toISOString(),
        claim_assessments: [{ claim_id: 'C1', judgment: 'supported', rationale: 'The source describes this setup.', evidence_refs: [primaryEvidence] }],
        review_matrix: reviewMatrix,
        findings: [], ...extra,
      });
    }
    function chair(extra: object = {}) {
      writeJson(path.join(directory, 'chair.json'), {
        ...binding, reviews_digest: validateReviews(paths, state).reviews_digest, summary: 'Combined review',
        findings: [], claim_resolutions: [], ...extra,
      });
    }
    return { state, frozen, directory, review, chair, design };
  }
  return { root, paths, snapshot, batch };
}

function majorFinding(round: ReturnType<ReturnType<typeof fixture>['batch']>) {
  round.review('first', {
    recommendation: 'revise',
    findings: [{ id: 'R1', severity: 'major', claim_id: 'C1', problem: 'Too broad', evidence_refs: ['E1'] }],
  });
  round.review('second');
  return { review_batch: round.state.review_batch, design_hash: round.state.design_hash,
    reviewer_id: 'first', finding_id: 'R1', status: 'resolved', resolution: 'C1 now covers the documented setup.' };
}

test('freezes original material bytes and makes identical review content a warning', t => {
  const { root, paths, snapshot, batch } = fixture(t);
  const { state, frozen, review, directory, design } = batch();
  assert.deepEqual(freezeReviewInputs(paths, state, design), frozen);
  assert.deepEqual(verifyLiveReviewInputs(paths, state, design), frozen);
  writeJson(paths.research, { proposal_id: state.proposal_id, gap: 'Edited after freeze' });
  assert.throws(() => verifyLiveReviewInputs(paths, state, design), /输入与冻结版本不一致/);
  fs.rmSync(path.join(root, snapshot.snapshot_path));
  assert.deepEqual(readFrozenReviewInputs(paths, state), frozen);
  review('first', { prompt_hash: sha256('missing prompt'), response_text: 'same response' });
  review('second', { response_hash: sha256('same response'), response_text: 'same response' });
  const report = reviewAuditReport(paths, state);
  assert.deepEqual(report.validation.errors, []);
  assert.ok(report.validation.warnings.some(warning => /重复/.test(warning)));
  assert.equal(report.validation.external, true);
  assert.deepEqual(report.review_provenance[0]?.prompt, { status: 'declared', sha256: sha256('missing prompt') });
  assert.deepEqual(report.review_provenance[1]?.response, { status: 'recomputed', sha256: sha256('same response') });
  assert.match(report.frozen_inputs['research.json'], /Original research gap/);
  assert.equal(report.evidence[0]?.content, 'Source excerpt for C1.');
  assert.deepEqual(reviewSummary(paths, state), { ...frozen, validation: report.validation,
    findings: report.findings, review_conditions: report.review_conditions });
  assert.deepEqual(report.validation.limitation_reasons, []);
  fs.appendFileSync(path.join(directory, 'review-instructions.md'), '\nChanged');
  assert.throws(() => readFrozenReviewInputs(paths, state), /已变更/);
});

test('does not report external review when the author model family is unknown', t => {
  const { paths, batch } = fixture(t);
  const { state, review } = batch('Bounded claim', null);
  review('first');
  review('second');
  const validation = validateReviews(paths, state);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.external, false);
  assert.equal(validation.author_family_unknown, true);
});

test('rejects evidence outside the claim and an incomplete review matrix', t => {
  const { paths, batch } = fixture(t);
  const { state, review } = batch();
  review('first', {
    claim_assessments: [{ claim_id: 'C1', judgment: 'supported', rationale: 'Out of scope.', evidence_refs: ['E9'] }],
  });
  review('second', { review_matrix: [] });
  const errors = validateReviews(paths, state).errors.join(' ');
  assert.match(errors, /属于该主张/);
  assert.match(errors, /全部十个维度/);
});

test('rejects a claim-specific major finding without evidence refs', t => {
  const { paths, batch } = fixture(t);
  const { state, review } = batch();
  review('first', {
    recommendation: 'revise',
    findings: [{ id: 'R1', severity: 'major', claim_id: 'C1', problem: 'Too broad', evidence_refs: [] }],
  });
  review('second');
  assert.match(validateReviews(paths, state).errors.join(' '), /有效证据定位/);
});

test('rejects incomplete claim judgments, false transcript hashes, and repeated sessions', t => {
  const { paths, batch } = fixture(t);
  const { state, review } = batch();
  review('first');
  review('second', { claim_assessments: [] });
  assert.match(validateReviews(paths, state).errors.join(' '), /覆盖所有关键主张/);
  review('second', { response_hash: sha256('claimed'), response_text: 'actually supplied' });
  assert.match(validateReviews(paths, state).errors.join(' '), /原文与声明 SHA-256 不符/);
  review('second', { session_id: 'SESSION-FIRST' });
  assert.match(validateReviews(paths, state).errors.join(' '), /会话重复/);
});

test('requires real dispositions across rounds and preserves upstream synthesis and original findings', t => {
  const { paths, batch } = fixture(t);
  const first = batch();
  const resolution = majorFinding(first);
  assert.match(validateReviews(paths, first.state).errors.join(' '), /未处理的 major/);

  const second = batch('Bounded claim');
  second.review('first', {
    claim_assessments: [{ claim_id: 'C1', judgment: 'partially_supported', rationale: 'Only the original setup.', evidence_refs: ['E1'] }],
  });
  second.review('second');
  const initial = validateReviews(paths, second.state);
  assert.match(initial.errors.join(' '), /未处理的 major/);
  assert.match(initial.errors.join(' '), /关键主张 C1 仍需核实/);
  const finding = { ...resolution, design_refs: ['claims/C1/scope'] };
  writeJson(path.join(second.directory, '10_chair.json'), [{ proposal_id: 'original', summary: { disagreements: ['C1 scope'] } }]);
  second.chair({
    findings: [finding],
    claim_resolutions: [{ claim_id: 'C1', status: 'limited', rationale: 'Retain the tested scope.', evidence_refs: ['E1'] }],
    upstream: { proposal_id: 'original', mapping: 'Upstream scope disagreement corresponds to current C1.' },
  });
  const report = reviewAuditReport(paths, second.state);
  assert.deepEqual(report.validation.errors, []);
  assert.equal(report.validation.limited, true);
  assert.equal(report.validation.limitation_reasons.length, 1);
  assert.match(report.validation.limitation_reasons[0]!, /C1.*Retain the tested scope/);
  assert.notEqual(report.validation.audit_digest, initial.audit_digest);
  assert.equal(report.findings[0]?.status, 'resolved');
  assert.match(report.history[0]?.documents[0]?.content ?? '', /Too broad/);
  assert.equal(report.synthesis[1]?.name, '10_chair.json');

  second.review('second', { summary: 'Changed after synthesis' });
  assert.match(validateReviews(paths, second.state).errors.join(' '), /评审摘要哈希/);
  assert.deepEqual(reviewAuditReport(paths, first.state).history, []);
});

test('requires claim-specific closure evidence, including when another claim uses the same source', t => {
  const { paths, batch } = fixture(t);
  const first = batch();
  const disposition = majorFinding(first);
  first.chair({ findings: [{ ...disposition, evidence_refs: ['E2'] }] });
  const invalid = reviewSummary(paths, first.state);
  assert.match(invalid.validation.errors.join(' '), /属于该主张/);
  assert.equal(invalid.findings[0]?.claim_id, 'C1');
  assert.equal(invalid.findings[0]?.status, 'open');

  first.chair({ findings: [{ ...disposition, evidence_refs: ['E1'] }] });
  const valid = reviewSummary(paths, first.state);
  assert.deepEqual(valid.validation.errors, []);
  assert.equal(valid.findings[0]?.status, 'resolved');
});

test('rechecks historical dispositions against the design in force when the chair issued them', t => {
  const { paths, batch } = fixture(t);
  const first = batch();
  const disposition = majorFinding(first);
  first.chair({ findings: [disposition] });
  assert.match(validateReviews(paths, first.state).errors.join(' '), /关闭实质发现/);

  const second = batch('Bounded claim');
  second.review('first');
  second.review('second');
  assert.match(validateReviews(paths, second.state).errors.join(' '), /未处理的 major/);
  second.chair({ findings: [{ ...disposition, evidence_refs: ['E2'] }] });
  assert.match(validateReviews(paths, second.state).errors.join(' '), /属于该主张/);

  const third = batch('Changed support', 'anthropic', 'E2');
  third.review('first');
  third.review('second');
  const invalid = reviewSummary(paths, third.state);
  assert.equal(invalid.findings[0]?.status, 'open');
  assert.match(invalid.validation.errors.join(' '), /未处理的 major/);
  assert.ok(invalid.validation.warnings.some(warning => warning.includes(second.state.review_batch)));
  third.chair({ findings: [{ ...disposition, evidence_refs: ['E2'] }] });
  assert.deepEqual(validateReviews(paths, third.state).errors, []);

  const fourth = batch();
  fourth.review('first');
  fourth.review('second');
  assert.deepEqual(validateReviews(paths, fourth.state).errors, []);
});

test('rejects duplicate and partially invalid chair records and replays valid reopening in order', t => {
  const { paths, batch } = fixture(t);
  const first = batch();
  const disposition = majorFinding(first);
  const resolved = { ...disposition, evidence_refs: ['E1'] };
  const open = { ...disposition, status: 'open', resolution: 'New counterexample' };
  first.chair({ findings: [open, resolved] });
  assert.match(validateReviews(paths, first.state).errors.join(' '), /重复/);
  const next = () => {
    const round = batch();
    round.review('first');
    round.review('second');
    return round;
  };
  const second = next();
  assert.match(validateReviews(paths, second.state).errors.join(' '), /未处理的 major/);
  second.chair({ findings: [resolved], claim_resolutions: [
    { claim_id: 'C1', status: 'resolved', evidence_refs: ['E2'], rationale: 'Unrelated evidence' },
  ] });
  assert.equal(reviewSummary(paths, second.state).findings[0]?.status, 'open');
  const third = next();
  assert.match(validateReviews(paths, third.state).errors.join(' '), /未处理的 major/);
  third.chair({ findings: [resolved] });
  const fourth = next();
  assert.deepEqual(validateReviews(paths, fourth.state).errors, []);
  fourth.chair({ findings: [open] });
  assert.match(validateReviews(paths, fourth.state).errors.join(' '), /未处理的 major/);
  const fifth = next();
  assert.match(validateReviews(paths, fifth.state).errors.join(' '), /未处理的 major/);
  fifth.chair({ findings: [{ ...disposition, boundary: 'Restricted to the original setup.' }] });
  assert.deepEqual(validateReviews(paths, fifth.state).errors, []);
});

test('distinguishes reviewer recommendations from shared or unknown information isolation', t => {
  const { paths, batch } = fixture(t);
  const { state, review } = batch();
  review('first', { information_isolation: 'unknown' });
  review('second');
  const unknown = validateReviews(paths, state);
  assert.equal(unknown.limited, true);
  assert.equal(unknown.limitation_reasons.length, 1);
  assert.match(unknown.limitation_reasons[0]!, /first.*unknown/);
  assert.doesNotMatch(unknown.limitation_reasons[0]!, /建议/);

  review('first', { recommendation: 'limited' });
  review('second', { information_isolation: 'shared' });
  const limited = validateReviews(paths, state);
  assert.deepEqual(limited.errors, []);
  assert.equal(limited.limitation_reasons.length, 2);
  assert.match(limited.limitation_reasons[0]!, /first.*建议/);
  assert.match(limited.limitation_reasons[1]!, /second.*shared/);
});
