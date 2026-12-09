#!/usr/bin/env node
import fs from 'node:fs';
import type { Host } from './types.js';
import { normalizeEvent } from './core/util.js';
import { Gate } from './core/gate.js';
import { makeResult, mapClaudeEvent } from './adapters/hook-output.js';
import { toolSucceeded } from './adapters/tool-result.js';

function parseHost(argv: string[]): Host {
  const i = argv.indexOf('--host');
  const value = i >= 0 ? argv[i + 1] : undefined;
  if (value === 'claude' || value === 'codex' || value === 'dsh' || value === 'antigravity') return value;
  if (i < 0) return 'claude';
  throw new Error(`无效的宿主参数：${value ?? '(缺失)'}`);
}

let host: Host | undefined;
let eventName: string | undefined;
try {
  host = parseHost(process.argv.slice(2));
  const text = fs.readFileSync(0, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('hook 输入不是有效 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('hook 输入必须是 JSON 对象');
  }
  const raw = parsed as Record<string, unknown>;
  const name = raw.hookEventName ?? raw.hook_event_name ?? raw.event_name;
  const kind = typeof name === 'string' ? mapClaudeEvent(name) : undefined;
  if (typeof name !== 'string' || !kind) throw new Error('hook 事件缺失或不受支持');
  eventName = name;
  if (raw.cwd !== undefined && (typeof raw.cwd !== 'string' || !raw.cwd.trim())) {
    throw new Error('hook 工作目录无效');
  }
  const toolCall = raw.toolCall && typeof raw.toolCall === 'object' && !Array.isArray(raw.toolCall)
    ? raw.toolCall as Record<string, unknown>
    : undefined;
  if (kind === 'action.before' || kind === 'action.after') {
    const tool = raw.tool_name ?? raw.tool ?? toolCall?.name;
    if (typeof tool !== 'string' || !tool.trim()) throw new Error('hook 工具名称无效');
  }
  if (host === 'antigravity' && name === 'PreInvocation' && typeof raw.invocationNum === 'number' && raw.invocationNum > 1) {
    const result = makeResult(host, eventName, { kind: 'allow' });
    process.stdout.write(result.stdout);
    process.exitCode = result.exitCode;
  } else {
    const success = kind === 'action.after' ? toolSucceeded(host, name, raw) : undefined;
    const event = normalizeEvent(host, { ...raw, kind, ...(success === undefined ? {} : { success }) }, process.cwd());
    const decision = new Gate(event).handle();
    const result = makeResult(host, eventName, decision);
    process.stdout.write(result.stdout);
    process.exitCode = result.exitCode;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const reason = `门禁执行失败：${message}`;
  if (host && (eventName || host === 'dsh')) {
    const decision = {
      kind: host === 'dsh' || eventName === 'Stop' || eventName === 'SessionStart' ? 'incomplete' : 'deny',
      reason,
      next_action: '运行 proposal-guard doctor 查看宿主状态，修复错误后重试。',
    } as const;
    const result = makeResult(host, eventName ?? '', decision);
    process.stdout.write(result.stdout);
    process.exitCode = result.exitCode;
  } else {
    // There is no event name for a hook-specific response on malformed input.
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  }
}
