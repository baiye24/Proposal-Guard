import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { Host } from '../types.js';
import { projectPaths, readJsonIfExists, samePath, sha256, withLock, writeJson } from '../core/util.js';
import {
  ANTIGRAVITY_PLUGIN_FILES as ANTIGRAVITY_FILES, antigravityConfigHome,
  claudeConfigHome, CODEX_PLUGIN_FILES as CODEX_FILES, codexConfigHome, codexPluginCache,
  DSH_INSTALL_FILES as DSH_FILES, DSH_PACKAGE as PLUGIN_PACKAGE, installationDigest,
} from '../core/health.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(HERE, '..', 'hook.js');
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];
const HOOK_TIMEOUT_SECONDS = 60;
export const ANTIGRAVITY_TOOL_MATCHER = [
  'write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content',
  'run_command', 'search_web', 'read_url_content', 'read_file', 'view_file',
].join('|');

export interface InstallOptions {
  host: Host | 'all';
  project?: boolean;
  hooks?: boolean;
  home?: string;
  profile?: string;
  register?: boolean;
}

export interface InstallResult {
  hosts: Host[];
  files: string[];
  install_hash: string;
  fingerprints: Partial<Record<Host, string>>;
  status: Partial<Record<Host, 'configured' | 'trust-required' | 'files-only' | 'registration-failed' | 'out-of-scope'>>;
  notes: string[];
}

export function hookPath(): string {
  return HOOK;
}

export function installHash(): string {
  return installationDigest();
}

