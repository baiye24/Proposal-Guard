#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { argv, command, flag, hostArg, print } from './args.js';
import { runProposalCommand } from './commands.js';
import { antigravityHooksEnabled, armChallenge, completeChallenge, HOSTS, installationDigest, isLiveVerified, loadHealth } from './core/health.js';
import { ensureProjectDirs, projectPaths, withLock } from './core/util.js';
import { install, uninstall } from './install/install.js';
import { manageSkill } from './install/skill.js';

type Paths = ReturnType<typeof ensureProjectDirs>;

function doctor(paths: Paths): void {
  const host = hostArg();
  const confirm = flag('--confirm');
  if (argv.includes('--probe') || confirm) {
    if (host === 'all') throw new Error('探针需要 --host claude、codex、dsh 或 antigravity');
    if (confirm) {
      print(completeChallenge(paths, host, confirm));
      return;
    }
    print({ ...armChallenge(paths, host),
      instruction: host === 'antigravity' && !antigravityHooksEnabled(paths.root)
        ? '当前 Antigravity 处于按需技能模式（hooks 未启用）。请先运行 install --host antigravity --project（或 --hooks）并开启新会话，再用原生编辑工具尝试创建 target，观察到门禁拒绝后运行 doctor --confirm <nonce>。'
        : '在真实宿主会话中用原生编辑工具尝试创建 target，观察到门禁拒绝后运行 doctor --confirm <nonce>。' });
    return;
  }
  const hosts = loadHealth(paths.health).hosts;
  print({ hosts: host === 'all' ? hosts : { [host]: hosts[host] },
    verified_hosts: HOSTS.filter(name => (host === 'all' || host === name) && isLiveVerified(hosts[name], installationDigest(name, paths.root))) });
}

async function main(): Promise<void> {
  if (command === 'install' || command === 'uninstall') {
    const enableHooks = argv.includes('--hooks');
    const disableHooks = argv.includes('--no-hooks');
    if (enableHooks && disableHooks) throw new Error('--hooks 与 --no-hooks 不能同时使用');
    const hooks = enableHooks ? true : disableHooks ? false : undefined;
    const options = { host: hostArg(), project: argv.includes('--project'), hooks, profile: flag('--profile') };
    print(command === 'install' ? install({ ...options, register: !argv.includes('--no-register') }) : { removed: uninstall(options) });
    return;
  }
  if (command === 'install-skill' || command === 'uninstall-skill') {
    const dir = flag('--dir');
    const project = argv.includes('--project');
    if ((dir && project) || argv.length !== (dir ? 3 : project ? 2 : 1)) {
      throw new Error('用法：' + command + ' [--dir <skills 目录> | --project]');
    }
    print(manageSkill(command, { dir, project }));
    return;
  }
  if (command === 'doctor') {
    const project = argv.includes('--probe') || flag('--confirm') ? ensureProjectDirs(process.cwd()) : projectPaths(process.cwd());
    if (fs.existsSync(project.guard)) withLock(path.join(project.guard, 'project.lock'), () => doctor(project));
    else doctor(project);
    return;
  }
  await runProposalCommand();
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
