import type { Host } from '../types.js';

function exitCodeFromText(text: string): number | undefined {
  const lines = text.split(String.fromCharCode(10))
    .map(line => line.replace(String.fromCharCode(13), '').trim());
  const line = lines.find(value => value.startsWith('Exit code ') || value.startsWith('Exit code: ')
    || value.startsWith('Process exited with code ') || value.startsWith('Process exited with code: '));
  if (!line) return undefined;
  const code = Number(line.slice(line.lastIndexOf(' ') + 1));
  return Number.isInteger(code) ? code : undefined;
}

export function toolSucceeded(host: Host, event: string, raw: Record<string, unknown>): boolean | undefined {
  const hasError = typeof raw.error === 'string' ? raw.error.trim().length > 0 : Boolean(raw.error);
  if (event === 'PostToolUseFailure' || raw.success === false || raw.is_error === true || raw.tool_error || hasError) return false;
  if (host === 'antigravity') {
    if (typeof raw.success === 'boolean') return raw.success;
    return event === 'PostToolUse' ? true : undefined;
  }
  const result = raw.tool_response ?? raw.tool_output ?? raw.output;
  const toolCall = raw.toolCall && typeof raw.toolCall === 'object' && !Array.isArray(raw.toolCall)
    ? raw.toolCall as Record<string, unknown>
    : undefined;
  const tool = String(raw.tool_name ?? raw.tool ?? toolCall?.name ?? '').toLowerCase();
  const response = result && typeof result === 'object' ? result as Record<string, unknown> : undefined;
  if (host === 'dsh') {
    if (typeof raw.success === 'boolean') return raw.success;
    return typeof response?.isError === 'boolean' ? !response.isError : undefined;
  }
  if (response?.isError === true || response?.is_error === true || response?.success === false) return false;
  if (['bash', 'shell', 'shell_command', 'exec_command', 'run_command'].includes(tool)) {
    if (response?.interrupted === true || response?.timedOut === true || response?.timed_out === true) return false;
    const code = response?.exitCode ?? response?.exit_code;
    if (typeof code === 'number') return code === 0;
    if (typeof result === 'string') {
      const exit = exitCodeFromText(result);
      if (exit !== undefined) return exit === 0;
    }
  }
  if (typeof raw.success === 'boolean') return raw.success;
  if (host === 'claude' && typeof result === 'string') return undefined;
  return result === undefined ? undefined : true;
}
