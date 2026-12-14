import fs from 'node:fs';
import path from 'node:path';
import type { Decision, GateEvent, ProjectState, Verdict } from '../types.js';
import { checkVerifiedApproval, completeDelivery } from './approval.js';
import { Ledger } from './ledger.js';
import { observeChallenge } from './health.js';
import { clearBindings, createProposal, getProposal, isActive, listProposals, loadBinding, reopenProposal, setBinding, transition } from './proposal.js';
import { commitMode, eventPaths, extractPrompt, realTarget } from './trigger.js';
import { projectPaths, proposalPaths, readJsonIfExists, withLock } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
const incompletePhases = new Set(['research', 'review']);
const writePhases = new Set(['design', 'review']);

function instructions(paths: Paths, state: ProjectState): string {
  return [
    `提案 ${state.proposal_id} · ${state.kind} · ${state.stage}`,
    `研究材料：${paths.research}`,
    `设计目录：${paths.designs}`,
    `CLI 使用 --proposal ${state.proposal_id}；后续提案轮次可使用 proposal-guard: continue。`,
    '通过结构化裁决报告设计状态。仅实施提案需要 Git 暂存区对账。',
  ].join('\n');
}

export function loadVerdict(cwd: string, hash: string, proposalId?: string): Verdict | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const paths = projectPaths(cwd);
  const matches = listProposals(paths).filter(state => state.design_hash === hash && state.verdict);
  if (proposalId) {
    const match = matches.find(state => state.proposal_id === proposalId);
    if (match) return match.verdict ?? null;
  } else if (matches.length > 1) {
    throw new Error(`设计版本 ${hash} 对应多个提案，请指定提案 ID`);
  }
  const legacy = readJsonIfExists<Verdict>(path.join(paths.verdicts, `${hash}.json`));
  if (legacy && (!proposalId || !legacy.proposal_id || legacy.proposal_id === proposalId)) return legacy;
  return proposalId ? null : matches[0]?.verdict ?? null;
}

export class Gate {
  constructor(private readonly event: GateEvent) {}

