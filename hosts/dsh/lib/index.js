import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = path.resolve(path.dirname(fs.realpathSync.native(fileURLToPath(import.meta.url))), '..');

export const name = 'proposal-guard-dsh';
export const inject = ['agents', 'tools'];

function hookConfig() {
  const override = process.env.PROPOSAL_GUARD_DSH_CONFIG;
  const installed = path.basename(PLUGIN_ROOT) === 'plugin';
  const file = override ? path.resolve(override) : installed
    ? path.join(path.dirname(PLUGIN_ROOT), 'config.json')
    : path.join(os.homedir(), '.dsh', 'proposal-guard', 'config.json');
  const hook = process.env.PROPOSAL_GUARD_HOOK;
  if (hook) return { hook: path.resolve(hook), file };
  if (!override && !installed && !fs.existsSync(file)) {
    const build = path.resolve(PLUGIN_ROOT, '..', '..', 'dist', 'hook.js');
    if (fs.existsSync(build)) return { hook: build, file };
  }
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof config?.hookPath !== 'string' || !path.isAbsolute(config.hookPath) || !fs.existsSync(config.hookPath)) {
    throw new Error(`配置中的 hookPath 无效：${file}`);
  }
  return { hook: config.hookPath, file };
}

async function invoke(eventName, payload, signal) {
  const input = JSON.stringify({ hook_event_name: eventName, ...payload });
  const { hook, file } = hookConfig();
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [hook, '--host', 'dsh'], {
      encoding: 'utf8',
      env: { ...process.env, PROPOSAL_GUARD_DSH_CONFIG: file },
      timeout: 60_000,
      windowsHide: true,
      signal,
    }, (error, output) => error ? reject(error) : resolve(output));
    child.stdin.on('error', reject);
    child.stdin.end(input);
  });
  const output = JSON.parse(stdout);
  if (output?.kind === 'allow') return output;
  if (output?.kind === 'context' && typeof output.text === 'string') return output;
  if (['ask', 'deny', 'stop', 'incomplete'].includes(output?.kind) && typeof output.reason === 'string') return output;
  throw new Error('门禁返回了无效的 DSH 决策');
}

function envelope(agent, turn) {
  const session = agent?.session;
  const id = session?.header?.id ?? session?.id;
  const cwd = session?.header?.cwd ?? session?.cwd;
  if (typeof id !== 'string' || !id || typeof cwd !== 'string' || !path.isAbsolute(cwd)) {
    throw new Error('宿主未提供有效的会话标识或工作目录');
  }
  return {
    session_id: id,
    parent_session_id: session.header?.parentSession,
    turn_id: turn === undefined ? undefined : String(turn),
    cwd,
  };
}

function contextMessage(text) {
  return { id: randomUUID(), role: 'user', source: { kind: 'proposal-guard' }, content: [{ type: 'text', text }] };
}

function messageText(message) {
  return message.content.filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text).join('\n');
}

function decisionMessage(decision) {
  return decision.next_action ? `${decision.reason}\n下一步：${decision.next_action}` : decision.reason;
}

function succeeded(name, result) {
  if (result?.isError === true) return false;
  if (result?.isError !== false) return undefined;
  if (name === 'bash' || name === 'pwsh') {
    const value = result.value;
    return value?.kind === 'foreground' && value.exitCode === 0 && !value.timedOut && !value.aborted;
  }
  return true;
}

