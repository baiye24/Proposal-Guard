import type { Decision, GateEvent, Host } from '../types.js';
import type { Gate } from '../core/gate.js';

export interface HookResult {
  exitCode: number;
  stdout: string;
  stderr?: string;
}

const EVENT_KINDS: Record<string, GateEvent['kind']> = {
  SessionStart: 'session.start',
  UserPromptSubmit: 'prompt.submit',
  PreInvocation: 'prompt.submit',
  PreToolUse: 'action.before',
  PostToolUse: 'action.after',
  PostToolUseFailure: 'action.after',
  Stop: 'turn.stop',
};

export function mapClaudeEvent(name: string): GateEvent['kind'] | undefined {
  return Object.hasOwn(EVENT_KINDS, name) ? EVENT_KINDS[name] : undefined;
}

export function isKnownEvent(name: string): boolean {
  return Object.hasOwn(EVENT_KINDS, name);
}

export function decisionMessage(decision: Exclude<Decision, { kind: 'allow' | 'context' }>): string {
  return 'next_action' in decision && decision.next_action
    ? `${decision.reason}\n下一步：${decision.next_action}`
    : decision.reason;
}

function nativeOutput(host: 'claude' | 'codex', eventName: string, decision: Decision): unknown {
  if (decision.kind === 'allow') return {};
  if (decision.kind === 'context') {
    return ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse'].includes(eventName)
      ? { hookSpecificOutput: { hookEventName: eventName, additionalContext: decision.text } }
      : { systemMessage: decision.text };
  }
  const reason = decisionMessage(decision);
  if (eventName === 'PreToolUse' && (decision.kind === 'deny' || decision.kind === 'ask')) {
    if (host === 'codex') return { decision: 'block', reason };
    return { hookSpecificOutput: {
      hookEventName: eventName, permissionDecision: decision.kind, permissionDecisionReason: reason,
    } };
  }
  if ((eventName === 'Stop' && decision.kind === 'stop') ||
      (['UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure'].includes(eventName) &&
        (decision.kind === 'deny' || decision.kind === 'ask'))) return { decision: 'block', reason };
  return { systemMessage: reason };
}

export function claudeOutput(eventName: string, decision: Decision): unknown {
  return nativeOutput('claude', eventName, decision);
}

export function codexOutput(eventName: string, decision: Decision): unknown {
  return nativeOutput('codex', eventName, decision);
}

export function antigravityOutput(eventName: string, decision: Decision): unknown {
  if (eventName === 'PreToolUse') {
    if (decision.kind === 'allow') return { decision: 'allow' };
    if (decision.kind === 'context') return { decision: 'allow', reason: decision.text };
    if (decision.kind === 'ask') return { decision: 'ask', reason: decisionMessage(decision) };
    return { decision: 'deny', reason: decisionMessage(decision) };
  }
  if (eventName === 'PostToolUse') {
    if (decision.kind === 'allow') return {};
    if (decision.kind === 'context') return { overwriteResult: decision.text };
    return { overwriteResult: decisionMessage(decision) };
  }
  if (eventName === 'Stop') {
    if (decision.kind === 'stop') return { decision: 'continue', reason: decisionMessage(decision) };
    if (decision.kind === 'allow') return { decision: 'allow' };
    if (decision.kind === 'context') return { decision: 'allow', reason: decision.text };
    return { decision: 'allow', reason: decisionMessage(decision) };
  }
  if (decision.kind === 'allow') return {};
  if (decision.kind === 'context') {
    return { injectSteps: [{ systemMessage: { systemMessage: decision.text } }] };
  }
  const reason = decisionMessage(decision);
  if (eventName === 'PreInvocation' && decision.kind === 'deny') {
    return {
      injectSteps: [{ errorMessage: { userMessage: reason } }],
      terminationBehavior: 'terminate',
    };
  }
  return { injectSteps: [{ systemMessage: { systemMessage: reason } }] };
}

export function makeResult(host: Host, eventName: string, decision: Decision): HookResult {
  const payload = host === 'dsh' ? decision
    : host === 'claude' ? claudeOutput(eventName, decision)
    : host === 'antigravity' ? antigravityOutput(eventName, decision)
    : codexOutput(eventName, decision);
  return { exitCode: 0, stdout: `${JSON.stringify(payload)}\n` };
}
