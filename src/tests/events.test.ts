import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEvent, sha256 } from '../core/util.js';

test('宿主事件区分事件、轮次和工具调用并保留输出摘要', () => {
  const raw = { hook_event_name: 'PostToolUse', tool_use_id: 'call-1', session_id: 'session', tool_response: { ok: true } };
  const first = normalizeEvent('codex', raw, process.cwd());
  const second = normalizeEvent('codex', raw, process.cwd());
  assert.notEqual(first.event_id, second.event_id);
  assert.equal(first.tool_use_id, 'call-1');
  assert.equal(first.turn_id, undefined);
  assert.equal(first.output_digest, sha256(JSON.stringify(raw.tool_response)));
});

test('Antigravity 驼峰载荷归一为标准 GateEvent 字段', () => {
  const cwd = process.cwd();
  const invocation = normalizeEvent('antigravity', {
    hookEventName: 'PreInvocation',
    kind: 'prompt.submit',
    conversationId: 'conv-ag-1',
    initialNumSteps: 4,
    lastUserInput: 'proposal-guard: start design',
    workspacePaths: [cwd],
  }, '/fallback');
  assert.equal(invocation.host, 'antigravity');
  assert.equal(invocation.session_id, 'conv-ag-1');
  assert.equal(invocation.turn_id, 'turn-4');
  assert.equal(invocation.cwd, cwd);
  assert.deepEqual(invocation.input, { prompt: 'proposal-guard: start design' });

  const stop = normalizeEvent('antigravity', {
    hookEventName: 'Stop',
    kind: 'turn.stop',
    conversationId: 'conv-ag-1',
    continuationActive: true,
    cwd,
  }, cwd);
  assert.equal(stop.stop_hook_active, true);
});
