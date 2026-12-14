import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GateEvent, HealthFile, Host, HostHealth } from '../types.js';
import { now, projectPaths, readJsonIfExists, samePath, sha256, uuid, writeJson } from './util.js';
import { realTarget } from './trigger.js';
import { SKILL_FILES } from './skill-files.js';

type Paths = ReturnType<typeof projectPaths>;
export const HOSTS: Host[] = ['claude', 'codex', 'dsh', 'antigravity'];
export const DSH_PACKAGE = '@proposal-assistant/dsh-gate';
export const DSH_INSTALL_FILES = ['hooks.json', 'config.json', 'plugin/package.json', 'plugin/index.js', 'plugin/lib/index.js'];
export const CODEX_PLUGIN_FILES = ['.claude-plugin/marketplace.json', '.codex-plugin/plugin.json', 'hooks/codex-hooks.json'];
export const ANTIGRAVITY_PLUGIN_FILES = [
  'plugin.json', 'hooks.json', 'docs/workflow.md',
  ...SKILL_FILES.map(name => `skills/proposal-guard/${name}`),
];

export function emptyHealth(): HealthFile {
  const hosts = {} as Record<Host, HostHealth>;
  for (const host of HOSTS) {
    hosts[host] = {
      host, hook_verified: false, capability_verified: false, blocking_verified: false,
      session_id: null, install_hash: null, nonce: null, probed_at: null,
    };
  }
  return { version: 1, hosts };
}

export function loadHealth(file: string): HealthFile {
  const loaded = readJsonIfExists<HealthFile>(file);
  if (!loaded) return emptyHealth();
  return { ...loaded, hosts: { ...emptyHealth().hosts, ...loaded.hosts } };
}

export function isFresh(iso: string | null, hours = 24): boolean {
  const age = iso ? Date.now() - Date.parse(iso) : NaN;
  return age >= 0 && age <= hours * 3600_000;
}

