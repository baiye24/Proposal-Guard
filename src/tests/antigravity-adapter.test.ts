import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { antigravityOutput, makeResult } from '../adapters/hook-output.js';
import { toolSucceeded } from '../adapters/tool-result.js';
import { armChallenge, completeChallenge, installationDigest, isLiveVerified, loadHealth } from '../core/health.js';
import { listProposals } from '../core/proposal.js';
import { commitMode, eventPaths } from '../core/trigger.js';
import { ensureProjectDirs, normalizeEvent, proposalPaths } from '../core/util.js';

const hookScript = fileURLToPath(new URL('../hook.js', import.meta.url));
const scratchRoot = path.resolve('.scratch', `antigravity-test-${process.pid}`);

function runAntigravityHook(payload: unknown, cwd: string) {
  const run = spawnSync(process.execPath, [hookScript, '--host', 'antigravity'], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

test('Antigravity 输出协议覆盖五个生命周期事件', () => {
  assert.deepEqual(antigravityOutput('PreToolUse', { kind: 'allow' }), { decision: 'allow' });
  assert.deepEqual(
    antigravityOutput('PreToolUse', { kind: 'deny', reason: '禁止修改', next_action: '先完成评审' }),
    { decision: 'deny', reason: '禁止修改\n下一步：先完成评审' },
  );
  assert.deepEqual(
    antigravityOutput('PreToolUse', { kind: 'ask', reason: '需要确认' }),
    { decision: 'ask', reason: '需要确认' },
  );
  assert.deepEqual(
    antigravityOutput('PreToolUse', { kind: 'context', text: '附加提示' }),
    { decision: 'allow', reason: '附加提示' },
  );

  assert.deepEqual(antigravityOutput('PostToolUse', { kind: 'allow' }), {});
  assert.deepEqual(
    antigravityOutput('PostToolUse', { kind: 'context', text: '提交树不匹配' }),
    { overwriteResult: '提交树不匹配' },
  );

  assert.deepEqual(antigravityOutput('Stop', { kind: 'allow' }), { decision: 'allow' });
  assert.deepEqual(
    antigravityOutput('Stop', { kind: 'stop', reason: '尚未取得裁决' }),
    { decision: 'continue', reason: '尚未取得裁决' },
  );
  assert.deepEqual(
    antigravityOutput('Stop', { kind: 'incomplete', reason: '已达续行上限', next_action: 'proposal-guard: continue' }),
    { decision: 'allow', reason: '已达续行上限\n下一步：proposal-guard: continue' },
  );

  assert.deepEqual(antigravityOutput('PreInvocation', { kind: 'allow' }), {});
  assert.deepEqual(
    antigravityOutput('PreInvocation', { kind: 'context', text: '提案指令' }),
    { injectSteps: [{ systemMessage: { systemMessage: '提案指令' } }] },
  );
  assert.deepEqual(
    antigravityOutput('PreInvocation', { kind: 'deny', reason: '调用拒绝' }),
    { injectSteps: [{ errorMessage: { userMessage: '调用拒绝' } }], terminationBehavior: 'terminate' },
  );

  assert.deepEqual(antigravityOutput('SessionStart', { kind: 'allow' }), {});
  assert.deepEqual(
    antigravityOutput('SessionStart', { kind: 'context', text: '启动信息' }),
    { injectSteps: [{ systemMessage: { systemMessage: '启动信息' } }] },
  );

  const wrapped = makeResult('antigravity', 'PreToolUse', { kind: 'deny', reason: '门禁拦截' });
  assert.equal(wrapped.exitCode, 0);
  assert.deepEqual(JSON.parse(wrapped.stdout), { decision: 'deny', reason: '门禁拦截' });
});

test('Antigravity 原生工具分类、路径提取、提交识别与结果判定', (t) => {
  const repo = path.join(scratchRoot, 'tools-repo');
  fs.mkdirSync(repo, { recursive: true });
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const writeFileEvent = normalizeEvent('antigravity', {
    hookEventName: 'PreToolUse',
    kind: 'action.before',
    conversationId: 'conv-1',
    cwd: repo,
    toolCall: { id: 'tc-1', name: 'write_file', args: { Path: path.join(repo, 'a.md'), Content: 'x' } },
  }, repo);
  assert.equal(writeFileEvent.tool_class, 'write');
  assert.equal(writeFileEvent.tool_use_id, 'tc-1');
  assert.equal(writeFileEvent.session_id, 'conv-1');
  assert.deepEqual(eventPaths(writeFileEvent), [path.join(fs.realpathSync.native(repo), 'a.md')]);

  for (const name of ['edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']) {
    const ev = normalizeEvent('antigravity', {
      kind: 'action.before',
      cwd: repo,
      toolCall: { name, args: { TargetFile: path.join(repo, 'b.md') } },
    }, repo);
    assert.equal(ev.tool_class, 'write', `${name} 应归类为 write`);
    assert.deepEqual(eventPaths(ev), [path.join(fs.realpathSync.native(repo), 'b.md')]);
  }

  const commitEvent = normalizeEvent('antigravity', {
    kind: 'action.before',
    cwd: repo,
    toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: ok"' } },
  }, repo);
  assert.equal(commitEvent.tool_class, 'exec');
  assert.equal(commitMode(commitEvent), 'staged');

  const amendEvent = normalizeEvent('antigravity', {
    kind: 'action.before',
    cwd: repo,
    toolCall: { name: 'run_command', args: { CommandLine: 'git commit --amend' } },
  }, repo);
  assert.equal(commitMode(amendEvent), 'unsupported');

  const otherCwdCommit = normalizeEvent('antigravity', {
    kind: 'action.before',
    cwd: repo,
    toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m ok', Cwd: path.dirname(repo) } },
  }, repo);
  assert.equal(commitMode(otherCwdCommit), 'unsupported');

  assert.equal(normalizeEvent('antigravity', { kind: 'action.before', toolCall: { name: 'search_web', args: { query: 'test' } } }, repo).tool_class, 'search');
  assert.equal(normalizeEvent('antigravity', { kind: 'action.before', toolCall: { name: 'read_url_content', args: { Url: 'https://example.com' } } }, repo).tool_class, 'fetch');
  assert.equal(normalizeEvent('antigravity', { kind: 'action.before', toolCall: { name: 'read_file', args: { Path: path.join(repo, 'skills', 'proposal-guard', 'SKILL.md') } } }, repo).tool_class, 'skill');
  assert.equal(normalizeEvent('antigravity', { kind: 'action.before', toolCall: { name: 'view_file', args: { AbsolutePath: path.join(repo, 'SKILL.md') } } }, repo).tool_class, 'skill');
  assert.equal(normalizeEvent('antigravity', { kind: 'action.before', toolCall: { name: 'read_file', args: { Path: path.join(repo, 'README.md') } } }, repo).tool_class, 'read');

  assert.equal(toolSucceeded('antigravity', 'PostToolUse', { toolCall: { name: 'run_command' } }), true);
  assert.equal(toolSucceeded('antigravity', 'PostToolUse', { toolCall: { name: 'run_command' }, error: '' }), true);
  assert.equal(toolSucceeded('antigravity', 'PostToolUse', { toolCall: { name: 'run_command' }, error: 'exit status 1' }), false);
});

test('Antigravity 真实钩子子进程完成绑定、多轮去重、写入拦截、提交拦截与停止续行', (t) => {
  const repo = path.join(scratchRoot, 'e2e-repo');
  fs.mkdirSync(repo, { recursive: true });
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);

  const cid = 'conv-ag-e2e';
  const common = { conversationId: cid, workspacePaths: [repo], cwd: repo };

  assert.deepEqual(runAntigravityHook({ ...common, hookEventName: 'SessionStart' }, repo), {});

  assert.deepEqual(
    runAntigravityHook({
      ...common,
      hookEventName: 'PreToolUse',
      toolCall: { id: 't-free', name: 'write_file', args: { Path: path.join(repo, 'notes.md'), Content: 'hi' } },
    }, repo),
    { decision: 'allow' },
  );

  const started = runAntigravityHook({
    ...common,
    hookEventName: 'PreInvocation',
    invocationNum: 1,
    initialNumSteps: 0,
    lastUserInput: 'proposal-guard: start implementation',
  }, repo) as { injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }> };
  const injectedText = started.injectSteps?.[0]?.systemMessage?.systemMessage ?? '';
  assert.match(injectedText, /implementation/);
  assert.match(injectedText, /research/);

  const secondInvocation = runAntigravityHook({
    ...common,
    hookEventName: 'PreInvocation',
    invocationNum: 2,
    initialNumSteps: 0,
    lastUserInput: 'proposal-guard: start implementation',
  }, repo);
  assert.deepEqual(secondInvocation, {});

  const project = ensureProjectDirs(repo);
  const proposals = listProposals(project);
  assert.equal(proposals.length, 1);
  const proposalId = proposals[0]!.proposal_id!;
  const designFile = path.join(proposalPaths(repo, proposalId).designs, 'design.yaml');

  const blockedWrite = runAntigravityHook({
    ...common,
    hookEventName: 'PreToolUse',
    toolCall: { id: 't-write', name: 'write_file', args: { Path: designFile, Content: 'design: {}' } },
  }, repo);
  assert.equal(blockedWrite.decision, 'deny');
  assert.match(String(blockedWrite.reason), /research/);

  const blockedCommit = runAntigravityHook({
    ...common,
    hookEventName: 'PreToolUse',
    toolCall: { id: 't-commit', name: 'run_command', args: { CommandLine: 'git commit -m "init"' } },
  }, repo);
  assert.equal(blockedCommit.decision, 'deny');

  const allowedRead = runAntigravityHook({
    ...common,
    hookEventName: 'PreToolUse',
    toolCall: { id: 't-read', name: 'read_file', args: { Path: path.join(repo, 'README.md') } },
  }, repo);
  assert.deepEqual(allowedRead, { decision: 'allow' });

  const afterSearch = runAntigravityHook({
    ...common,
    hookEventName: 'PostToolUse',
    toolCall: { id: 't-search', name: 'search_web', args: { query: 'proposal guard' } },
  }, repo);
  assert.deepEqual(afterSearch, {});

  const firstStop = runAntigravityHook({
    ...common,
    hookEventName: 'Stop',
    executionNum: 0,
    continuationActive: false,
    terminationReason: 'NO_TOOL_CALL',
  }, repo);
  assert.equal(firstStop.decision, 'continue');
  assert.match(String(firstStop.reason), /research/);

  const secondStop = runAntigravityHook({
    ...common,
    hookEventName: 'Stop',
    executionNum: 1,
    continuationActive: true,
    terminationReason: 'NO_TOOL_CALL',
  }, repo);
  assert.equal(secondStop.decision, 'allow');
  assert.match(String(secondStop.reason), /proposal-guard: continue/);

  assert.deepEqual(
    runAntigravityHook({
      ...common,
      hookEventName: 'PreInvocation',
      invocationNum: 1,
      initialNumSteps: 12,
      lastUserInput: '帮我看一下普通问题',
    }, repo),
    {},
  );

  assert.deepEqual(
    runAntigravityHook({
      ...common,
      hookEventName: 'PreToolUse',
      toolCall: { id: 't-ordinary-commit', name: 'run_command', args: { CommandLine: 'git commit -m "ordinary"' } },
    }, repo),
    { decision: 'allow' },
  );
});

