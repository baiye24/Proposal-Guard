import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { validateDesign } from '../core/design.js';
import { evidenceCommand, saveEvidence } from '../core/evidence.js';
import { Gate } from '../core/gate.js';
import { armChallenge, completeChallenge, installationDigest, isLiveVerified } from '../core/health.js';
import { Ledger } from '../core/ledger.js';
import { advance, failToDesign, initialState } from '../core/state.js';
import { ensureProjectDirs, normalizeEvent, projectPaths, proposalPaths, sha256 } from '../core/util.js';
import { isDesignTarget } from '../core/trigger.js';
import { makeResult, mapClaudeEvent } from '../adapters/hook-output.js';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-guard-core-'));
test.after(() => fs.rmSync(scratch, { recursive: true }));
const proposalId = 'test-proposal';

function force(value = 1) {
  return { relation: value, modality: value, scope: value, temporality: value, numeric: value };
}

function makeFixture(root: string, activeProposal = proposalId) {
  fs.mkdirSync(root, { recursive: true });
  const snapshot = [
    'Claude Code 支持 SessionStart 事件。',
    'Claude Code 支持 UserPromptSubmit 事件。',
    'Claude Code 支持 PreToolUse 事件。',
    'Claude Code 支持 PostToolUse 事件。',
    'Claude Code 支持 Stop 事件。',
  ].join('');
  const { source } = saveEvidence(root, activeProposal, {
    method: 'import', bytes: Buffer.from(snapshot), url: 'https://example.com', content_type: 'text/plain',
  });
  const read = (annotator: string) => {
    const response = evidenceCommand(root, activeProposal, [
      'read', '--fetch-id', source.fetch_event_id, '--reader-id', annotator, '--session-id', `session-${annotator}`,
    ]) as { content: string; event: { payload: { read_event_id: string; read_end: number } } };
    assert.equal(response.content, snapshot);
    assert.equal(response.event.payload.read_end, Buffer.byteLength(snapshot));
    return response.event.payload.read_event_id;
  };
  const aliceRead = read('alice');
  const bobRead = read('bob');
  const windows = {
    E1: snapshot.slice(0, snapshot.indexOf('Claude Code 支持 PreToolUse')),
    E2: snapshot.slice(snapshot.indexOf('Claude Code 支持 PreToolUse'), snapshot.indexOf('Claude Code 支持 Stop')),
    E3: snapshot.slice(snapshot.indexOf('Claude Code 支持 Stop')),
  };
  const evidence = Object.entries(windows).map(([id, window]) => ({
    id,
    source_id: source.id,
    fetch_event_id: source.fetch_event_id,
    context_window: window,
    context_hash: sha256(window),
    labels: [
      { annotator: 'alice', read_event_id: aliceRead, force_by_axis: force() },
      { annotator: 'bob', read_event_id: bobRead, force_by_axis: force() },
    ],
  }));
  const quote = (evidenceId: string, text: string) => {
    const window = windows[evidenceId as keyof typeof windows];
    const start = window.indexOf(text);
    assert.ok(start >= 0, `quote not found: ${text}`);
    return { evidence_id: evidenceId, quote: text, quote_start: start, quote_end: start + text.length };
  };
  return {
    design: { title: '测试设计', version: '1', problem: 'p', method: 'm', scope: 's', non_goals: [] },
    sources: [source],
    evidence,
    claims: [{
      id: 'C1',
      text: 'Claude Code 支持会话开始事件。',
      author: 'author',
      author_force: force(),
      annotations: [
        { annotator: 'alice', read_event_ids: [aliceRead], force_by_axis: force() },
        { annotator: 'bob', read_event_ids: [bobRead], force_by_axis: force() },
      ],
      evidence_by_axis: { relation: ['E1'], modality: ['E1'], scope: ['E2'], temporality: ['E2'], numeric: ['E3'] },
      axis_quotes: {
        relation: quote('E1', 'Claude Code 支持 SessionStart 事件。'),
        modality: quote('E1', 'Claude Code 支持 UserPromptSubmit 事件。'),
        scope: quote('E2', 'Claude Code 支持 PreToolUse 事件。'),
        temporality: quote('E2', 'Claude Code 支持 PostToolUse 事件。'),
        numeric: quote('E3', 'Claude Code 支持 Stop 事件。'),
      },
      warrant_by_axis: { relation: 'r', modality: 'm', scope: 's', temporality: 't', numeric: 'n' },
      falsifier: {
        observation: '在 Claude Code 当前版本复测 PreToolUse 事件',
        dataset: '本仓 src/tests 下的钩子回归用例',
        baseline: '未安装 Proposal Guard 时的同一组用例',
        metric: '事件拦截次数与放行次数',
        failure_condition: '设计写入未被拦截或正常写入被误拦',
        timebox: '一个实现批次',
        decision: '出现任一失败条件即回退该设计',
      },
      load_bearing: true,
      depends_on: [],
    }],
    artifacts: [],
    review_contract: { required_reviews: 2, core_only: true },
  };
}

