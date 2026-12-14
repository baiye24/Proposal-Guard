import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ANTIGRAVITY_TOOL_MATCHER, hookCommand, hookPath, install, installHash, uninstall } from '../install/install.js';
import { antigravityHooksEnabled, installationDigest } from '../core/health.js';
import { SKILL_FILES } from '../core/skill-files.js';
import { sha256 } from '../core/util.js';

const scratch = path.resolve('.scratch', `test-home-${process.pid}`);

test('Claude 安装保留用户原有 Hook 并登记成功和失败结果', () => {
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(path.join(scratch, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(scratch, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'echo proposal-guard --host claude' }] }] } }, null, 2),
  );
  install({ host: 'claude', home: scratch });
  const claude = JSON.parse(fs.readFileSync(path.join(scratch, '.claude', 'settings.json'), 'utf8')) as {
    hooks: Record<string, unknown[]>;
  };
  assert.equal(claude.hooks['PreToolUse']!.length, 2);
  assert.ok(JSON.stringify(claude.hooks['PreToolUse']![0]).includes('echo proposal-guard'));
  assert.deepEqual(Object.keys(claude.hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  const backup = path.join(scratch, '.claude', 'settings.json.proposal-guard.bak');
  const original = fs.readFileSync(backup, 'utf8');
  install({ host: 'claude', home: scratch });
  assert.equal(fs.readFileSync(backup, 'utf8'), original);
  uninstall({ host: 'claude', home: scratch });
  const after = JSON.parse(fs.readFileSync(path.join(scratch, '.claude', 'settings.json'), 'utf8')) as {
    hooks: Record<string, unknown[]>;
  };
  assert.equal(after.hooks['PreToolUse']!.length, 1);
  assert.ok(JSON.stringify(after.hooks['PreToolUse']![0]).includes('echo proposal-guard'));
});

test('非 Antigravity 的安装与卸载在创建目录和写入配置前拒绝 --no-hooks', () => {
  const home = path.join(scratch, 'no-hooks-home');
  const project = path.join(scratch, 'no-hooks-project');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  const cwd = process.cwd();
  try {
    process.chdir(project);
    for (const host of ['codex', 'claude', 'dsh', 'all'] as const) {
      for (const projectScope of [true, false]) {
        const options = { host, home, project: projectScope, hooks: false, register: false };
        assert.throws(() => install(options), /--no-hooks.*install-skill/);
        assert.throws(() => uninstall(options), /--no-hooks.*uninstall-skill/);
      }
    }
    const cli = path.join(path.dirname(hookPath()), 'cli.js');
    const run = spawnSync(process.execPath, [cli, 'install', '--project', '--no-hooks'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /--no-hooks.*install-skill/);
    assert.deepEqual(fs.readdirSync(project), ['.git']);
    assert.equal(fs.existsSync(home), false);
  } finally {
    process.chdir(cwd);
  }
});

test('Codex 项目安装从子目录定位项目根并只写入项目 hooks.json', () => {
  const home = path.join(scratch, 'project-home');
  const project = path.join(scratch, 'project');
  const nested = path.join(project, 'nested');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', project]).status, 0);
  const cwd = process.cwd();
  try {
    process.chdir(nested);
    const result = install({ host: 'codex', home, project: true, register: false });
    const file = path.join(project, '.codex', 'hooks.json');
    assert.ok(result.files.includes(file));
    assert.equal(result.status.codex, 'trust-required');
    assert.ok(fs.existsSync(file));
    assert.equal(fs.existsSync(path.join(home, '.codex', 'proposal-guard')), false);
    uninstall({ host: 'codex', home, project: true });
    assert.equal(fs.existsSync(file), false);
  } finally {
    process.chdir(cwd);
  }
});

test('Codex 安装写出插件包、marketplace 与 PreToolUse matcher', () => {
  const home = path.join(scratch, 'codex');
  const result = install({ host: 'codex', home, register: false });
  const root = path.join(home, '.codex', 'proposal-guard');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.codex-plugin', 'plugin.json'), 'utf8')) as {
    hooks: string;
  };
  assert.equal(manifest.hooks, './hooks/codex-hooks.json');
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'codex-hooks.json'), 'utf8')) as {
    hooks: Record<string, Array<{ matcher?: string }>>;
  };
  assert.equal(hooks.hooks.PreToolUse?.[0]?.matcher, '*');
  const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8')) as {
    plugins: Array<{ name: string; source: string }>;
  };
  assert.equal(marketplace.plugins[0]?.name, 'proposal-guard');
  assert.equal(marketplace.plugins[0]?.source, './');
  assert.equal(result.install_hash, installHash());
  assert.deepEqual(result.hosts, []);
  assert.equal(result.status.codex, 'files-only');
});

