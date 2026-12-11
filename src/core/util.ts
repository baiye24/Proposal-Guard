import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GateEvent, Host, ToolClass } from '../types.js';

export const PROPOSAL_DIR = '.proposal-guard';

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function uuid(): string {
  return randomUUID();
}

export function now(): string {
  return new Date().toISOString();
}

export function samePath(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isWithinDir(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

export function projectPaths(cwd: string) {
  const start = fs.realpathSync.native(cwd);
  const home = safeRealpath(os.homedir());
  const tmp = safeRealpath(os.tmpdir());
  const insideTmp = isWithinDir(tmp, start);
  let root = start;
  let standalone: string | undefined;
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (insideTmp && samePath(dir, tmp)) {
      root = standalone ?? start;
      break;
    }
    if (fs.existsSync(path.join(dir, '.git'))) {
      root = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (!standalone && !samePath(dir, home) && dir !== parent && fs.existsSync(path.join(dir, PROPOSAL_DIR))) {
      standalone = dir;
    }
    if (dir === parent) {
      root = standalone ?? start;
      break;
    }
  }
  const guard = path.join(root, PROPOSAL_DIR);
  return {
    root,
    guard,
    config: path.join(guard, 'config.json'),
    state: path.join(guard, 'state.json'),
    health: path.join(guard, 'health.json'),
    ledger: path.join(guard, 'ledger.jsonl'),
    designs: path.join(guard, 'designs'),
    evidence: path.join(guard, 'evidence'),
    reviews: path.join(guard, 'reviews'),
    verdicts: path.join(guard, 'verdicts'),
    rollback: path.join(guard, 'rollback'),
    logs: path.join(guard, 'logs'),
    verification: path.join(guard, 'verification.json'),
    directory: guard,
    research: path.join(guard, 'research.json'),
    proposals: path.join(guard, 'proposals'),
    sessions: path.join(guard, 'sessions.json'),
  };
}

export function proposalPaths(cwd: string, id: string): ReturnType<typeof projectPaths> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error('无效的 proposal ID');
  const paths = projectPaths(cwd);
  const directory = path.join(paths.proposals, id);
  return {
    ...paths, directory, state: path.join(directory, 'state.json'), research: path.join(directory, 'research.json'),
    designs: path.join(directory, 'designs'), verification: path.join(directory, 'verification.json'),
  };
}

export function ensureProjectDirs(cwd: string): ReturnType<typeof projectPaths> {
  const p = projectPaths(cwd);
  for (const dir of [p.guard, p.designs, p.evidence, p.reviews]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return p;
}

const activeLocks = new Set<string>();

export function withLock<T>(file: string, operation: () => T): T {
  if (activeLocks.has(file)) return operation();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + 5000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  let descriptor: number;
  for (;;) {
    try {
      descriptor = fs.openSync(file, 'wx', 0o600);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`无法获取锁：${file}。请核对锁内记录的进程。`);
      Atomics.wait(wait, 0, 0, 20);
    }
  }
  activeLocks.add(file);
  try {
    fs.writeFileSync(descriptor, String(process.pid));
    return operation();
  } finally {
    activeLocks.delete(file);
    fs.closeSync(descriptor);
    fs.unlinkSync(file);
  }
}

export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${uuid()}.tmp`;
  const descriptor = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

export function readJsonIfExists<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  return readJson<T>(file);
}

export function classifyTool(tool: string | undefined, input: Record<string, unknown> | undefined): ToolClass {
  const name = (tool ?? '').toLowerCase().split('__').at(-1);
  if (!name) return 'other';
  if ([
    'write', 'edit', 'multiedit', 'apply_patch', 'write_file', 'edit_file', 'notebookedit',
    'write_to_file', 'replace_file_content', 'multi_replace_file_content',
  ].includes(name)) return 'write';
  if (['bash', 'powershell', 'pwsh', 'shell', 'shell_command', 'exec_command', 'exec', 'run_command'].includes(name)) return 'exec';
  if (['web_search', 'websearch', 'search_query', 'search', 'search_web'].includes(name)) return 'search';
  if (['webfetch', 'web_fetch', 'fetch', 'http_get', 'read_url', 'read_url_content'].includes(name)) return 'fetch';
  if (name === 'skill') return 'skill';
  if (['read', 'read_file', 'read_multiple_files', 'view_file'].includes(name)) {
    const file = input?.file_path ?? input?.path ?? input?.Path ?? input?.AbsolutePath;
    return typeof file === 'string' && /(?:^|[/\\])SKILL\.md$/i.test(file) ? 'skill' : 'read';
  }
  return 'other';
}

export function normalizeEvent(host: Host, raw: Record<string, unknown>, cwd: string): GateEvent {
  const toolCall = raw.toolCall && typeof raw.toolCall === 'object' && !Array.isArray(raw.toolCall)
    ? raw.toolCall as Record<string, unknown>
    : undefined;
  const kind = String(raw.kind ?? raw.hook_event_name ?? raw.hookEventName ?? 'action.before');
  const promptInput = raw.prompt !== undefined ? raw.prompt
    : kind === 'prompt.submit' && raw.lastUserInput !== undefined ? raw.lastUserInput : undefined;
  const supplied = raw.tool_input ?? raw.input ?? toolCall?.args ?? promptInput;
  const input = supplied && typeof supplied === 'object'
    ? supplied as Record<string, unknown>
    : typeof supplied === 'string' ? { [promptInput !== undefined && raw.tool_input === undefined && raw.input === undefined && toolCall?.args === undefined ? 'prompt' : 'text']: supplied } : {};
  const name = String(raw.tool_name ?? raw.tool ?? toolCall?.name ?? '');
  const toolClass = classifyTool(name, input);
  const eventId = String(raw.event_id ?? uuid());
  const sessionId = String(raw.session_id ?? raw.conversationId ?? `local-${uuid()}`);
  const turnId = raw.turn_id ?? (raw.initialNumSteps !== undefined ? `turn-${raw.initialNumSteps}` : undefined);
  const output = raw.tool_response ?? raw.tool_output ?? raw.last_assistant_message;
  const toolUseId = raw.tool_use_id ?? raw.tool_call_id ?? toolCall?.id;
  const hasError = raw.is_error === true || raw.tool_error != null ||
    (typeof raw.error === 'string' ? raw.error.trim().length > 0 : Boolean(raw.error));
  const success = raw.success ?? (hasError ? false : undefined);
  const resolvedCwd = typeof raw.cwd === 'string' && raw.cwd.trim() ? raw.cwd
    : Array.isArray(raw.workspacePaths) && typeof raw.workspacePaths[0] === 'string' && raw.workspacePaths[0].trim()
      ? raw.workspacePaths[0]
      : cwd;
  return {
    version: 1,
    event_id: eventId,
    host,
    session_id: sessionId,
    ...(raw.parent_session_id ? { parent_session_id: String(raw.parent_session_id) } : {}),
    ...(turnId !== undefined ? { turn_id: String(turnId) } : {}),
    ...(toolUseId ? { tool_use_id: String(toolUseId) } : {}),
    ...(typeof raw.last_assistant_message === 'string' ? { final_message: raw.last_assistant_message } : {}),
    ...(raw.stop_hook_active === true || raw.continuationActive === true ? { stop_hook_active: true } : {}),
    kind: kind as GateEvent['kind'],
    ...(name ? { tool: name } : {}),
    tool_class: toolClass,
    ...(kind === 'action.after' && typeof success === 'boolean' ? { success } : {}),
    input,
    input_digest: sha256(JSON.stringify(input)),
    ...(output !== undefined ? { output_digest: sha256(JSON.stringify(output)) }
      : raw.output_digest ? { output_digest: String(raw.output_digest) } : {}),
    ...(raw.source_url ? { source_url: String(raw.source_url) } : {}),
    cwd: resolvedCwd,
    timestamp: String(raw.timestamp ?? now()),
    ...(raw.raw_ref ? { raw_ref: String(raw.raw_ref) } : {}),
  };
}