export function apply(ctx) {
  const continued = new WeakMap();
  const turns = new WeakMap();
  const info = { name: 'ProposalGuard', code: 'PROPOSAL_GATE' };
  let lastFailure;
  const warn = (message) => {
    try {
      if (typeof ctx.logger?.warn === 'function') {
        ctx.logger.warn(message);
        return;
      }
    } catch {
      // A logging failure must not prevent the host from continuing.
    }
    console.warn(message);
  };
  const fail = (error) => {
    const message = `Proposal Guard 本次检查不可用：${error instanceof Error ? error.message.split('\n')[0] : String(error)}。运行 proposal-guard doctor --host dsh 查看宿主状态。`;
    if (message !== lastFailure) warn(message);
    lastFailure = message;
  };
  const inject = (agent, message) => {
    if (typeof agent?.inject !== 'function') return;
    try { agent.inject(contextMessage(message)); }
    catch (error) { fail(error); }
  };

  ctx.on('agent/created', async ({ agent, source, signal }) => {
    try {
      const decision = await invoke('SessionStart', { ...envelope(agent), source }, signal);
      if (decision.kind === 'context') inject(agent, decision.text);
      if (decision.reason) inject(agent, decisionMessage(decision));
    } catch (error) {
      if (!signal?.aborted) fail(error);
    }
  });

  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal }, next) => {
    if (agent && turn !== undefined) turns.set(agent, turn);
    const prompt = (Array.isArray(messages) ? messages : [])
      .filter((message) => message?.role === 'user' && Array.isArray(message.content) &&
        (message.source == null || message.source.kind === 'user'))
      .map(messageText)
      .join('\n');
    if (!prompt.trim()) return next();
    let decision;
    try {
      decision = await invoke('UserPromptSubmit', { ...envelope(agent, turn), prompt }, signal);
    } catch (error) {
      if (signal?.aborted) return { kind: 'reject' };
      fail(error);
      return next();
    }
    if (decision.kind === 'deny' || decision.kind === 'ask') {
      inject(agent, decisionMessage(decision));
      return { kind: 'reject' };
    }
    if (decision.reason) inject(agent, decisionMessage(decision));
    const downstream = await next();
    if (decision.kind !== 'context' || downstream?.kind !== 'enter' || !Array.isArray(downstream.messages)) return downstream;
    return { ...downstream, messages: [...downstream.messages, contextMessage(decision.text)] };
  });

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!exec?.agent) return next();
    let decision;
    try {
      decision = await invoke('PreToolUse', {
        ...envelope(exec.agent, turns.get(exec.agent)),
        tool_name: exec.name,
        tool_use_id: exec.callId,
        tool_input: exec.arguments,
      }, exec.signal);
    } catch (error) {
      if (exec.signal?.aborted) return { kind: 'cancel' };
      fail(error);
      return next();
    }
    if (decision.kind === 'deny') return { kind: 'deny', reason: decisionMessage(decision), info };
    if (decision.kind === 'ask') return { kind: 'ask', reason: decisionMessage(decision) };
    if (decision.reason) inject(exec.agent, decisionMessage(decision));
    return next();
  });

  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (!exec?.agent) return next();
    let decision;
    try {
      decision = await invoke('PostToolUse', {
        ...envelope(exec.agent, turns.get(exec.agent)),
        tool_name: exec.name,
        tool_use_id: exec.callId,
        tool_input: exec.arguments,
        tool_response: result,
        success: succeeded(exec.name, result),
      }, exec.signal);
    } catch (error) {
      if (exec.signal?.aborted) return next();
      fail(error);
      return next();
    }
    if (decision.kind === 'deny' || decision.kind === 'ask') {
      return { kind: 'block', feedback: [{ type: 'text', text: decisionMessage(decision) }], info };
    }
    if (decision.reason) inject(exec.agent, decisionMessage(decision));
    const downstream = await next();
    return decision.kind === 'context' && downstream && typeof downstream === 'object'
      ? { ...downstream, additionalContexts: [...downstream.additionalContexts ?? [], contextMessage(decision.text)] }
      : downstream;
  });

  // agent/turn-stopping 经 ctx.serial 分发，只传一个 payload，没有续接回调
  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    const active = continued.has(agent) && continued.get(agent) === turn;
    try {
      const decision = await invoke('Stop', {
        ...envelope(agent, turn),
        stop_hook_active: active,
      }, signal);
      if (decision.kind === 'stop' && !active && typeof agent?.steer === 'function') {
        agent.steer(contextMessage(decisionMessage(decision)));
        continued.set(agent, turn);
      } else if (decision.reason) inject(agent, decisionMessage(decision));
    } catch (error) {
      if (!signal?.aborted) fail(error);
    }
  });
}