test('DSH 安装接入 profile 的依赖、bundles 与 junction', () => {
  const home = path.join(scratch, 'dsh');
  const profileDir = path.join(home, '.dsh', 'profiles', 'desktop');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(
    path.join(profileDir, 'package.json'),
    JSON.stringify({ name: 'profile', dependencies: {}, dsh: { profile: { bundles: ['@dsh-external/dsh-super-injector'] } } }),
  );
  const target = path.join(home, '.dsh', 'proposal-guard', 'plugin');
  const result = install({ host: 'dsh', home });
  const pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    dsh: { profile: { bundles: string[] } };
  };
  assert.equal(pkg.dependencies['@proposal-assistant/dsh-gate'], `link:${target}`);
  assert.ok(pkg.dsh.profile.bundles.includes('@proposal-assistant/dsh-gate'));
  assert.ok(fs.existsSync(path.join(profileDir, 'node_modules', '@proposal-assistant', 'dsh-gate', 'index.js')));
  assert.equal(result.install_hash, installHash());
  const removed = uninstall({ host: 'dsh', home });
  assert.ok(removed.some((item) => item.endsWith('package.json')));
  assert.equal(fs.existsSync(target), false);
});

test('安装器与 Doctor 共享构建哈希和分宿主指纹', () => {
  const home = path.join(scratch, 'fingerprint');
  const result = install({ host: 'claude', home });
  const claude = installationDigest('claude', process.cwd(), { home });
  const codex = installationDigest('codex', process.cwd(), { home });
  assert.equal(installHash(), installationDigest());
  assert.equal(result.fingerprints.claude, claude);
  fs.appendFileSync(path.join(home, '.claude', 'settings.json'), '\n');
  assert.notEqual(installationDigest('claude', process.cwd(), { home }), claude);
  assert.equal(installationDigest('codex', process.cwd(), { home }), codex);
});

test('项目级 all 跳过 DSH 用户 profile，卸载时也保留用户安装', () => {
  const project = path.join(scratch, 'project-all');
  const home = path.join(scratch, 'all-home');
  const profile = path.join(home, '.dsh', 'profiles', 'desktop', 'package.json');
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  fs.writeFileSync(profile, '{}');
  fs.mkdirSync(project, { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', project]).status, 0);
  install({ host: 'dsh', home });
  const before = fs.readFileSync(profile, 'utf8');
  const cwd = process.cwd();
  try {
    process.chdir(project);
    assert.deepEqual(install({ host: 'all', home, project: true }).hosts, ['claude', 'codex', 'antigravity']);
    uninstall({ host: 'all', home, project: true });
    assert.equal(fs.readFileSync(profile, 'utf8'), before);
  } finally {
    process.chdir(cwd);
  }
});

test('Claude 迁移旧 Hook，修改后的 Hook 与所有权在卸载后保留', () => {
  const home = path.join(scratch, 'claude-migrate');
  const file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const quote = process.platform === 'win32' ? '"' : '';
  const command = `${quote}${process.execPath}${quote} ${quote}${hookPath()}${quote} --host claude`;
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command, timeout: 600 }] }] } }));
  const installed = install({ host: 'claude', home });
  assert.ok(installed.notes.some(note => note.includes('已迁移 Stop')));
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(config.hooks.Stop.length, 1);
  config.hooks.Stop[0].hooks[0].timeout = 55;
  fs.writeFileSync(file, JSON.stringify(config));
  assert.ok(uninstall({ host: 'claude', home }).some(note => note.includes('保留已修改的 Stop')));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0].timeout, 55);
  assert.ok(fs.existsSync(`${file}.proposal-guard.json`));
});