function validatePack(root: string, pack: unknown) {
  const file = path.join(root, 'design.yaml');
  fs.writeFileSync(file, YAML.stringify(pack));
  return validateDesign(file, { root, proposalId });
}

test('设计包通过双标注与逐轴校验', () => {
  const root = path.join(scratch, 'valid');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = makeFixture(root);
  const result = validatePack(root, pack);
  assert.equal(result.ok, true, result.issues.join('; '));
  assert.equal(result.hard_violations.length, 0);
});

test('假设必须写明验证方式', () => {
  const root = path.join(scratch, 'assumption-without-verification');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = makeFixture(root);
  Object.assign(pack.claims[0]!, { category: 'assumption', load_bearing: false });
  const result = validatePack(root, pack);
  assert.equal(result.ok, false);
  assert.match(result.issues.join('; '), /假设 C1 必须写明 verification/);
});

test('工件必须依赖至少一条关键主张', () => {
  const root = path.join(scratch, 'artifact-without-claim');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = { ...makeFixture(root), artifacts: [{
    id: 'A1', name: '门禁拦截', purpose: '阻止未评审的设计写入', kind: 'hook',
    acceptance_criteria: ['未完成评审时拒绝设计写入'], necessity_rationale: '没有它就无法阻止绕过评审的写入',
    depends_on: [],
  }] };
  const result = validatePack(root, pack);
  assert.equal(result.ok, false);
  assert.match(result.issues.join('; '), /工件 A1 必须依赖至少一条关键主张/);
});

test('review_contract 缺少 core_only 时校验失败', () => {
  const root = path.join(scratch, 'missing-core-only');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = makeFixture(root);
  delete (pack.review_contract as Record<string, unknown>).core_only;
  const result = validatePack(root, pack);
  assert.equal(result.ok, false);
  assert.equal(result.core_only, false);
  assert.ok(result.issues.some((issue) => issue.includes('core_only')), result.issues.join('; '));
});

test('引句不是上下文子串时校验失败', () => {
  const root = path.join(scratch, 'bad-quote');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = makeFixture(root);
  pack.claims[0]!.axis_quotes.relation.quote = 'Claude Code 不支持';
  const result = validatePack(root, pack);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.includes('子串')), result.issues.join('; '));
});

test('哈希正确的伪造上下文不能通过证据校验', () => {
  const root = path.join(scratch, 'forged-context');
  const pack = makeFixture(root);
  const evidence = pack.evidence[0]!;
  evidence.context_window = '伪造上下文';
  evidence.context_hash = sha256(evidence.context_window);
  const result = validatePack(root, pack);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.includes('快照截取')));
});

test('力度分歧暂停设计校验', () => {
  const root = path.join(scratch, 'soft-force');
  const pack = makeFixture(root);
  pack.claims[0]!.annotations[0]!.force_by_axis.relation = 2;
  const result = validatePack(root, pack);
  assert.equal(result.status, 'needs_review');
  assert.equal(result.ok, false);
  assert.deepEqual(result.soft_violations, ['C1/relation']);
});

test('错误的 YAML 字段类型返回校验结果', () => {
  const root = path.join(scratch, 'malformed-design');
  const pack = makeFixture(root);
  pack.evidence[0]!.labels = {} as typeof pack.evidence[number]['labels'];
  assert.equal(validatePack(root, pack).ok, false);
});