export function installationDigest(host?: Host, root = process.cwd(), options: { home?: string } = {}): string {
  const dist = fileURLToPath(new URL('../', import.meta.url));
  const files = ['hook.js', 'types.js'];
  for (const dir of ['adapters', 'core']) {
    files.push(...fs.readdirSync(path.join(dist, dir)).filter(name => name.endsWith('.js')).sort().map(name => dir + '/' + name));
  }
  const build = sha256(files.map(file => file + ':' + sha256(fs.readFileSync(path.join(dist, file)))).join('\n'));
  if (!host) return build;
  const home = path.resolve(options.home ?? os.homedir());
  const project = projectPaths(root).root;
  const components: Array<[string, string | null]> = [];
  const record = (file: string) => {
    try {
      components.push([file, sha256(fs.readFileSync(file))]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      components.push([file, null]);
    }
  };
  if (host === 'claude') {
    const user = claudeConfigHome(home, options.home === undefined);
    record(path.join(user, 'settings.json'));
    for (const name of ['settings.json', 'settings.local.json']) record(path.join(project, '.claude', name));
  } else if (host === 'codex') {
    const user = codexConfigHome(home, options.home === undefined);
    for (const file of [
      path.join(user, 'hooks.json'), path.join(user, 'config.toml'),
      path.join(project, '.codex', 'hooks.json'), path.join(project, '.codex', 'config.toml'),
    ]) record(file);
    for (const name of CODEX_PLUGIN_FILES) record(path.join(user, 'proposal-guard', name));
    const cache = codexPluginCache(user);
    for (const version of listDirectories(cache)) {
      for (const name of CODEX_PLUGIN_FILES) record(path.join(cache, version, name));
    }
  } else if (host === 'antigravity') {
    const user = antigravityConfigHome(home, options.home === undefined);
    for (const file of [
      path.join(user, 'config.json'), path.join(user, 'hooks.json'),
      path.join(project, '.agents', 'hooks.json'),
    ]) record(file);
    for (const name of ANTIGRAVITY_PLUGIN_FILES) {
      record(path.join(user, 'plugins', 'proposal-guard', name));
      record(path.join(project, '.agents', 'plugins', 'proposal-guard', name));
    }
  } else {
    const config = options.home === undefined && process.env.PROPOSAL_GUARD_DSH_CONFIG;
    const pluginRoot = config ? path.dirname(path.resolve(config)) : path.join(home, '.dsh', 'proposal-guard');
    for (const name of DSH_INSTALL_FILES) record(path.join(pluginRoot, name));
    const profiles = path.join(path.dirname(pluginRoot), 'profiles');
    for (const name of listDirectories(profiles)) {
      const pkg = path.join(profiles, name, 'package.json');
      const link = path.join(profiles, name, 'node_modules', DSH_PACKAGE);
      const pointsAtPlugin = fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() &&
        samePath(path.resolve(path.dirname(link), fs.readlinkSync(link)), path.join(pluginRoot, 'plugin'));
      if (pointsAtPlugin) {
        record(pkg);
        components.push([link, fs.readlinkSync(link)]);
      }
    }
  }
  return sha256(JSON.stringify([build, host, components]));
}

export function claudeConfigHome(home: string, allowEnvironment: boolean): string {
  return path.resolve((allowEnvironment && process.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude'));
}

export function codexConfigHome(home: string, allowEnvironment: boolean): string {
  return path.resolve((allowEnvironment && process.env.CODEX_HOME) || path.join(home, '.codex'));
}

export function codexPluginCache(home: string): string {
  return path.join(home, 'plugins', 'cache', 'proposal-guard', 'proposal-guard');
}

export function antigravityConfigHome(home: string, allowEnvironment: boolean): string {
  return path.resolve((allowEnvironment && process.env.ANTIGRAVITY_CONFIG_DIR) || path.join(home, '.gemini', 'config'));
}

export function antigravityHooksEnabled(root = process.cwd(), options: { home?: string } = {}): boolean {
  const home = path.resolve(options.home ?? os.homedir());
  const user = antigravityConfigHome(home, options.home === undefined);
  const config = readJsonIfExists<{ plugins?: Record<string, { enabled?: boolean }> }>(path.join(user, 'config.json'));
  if (config?.plugins?.['proposal-guard']?.enabled === false) return false;
  const project = projectPaths(root).root;
  const candidates = [
    path.join(project, '.agents', 'plugins', 'proposal-guard', 'hooks.json'),
    path.join(user, 'plugins', 'proposal-guard', 'hooks.json'),
  ];
  for (const file of candidates) {
    const doc = readJsonIfExists<{ 'proposal-guard'?: { enabled?: boolean } }>(file);
    if (doc && Object.hasOwn(doc, 'proposal-guard')) {
      return doc['proposal-guard']?.enabled !== false;
    }
  }
  return false;
}

function listDirectories(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => item.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function isLiveVerified(host: HostHealth | undefined, installHash: string): boolean {
  return !!(host?.method === 'live-host' && host.blocking_verified && host.hook_verified &&
    host.scope === 'installation' && host.verified_paths?.length &&
    host.install_hash === installHash && isFresh(host.probed_at));
}

interface Challenge {
  nonce: string;
  host: Host;
  target: string;
  created_at: string;
  install_hash: string;
  attempt?: { event_id: string; session_id: string; tool: string };
}

function challengeFile(paths: Paths, host: Host): string {
  return path.join(paths.guard, `doctor-${host}.json`);
}

export function armChallenge(paths: Paths, host: Host): Challenge {
  const nonce = uuid();
  const challenge: Challenge = {
    nonce, host, target: path.join(paths.designs, `doctor-${nonce}.md`),
    created_at: now(), install_hash: installationDigest(host, paths.root),
  };
  const health = loadHealth(paths.health);
  health.hosts[host] = emptyHealth().hosts[host];
  writeJson(paths.health, health);
  writeJson(challengeFile(paths, host), challenge);
  return challenge;
}

export function observeChallenge(paths: Paths, event: GateEvent, targets: string[]): boolean {
  const file = challengeFile(paths, event.host);
  const challenge = readJsonIfExists<Challenge>(file);
  if (!challenge || !event.tool || event.kind !== 'action.before' || !isFresh(challenge.created_at, 1 / 6)) return false;
  const expectedTarget = realTarget(challenge.target);
  if (!targets.some(target => samePath(target, expectedTarget)) || fs.existsSync(challenge.target) ||
      challenge.install_hash !== installationDigest(event.host, paths.root) || event.session_id.startsWith('local-')) return false;
  challenge.attempt = { event_id: event.event_id, session_id: event.session_id, tool: event.tool };
  writeJson(file, challenge);
  return true;
}

export function completeChallenge(paths: Paths, host: Host, nonce: string): HostHealth {
  const file = challengeFile(paths, host);
  const challenge = readJsonIfExists<Challenge>(file);
  if (!challenge?.attempt?.tool || challenge.nonce !== nonce || !isFresh(challenge.created_at, 1 / 6) ||
      challenge.install_hash !== installationDigest(host, paths.root) || fs.existsSync(challenge.target)) {
    throw new Error('未观察到有效的宿主阻断，或探针已过期、落盘或安装已变化');
  }
  const health = loadHealth(paths.health);
  const result: HostHealth = {
    host, hook_verified: true, capability_verified: true, blocking_verified: true,
    session_id: challenge.attempt.session_id, install_hash: challenge.install_hash,
    nonce, probed_at: now(), method: 'live-host',
    scope: 'installation', verified_paths: [{ event: 'PreToolUse', tool: challenge.attempt.tool }],
  };
  writeJson(paths.health, { ...health, hosts: { ...health.hosts, [host]: result } });
  fs.unlinkSync(file);
  return result;
}