test('DSH 重装及卸载保留已有同名依赖、模块目录和插件数据', () => {
  const home = path.join(scratch, 'dsh-owned');
  const plugin = '@proposal-assistant/dsh-gate';
  const profile = path.join(home, '.dsh', 'profiles', 'desktop');
  const link = path.join(profile, 'node_modules', plugin);
  const packageFile = path.join(profile, 'package.json');
  const original = { dependencies: { [plugin]: '1.2.3' }, dsh: { profile: { bundles: [plugin] } } };
  fs.mkdirSync(link, { recursive: true });
  fs.writeFileSync(path.join(link, 'keep.txt'), 'module');
  fs.writeFileSync(packageFile, JSON.stringify(original));
  const data = path.join(home, '.dsh', 'proposal-guard', 'plugin', 'keep.txt');
  fs.mkdirSync(path.dirname(data), { recursive: true });
  fs.writeFileSync(data, 'plugin data');

  install({ host: 'dsh', home });
  install({ host: 'dsh', home });
  uninstall({ host: 'dsh', home });

  assert.deepEqual(JSON.parse(fs.readFileSync(packageFile, 'utf8')), original);
  assert.equal(fs.readFileSync(path.join(link, 'keep.txt'), 'utf8'), 'module');
  assert.equal(fs.readFileSync(data, 'utf8'), 'plugin data');
});

test('DSH 卸载保留由其他 profile 独立链接的插件', () => {
  const home = path.join(scratch, 'dsh-external-profile');
  const name = '@proposal-assistant/dsh-gate';
  const profile = path.join(home, '.dsh', 'profiles', 'desktop', 'package.json');
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  fs.writeFileSync(profile, '{}');
  install({ host: 'dsh', home });
  const plugin = path.join(home, '.dsh', 'proposal-guard', 'plugin');
  const external = path.join(home, '.dsh', 'profiles', 'external', 'node_modules', name);
  fs.mkdirSync(path.dirname(external), { recursive: true });
  fs.symlinkSync(plugin, external, process.platform === 'win32' ? 'junction' : 'dir');
  const removed = uninstall({ host: 'dsh', home });
  assert.ok(removed.some(note => note.includes('external')));
  assert.ok(fs.existsSync(path.join(external, 'index.js')));
});

test('DSH 卸载清理已消失 profile 的归属', () => {
  const home = path.join(scratch, 'dsh-stale-profile');
  install({ host: 'dsh', home });
  fs.rmSync(path.join(home, '.dsh', 'profiles', 'desktop'), { recursive: true, force: true });
  const removed = uninstall({ host: 'dsh', home });
  assert.ok(removed.length > 0);
  assert.equal(fs.existsSync(path.join(home, '.dsh', 'proposal-guard', 'plugin')), false);
  assert.equal(fs.existsSync(path.join(home, '.dsh', 'proposal-guard', 'ownership.json')), false);
});

test('安装后续宿主失败时恢复已修改的 Claude 配置', () => {
  const home = path.join(scratch, 'rollback');
  const settings = path.join(home, '.claude', 'settings.json');
  const profile = path.join(home, '.dsh', 'profiles', 'desktop', 'package.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  fs.writeFileSync(settings, '{"userOption": true}');
  fs.writeFileSync(profile, '{malformed');

  assert.throws(() => install({ host: 'all', home, register: false }), /DSH profile/);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"userOption": true}');
  assert.equal(fs.existsSync(`${settings}.proposal-guard.bak`), false);
  assert.equal(fs.existsSync(path.join(home, '.codex', 'proposal-guard', 'ownership.json')), false);
});

test('Shell 可以从包含空格和引号的路径调用 Hook，并保留退出码', async () => {
  const dist = path.join(scratch, "Hook's $workspace & test");
  const installer = path.join(dist, 'install', 'install.js');
  for (const file of [installer, ...['util', 'health', 'trigger', 'skill-files'].map(name => path.join(dist, 'core', name + '.js'))]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const source = new URL(`../${path.relative(dist, file).replaceAll('\\', '/')}`, import.meta.url);
    fs.copyFileSync(source, file);
  }
  fs.writeFileSync(path.join(dist, 'hook.js'), "console.log(process.argv.slice(2).join(' ')); process.exit(2);\n");
  const { hookCommand } = await import(pathToFileURL(installer).href) as typeof import('../install/install.js');
  const command = hookCommand('codex');
  const run = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', command], { encoding: 'utf8' })
    : spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' });
  assert.equal(run.stdout.trim(), '--host codex');
  assert.equal(run.status, 2);
});