test('同一证据可以用具体引句支持多个轴', () => {
  const root = path.join(scratch, 'too-many-axes');
  fs.rmSync(root, { recursive: true, force: true });
  const pack = makeFixture(root);
  const claim = pack.claims[0]!;
  const evidence = pack.evidence[0]!;
  claim.evidence_by_axis = { relation: ['E1'], modality: ['E1'], scope: ['E1'], temporality: ['E1'], numeric: ['E1'] };
  for (const axis of ['relation', 'modality', 'scope', 'temporality', 'numeric'] as const) {
    claim.axis_quotes[axis] = {
      evidence_id: 'E1',
      quote: evidence.context_window,
      quote_start: 0,
      quote_end: evidence.context_window.length,
    };
  }
  const result = validatePack(root, pack);
  assert.equal(result.ok, true, result.issues.join('；'));
});

test('账本能发现被改写的记录', () => {
  const root = path.join(scratch, 'ledger');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'ledger.jsonl');
  const ledger = new Ledger(file);
  ledger.append('one', { value: 1 });
  ledger.append('two', { value: 2 });
  assert.equal(ledger.verify().ok, true);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  lines[0] = lines[0]!.replace('"value":1', '"value":9');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  assert.equal(new Ledger(file).verify().ok, false);
});

test('状态机按顺序推进并在三轮后阻塞', () => {
  let state = initialState();
  state = advance(state, 'research');
  state = advance(state, 'design');
  state = advance(state, 'review');
  assert.equal(state.stage, 'review');
  assert.throws(() => advance(state, 'approved'), /cannot advance/);
  state = failToDesign(state, '第一轮');
  assert.equal(state.stage, 'design');
  state = advance(state, 'review');
  state = failToDesign(state, '第二轮');
  assert.equal(state.stage, 'design');
  state = advance(state, 'review');
  state = failToDesign(state, '第三轮');
  assert.equal(state.stage, 'blocked');
});

test('实现路径从评审走到提交', () => {
  let state = initialState();
  state = advance(state, 'research');
  state = advance(state, 'design');
  state = advance(state, 'review');
  state = advance(state, 'implementation');
  state = advance(state, 'reconciled');
  state = advance(state, 'committed');
  assert.equal(state.stage, 'committed');
  assert.throws(() => advance(state, 'review'), /cannot advance/);
});

test('设计目标只认项目内的设计目录', () => {
  const cwd = path.join(scratch, 'trigger-probe');
  fs.mkdirSync(cwd);
  const event = (file: string) =>
    normalizeEvent('dsh', { kind: 'action.before', tool_name: 'Write', tool_input: { file_path: file }, cwd }, cwd);
  assert.equal(isDesignTarget(event(path.join(cwd, '.proposal-guard', 'designs', 'a.md'))), true);
  assert.equal(isDesignTarget(event(path.join(cwd, 'src', 'cli.ts'))), false);
  assert.equal(isDesignTarget(event(path.join(cwd, 'design.md'))), false);
  assert.equal(isDesignTarget(event(path.join(path.dirname(cwd), 'other', '.proposal-guard', 'designs', 'a.md'))), false);
});

