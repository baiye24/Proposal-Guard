import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { Host, ProjectState, ProposalKind } from '../types.js';
import { Ledger } from './ledger.js';
import { initialState, LEGACY_STAGES, loadState } from './state.js';
import { now, projectPaths, proposalPaths, readJsonIfExists, uuid, withLock, writeJson } from './util.js';

type Paths = ReturnType<typeof projectPaths>;
type Binding = {
  proposal_id: string; active: boolean; pending?: boolean; turn_id?: string; seen?: string[];
  continued?: boolean;
};
type Sessions = Record<string, Binding>;

export function isActive(state: ProjectState): boolean {
  return !!state.kind && !['idle', 'completed', 'committed', 'cancelled'].includes(state.stage)
    && !LEGACY_STAGES.has(state.stage);
}

export function listProposals(project: Paths): ProjectState[] {
  if (!fs.existsSync(project.proposals)) return [];
  return fs.readdirSync(project.proposals, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry.name))
    .map(entry => loadState(proposalPaths(project.root, entry.name).state))
    .filter(state => !!state.proposal_id);
}

export function getProposal(project: Paths, id?: string): { paths: Paths; state: ProjectState } {
  if (!id) {
    const active = listProposals(project).filter(isActive);
    if (active.length !== 1) throw new Error('请用 --proposal <id> 选择提案，或先运行 start 创建提案');
    id = active[0]!.proposal_id!;
  }
  const paths = proposalPaths(project.root, id);
  const state = loadState(paths.state);
  if (state.proposal_id !== id || !state.kind || !state.review_batch) throw new Error(`找不到提案 ${id}`);
  return { paths, state };
}

export function transition(paths: Paths, state: ProjectState, action: string, detail: object = {}): void {
  state.updated_at = now();
  new Ledger(paths.ledger).append(action, { ...detail, proposal_id: state.proposal_id, stage: state.stage, next_state: state });
  writeJson(paths.state, state);
}

export function recoverProposal(paths: Paths, id: string): ProjectState {
  const ledger = new Ledger(paths.ledger).snapshot();
  if (!ledger.ok) throw new Error('账本校验失败，无法恢复状态');
  const state = ledger.records.map(record => record.payload as { next_state?: ProjectState } | null)
    .findLast(payload => payload?.next_state?.proposal_id === id)?.next_state;
  if (!state) throw new Error('未找到此提案的状态记录');
  writeJson(paths.state, state);
  return state;
}

export function createProposal(project: Paths, kind: ProposalKind, idea?: string, observations: string[] = []) {
  if (observations.length && !idea?.trim()) throw new Error('--observation 需要 --idea');
  const id = uuid();
  const paths = proposalPaths(project.root, id);
  const state: ProjectState = {
    ...initialState(), proposal_id: id, stage: 'research', kind, review_batch: uuid(),
  };
  fs.mkdirSync(paths.designs, { recursive: true, mode: 0o700 });
  writeJson(paths.research, {
    proposal_id: id, depth: idea ? 'comparative' : 'local', rationale: '',
    uncertainties: [{ question: idea ? '最接近的现有方案能否直接满足目标？' : '', fetch_event_ids: [], resolution: '' }],
    prior_work: [], gaps: [],
    ...(idea && { innovation: {
      idea, goal: '', screening: { methods: [], structures: [], goals: [], constraints: [] }, readings: [],
      observations: observations.map((text, i) => ({ id: 'O' + (i + 1), text, evidence_refs: [] })), hypotheses: [],
      model: { feasibility: '', variables: '', objective: '', constraints: '', assumptions: '', calibration: '', validation: '' },
      transfers: [{ domain: '', mechanism: '', adaptation: '', limit: '', evidence_refs: [] }],
      candidates: [{ name: '', option: 'pending', best_for: '', source_refs: [], baseline: '', change: '', tradeoff: '',
        claims: [], hypothesis_ids: [],
        recheck: [{ query: '', finding: '', evidence_refs: [] }],
        revision: { closest: '', overlap: '', delta: '', decision: '', increment: null }, experiment: '' }],
      recommendation: '', selected_candidate: '',
    } }),
  });
  const draft = {
    design: { title: '', version: '1', problem: idea ?? '', method: '', scope: '', non_goals: [] },
    sources: [], evidence: [],
    claims: [{
      id: 'C1', text: '', author: '', load_bearing: true, depends_on: [],
      author_force: { relation: 'unknown', modality: 'unknown', scope: 'unknown', temporality: 'unknown', numeric: 'unknown' },
      annotations: [], evidence_by_axis: {}, axis_quotes: {}, warrant_by_axis: {}, counter_evidence: [],
      falsifier: { observation: '', dataset: '', baseline: '', metric: '', failure_condition: '', timebox: '', decision: '' },
    }],
    artifacts: [], review_contract: { core_only: true, required_reviews: 2 },
  };
  fs.writeFileSync(path.join(paths.designs, 'design.yaml'), YAML.stringify(draft), { flag: 'wx', mode: 0o600 });
  transition(paths, state, 'gate.start', { kind });
  return { paths, state };
}

function sessionKey(host: Host, session: string): string {
  return JSON.stringify([host, session]);
}

export function loadBinding(project: Paths, host: Host, session: string): Binding | undefined {
  return readJsonIfExists<Sessions>(project.sessions)?.[sessionKey(host, session)];
}

export function setBinding(project: Paths, host: Host, session: string, binding?: Binding): void {
  withLock(path.join(project.guard, 'sessions.lock'), () => {
    const sessions = readJsonIfExists<Sessions>(project.sessions) ?? {};
    const key = sessionKey(host, session);
    if (binding) sessions[key] = binding;
    else delete sessions[key];
    writeJson(project.sessions, sessions);
  });
}

export function clearBindings(project: Paths, id: string): void {
  withLock(path.join(project.guard, 'sessions.lock'), () => {
    const sessions = readJsonIfExists<Sessions>(project.sessions);
    if (!sessions) return;
    for (const [key, binding] of Object.entries(sessions)) {
      if (binding.proposal_id === id) delete sessions[key];
    }
    writeJson(project.sessions, sessions);
  });
}

export function reopenProposal(paths: Paths, state: ProjectState, reason: string): ProjectState {
  if (state.archived_at || state.stage === 'cancelled' || state.stage === 'committed' || state.stage === 'research' || state.blocked_reason === 'paused') {
    throw new Error('当前阶段不能重开设计');
  }
  const next: ProjectState = {
    ...state, stage: 'design', round: state.stage === 'blocked' ? 1 : state.round,
    design_hash: null, design_path: null, blocked_reason: null, failure_stage: null,
    review_batch: uuid(), verdict: undefined, delivery: undefined,
  };
  transition(paths, next, 'gate.reset', { reason });
  return next;
}