test('Antigravity 全局安装默认按需技能模式关闭 hooks，支持 --hooks 显式启用，卸载保留用户修改', () => {
  const home = path.join(scratch, 'antigravity-global');
  const result = install({ host: 'antigravity', home });
  const root = path.join(home, '.gemini', 'config', 'plugins', 'proposal-guard');
  assert.deepEqual(result.hosts, ['antigravity']);
  assert.equal(result.status.antigravity, 'configured');
  assert.equal(result.install_hash, installHash());
  assert.equal(result.fingerprints.antigravity, installationDigest('antigravity', process.cwd(), { home }));
  assert.ok(result.notes.some(note => note.includes('按需技能模式')));

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8')) as { name: string };
  assert.equal(manifest.name, 'proposal-guard');
  type AntigravityHooksDoc = {
    'proposal-guard': {
      enabled: boolean;
      SessionStart?: unknown;
      PreInvocation: Array<{ type: string; command: string }>;
      PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }>;
      PostToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }>;
      Stop: Array<{ type: string; command: string }>;
    };
  };
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8')) as AntigravityHooksDoc;
  assert.equal(hooks['proposal-guard'].enabled, false);
  assert.equal(hooks['proposal-guard'].SessionStart, undefined);
  assert.equal(hooks['proposal-guard'].PreInvocation[0]?.type, 'command');
  assert.equal(hooks['proposal-guard'].PreInvocation[0]?.command, hookCommand('antigravity'));
  assert.equal(hooks['proposal-guard'].PreToolUse[0]?.matcher, ANTIGRAVITY_TOOL_MATCHER);
  assert.equal(hooks['proposal-guard'].PostToolUse[0]?.matcher, ANTIGRAVITY_TOOL_MATCHER);
  assert.equal(hooks['proposal-guard'].Stop[0]?.type, 'command');
  assert.equal(antigravityHooksEnabled(process.cwd(), { home }), false);
  assert.ok(fs.existsSync(path.join(root, 'skills', 'proposal-guard', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs', 'workflow.md')));

  const enabledResult = install({ host: 'antigravity', home, hooks: true });
  assert.ok(enabledResult.notes.some(note => note.includes('hooks 已启用')));
  const enabledHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8')) as AntigravityHooksDoc;
  assert.equal(enabledHooks['proposal-guard'].enabled, true);
  assert.equal(antigravityHooksEnabled(process.cwd(), { home }), true);

  const beforeDigest = installationDigest('antigravity', process.cwd(), { home });
  const configFile = path.join(home, '.gemini', 'config', 'config.json');
  fs.writeFileSync(configFile, JSON.stringify({ plugins: { 'proposal-guard': { enabled: false } } }));
  assert.notEqual(installationDigest('antigravity', process.cwd(), { home }), beforeDigest);
  assert.equal(antigravityHooksEnabled(process.cwd(), { home }), false);
  const disabledInstall = install({ host: 'antigravity', home });
  assert.ok(disabledInstall.notes.some(note => note.includes('已停用 proposal-guard 插件')));

  const hooksFile = path.join(root, 'hooks.json');
  fs.appendFileSync(hooksFile, '\n');
  const keptUninstall = uninstall({ host: 'antigravity', home });
  assert.ok(keptUninstall.some(note => note.includes('保留已修改的插件文件')));
  assert.ok(fs.existsSync(hooksFile));
  assert.equal(fs.existsSync(path.join(root, 'plugin.json')), false);

  const cleanHome = path.join(scratch, 'antigravity-clean');
  const cleanRoot = path.join(cleanHome, '.gemini', 'config', 'plugins', 'proposal-guard');
  install({ host: 'antigravity', home: cleanHome });
  const removed = uninstall({ host: 'antigravity', home: cleanHome });
  assert.ok(removed.some(item => item.endsWith('hooks.json')));
  assert.equal(fs.existsSync(cleanRoot), false);
});

test('Antigravity 将旧版入口升级为完整 Skill，运行器从目标项目启动，用户修改纳入指纹且卸载时保留', () => {
  const home = path.join(scratch, '旧版 Antigravity');
  const root = path.join(home, '.gemini', 'config', 'plugins', 'proposal-guard');
  const skill = path.join(root, 'skills', 'proposal-guard');
  const files: Record<string, string> = {};
  for (const name of ['plugin.json', 'hooks.json', 'skills/proposal-guard/SKILL.md', 'docs/workflow.md']) {
    const file = path.join(root, name);
    const old = name.endsWith('.json') ? '{}\n' : 'Legacy proposal-guard\n';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, old);
    files[name] = sha256(old);
  }
  const ownership = path.join(root, 'ownership.json');
  fs.writeFileSync(ownership, JSON.stringify({ files }));

  const result = install({ host: 'antigravity', home });
  assert.equal(result.files.length, new Set(result.files).size);
  for (const name of SKILL_FILES) {
    const target = path.join(skill, name);
    assert.ok(result.files.includes(target), name);
    assert.ok(fs.readFileSync(target).equals(fs.readFileSync(new URL(`../../skills/proposal-guard/${name}`, import.meta.url))), name);
  }
  const project = path.join(scratch, '目标 project');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  const run = spawnSync(process.execPath, [path.join(skill, 'scripts', 'run.mjs'), 'start', '--kind', 'design'], {
    cwd: project, encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const { state, designs } = JSON.parse(run.stdout);
  assert.equal(designs, path.join(fs.realpathSync.native(project), '.proposal-guard', 'proposals', state.proposal_id, 'designs'));

  const edited = path.join(skill, 'scripts', 'proposal-guard.mjs');
  fs.appendFileSync(edited, '\n// local change\n');
  assert.notEqual(installationDigest('antigravity', process.cwd(), { home }), result.fingerprints.antigravity);
  assert.throws(() => install({ host: 'antigravity', home, hooks: true }), /proposal-guard\.mjs/);
  assert.equal(antigravityHooksEnabled(project, { home }), false);
  const removed = uninstall({ host: 'antigravity', home });
  assert.ok(removed.some(item => item.includes('保留已修改') && item.includes(edited)));
  assert.ok(fs.existsSync(edited));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(ownership, 'utf8')).files), ['skills/proposal-guard/scripts/proposal-guard.mjs']);
});