test('Claude 拒绝输出使用 permissionDecision', () => {
  const result = makeResult('claude', 'PreToolUse', { kind: 'deny', reason: '测试拒绝' });
  const payload = JSON.parse(result.stdout) as { hookSpecificOutput: { permissionDecision: string } };
  assert.equal(payload.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(result.exitCode, 0);
});

test('Doctor 只有收到对应宿主的探针拒绝记录后才允许确认', () => {
  const root = path.join(scratch, 'doctor-probe');
  fs.mkdirSync(root);
  const paths = ensureProjectDirs(root);
  const challenge = armChallenge(paths, 'codex');
  assert.throws(() => completeChallenge(paths, 'codex', challenge.nonce), /未观察到/);
  const event = normalizeEvent('codex', {
    kind: 'action.before', session_id: 'probe-session', tool_name: 'apply_patch',
    tool_input: { command: '*** Begin Patch\n*** Add File: ' + challenge.target + '\n+probe\n*** End Patch' },
  }, root);
  assert.equal(new Gate(event).handle().kind, 'deny');
  const proof = completeChallenge(paths, 'codex', challenge.nonce);
  assert.equal(isLiveVerified(proof, installationDigest('codex', paths.root)), true);
  assert.deepEqual(proof.verified_paths, [{ event: 'PreToolUse', tool: 'apply_patch' }]);
  assert.equal(fs.existsSync(challenge.target), false);
});

function proposalCli(root: string) {
  const run = (...args: string[]) => spawnSync(process.execPath, [
    fileURLToPath(new URL('../cli.js', import.meta.url)), ...args,
  ], { cwd: root, encoding: 'utf8' });
  return {
    run,
    cli: (...args: string[]) => {
      const response = run(...args);
      assert.equal(response.status, 0, response.stderr || response.stdout);
      return JSON.parse(response.stdout);
    },
  };
}

function submitDesign(root: string, id: string) {
  const { cli, run } = proposalCli(root);
  const selected = ['--proposal', id];
  assert.notEqual(run('advance', '--to', 'design', ...selected).status, 0);
  const paths = proposalPaths(root, id);
  const pack = makeFixture(root, id);
  fs.writeFileSync(paths.research, JSON.stringify({
    proposal_id: id, depth: 'local', rationale: '围绕现有项目接口核对行为',
    uncertainties: [{ question: '对应宿主是否交付所需事件？', fetch_event_ids: [pack.sources[0]!.fetch_event_id] }],
    prior_work: [],
  }));
  cli('advance', '--to', 'design', ...selected);
  fs.writeFileSync(path.join(paths.designs, 'design.yaml'), YAML.stringify(pack));
  return cli('review', ...selected);
}

function submitReviews(frozen: { proposal_id: string; review_batch: string; design_hash: string; input_digest: string; review_dir: string }) {
  const { proposal_id, review_batch, design_hash, input_digest, review_dir } = frozen;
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
  for (const number of [1, 2]) {
    fs.writeFileSync(path.join(review_dir, `review-${number}.json`), JSON.stringify({
      version: 2, proposal_id, review_batch, design_hash, input_digest,
      reviewer_id: `reviewer-${number}`, provider: 'provider', model: 'model', model_family: 'family',
      session_id: `review-session-${number}`, information_isolation: 'cold',
      summary: `评审 ${number} 核对了宿主的原生事件和使用语境`, findings: [], recommendation: 'approve',
      claim_assessments: [{ claim_id: 'C1', judgment: 'supported', rationale: `独立核对 ${number} 的官方事件说明`, evidence_refs: ['E1'] }],
      review_matrix: reviewMatrix,
      created_at: new Date().toISOString(),
    }));
  }
}

test('提案会话与普通会话隔离，续行限额和取消保留明确状态', () => {
  const root = fs.mkdtempSync(path.join(scratch, 'scopes-'));
  const hook = (kind: string, session: string, fields: Record<string, unknown> = {}) =>
    new Gate(normalizeEvent('codex', { kind, session_id: session, turn_id: 'turn', ...fields }, root)).handle();
  const cmd = { tool_name: 'Bash', tool_input: { command: 'git commit -m x' } };
  assert.equal(hook('action.before', 'other', cmd).kind, 'allow');
  assert.equal(fs.existsSync(path.join(root, '.proposal-guard')), false);
  assert.equal(hook('prompt.submit', 'a', { prompt: 'proposal-guard: start implementation' }).kind, 'context');
  assert.equal(hook('prompt.submit', 'b', { prompt: 'proposal-guard: start design' }).kind, 'context');
  assert.equal(hook('action.before', 'a', cmd).kind, 'deny');
  assert.equal(hook('action.before', 'b', cmd).kind, 'allow');
  assert.equal(hook('turn.stop', 'other').kind, 'allow');
  assert.equal(hook('turn.stop', 'a').kind, 'stop');
  assert.equal(hook('turn.stop', 'a', { stop_hook_active: true }).kind, 'incomplete');
  assert.equal(hook('prompt.submit', 'a', { turn_id: 'ordinary', prompt: 'What does this syntax mean?' }).kind, 'allow');
  assert.equal(hook('turn.stop', 'a', { turn_id: 'ordinary' }).kind, 'allow');
  assert.equal(hook('prompt.submit', 'a', { turn_id: 'next', prompt: 'proposal-guard: continue' }).kind, 'context');
  assert.equal(hook('turn.stop', 'a', { turn_id: 'next' }).kind, 'incomplete');
  const { cli } = proposalCli(root);
  const proposals = cli('status').proposals as { proposal_id: string; kind: string }[];
  assert.equal(proposals.length, 2);
  const id = proposals.find(proposal => proposal.kind === 'implementation')!.proposal_id;
  cli('cancel', '--proposal', id);
  const archived = cli('archive', '--proposal', id).state.archived_at;
  assert.ok(archived);
  fs.unlinkSync(proposalPaths(root, id).state);
  const recovered = cli('recover', '--proposal', id).state;
  assert.equal(recovered.stage, 'cancelled');
  assert.equal(recovered.archived_at, archived);
  assert.equal(hook('prompt.submit', 'a', { prompt: 'proposal-guard: continue' }).kind, 'context');
  assert.equal(hook('action.before', 'a', cmd).kind, 'allow');
});

test('纯设计可在 Git 之外批准，重开同一份设计会生成新的评审批次', () => {
  const root = fs.mkdtempSync(path.join(scratch, 'pure-design-'));
  const { cli, run } = proposalCli(root);
  const id = cli('start').state.proposal_id as string;
  const selected = ['--proposal', id];
  const first = submitDesign(root, id);
  submitReviews(first);
  assert.equal(cli('verdict', '--status', 'approved', ...selected).stage, 'completed');
  cli('reset', '--confirm', '--reason', '需要重新评审', ...selected);
  const afterReset = cli('review', ...selected);
  assert.notEqual(afterReset.review_batch, first.review_batch);
  assert.equal(afterReset.design_hash, first.design_hash);
  const failed = run('verdict', '--status', 'approved', ...selected);
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).status, 'revise');
  assert.equal(JSON.parse(failed.stdout).recorded, false);
  assert.equal(cli('status', ...selected).state.review_batch, afterReset.review_batch);
  assert.equal(cli('status', ...selected).state.stage, 'review');
  const revision = cli('verdict', '--status', 'revise', ...selected);
  assert.equal(revision.recorded, true);
  assert.equal(revision.stage, 'design');
  assert.notEqual(cli('status', ...selected).state.review_batch, afterReset.review_batch);
  assert.equal(cli('review-report', '--summary', '--review-batch', afterReset.review_batch,
    '--design-hash', afterReset.design_hash, ...selected).verdicts.length, 1);
});