test('Antigravity Doctor 现场探针仅在观察到原生写入阻断后确认，且兼容旧 health.json', (t) => {
  const repo = path.join(scratchRoot, 'doctor-repo');
  fs.mkdirSync(repo, { recursive: true });
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);

  const paths = ensureProjectDirs(repo);
  fs.writeFileSync(paths.health, JSON.stringify({
    version: 1,
    hosts: {
      claude: { host: 'claude', hook_verified: false, capability_verified: false, blocking_verified: false, session_id: null, install_hash: null, nonce: null, probed_at: null },
    },
  }));
  const loaded = loadHealth(paths.health);
  assert.equal(loaded.hosts.antigravity.host, 'antigravity');
  assert.equal(loaded.hosts.antigravity.hook_verified, false);

  const challenge = armChallenge(paths, 'antigravity');
  assert.throws(() => completeChallenge(paths, 'antigravity', challenge.nonce), /未观察到/);

  const probe = runAntigravityHook({
    hookEventName: 'PreToolUse',
    conversationId: 'ag-probe-session',
    cwd: repo,
    toolCall: { id: 'probe-1', name: 'write_file', args: { Path: challenge.target, Content: 'probe' } },
  }, repo);
  assert.equal(probe.decision, 'deny');
  assert.equal(fs.existsSync(challenge.target), false);

  const proof = completeChallenge(paths, 'antigravity', challenge.nonce);
  assert.equal(isLiveVerified(proof, installationDigest('antigravity', paths.root)), true);
  assert.deepEqual(proof.verified_paths, [{ event: 'PreToolUse', tool: 'write_file' }]);
});