  handle(): Decision {
    const project = projectPaths(this.event.cwd);
    const { host, session_id: session, turn_id: turn, kind, tool_use_id: toolUse } = this.event;
    const prompt = kind === 'prompt.submit' ? extractPrompt(this.event).trim() : '';
    const activation = /^proposal-guard:\s*(?:start(?:\s+(design|implementation))?|attach\s+([0-9a-f-]{36})|continue)$/i.exec(prompt);
    if (!activation && !fs.existsSync(project.guard)) return { kind: 'allow' };
    if (kind === 'session.start') return { kind: 'allow' };

    const scoped = loadBinding(project, host, session);
    const challenge = kind === 'action.before' && this.event.tool_class === 'write' &&
      fs.existsSync(path.join(project.guard, `doctor-${host}.json`));
    if (!scoped && !activation && !challenge) return { kind: 'allow' };

    const lock = kind !== 'prompt.submit' && scoped && !challenge
      ? path.join(proposalPaths(project.root, scoped.proposal_id).directory, 'state.lock')
      : path.join(project.guard, 'project.lock');
    return withLock(lock, () => {
      if (challenge && observeChallenge(project, this.event, eventPaths(this.event))) {
        return { kind: 'deny', reason: 'Proposal-Guard 宿主探针：预期拒绝写入。' };
      }
      let binding = loadBinding(project, host, session);
      if (kind !== 'prompt.submit' && scoped?.proposal_id !== binding?.proposal_id) return { kind: 'allow' };
      if (kind === 'prompt.submit') {
        if (!activation) {
          if (binding?.active && binding.pending) {
            setBinding(project, host, session, { ...binding, active: true, pending: false, turn_id: turn, seen: [] });
            return { kind: 'allow' };
          }
          if (binding?.active && (turn === undefined || turn !== binding.turn_id)) {
            setBinding(project, host, session, { ...binding, active: false, seen: [] });
          }
          return { kind: 'allow' };
        }
        if (session.startsWith('local-')) return { kind: 'context', text: '宿主未提供会话 ID，请使用 CLI 创建和选择提案。' };
        const start = /^proposal-guard:\s*start\b/i.test(prompt);
        if (!start && !activation[2] && !binding) return { kind: 'context', text: '请先创建提案或使用 proposal-guard: attach <id>。' };
        try {
          const { paths, state } = start
            ? binding?.active && turn !== undefined && binding.turn_id === turn
              ? getProposal(project, binding.proposal_id)
              : createProposal(project, activation[1]?.toLowerCase() === 'implementation' ? 'implementation' : 'design')
            : getProposal(project, activation[2] ?? binding?.proposal_id);
          if (!isActive(state)) return { kind: 'context', text: `提案已结束：${state.stage}` };
          const continuing = !start && !activation[2];
          setBinding(project, host, session, {
            proposal_id: state.proposal_id!, active: true, turn_id: turn, continued: continuing,
          });
          return { kind: 'context', text: instructions(paths, state) };
        } catch (error) {
          return { kind: 'context', text: error instanceof Error ? error.message : String(error) };
        }
      }
      if (!binding?.active || (turn !== undefined && binding.turn_id !== undefined && turn !== binding.turn_id)) return { kind: 'allow' };
      const { paths, state } = getProposal(project, binding.proposal_id);
      if (!isActive(state) || state.blocked_reason === 'paused') return { kind: 'allow' };
      // Keep only event metadata and digests.
      const { input: _input, final_message: _final, raw_ref: _raw, source_url: _source, ...event } = this.event;
      const record = (name: string) => {
        const key = toolUse ? JSON.stringify([name, turn, toolUse]) : event.event_id;
        if (binding?.seen?.includes(key)) return;
        new Ledger(paths.ledger).append(name, { proposal_id: state.proposal_id, event });
        binding = { ...binding!, seen: [...(binding?.seen ?? []).slice(-127), key] };
        setBinding(project, host, session, binding);
      };
      if (kind === 'turn.stop' && incompletePhases.has(state.stage)) {
        const reason = `提案仍处于 ${state.stage}，尚未取得设计裁决。`;
        if (event.stop_hook_active || binding.continued) {
          return { kind: 'incomplete', reason, next_action: '下一个提案轮次使用 proposal-guard: continue。' };
        }
        return { kind: 'stop', reason };
      }
      if (kind === 'action.before' || kind === 'commit.before') {
        const mode = commitMode(this.event);
        if (state.kind === 'implementation' && (mode || kind === 'commit.before')) {
          if (mode === 'unsupported') return { kind: 'deny', reason: '实施提案需要提交已核对的暂存树。', next_action: '使用单独的 git commit -m "…"。' };
          try {
            const delivery = checkVerifiedApproval(paths, state);
            const attempt = { host, session_id: session, tool_use_id: toolUse };
            if (JSON.stringify(delivery.attempt) !== JSON.stringify(attempt)) {
              transition(paths, { ...state, delivery: { ...delivery, attempt } }, 'gate.commit.attempt', { attempt, tree: delivery.approved_tree });
            }
            return { kind: 'allow' };
          } catch (error) {
            return { kind: 'deny', reason: error instanceof Error ? error.message : String(error), next_action: '核对设计裁决并运行 verify --final。' };
          }
        }
        if (event.tool_class === 'write' && eventPaths(this.event).some(target => {
          const rel = path.relative(realTarget(paths.designs), target);
          return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
        }) && !writePhases.has(state.stage)) {
          return { kind: 'deny', reason: `当前阶段 ${state.stage} 不能编辑已纳入流程的设计包。`, next_action: '如需改设计，先运行 reset --confirm --reason <理由>。' };
        }
      }
      const attempted = state.delivery?.attempt;
      if (kind === 'action.after' && attempted?.host === host && attempted.session_id === session &&
          (attempted.tool_use_id ? toolUse === attempted.tool_use_id : commitMode(this.event) === 'staged')) {
        if (event.success === false) {
          return { kind: 'context', text: '宿主报告 Git 工具失败。若实际产生了提交，请运行 complete 核对提交树。' };
        }
        try {
          const delivery = completeDelivery(paths, state);
          const next: ProjectState = { ...state, stage: delivery.outcome === 'matched' ? 'committed' : 'implementation', delivery };
          transition(paths, next, 'gate.commit', { delivery });
          if (next.stage === 'committed') clearBindings(project, state.proposal_id!);
          return delivery.outcome === 'mismatch'
            ? { kind: 'context', text: '实际 Git 提交超出对账范围，已记录 commit/tree mismatch。' }
            : { kind: 'allow' };
        } catch {
          return { kind: 'context', text: '未能确认实际提交。请核对 Git 输出，必要时运行 complete。' };
        }
      }
      if ((kind === 'action.before' || kind === 'action.after') && event.tool_class &&
          ['search', 'fetch', 'skill', 'read', 'write'].includes(event.tool_class)) record(kind);
      return { kind: 'allow' };
    });
  }
}

export function resetGate(cwd: string, reason: string, proposalId?: string): void {
  const project = projectPaths(cwd);
  const selected = getProposal(project, proposalId);
  withLock(path.join(selected.paths.directory, 'state.lock'), () => {
    const { paths, state } = getProposal(project, selected.state.proposal_id!);
    reopenProposal(paths, state, reason);
  });
}
