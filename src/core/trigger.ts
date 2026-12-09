import fs from 'node:fs';
import path from 'node:path';
import type { GateEvent } from '../types.js';
import { projectPaths } from './util.js';

export function extractPrompt(event: GateEvent): string {
  const input = event.input ?? {};
  for (const key of ['prompt', 'user_prompt', 'message', 'text', 'content']) {
    const value = input[key];
    if (typeof value === 'string') return value;
  }
  return '';
}

export function eventPaths(event: GateEvent): string[] {
  const input = event.input ?? {};
  const workdir = input.workdir ?? input.cwd ?? input.Cwd;
  const base = typeof workdir === 'string' && workdir ? path.resolve(event.cwd, workdir) : event.cwd;
  const targets = [input.file_path, input.path, input.Path, input.target, input.TargetFile, input.AbsolutePath]
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  if (event.tool?.toLowerCase() === 'apply_patch') {
    const patch = input.command ?? input.patch ?? input.text;
    if (typeof patch === 'string') {
      const headers = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;
      for (const match of patch.matchAll(headers)) targets.push(match[1]!);
    }
  }
  return [...new Set(targets.map((target) => realTarget(path.resolve(base, target))))];
}

export function realTarget(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' ||
        fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw error;
    const parent = path.dirname(target);
    if (parent === target) throw error;
    return path.join(realTarget(parent), path.basename(target));
  }
}

export function isDesignTarget(event: GateEvent): boolean {
  const targets = eventPaths(event);
  if (targets.length === 0) return false;
  const designs = realTarget(projectPaths(event.cwd).designs);
  return targets.some((target) => {
    const relative = path.relative(designs, target);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  });
}

// Only direct commands with message/sign-off options can use the verified staged tree.
// Other commit forms need a separate verification path.
export function commitMode(event: GateEvent): 'staged' | 'unsupported' | null {
  if (event.tool_class === 'commit') return 'unsupported';
  const input = event.input ?? {};
  const command = input.command ?? input.CommandLine ?? input.cmd ?? input.text;
  if (event.tool_class !== 'exec' || typeof command !== 'string') return null;

  const words = command.match(/(?:"[^"\r\n]*"|'[^'\r\n]*'|[^"' \t\r\n;&|()])+|[;&|()\r\n]/g) ?? [];
  const hasCommit = words.some((word, index) => {
    const executable = word.replace(/^["']|["']$/g, '').split(/[/\\]/).at(-1);
    if (!/^git(?:\.exe)?$/i.test(executable ?? '')) return false;
    for (let cursor = index + 1; cursor < words.length; cursor += 1) {
      const arg = words[cursor]!.replace(/^["']|["']$/g, '');
      if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'].includes(arg)) {
        cursor += 1;
      } else if (!arg.startsWith('-')) {
        return arg === 'commit';
      }
    }
    return false;
  });
  if (!hasCommit) return null;

  const safeMessage = /(?:"[^"\x24\x60\\%!;\r\n]*"|'[^'\x24\x60\\%!;\r\n]*'|[\p{L}\p{N}._:@,+/][\p{L}\p{N}._:@,+/-]*)/u.source;
  const safeCommit = new RegExp(
    '^git[ \\t]+commit(?:[ \\t]+(?:(?:-m|--message)[ \\t]+' + safeMessage +
    '|--message=' + safeMessage + '|-s|--signoff|--no-signoff|--quiet|-q))*[ \\t]*$', 'u',
  );
  const workdir = input.workdir ?? input.cwd ?? input.Cwd;
  if (workdir !== undefined && (typeof workdir !== 'string' ||
      path.relative(realTarget(event.cwd), realTarget(path.resolve(event.cwd, workdir))))) {
    return 'unsupported';
  }
  return safeCommit.test(command.trim()) ? 'staged' : 'unsupported';
}
