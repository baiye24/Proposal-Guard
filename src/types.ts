export type Host = 'claude' | 'codex' | 'dsh' | 'antigravity';

export type EventKind =
  | 'session.start'
  | 'prompt.submit'
  | 'action.before'
  | 'action.after'
  | 'evidence.fetch'
  | 'evidence.read'
  | 'review.result'
  | 'commit.before'
  | 'turn.stop'
  | 'health.probe';

export type Axis = 'relation' | 'modality' | 'scope' | 'temporality' | 'numeric';

export const AXES: Axis[] = ['relation', 'modality', 'scope', 'temporality', 'numeric'];

export type ToolClass = 'search' | 'fetch' | 'skill' | 'write' | 'exec' | 'commit' | 'read' | 'other';

export interface GateEvent {
  version: 1;
  event_id: string;
  host: Host;
  session_id: string;
  parent_session_id?: string;
  turn_id?: string;
  tool_use_id?: string;
  success?: boolean;
  final_message?: string;
  stop_hook_active?: boolean;
  kind: EventKind;
  tool?: string;
  tool_class?: ToolClass;
  input?: Record<string, unknown>;
  input_digest?: string;
  output_digest?: string;
  source_url?: string;
  cwd: string;
  timestamp: string;
  raw_ref?: string;
}

export type Decision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string; next_action?: string }
  | { kind: 'ask'; reason: string; next_action?: string }
  | { kind: 'context'; text: string }
  | { kind: 'stop'; reason: string }
  | { kind: 'incomplete'; reason: string; next_action?: string };

export type Stage = 'idle' | 'research' | 'design' | 'audit' | 'review' | 'commit' | 'approved' | 'limited' | 'blocked'
  | 'completed' | 'implementation' | 'reconciled' | 'committed' | 'cancelled';
export type ProposalKind = 'design' | 'implementation';

export interface ProjectState {
  version: 1;
  stage: Stage;
  round: number;
  proposal_id?: string | null;
  kind?: ProposalKind;
  review_batch?: string;
  verdict?: Verdict;
  delivery?: DeliveryRecord;
  archived_at?: string;
  design_hash: string | null;
  design_path: string | null;
  blocked_reason: string | null;
  failure_stage: Stage | null;
  updated_at: string;
}

export interface HostHealth {
  host: Host;
  hook_verified: boolean;
  capability_verified: boolean;
  blocking_verified: boolean;
  session_id: string | null;
  install_hash: string | null;
  nonce: string | null;
  probed_at: string | null;
  method?: 'live-host';
  scope?: 'installation';
  verified_paths?: Array<{ event: 'PreToolUse'; tool: string }>;
}

export interface HealthFile {
  version: 1;
  hosts: Record<Host, HostHealth>;
}

export interface LedgerRecord {
  seq: number;
  timestamp: string;
  kind: string;
  payload: unknown;
  prev_hash: string;
  hash: string;
}

export interface Verdict {
  version: 1;
  design_hash: string;
  status: 'approved' | 'limited' | 'revise' | 'blocked';
  checks: Array<{ id: string; passed: boolean; detail: string }>;
  external_family: boolean;
  external_family_unknown?: boolean;
  independence?: {
    session_separation: boolean;
    information_isolation: boolean;
    model_family_diversity: boolean;
  };
  created_at: string;
  proposal_id?: string;
  manifest_hash?: string;
  review_batch?: string;
  limitations?: string[];
  limitation_reasons?: string[];
}

export interface DeliveryRecord {
  proposal_id: string;
  verdict_hash: string;
  approved_design_hash: string;
  base_commit: string | null;
  approved_tree: string;
  staged_paths: string[];
  scope_note?: string;
  created_at: string;
  attempt?: { host: Host; session_id: string; tool_use_id?: string };
  actual_commit?: string;
  actual_tree?: string;
  outcome?: 'matched' | 'mismatch' | 'invalid';
  approval_invalid_reason?: string;
}

export interface ForceVector {
  relation: number;
  modality: number;
  scope: number;
  temporality: number;
  numeric: number;
}