test('同批设计不可换版，自动限用和显式限用均需范围，保留隔离原因和原评审', () => {
  const root = fs.mkdtempSync(path.join(scratch, 'limits-'));
  const { cli, run } = proposalCli(root);
  const { state, design } = cli('start', '--kind', 'implementation');
  const selected = ['--proposal', state.proposal_id];
  const frozen = submitDesign(root, state.proposal_id);
  const original = fs.readFileSync(design);
  fs.appendFileSync(design, '\n');
  assert.match(run('review', ...selected).stderr, /重开设计/);
  fs.writeFileSync(design, original);
  submitReviews(frozen);
  const file = path.join(frozen.review_dir, 'review-1.json');
  const review = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...review, information_isolation: 'unknown' }));
  assert.equal(run('verdict', ...selected).status, 1);
  for (const args of [['limited'], ['approved'], ['limited', '--limitation', '  '], ['limited', '--limitation', '评审者建议限制使用']]) {
    const result = run('verdict', '--status', ...args, ...selected);
    assert.equal(result.status, 1);
    const denied = JSON.parse(result.stdout);
    assert.equal(denied.recorded, false);
    assert.ok(denied.checks.some((x: {id: string; passed: boolean}) => x.id === 'scope' && !x.passed));
    assert.equal(denied.review_batch, frozen.review_batch);
    assert.match(denied.limitation_reasons.join(' '), /unknown/);
    assert.doesNotMatch(denied.limitation_reasons.join(' '), /建议限制使用/);
  }
  const result = cli('verdict', '--status', 'approved', '--limitation', '仅在本地沙箱验证', ...selected);
  assert.equal(result.status, 'limited');
  assert.deepEqual(result.limitations, ['仅在本地沙箱验证']);
  assert.equal(result.stage, 'implementation');
  assert.equal(cli('status', ...selected).design_approval.current, true);
});