export function hookCommand(host: Host): string {
  if (process.platform === 'win32') {
    const quote = (arg: string) => `'${arg.replaceAll("'", "''")}'`;
    const script = `& ${quote(process.execPath)} ${quote(HOOK)} --host ${host}; exit $LASTEXITCODE`;
    // A bare command name and an encoded argument work in both cmd.exe and PowerShell.
    return `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
  }
  const quote = (arg: string) => `'${arg.replaceAll("'", "'\\''")}'`;
  return `${quote(process.execPath)} ${quote(HOOK)} --host ${host}`;
}

function entry(host: Host, matcher?: string) {
  const block: Record<string, unknown> = {
    hooks: [
      {
        type: 'command',
        command: hookCommand(host),
        timeout: HOOK_TIMEOUT_SECONDS,
      },
    ],
  };
  if (matcher) block.matcher = matcher;
  return block;
}

function hookConfigFile(opts: InstallOptions, home: string, host: 'claude' | 'codex'): string {
  const root = opts.project ? path.join(projectPaths(process.cwd()).root, `.${host}`)
    : claudeConfigHome(home, opts.home === undefined);
  return path.join(root, host === 'claude' ? 'settings.json' : 'hooks.json');
}

type Hooks = Record<string, unknown[]>;

class Changes {
  private undo: Array<() => void> = [];

  replace(file: string, content: Buffer | undefined, mode?: number): void {
    const status = fs.lstatSync(file, { throwIfNoEntry: false });
    if (status && !status.isFile()) throw new Error(`不能修改非普通文件 ${file}`);
    const before = status ? fs.readFileSync(file) : undefined;
    if (content?.equals(before ?? Buffer.alloc(0)) && before !== undefined) return;
    const write = (value: Buffer | undefined) => {
      if (value === undefined) fs.rmSync(file, { force: true });
      else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temporary = `${file}.${process.pid}.proposal-guard.tmp`;
        fs.writeFileSync(temporary, value, { mode: mode ?? status?.mode, flag: 'wx' });
        try {
          fs.renameSync(temporary, file);
        } finally {
          fs.rmSync(temporary, { force: true });
        }
      }
    };
    write(content);
    this.undo.push(() => write(before));
  }

  json(file: string, value: unknown): void {
    this.replace(file, Buffer.from(`${JSON.stringify(value, null, 2)}\n`));
  }

  link(file: string, target: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(target, file, process.platform === 'win32' ? 'junction' : 'dir');
    this.undo.push(() => fs.unlinkSync(file));
  }

  unlink(file: string, target: string): void {
    fs.unlinkSync(file);
    this.undo.push(() => fs.symlinkSync(target, file, process.platform === 'win32' ? 'junction' : 'dir'));
  }

  rollback(): string[] {
    const failures: string[] = [];
    for (const undo of this.undo.reverse()) {
      try { undo(); } catch (error) { failures.push(String(error)); }
    }
    return failures;
  }
}

interface HookOwnership {
  createdFile: boolean;
  createdHooks: boolean;
  emptyEvents: string[];
  entries: Hooks;
}

function entryCommands(block: unknown): string[] {
  if (!block || typeof block !== 'object' || !('hooks' in block) || !Array.isArray(block.hooks)) return [];
  return block.hooks.flatMap(hook => typeof hook?.command === 'string' ? [hook.command] : []);
}

function updateHooks(file: string, host: Host, installing: boolean, changes: Changes, notes: string[]): boolean {
  const ownershipFile = `${file}.proposal-guard.json`;
  const prior = readJsonIfExists<HookOwnership>(ownershipFile);
  const original = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
  if (!installing && !original && !prior) return false;
  const data: Record<string, unknown> = original?.toString('utf8').trim() ? JSON.parse(original.toString('utf8')) : {};
  const hooks = { ...((data.hooks ?? {}) as Hooks) };
  const next: HookOwnership = prior ?? {
    createdFile: !original,
    createdHooks: data.hooks === undefined,
    emptyEvents: Object.keys(hooks).filter((event) => hooks[event]?.length === 0),
    entries: {},
  };
  const entries: Hooks = {};
  const quote = process.platform === 'win32' ? '"' : '';
  const legacyCommand = `${quote}${process.execPath}${quote} ${quote}${HOOK}${quote} --host ${host}`;
  const before = { ...hooks };
  const events = host === 'claude' ? [...EVENTS, 'PostToolUseFailure'] : EVENTS;
  for (const event of events) {
    const matcher = event === 'PreToolUse' ? '*' : undefined;
    const legacy = [legacyCommand, hookCommand(host)].map(command => ({
      ...(matcher && { matcher }), hooks: [{ type: 'command', command, timeout: 600 }],
    }));
    const owned = prior?.entries[event]?.[0];
    const kept = [...(hooks[event] ?? [])];
    const position = kept.findLastIndex(block => owned !== undefined && isDeepStrictEqual(block, owned));
    if (position !== -1) kept.splice(position, 1);
    const commands = new Set([legacyCommand, hookCommand(host), ...entryCommands(owned)]);
    const edited = position === -1 && kept.some(block => entryCommands(block).some(command => commands.has(command)) &&
      !legacy.some(candidate => isDeepStrictEqual(candidate, block)) &&
      !isDeepStrictEqual(block, entry(host, matcher)));
    if (edited) {
      notes.push(`保留已修改的 ${event} Hook（${file}）。恢复原定义后可重新运行安装或卸载。`);
      if (owned !== undefined) entries[event] = [owned];
    } else if (installing) {
      const block = entry(host, matcher);
      const legacyPosition = kept.findLastIndex(candidate => legacy.some(previous => isDeepStrictEqual(candidate, previous)));
      if (legacyPosition !== -1) {
        kept.splice(legacyPosition, 1, block);
        entries[event] = [block];
        notes.push(`已迁移 ${event} 的旧版 Hook（${file}）。`);
      } else if (!kept.some((userBlock) => isDeepStrictEqual(userBlock, block))) {
        kept.push(block);
        entries[event] = [block];
      }
    } else if (!prior) {
      const legacyPosition = kept.findLastIndex(candidate => legacy.some(previous => isDeepStrictEqual(candidate, previous)));
      if (legacyPosition !== -1) kept.splice(legacyPosition, 1);
    }
    if (kept.length || next.emptyEvents?.includes(event)) hooks[event] = kept;
    else if (kept.length !== (hooks[event]?.length ?? 0)) delete hooks[event];
  }
  const updated = !isDeepStrictEqual(before, hooks);
  if (updated) {
    const backup = `${file}.proposal-guard.bak`;
    if (original && installing && !fs.existsSync(backup)) changes.replace(backup, original, 0o600);
    if (Object.keys(hooks).length || !next.createdHooks) data.hooks = hooks;
    else delete data.hooks;
    if (!installing && next.createdFile && !Object.keys(data).length) changes.replace(file, undefined);
    else changes.json(file, data);
  }
  if (installing || Object.keys(entries).length) changes.json(ownershipFile, { ...next, entries });
  else if (prior) changes.replace(ownershipFile, undefined);
  return updated;
}

function codexHookDocument(): unknown {
  const hooks: Record<string, unknown[]> = {};
  for (const event of EVENTS) hooks[event] = [entry('codex', event === 'PreToolUse' ? '*' : undefined)];
  return {
    description: 'Proposal Guard：设计提案门禁（检索、技能、评审、裁决、提交校验）',
    hooks,
  };
}

function antigravityHookDocument(enabled: boolean): unknown {
  const handler = {
    type: 'command',
    command: hookCommand('antigravity'),
    timeout: HOOK_TIMEOUT_SECONDS,
  };
  return {
    'proposal-guard': {
      enabled,
      PreInvocation: [handler],
      PreToolUse: [{ matcher: ANTIGRAVITY_TOOL_MATCHER, hooks: [handler] }],
      PostToolUse: [{ matcher: ANTIGRAVITY_TOOL_MATCHER, hooks: [handler] }],
      Stop: [handler],
    },
  };
}

function antigravityPluginRoot(opts: InstallOptions, home: string): string {
  const base = opts.project
    ? path.join(projectPaths(process.cwd()).root, '.agents')
    : antigravityConfigHome(home, opts.home === undefined);
  return path.join(base, 'plugins', 'proposal-guard');
}

interface AntigravityOwnership {
  files: OwnedFiles;
}

function writeAntigravityPlugin(root: string, ownership: AntigravityOwnership, changes: Changes, hooksEnabled: boolean): string[] {
  const repoRoot = path.resolve(HERE, '..', '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
  const manifest = {
    name: 'proposal-guard',
    version: pkg.version,
    description: '设计提案门禁：检索复用、结构化设计包、冷会话评审、裁决与提交校验。',
    author: { name: 'Proposal Guard' },
    homepage: 'https://github.com/baiye24/Proposal-Guard',
    repository: 'https://github.com/baiye24/Proposal-Guard',
    license: 'MIT',
  };
  const generated: Record<string, Buffer> = {
    'plugin.json': jsonBytes(manifest),
    'hooks.json': jsonBytes(antigravityHookDocument(hooksEnabled)),
  };
  return ANTIGRAVITY_FILES.map((name) => {
    const content = generated[name] ?? fs.readFileSync(path.join(repoRoot, name));
    installFile(changes, root, name, content, ownership.files);
    return path.join(root, name);
  });
}

function antigravityPluginDisabled(home: string, allowEnvironment: boolean): boolean {
  const configFile = path.join(antigravityConfigHome(home, allowEnvironment), 'config.json');
  const config = readJsonIfExists<{ plugins?: Record<string, { enabled?: boolean }> }>(configFile);
  return config?.plugins?.['proposal-guard']?.enabled === false;
}

type OwnedFiles = Record<string, string>;
function managedPath(root: string, name: string): string {
  const file = path.join(root, name);
  let dir = path.dirname(file);
  for (;;) {
    const status = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (status && !status.isDirectory()) throw new Error(`不能通过非普通目录管理插件文件 ${dir}`);
    if (dir === root) return file;
    dir = path.dirname(dir);
  }
}

function installFile(changes: Changes, root: string, name: string, content: Buffer, owned: OwnedFiles): void {
  const file = managedPath(root, name);
  const before = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
  if (before && !owned[name] && before.equals(content)) return;
  if (before && sha256(before) !== owned[name]) throw new Error(`已存在未受管理的文件 ${file}`);
  changes.replace(file, content);
  owned[name] = sha256(content);
}

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function removeFiles(changes: Changes, root: string, names: string[], owned: OwnedFiles, removed: string[]): void {
  const directories = new Set<string>();
  for (const name of names) {
    if (!owned[name]) continue;
    const file = managedPath(root, name);
    const status = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!status) {
      delete owned[name];
      continue;
    }
    if (!status.isFile() || sha256(fs.readFileSync(file)) !== owned[name]) {
      removed.push(`保留已修改的插件文件 ${file}。恢复原文件后可重新卸载。`);
      continue;
    }
    changes.replace(file, undefined);
    delete owned[name];
    removed.push(file);
    for (let dir = path.dirname(file); dir !== root; dir = path.dirname(dir)) directories.add(dir);
  }
  for (const dir of [...directories].sort((a, b) => b.length - a.length)) {
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
  }
}

interface CodexOwnership {
  files: OwnedFiles;
  marketplace?: boolean;
  plugin?: boolean;
}

function writeCodexPlugin(root: string, ownership: CodexOwnership, changes: Changes): string[] {
  const marketplace = {
    name: 'proposal-guard',
    owner: { name: 'Proposal Guard' },
    metadata: { description: '本地 marketplace：Proposal Guard 提案门禁插件' },
    plugins: [
      {
        name: 'proposal-guard',
        source: './',
        description: '设计提案门禁：检索复用、结构化设计包、冷会话评审、裁决与提交校验。',
      },
    ],
  };
  const manifest = {
    name: 'proposal-guard',
    version: JSON.parse(fs.readFileSync(path.resolve(HERE, '..', '..', 'package.json'), 'utf8')).version,
    description: '设计提案门禁：检索复用、结构化设计包、冷会话评审、裁决与提交校验。',
    author: { name: 'Proposal Guard' },
    license: 'MIT',
    keywords: ['codex', 'proposal', 'design-gate', 'guardrail'],
    hooks: './hooks/codex-hooks.json',
    interface: {
      displayName: 'Proposal Guard（提案门禁）',
      shortDescription: '设计提案前先检索、成包、评审、裁决。',
      longDescription:
        'Proposal Guard 在本地运行：按设计不确定性保存并核对证据，形成结构化设计包，由两名独立会话评审，裁决后实施并在提交前核对设计哈希与 Git 树。',
      developerName: 'Proposal Guard',
      category: 'Productivity',
      capabilities: ['Local', 'Guardrail'],
    },
  };
  const documents = [marketplace, manifest, codexHookDocument()];
  return CODEX_FILES.map((name, index) => {
    installFile(changes, root, name, jsonBytes(documents[index]), ownership.files);
    return path.join(root, name);
  });
}

function codexCli(home: string, args: string[]): string {
  let command = 'codex';
  if (process.platform === 'win32') {
    command = 'codex.exe';
    for (const dir of (process.env.Path ?? process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
      const executable = path.join(dir, 'codex.exe');
      if (fs.existsSync(executable)) {
        command = executable;
        break;
      }
      const npmCli = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      if (fs.existsSync(npmCli)) {
        command = process.execPath;
        args = [npmCli, ...args];
        break;
      }
    }
  }
  return execFileSync(command, args, {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: 'pipe',
    env: { ...process.env, CODEX_HOME: home },
  });
}

function codexMarketplace(home: string): { name: string; root: string } | undefined {
  const { marketplaces } = JSON.parse(codexCli(home, ['plugin', 'marketplace', 'list', '--json'])) as {
    marketplaces: Array<{ name: string; root: string }>;
  };
  return marketplaces.find(({ name }) => name === 'proposal-guard');
}

function codexPluginInstalled(home: string, requireEnabled = false): boolean {
  const { installed } = JSON.parse(codexCli(home, ['plugin', 'list', '--json', '--marketplace', 'proposal-guard'])) as {
    installed: Array<{ pluginId: string; enabled?: boolean }>;
  };
  return installed.some(({ pluginId, enabled }) =>
    pluginId === 'proposal-guard@proposal-guard' && (!requireEnabled || enabled !== false));
}

function codexCacheMatches(root: string, home: string): boolean {
  const manifest = readJsonIfExists<{ version: string }>(path.join(root, '.codex-plugin', 'plugin.json'));
  if (!manifest) return false;
  const installed = path.join(codexPluginCache(home), manifest.version);
  return CODEX_FILES.filter(name => name !== '.claude-plugin/marketplace.json').every(name => {
    const file = path.join(installed, name);
    return fs.existsSync(file) && fs.readFileSync(file).equals(fs.readFileSync(path.join(root, name)));
  });
}

function registerCodex(root: string, home: string, ownership: CodexOwnership, notes: string[]): boolean {
  const file = path.join(root, 'ownership.json');
  try {
    const existing = codexMarketplace(home);
    if (existing && !samePath(existing.root, root)) throw new Error('存在其他同名 codex marketplace');
    if (!existing) {
      codexCli(home, ['plugin', 'marketplace', 'add', root]);
      ownership.marketplace = true;
      writeJson(file, ownership);
    }
    const installed = codexPluginInstalled(home);
    if (installed && !codexPluginInstalled(home, true)) throw new Error('Codex 中的插件当前由用户停用');
    if (!installed || !codexCacheMatches(root, home)) {
      codexCli(home, ['plugin', 'add', 'proposal-guard@proposal-guard']);
      if (!installed) {
        ownership.plugin = true;
        writeJson(file, ownership);
      }
    }
    if (!codexPluginInstalled(home, true) || !codexCacheMatches(root, home)) {
      throw new Error('无法确认 Codex 已载入当前插件文件');
    }
    notes.push('Codex 已注册且缓存为当前版本，请在 /hooks 中确认信任。');
    return true;
  } catch (error) {
    notes.push(`Codex 插件文件已写入，注册未完成（marketplace 由本次安装管理：${ownership.marketplace === true}）：${String(error)}`);
    return false;
  }
}

interface DshProfile {
  dependencies?: Record<string, string>;
  dsh?: { profile?: { bundles?: string[] } };
}

interface DshWiring {
  dependency: boolean;
  bundles: boolean;
  link: boolean;
  createdDependencies: boolean;
  createdDsh: boolean;
  createdProfile: boolean;
  createdBundles: boolean;
}

interface DshOwnership {
  files: OwnedFiles;
  profiles: Record<string, DshWiring>;
}

function dshProfile(home: string, name: string): { pkgFile: string; link: string } {
  if (name === '.' || name === '..' || !name || /[\\/]/.test(name)) throw new Error('DSH profile 名称无效');
  const dir = path.join(home, '.dsh', 'profiles', name);
  return { pkgFile: path.join(dir, 'package.json'), link: path.join(dir, 'node_modules', PLUGIN_PACKAGE) };
}

function pointsAt(link: string, target: string): boolean {
  return !!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()
    && samePath(path.resolve(path.dirname(link), fs.readlinkSync(link)), target);
}

function sameLinkDependency(dependency: string | undefined, pkgFile: string, target: string): boolean {
  return !!dependency?.startsWith('link:')
    && samePath(path.resolve(path.dirname(pkgFile), dependency.slice('link:'.length)), target);
}

function wireDshProfile(home: string, target: string, name: string, ownership: DshOwnership, changes: Changes, notes: string[]): string[] | undefined {
  const { pkgFile, link } = dshProfile(home, name);
  const pkg = readJsonIfExists<DshProfile>(pkgFile);
  if (!pkg) {
    notes.push('未找到 DSH profile ' + name + '，已准备插件文件，跳过自动接线。');
    return undefined;
  }
  const dependency = pkg.dependencies?.[PLUGIN_PACKAGE];
  const linkExists = fs.lstatSync(link, { throwIfNoEntry: false });
  if ((dependency !== undefined && !sameLinkDependency(dependency, pkgFile, target)) || (linkExists && !pointsAt(link, target))) {
    notes.push('DSH profile ' + name + ' 已有同名依赖或模块，保留现有插件接线。');
    return undefined;
  }
  const bundles = pkg.dsh?.profile?.bundles;
  const original = Object.hasOwn(ownership.profiles, name) ? ownership.profiles[name] : undefined;
  const wiring = original ?? {
    dependency: false, bundles: false, link: false,
    createdDependencies: pkg.dependencies === undefined,
    createdDsh: pkg.dsh === undefined,
    createdProfile: pkg.dsh?.profile === undefined,
    createdBundles: bundles === undefined,
  };
  const files: string[] = [];
  if (!linkExists) {
    changes.link(link, target);
    wiring.link = true;
    files.push(link);
  }
  if (dependency === undefined) {
    (pkg.dependencies ??= {})[PLUGIN_PACKAGE] = 'link:' + target;
    wiring.dependency = true;
  }
  if (!bundles?.includes(PLUGIN_PACKAGE)) {
    ((pkg.dsh ??= {}).profile ??= {}).bundles = [...(bundles ?? []), PLUGIN_PACKAGE];
    wiring.bundles = true;
  }
  if (dependency === undefined || !bundles?.includes(PLUGIN_PACKAGE)) {
    const backup = pkgFile + '.proposal-guard.bak';
    if (!fs.existsSync(backup)) changes.replace(backup, fs.readFileSync(pkgFile), 0o600);
    changes.json(pkgFile, pkg);
    files.push(pkgFile);
  }
  Object.defineProperty(ownership.profiles, name, { value: wiring, enumerable: true, configurable: true });
  notes.push('DSH profile ' + name + ' 已接线；重启 DSH 后由 bundles 装配插件。');
  return files;
}

function uninstallDsh(home: string, dir: string, name: string, changes: Changes, removed: string[]): void {
  const file = managedPath(dir, 'ownership.json');
  const ownership = readJsonIfExists<DshOwnership>(file);
  if (!ownership) return;
  const target = path.join(dir, 'plugin');
  const { pkgFile, link } = dshProfile(home, name);
  const wiring = Object.hasOwn(ownership.profiles, name) ? ownership.profiles[name] : undefined;
  if (wiring) {
    const pkg = readJsonIfExists<DshProfile>(pkgFile);
    if (pkg) {
      const before = JSON.stringify(pkg);
      const dependency = pkg.dependencies?.[PLUGIN_PACKAGE];
      const linkedToTarget = sameLinkDependency(dependency, pkgFile, target);
      if (wiring.dependency && linkedToTarget) {
        delete pkg.dependencies![PLUGIN_PACKAGE];
        if (wiring.createdDependencies && !Object.keys(pkg.dependencies!).length) delete pkg.dependencies;
      }
      // A newly selected dependency can be using the same bundle name.
      const profile = pkg.dsh?.profile;
      if (profile?.bundles && wiring.bundles && (dependency === undefined || linkedToTarget)) {
        const index = profile.bundles.lastIndexOf(PLUGIN_PACKAGE);
        if (index !== -1) profile.bundles.splice(index, 1);
        if (wiring.createdBundles && !profile.bundles.length) delete profile.bundles;
        if (wiring.createdProfile && !Object.keys(profile).length) delete pkg.dsh!.profile;
        if (wiring.createdDsh && !Object.keys(pkg.dsh!).length) delete pkg.dsh;
      }
      if (JSON.stringify(pkg) !== before) {
        changes.json(pkgFile, pkg);
        removed.push(pkgFile);
      }
    }
    if (wiring.link && pointsAt(link, target)) {
      changes.unlink(link, target);
      removed.push(link);
    }
    delete ownership.profiles[name];
  }
  for (const profileName of Object.keys(ownership.profiles)) {
    const { pkgFile, link } = dshProfile(home, profileName);
    const profileDir = path.join(home, '.dsh', 'profiles', profileName);
    let pkg: DshProfile | null = null;
    try {
      pkg = readJsonIfExists<DshProfile>(pkgFile);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const dependency = pkg?.dependencies?.[PLUGIN_PACKAGE];
    const referenced = pointsAt(link, target) ||
      sameLinkDependency(dependency, pkgFile, target) ||
      pkg?.dsh?.profile?.bundles?.includes(PLUGIN_PACKAGE) === true;
    if (!fs.existsSync(profileDir) || !referenced) delete ownership.profiles[profileName];
  }
  const profiles = path.join(home, '.dsh', 'profiles');
  const profileNames = fs.existsSync(profiles) ? fs.readdirSync(profiles, { withFileTypes: true })
    .filter(item => item.isDirectory() || item.isSymbolicLink()).map(item => item.name) : [];
  const linkedProfiles = profileNames.filter(profile => {
    const { pkgFile, link } = dshProfile(home, profile);
    if (pointsAt(link, target)) return true;
    let pkg: DshProfile | null;
    try {
      pkg = readJsonIfExists<DshProfile>(pkgFile);
    } catch (error) {
      // A malformed manifest cannot load a dependency. Its existing junction was checked above.
      if (error instanceof SyntaxError) return false;
      throw error;
    }
    const dependency = pkg?.dependencies?.[PLUGIN_PACKAGE];
    return sameLinkDependency(dependency, pkgFile, target);
  });
  if (Object.keys(ownership.profiles).length || linkedProfiles.length) {
    changes.json(file, ownership);
    if (linkedProfiles.length) removed.push(`保留仍被 DSH profile 使用的插件文件：${linkedProfiles.join('、')}`);
  } else {
    removeFiles(changes, dir, DSH_FILES, ownership.files, removed);
    if (Object.keys(ownership.files).length) changes.json(file, ownership);
    else changes.replace(file, undefined);
  }
}

function hostLocks<T>(opts: InstallOptions, operation: (home: string) => T): T {
  if (opts.hooks === false && opts.host !== 'antigravity') {
    throw new Error('--no-hooks 仅适用于 --host antigravity。独立 Skill 请用 install-skill 安装或 uninstall-skill 卸载。');
  }
  const home = path.resolve(opts.home ?? os.homedir());
  const request = opts.host === 'all' ? ['claude', 'codex', 'dsh', 'antigravity'] as const : [opts.host];
  const locks = request.filter(host => host !== 'dsh' || !opts.project).map(host => {
    if (host === 'dsh') return path.join(home, '.dsh', 'proposal-guard.lock');
    if (host === 'codex' && !opts.project) return path.join(codexConfigHome(home, opts.home === undefined), 'proposal-guard.lock');
    if (host === 'antigravity') {
      const base = opts.project
        ? path.join(projectPaths(process.cwd()).root, '.agents')
        : antigravityConfigHome(home, opts.home === undefined);
      return path.join(base, 'proposal-guard.lock');
    }
    return path.join(path.dirname(hookConfigFile(opts, home, host)), 'proposal-guard.lock');
  }).sort();
  return locks.reduceRight<() => T>((next, lock) => () => withLock(lock, next), () => operation(home))();
}

export function install(opts: InstallOptions): InstallResult {
  return hostLocks(opts, home => installLocked(opts, home));
}

function installLocked(opts: InstallOptions, home: string): InstallResult {
  const requested: Host[] = opts.host === 'all' ? ['claude', 'codex', 'dsh', 'antigravity'] : [opts.host];
  const files: string[] = [];
  const notes: string[] = [];
  const fingerprints: InstallResult['fingerprints'] = {};
  const status: InstallResult['status'] = {};
  const changes = new Changes();
  let codex: { root: string; home: string; ownership: CodexOwnership } | undefined;
  let step = '读取 Hook 文件';
  let install_hash: string;
  try {
    install_hash = installHash();
    for (const host of requested) {
      if (host === 'claude' || (host === 'codex' && opts.project)) {
        const file = hookConfigFile(opts, home, host);
        step = '合并 ' + file;
        updateHooks(file, host, true, changes, notes);
        files.push(file);
        status[host] = host === 'codex' ? 'trust-required' : 'configured';
        if (host === 'codex') notes.push('已写入 Codex 项目 Hook；信任项目并在 /hooks 中确认新增 Hook。');
      } else if (host === 'codex') {
        const codexDir = codexConfigHome(home, opts.home === undefined);
        const root = path.join(codexDir, 'proposal-guard');
        step = '写入 Codex 插件 ' + root;
        const file = managedPath(root, 'ownership.json');
        const ownership = readJsonIfExists<CodexOwnership>(file) ?? { files: {} };
        files.push(...writeCodexPlugin(root, ownership, changes));
        changes.json(file, ownership);
        codex = { root, home: codexDir, ownership };
        status.codex = 'files-only';
      } else if (host === 'antigravity') {
        const root = antigravityPluginRoot(opts, home);
        const hooksEnabled = opts.hooks ?? Boolean(opts.project);
        step = '写入 Antigravity 插件 ' + root;
        const file = managedPath(root, 'ownership.json');
        const ownership = readJsonIfExists<AntigravityOwnership>(file) ?? { files: {} };
        files.push(...writeAntigravityPlugin(root, ownership, changes, hooksEnabled));
        changes.json(file, ownership);
        status.antigravity = 'configured';
        if (opts.project) {
          notes.push(hooksEnabled
            ? `Antigravity 项目插件已写入 ${root}（hooks 已启用）；仅在该工作区开启新会话后加载门禁钩子与 proposal-guard 技能。`
            : `Antigravity 项目插件已写入 ${root}（按需技能模式，hooks 已关闭）；仅在显式调用 proposal-guard 技能时通过 CLI 执行流程。`);
        } else {
          notes.push(hooksEnabled
            ? `Antigravity 全局插件已写入 ${root}（hooks 已启用）；开启新会话后自动加载门禁钩子与 proposal-guard 技能。`
            : `Antigravity 全局插件已写入 ${root}（按需技能模式，hooks 默认关闭）；普通会话零钩子调用且不受干涉。如需在当前项目启用强门禁拦截，请运行 install --host antigravity --project；如需全局启用 hooks，请追加 --hooks。`);
        }
        if (antigravityPluginDisabled(home, opts.home === undefined)) {
          notes.push('检测到 Antigravity 的 config.json 已停用 proposal-guard 插件，请在插件设置或 CLI 中启用。');
        }
      } else {
        if (opts.project) {
          status.dsh = 'out-of-scope';
          notes.push('项目级安装仅适用于 Claude、Codex 和 Antigravity。DSH 通过用户 profile 安装。');
          continue;
        }
        const root = path.join(home, '.dsh', 'proposal-guard');
        step = '写入 DSH 插件 ' + root;
        const file = managedPath(root, 'ownership.json');
        const ownership = readJsonIfExists<DshOwnership>(file) ?? { files: {}, profiles: {} };
        const source = path.resolve(HERE, '..', '..', 'hosts', 'dsh');
        const documents = [
          jsonBytes({ host: 'dsh', hook: HOOK, events: ['agent/created', 'agent/pre-step', 'tools/pre-execute', 'tools/post-execute', 'agent/turn-stopping'] }),
          jsonBytes({ hookPath: HOOK }),
        ];
        for (const [index, name] of DSH_FILES.entries()) {
          const content = documents[index] ?? fs.readFileSync(path.join(source, name.slice('plugin/'.length)));
          installFile(changes, root, name, content, ownership.files);
          files.push(path.join(root, name));
        }
        const profile = opts.profile ?? process.env.DSH_PROFILE ?? 'desktop';
        step = '接入 DSH profile ' + path.join(home, '.dsh', 'profiles', profile);
        const wired = wireDshProfile(home, path.join(root, 'plugin'), profile, ownership, changes, notes);
        files.push(...(wired ?? []));
        status.dsh = wired ? 'configured' : 'files-only';
        changes.json(file, ownership);
      }
    }
  } catch (error) {
    const failures = changes.rollback();
    const result = failures.length ? '回滚失败：' + failures.join('；') : '已撤销本次本地修改';
    throw new Error('安装失败（' + step + '，' + result + '）：' + String(error), { cause: error });
  }
  if (codex) {
    if (opts.register === false) notes.push('已跳过 codex 注册（--no-register）。');
    else status.codex = registerCodex(codex.root, codex.home, codex.ownership, notes) ? 'trust-required' : 'registration-failed';
  }
  const hosts = requested.filter(host => status[host] === 'configured' || status[host] === 'trust-required');
  for (const host of requested) {
    if (status[host] !== 'out-of-scope') fingerprints[host] = installationDigest(host, process.cwd(), { home: opts.home });
  }
  return { hosts, files, install_hash, fingerprints, status, notes };
}

export function uninstall(opts: InstallOptions): string[] {
  return hostLocks(opts, home => uninstallLocked(opts, home));
}

function uninstallLocked(opts: InstallOptions, home: string): string[] {
  const removed: string[] = [];
  const changes = new Changes();
  if (opts.host === 'all' || opts.host === 'claude') {
    const file = hookConfigFile(opts, home, 'claude');
    if (updateHooks(file, 'claude', false, changes, removed)) removed.push(file);
  }
  if ((opts.host === 'all' || opts.host === 'codex') && opts.project) {
    const file = hookConfigFile(opts, home, 'codex');
    if (updateHooks(file, 'codex', false, changes, removed)) removed.push(file);
  }
  if ((opts.host === 'all' || opts.host === 'codex') && !opts.project) {
    const codexDir = codexConfigHome(home, opts.home === undefined);
    const root = path.join(codexDir, 'proposal-guard');
    const file = managedPath(root, 'ownership.json');
    const ownership = readJsonIfExists<CodexOwnership>(file);
    if (ownership) {
      try {
        const configured = fs.existsSync(path.join(codexDir, 'config.toml'));
        const marketplace = configured || ownership.marketplace || ownership.plugin ? codexMarketplace(codexDir) : undefined;
        const sameRoot = marketplace && samePath(marketplace.root, root);
        const installed = sameRoot && codexPluginInstalled(codexDir);
        if (installed && ownership.plugin) {
          codexCli(codexDir, ['plugin', 'remove', 'proposal-guard@proposal-guard']);
          ownership.plugin = false;
          writeJson(file, ownership);
          removed.push('codex plugin proposal-guard@proposal-guard');
        }
        let retained = sameRoot;
        if (sameRoot && ownership.marketplace && !codexPluginInstalled(codexDir)) {
          codexCli(codexDir, ['plugin', 'marketplace', 'remove', 'proposal-guard']);
          ownership.marketplace = false;
          writeJson(file, ownership);
          removed.push('codex marketplace proposal-guard');
          retained = false;
        }
        if (retained) removed.push(`保留仍由 Codex marketplace 使用的插件目录 ${root}`);
        else {
          removeFiles(changes, root, CODEX_FILES, ownership.files, removed);
          if (Object.keys(ownership.files).length) changes.json(file, ownership);
          else changes.replace(file, undefined);
        }
      } catch (error) {
        removed.push('Codex 卸载未完成：' + String(error));
      }
    }
  }
  if ((opts.host === 'all' || opts.host === 'dsh') && !opts.project) {
    const dir = path.join(home, '.dsh', 'proposal-guard');
    const dshChanges = new Changes();
    const dshRemoved: string[] = [];
    try {
      uninstallDsh(home, dir, opts.profile ?? process.env.DSH_PROFILE ?? 'desktop', dshChanges, dshRemoved);
      removed.push(...dshRemoved);
    } catch (error) {
      const failures = dshChanges.rollback();
      removed.push(`DSH 卸载未完成（${dir}）：${String(error)}`, ...failures);
    }
  }
  if (opts.host === 'all' || opts.host === 'antigravity') {
    const root = antigravityPluginRoot(opts, home);
    const file = managedPath(root, 'ownership.json');
    const ownership = readJsonIfExists<AntigravityOwnership>(file);
    if (ownership) {
      removeFiles(changes, root, ANTIGRAVITY_FILES, ownership.files, removed);
      if (Object.keys(ownership.files).length) changes.json(file, ownership);
      else {
        changes.replace(file, undefined);
        if (fs.existsSync(root) && !fs.readdirSync(root).length) fs.rmdirSync(root);
      }
    }
  }
  return removed;
}