test('Antigravity 载荷中 cwd 为空字符串或无工作区时回退至 workspacePaths 或安全放行', (t) => {
  const repo = path.join(scratchRoot, 'empty-cwd-repo');
  fs.mkdirSync(repo, { recursive: true });
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);

  const started = runAntigravityHook({
    hookEventName: 'PreInvocation',
    conversationId: 'conv-empty-cwd',
    cwd: '',
    workspacePaths: [repo],
    invocationNum: 1,
    initialNumSteps: 0,
    lastUserInput: 'proposal-guard: start design',
  }, scratchRoot) as { injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }> };
  assert.match(started.injectSteps?.[0]?.systemMessage?.systemMessage ?? '', /research/);

  assert.deepEqual(
    runAntigravityHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-no-workspace',
      cwd: '',
      workspacePaths: [],
      toolCall: { id: 'tc-1', name: 'read_file', args: { Path: 'README.md' } },
    }, scratchRoot),
    { decision: 'allow' },
  );

  const noWorkspaceActivation = runAntigravityHook({
    hookEventName: 'PreInvocation',
    conversationId: 'conv-no-workspace',
    cwd: '',
    workspacePaths: [],
    invocationNum: 1,
    initialNumSteps: 0,
    lastUserInput: 'proposal-guard: start design',
  }, scratchRoot) as { injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }> };
  assert.match(noWorkspaceActivation.injectSteps?.[0]?.systemMessage?.systemMessage ?? '', /未提供有效工作区目录/);
  assert.equal(fs.existsSync(path.join(scratchRoot, '.proposal-guard')), false);
});

test.after(() => {
  fs.rmSync(scratchRoot, { recursive: true, force: true });
});