test('实施变更保留设计批准，交付核对实际 Git 提交树', () => {
  const root = fs.mkdtempSync(path.join(scratch, 'delivery-'));
  const { cli } = proposalCli(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  git('init', '--quiet');
  git('config', 'user.email', 'fixture@example.com');
  git('config', 'user.name', 'Proposal Fixture');
  git('config', 'commit.gpgsign', 'false');
  const id = cli('start', '--kind', 'implementation', '--host', 'codex', '--session-id', 'session-a').state.proposal_id as string;
  const selected = ['--proposal', id];
  submitReviews(submitDesign(root, id));
  assert.equal(cli('verdict', '--status', 'approved', ...selected).stage, 'implementation');

  const file = path.join(root, 'change.txt');
  const hook = (kind: string, toolUseId: string) => new Gate(normalizeEvent('codex', {
    kind, tool_name: 'Bash', session_id: 'session-a', tool_use_id: toolUseId, tool_input: { command: 'git commit -m change' },
  }, root)).handle().kind;
  fs.writeFileSync(file, 'approved index');
  git('add', 'change.txt');
  assert.equal(cli('status', ...selected).design_approval.current, true);
  assert.equal(hook('action.before', 'before'), 'deny');
  const first = cli('verify', '--final', ...selected);
  fs.writeFileSync(file, 'unstaged work');
  assert.equal(hook('action.before', 'race'), 'allow');
  git('add', 'change.txt');
  git('commit', '-m', 'change');
  assert.equal(hook('action.after', 'race'), 'context');
  const mismatch = cli('status', ...selected).state.delivery;
  assert.equal(mismatch.outcome, 'mismatch');
  assert.equal(mismatch.approved_tree, first.approved_tree);
  assert.notEqual(mismatch.actual_tree, mismatch.approved_tree);

  fs.writeFileSync(file, 'fixed');
  git('add', 'change.txt');
  cli('verify', '--final', ...selected);
  assert.equal(hook('action.before', 'valid'), 'allow');
  git('commit', '-m', 'change');
  assert.equal(hook('action.after', 'valid'), 'allow');
  const state = cli('status', ...selected).state;
  assert.equal(state.stage, 'committed');
  assert.equal(state.delivery.actual_commit, git('rev-parse', 'HEAD').trim());
  assert.equal(state.delivery.actual_tree, state.delivery.approved_tree);
});

test('projectPaths 在临时目录内不越过边界，并保留独立项目子目录解析', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-guard-boundary-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  assert.equal(projectPaths(base).root, fs.realpathSync.native(base));

  const standalone = path.join(base, 'standalone-proj');
  const nested = path.join(standalone, 'sub', 'dir');
  fs.mkdirSync(path.join(standalone, '.proposal-guard'), { recursive: true });
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(projectPaths(nested).root, fs.realpathSync.native(standalone));
});

test('只读 doctor 与 status 不在空白目录创建 .proposal-guard', (t) => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-guard-readonly-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const { cli } = proposalCli(empty);
  const doctorOut = cli('doctor', '--host', 'all') as { hosts: Record<string, unknown> };
  assert.ok(doctorOut.hosts.antigravity);
  const statusOut = cli('status') as { proposals: unknown[]; ledger: { ok: boolean } };
  assert.deepEqual(statusOut.proposals, []);
  assert.equal(statusOut.ledger.ok, true);
  assert.equal(fs.existsSync(path.join(empty, '.proposal-guard')), false);
  for (const command of ['status', 'review-report']) {
    assert.equal(proposalCli(empty).run(command, '--proposal', '00000000-0000-0000-0000-000000000000').status, 1);
    assert.equal(fs.existsSync(path.join(empty, '.proposal-guard')), false);
  }
});

test('Doctor 探针跨宿主兼容路径分隔符与 Windows 盘符大小写差异', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proposal-guard-case-probe-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = ensureProjectDirs(root);
  const challenge = armChallenge(paths, 'claude');
  const variant = process.platform === 'win32'
    ? challenge.target.replace(/^([A-Za-z]):/, (_, d: string) => `${d === d.toUpperCase() ? d.toLowerCase() : d.toUpperCase()}:`).replaceAll('\\', '/')
    : challenge.target;
  const event = normalizeEvent('claude', {
    kind: 'action.before', session_id: 'probe-case-session', tool_name: 'Write',
    tool_input: { file_path: variant }, cwd: root,
  }, root);
  assert.equal(new Gate(event).handle().kind, 'deny');
  const proof = completeChallenge(paths, 'claude', challenge.nonce);
  assert.equal(isLiveVerified(proof, installationDigest('claude', paths.root)), true);
});