test('Antigravity 项目安装从子目录定位项目根并默认启用项目级 hooks，支持 --no-hooks', () => {
  const home = path.join(scratch, 'antigravity-project-home');
  const project = path.join(scratch, 'antigravity-project');
  const nested = path.join(project, 'nested', 'dir');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', project]).status, 0);
  const cwd = process.cwd();
  try {
    process.chdir(nested);
    install({ host: 'antigravity', home });
    assert.equal(antigravityHooksEnabled(project, { home }), false);

    const result = install({ host: 'antigravity', home, project: true });
    const root = path.join(project, '.agents', 'plugins', 'proposal-guard');
    assert.deepEqual(result.hosts, ['antigravity']);
    assert.equal(result.status.antigravity, 'configured');
    assert.ok(fs.existsSync(path.join(root, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(root, 'hooks.json')));
    assert.ok(fs.existsSync(path.join(root, 'skills', 'proposal-guard', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(root, 'skills', 'proposal-guard', 'scripts', 'run.mjs')));
    const projectHooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8')) as {
      'proposal-guard': { enabled: boolean };
    };
    assert.equal(projectHooks['proposal-guard'].enabled, true);
    assert.equal(antigravityHooksEnabled(project, { home }), true);

    install({ host: 'antigravity', home, project: true, hooks: false });
    assert.equal(antigravityHooksEnabled(project, { home }), false);

    uninstall({ host: 'antigravity', home, project: true });
    assert.equal(fs.existsSync(root), false);
  } finally {
    process.chdir(cwd);
  }
});

test('Antigravity 钩子命令可在当前平台 Shell 中直接执行并返回合法 JSON', () => {
  const command = hookCommand('antigravity');
  const payload = JSON.stringify({
    hookEventName: 'PreInvocation',
    conversationId: 'cmd-check',
    cwd: '',
    workspacePaths: [],
    invocationNum: 1,
    lastUserInput: 'hello',
  });
  const run = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', command], { input: payload, encoding: 'utf8' })
    : spawnSync('/bin/sh', ['-c', command], { input: payload, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.deepEqual(JSON.parse(run.stdout), {});
});

test('DSH 卸载兼容正斜杠与大小写差异的 link 依赖路径', () => {
  const home = path.join(scratch, 'dsh-link-normalize');
  const profileDir = path.join(home, '.dsh', 'profiles', 'desktop');
  const pkgFile = path.join(profileDir, 'package.json');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(pkgFile, JSON.stringify({ name: 'profile' }));
  install({ host: 'dsh', home });

  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const originalDep = pkg.dependencies['@proposal-assistant/dsh-gate']!;
  const targetPart = originalDep.slice('link:'.length);
  pkg.dependencies['@proposal-assistant/dsh-gate'] = 'link:' + (process.platform === 'win32'
    ? targetPart.replace(/^([A-Za-z]):/, (_, d: string) => `${d === d.toUpperCase() ? d.toLowerCase() : d.toUpperCase()}:`).replaceAll('\\', '/')
    : targetPart);
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));

  uninstall({ host: 'dsh', home });
  const after = JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as {
    dependencies?: Record<string, string>;
    dsh?: unknown;
  };
  assert.equal(after.dependencies, undefined);
  assert.equal(after.dsh, undefined);
  assert.equal(fs.existsSync(path.join(home, '.dsh', 'proposal-guard', 'plugin')), false);
});
