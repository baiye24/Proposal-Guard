import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import { SKILL_FILES } from '../core/skill-files.js';

function fixture(t: { after(fn: () => void): void }, git = false) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-skill-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const skill = path.join(base, '独立 Skill', 'proposal-guard');
  for (const name of SKILL_FILES) {
    const file = path.join(skill, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(new URL('../../skills/proposal-guard/' + name, import.meta.url), file);
  }
  const root = path.join(base, '待评审 项目');
  const cwd = path.join(root, 'src');
  fs.mkdirSync(cwd, { recursive: true });
  const gitRun = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  if (git) {
    gitRun('init', '--quiet');
    gitRun('config', 'user.email', 'fixture@example.org');
    gitRun('config', 'user.name', 'Test Fixture');
    gitRun('config', 'commit.gpgsign', 'false');
    gitRun('config', 'core.hooksPath', path.join(base, 'empty-hooks'));
  }
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, [path.join(skill, 'scripts/run.mjs'), ...args],
      { cwd, env: { ...process.env, NODE_PATH: '' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(run('status').proposals, []);
  const start = run('start', '--kind', git ? 'implementation' : 'design');
  const id = start.state.proposal_id;
  const command = (...args: string[]) => run(...args, '--proposal', id);
  assert.equal(fs.existsSync(path.join(skill, '.proposal-guard')), false);
  assert.equal(JSON.parse(fs.readFileSync(start.research, 'utf8')).proposal_id, id);
  const draft = YAML.parse(fs.readFileSync(start.design, 'utf8'));
  const text = '测试输入🏷️为空，函数返回空列表。';
  fs.writeFileSync(path.join(cwd, '本地材料.txt'), text + '\n--proposal');
  const { source } = command('evidence', 'import', '--file', '本地材料.txt');
  assert.equal(source.local_path, git ? 'src/本地材料.txt' : '本地材料.txt');
  const fetchId = source.fetch_event_id;
  assert.equal(command('evidence', 'excerpt', '--fetch-id', fetchId, '--text', '--proposal').quote.quote, '--proposal');
  const excerpt = command('evidence', 'excerpt', '--fetch-id', fetchId, '--text', text, '--quote', '返回空列表');
  assert.deepEqual(excerpt.source, source);
  fs.writeFileSync(start.research, JSON.stringify({
    proposal_id: id, depth: 'local', rationale: '本地行为', uncertainties: [{ question: '空输入如何处理？', fetch_event_ids: [fetchId] }],
    skill: { status: 'unavailable' }, search: { status: 'unavailable' },
  }));
  command('advance', '--to', 'design');
  const force = { relation: 1, modality: null, scope: null, temporality: null, numeric: null };
  const labels = ['fixture-A', 'fixture-B'].map(annotator => {
    const read = command('evidence', 'read', '--fetch-id', fetchId, '--reader-id', annotator, '--session-id', 'session-' + annotator);
    return { annotator, read_event_id: read.event.payload.read_event_id, force_by_axis: force };
  });
  const evidenceId = excerpt.evidence.id;
  const claim = { ...draft.claims[0], text, author: 'fixture-author', author_model_family: 'fixture', author_force: force,
    annotations: labels.map(row => ({ annotator: row.annotator, read_event_ids: [row.read_event_id], force_by_axis: force })),
    evidence_by_axis: { relation: [evidenceId] }, axis_quotes: { relation: excerpt.quote },
    warrant_by_axis: { relation: '原文描述空输入时的返回类型' },
    falsifier: { observation: '空输入', dataset: '本地样本', baseline: '旧版本', metric: '数组长度',
      failure_condition: '非零', timebox: '一个版本', decision: '重新评审' } };
  const artifact = (name: string, dependency: string) => ({ name, id: name, purpose: '测试', kind: 'test',
    depends_on: [dependency], acceptance_criteria: ['返回空列表'], necessity_rationale: '验证回归' });
  const dependent = { ...claim, id: 'C2', text: '依赖输出形状的兼容性假设', depends_on: ['C1'],
    load_bearing: false, category: 'assumption', verification: '复核调用方', author_force: { ...force, relation: null },
    annotations: labels.map(row => ({ annotator: row.annotator, read_event_ids: [], force_by_axis: { ...force, relation: null } })),
    evidence_by_axis: {}, axis_quotes: {}, warrant_by_axis: {} };
  const pack = { ...draft, design: { ...draft.design, title: '兼容性', problem: '空输入', method: '复核返回值', scope: '当前版本' },
    sources: [source], evidence: [{ ...excerpt.evidence, labels }], claims: [claim, dependent],
    artifacts: [artifact('A2', 'A1'), artifact('A1', 'C2')] };
  fs.writeFileSync(start.design, YAML.stringify(pack));
  const { review_dir, proposal_id, review_batch, design_hash, input_digest } = command('review');
  const initial = command('review-report', '--summary').report;
  assert.ok(initial.validation.errors.length);
  assert.equal(initial.evidence, undefined);
  assert.equal(initial.frozen_inputs, undefined);
  for (const number of [1, 2]) {
    const dimensions = 'problem novelty method data baseline metrics analysis feasibility alternatives falsification'.split(' ');
    fs.writeFileSync(path.join(review_dir, 'r' + number + '.json'), JSON.stringify({
      proposal_id, review_batch, design_hash, input_digest, version: 2, reviewer_id: 'R' + number,
      session_id: 'S' + number, provider: 'fixture', model: 'fixture', model_family: 'fixture',
      information_isolation: 'cold', summary: '测试评审 ' + number, recommendation: 'approve', created_at: new Date().toISOString(),
      claim_assessments: [{ claim_id: 'C1', judgment: 'supported', rationale: '测试依据', evidence_refs: [evidenceId] }],
      review_matrix: dimensions.map(dimension => ({ dimension, judgment: 'adequate', rationale: '测试记录' })), findings: [],
    }));
  }
  const summary = command('review-report', '--summary').report;
  assert.deepEqual(summary.validation.errors, []);
  assert.deepEqual(command('review-report').report.validation, summary.validation);
  assert.equal(command('verdict', '--status', 'approved').recorded, true);
  assert.equal(command('status').design_approval.current, true);
  return { root: git ? root : cwd, source, evidenceId, fetchId, command, gitRun };
}

test('独立 Skill 在非 Git 目录完成本地提案，快照失效沿主张和工件传播并保留裁决历史', t => {
  const { root, source, evidenceId, fetchId, command } = fixture(t);
  fs.appendFileSync(path.join(root, source.snapshot_path), '变更');
  const status = command('status');
  assert.equal(status.state.stage, 'completed');
  assert.equal(status.state.verdict.status, 'approved');
  assert.equal(status.design_approval.current, false);
  assert.deepEqual(status.design_approval.stale, { scope: 'evidence', fetch_event_ids: [fetchId], evidence: [evidenceId],
    claims: ['C1', 'C2'], artifacts: ['A2', 'A1'] });
  assert.equal(command('review-report').report.evidence.length, 1);
});

test('独立 Skill 无 Hook 完成 Git 交付，核对整棵暂存树与实际提交', t => {
  const { root, command, gitRun } = fixture(t, true);
  fs.writeFileSync(path.join(root, 'first.txt'), 'first');
  fs.writeFileSync(path.join(root, 'second.txt'), 'second');
  gitRun('add', 'first.txt', 'second.txt');
  const delivery = command('verify', '--final', '--scope', 'only first.txt');
  assert.deepEqual(delivery.staged_paths, ['first.txt', 'second.txt']);
  gitRun('commit', '-m', 'test fixture');
  const completed = command('complete').state;
  assert.equal(completed.stage, 'committed');
  assert.equal(completed.delivery.outcome, 'matched');
  assert.equal(completed.delivery.actual_commit, gitRun('rev-parse', 'HEAD'));
  assert.equal(completed.delivery.actual_tree, delivery.approved_tree);
  assert.equal(fs.existsSync(path.join(root, '.proposal-guard/sessions.json')), false);
});
