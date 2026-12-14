import type { Host } from './types.js';

export const argv = process.argv.slice(2);
export const command = argv[0] ?? 'status';

export function flag(name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} 缺少参数`);
  return value;
}

export function hostArg(): Host | 'all' {
  const value = flag('--host') ?? 'all';
  if (value === 'claude' || value === 'codex' || value === 'dsh' || value === 'antigravity' || value === 'all') return value;
  throw new Error(`unknown host: ${value}`);
}

export function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
