import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILL_FILES } from '../core/skill-files.js';
import { projectPaths, sha256, withLock, writeJson } from '../core/util.js';

const source = fileURLToPath(new URL('../../skills/proposal-guard/', import.meta.url));
const receipt = '.proposal-guard-install.json';

function contents(root: string) {
  return Object.fromEntries(SKILL_FILES.map(name => [name, fs.readFileSync(path.join(root, name))]));
}

function fingerprint(files: Record<string, Buffer>) {
  return sha256(JSON.stringify(Object.keys(files).sort().map(name => [name, sha256(files[name]!)])));
}

// Only replace or remove a complete, unmodified directory created by this installer.
function installedDigest(target: string): string | undefined {
  const info = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!info) return;
  const conflict = new Error('保留未经本安装器登记或已被修改的目录：' + target);
  if (!info.isDirectory()) throw conflict;
  // Compare with the manifest of the installed release. A future update may add
  // or retire resources. Never use paths read from a receipt for file access.
  const manifest = path.join(target, receipt);
  if (!fs.lstatSync(manifest, { throwIfNoEntry: false })?.isFile()) throw conflict;
  let saved: { digest: string; files: string[] };
  try { saved = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch { throw conflict; }
  if (!Array.isArray(saved?.files) || !saved.files.includes('SKILL.md') ||
      !saved.files.every(name => typeof name === 'string' && name !== receipt)) throw conflict;
  const expected = new Set([...saved.files, receipt]);
  const actual: Record<string, Buffer> = Object.create(null);
  function visit(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const name = path.relative(target, file).split(path.sep).join('/');
      if (entry.isDirectory() && saved.files.some(key => key.startsWith(name + '/'))) visit(file);
      else if (!entry.isFile() || !expected.delete(name)) throw conflict;
      else if (name !== receipt) actual[name] = fs.readFileSync(file);
    }
  }
  visit(target);
  if (expected.size) throw conflict;
  const digest = fingerprint(actual);
  if (saved.digest !== digest) throw conflict;
  return digest;
}

export function manageSkill(action: 'install-skill' | 'uninstall-skill', options: { dir?: string; project: boolean }) {
  const parent = options.project ? path.join(projectPaths(process.cwd()).root, '.agents', 'skills')
    : path.resolve(options.dir ?? path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'skills'));
  const target = path.join(parent, 'proposal-guard');
  const remove = action === 'uninstall-skill';
  if (remove && !fs.existsSync(parent)) return { target, status: 'absent' };
  return withLock(path.join(parent, '.proposal-guard-install.lock'), () => {
    const previous = installedDigest(target);
    if (remove && !previous) return { target, status: 'absent' };
    const files = remove ? undefined : contents(source);
    if (files && fingerprint(files) === previous) return { target, status: 'unchanged' };

    const temp = fs.mkdtempSync(path.join(parent, '.proposal-guard-'));
    const staged = path.join(temp, 'new');
    const backup = path.join(temp, 'old');
    try {
      if (files) {
        for (const [name, bytes] of Object.entries(files)) {
          const file = path.join(staged, name);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, bytes, { flag: 'wx' });
        }
        writeJson(path.join(staged, receipt), { digest: fingerprint(files), files: SKILL_FILES });
      }
      if (previous) fs.renameSync(target, backup);
      try {
        if (previous && installedDigest(backup) !== previous) throw new Error('安装过程中目标目录发生变化');
        if (files) fs.renameSync(staged, target);
      } catch (error) {
        if (previous) fs.renameSync(backup, target);
        throw error;
      }
      if (previous) fs.rmSync(backup, { recursive: true });
      return { target, status: remove ? 'removed' : previous ? 'updated' : 'installed' };
    } finally {
      // A failed rollback leaves the original in "old" for recovery.
      if (!fs.existsSync(backup)) fs.rmSync(temp, { recursive: true, force: true });
    }
  });
}
