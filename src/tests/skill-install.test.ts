import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SKILL_FILES } from '../core/skill-files.js';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const repo = path.dirname(path.dirname(cli));
const skill = path.join(repo, 'skills', 'proposal-guard');

function sandbox(t: TestContext) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pg-skill-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const codex = path.join(home, '专用 Codex');
  const project = path.join(root, '目标 项目');
  const cwd = path.join(project, 'src', 'nested');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.join(project, '.git'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codex,
    CLAUDE_CONFIG_DIR: path.join(home, 'claude'), ANTIGRAVITY_CONFIG_DIR: path.join(home, 'antigravity') };
  const run = (script: string, ...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  const ok = (script: string, ...args: string[]) => {
    const result = run(script, ...args);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return JSON.parse(result.stdout);
  };
  return { root, home, codex, project, cwd, run, ok };
}

test('默认只在 CODEX_HOME 下安装，重复安装和卸载均幂等', t => {
  const { project, home, codex, ok } = sandbox(t);
  const target = path.join(codex, 'skills', 'proposal-guard');
  assert.equal(ok(cli, 'uninstall-skill').status, 'absent');
  assert.equal(fs.existsSync(codex), false);
  const result = ok(cli, 'install-skill');
  assert.equal(result.status, 'installed');
  assert.equal(result.target, target);
  for (const name of SKILL_FILES) {
    assert.deepEqual(fs.readFileSync(path.join(target, name)), fs.readFileSync(path.join(skill, name)));
  }
  assert.equal(ok(cli, 'install-skill').status, 'unchanged');
  assert.deepEqual(fs.readdirSync(home), [path.basename(codex)]);
  assert.deepEqual(fs.readdirSync(codex), ['skills']);
  assert.deepEqual(fs.readdirSync(project).sort(), ['.git', 'src']);
  assert.equal(ok(cli, 'uninstall-skill').status, 'removed');
  assert.equal(fs.existsSync(target), false);
  assert.equal(ok(cli, 'uninstall-skill').status, 'absent');
});

test('项目模式从子目录定位根，--dir 相对调用目录解析，两种范围互不影响', t => {
  const { home, project, cwd, ok, run } = sandbox(t);
  const local = path.join(project, '.agents', 'skills', 'proposal-guard');
  const custom = path.join(cwd, '自定义 skills', 'proposal-guard');
  const args = ['--dir', '自定义 skills'];
  for (const command of ['install-skill', 'uninstall-skill']) {
    assert.equal(run(cli, command, '--project', ...args).status, 1);
  }
  assert.equal(fs.existsSync(path.join(project, '.agents')), false);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.equal(ok(cli, 'install-skill', '--project').target, local);
  assert.equal(ok(cli, 'install-skill', ...args).target, custom);
  assert.equal(ok(cli, 'uninstall-skill', '--project').status, 'removed');
  assert.equal(fs.existsSync(local), false);
  assert.ok(fs.existsSync(path.join(custom, 'SKILL.md')));
  assert.equal(ok(cli, 'uninstall-skill', ...args).status, 'removed');
  assert.equal(fs.existsSync(custom), false);
  assert.deepEqual(fs.readdirSync(project).sort(), ['.agents', '.git', 'src']);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('通过两个发行包升级已登记的 Skill，保留同级目录', t => {
  const { root, codex, ok } = sandbox(t);
  // Exercise a real previous install without constructing or editing its private receipt.
  const previous = path.join(root, '旧版本');
  fs.mkdirSync(previous);
  fs.writeFileSync(path.join(previous, 'package.json'), JSON.stringify({ type: 'module' }));
  const runtime = {
    recursive: true, filter: (file: string) => !['src', 'tests'].includes(path.basename(file)) && !/\.(map|d\.ts)$/.test(file),
  };
  fs.cpSync(path.dirname(cli), path.join(previous, 'dist'), runtime);
  fs.cpSync(path.join(repo, 'node_modules', 'yaml'), path.join(previous, 'node_modules', 'yaml'), runtime);
  const oldSkill = path.join(previous, 'skills', 'proposal-guard');
  fs.cpSync(skill, oldSkill, runtime);
  fs.appendFileSync(path.join(oldSkill, 'SKILL.md'), '\nPrevious release.\n');
  const { target } = ok(path.join(previous, 'dist', 'cli.js'), 'install-skill');
  const file = path.join(target, 'SKILL.md');
  assert.match(fs.readFileSync(file, 'utf8'), /Previous release/);
  const sibling = path.join(codex, 'skills', 'neighbor', 'SKILL.md');
  fs.mkdirSync(path.dirname(sibling));
  fs.writeFileSync(sibling, 'other skill');
  assert.equal(ok(cli, 'install-skill').status, 'updated');
  assert.deepEqual(fs.readFileSync(file), fs.readFileSync(path.join(skill, 'SKILL.md')));
  assert.equal(ok(cli, 'uninstall-skill').status, 'removed');
  assert.equal(fs.readFileSync(sibling, 'utf8'), 'other skill');
});

test('安装和卸载均保留手改内容、额外文件和非安装器创建的同名目录', t => {
  const { codex, run, ok } = sandbox(t);
  const target = path.join(codex, 'skills', 'proposal-guard');
  const keep = (file: string) => {
    fs.writeFileSync(file, '用户资料');
    for (const action of ['install-skill', 'uninstall-skill']) {
      assert.equal(run(cli, action).status, 1);
      assert.equal(fs.readFileSync(file, 'utf8'), '用户资料');
    }
  };
  const entry = path.join(target, 'SKILL.md');
  fs.mkdirSync(target, { recursive: true });
  keep(entry);
  fs.renameSync(target, path.join(codex, 'skills', 'manual'));
  ok(cli, 'install-skill');
  const extra = path.join(target, 'references', 'notes.md');
  keep(extra);
  fs.unlinkSync(extra);
  keep(entry);
});

test('独立 Skill 可移到中文和空格路径，从目标工作树运行；拒绝宿主管理且不落地配置', t => {
  const { root, project, home, run, ok } = sandbox(t);
  const installed = ok(cli, 'install-skill', '--dir', path.join(root, 'installed'));
  const moved = path.join(root, '拷贝 后的技能');
  fs.renameSync(installed.target, moved);
  const script = path.join(moved, 'scripts', 'run.mjs');
  for (const args of [['install', '--host', 'codex', '--project'], ['doctor', '--host', 'codex', '--probe']]) {
    const result = run(script, ...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /独立 Skill/);
  }
  assert.deepEqual(fs.readdirSync(home), []);
  assert.deepEqual(fs.readdirSync(project).sort(), ['.git', 'src']);
  assert.deepEqual(ok(script, 'status').proposals, []);
  const started = ok(script, 'start', '--kind', 'design');
  const id = started.state.proposal_id;
  const folder = path.join(project, '.proposal-guard', 'proposals', id);
  assert.equal(started.research, path.join(folder, 'research.json'));
  assert.equal(fs.existsSync(path.join(folder, 'state.json')), true);
  assert.equal(ok(script, 'status', '--proposal', id).state.stage, 'research');
  assert.equal(fs.existsSync(path.join(moved, '.proposal-guard')), false);
  assert.deepEqual(fs.readdirSync(home), []);
});
