import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const dir = new URL('../research/benchmark-090/', import.meta.url);
const fixture = fs.readFileSync(new URL('cases.json', dir), 'utf8');
const { papers, cases } = JSON.parse(fixture);
const args = process.argv.slice(2);
assert.equal(args.length, 2, 'Usage: node scripts/compare-ideas.mjs <old-cli> <new-cli>');
const cli = { old: path.resolve(args[0]), new: path.resolve(args[1]) };
const digest = data => createHash('sha256').update(data).digest('hex');
const report = {
  node: process.version, platform: process.platform, fixtureSha256: digest(fixture),
  cliSha256: { old: digest(fs.readFileSync(cli.old)), new: digest(fs.readFileSync(cli.new)) },
  bundleSha256: {},
  runs: [],
};
for (const [side, file] of Object.entries(cli)) {
  if (path.basename(file) === 'run.mjs') {
    report.bundleSha256[side] = digest(fs.readFileSync(path.join(path.dirname(file), 'proposal-guard.mjs')));
  }
}

function invoke(file, cwd, argv) {
  const start = performance.now();
  const result = spawnSync(process.execPath, [file, ...argv], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024,
  });
  const wallMs = Math.round(performance.now() - start);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return { wallMs, stdoutBytes: Buffer.byteLength(result.stdout), output: JSON.parse(result.stdout) };
}

// Score explicit attribution in a single suggestion. Never pool citations across
// suggestions or count evidence dumps, the user prompt or repeated observations.
function audit(output, pair, records, idea, observations) {
  const urls = records.flatMap(r => r.sources);
  const expected = pair.map(id => records.find(r => r.id === id).sources[0]);
  const items = [];
  for (const k of ['directions', 'strategies', 'cards']) {
    (output[k] ?? []).forEach((v, i) => items.push([k + '[' + i + ']', v]));
  }
  (output.investigations ?? []).forEach((v, i) => v.hypotheses.forEach((h, j) =>
    items.push(['investigations[' + i + '].hypotheses[' + j + ']', h])));
  const links = [];
  for (const [at, item] of items) {
    const text = JSON.stringify(item, (key, value) => {
      if ((key === 'evidence' && Array.isArray(value)) || ['idea', 'observation'].includes(key)) return undefined;
      if (typeof value !== 'string') return value;
      return [idea, ...observations].reduce((s, input) => s.replaceAll(input, ''), value);
    });
    const cited = [...new Set(text.match(/https?:\/\/arxiv\.org\/abs\/\d{4}\.\d+v\d+/g) ?? [])];
    if (cited.length) links.push({ at, cited, exactPair: cited.length === 2 && expected.every(url => cited.includes(url)) });
  }
  return {
    pairLinked: links.some(l => l.exactPair), links,
    outsidePool: [...new Set(links.flatMap(l => l.cited).filter(url => !urls.includes(url)))],
  };
}

for (const [i, task] of cases.entries()) {
  const records = papers.filter(p => p.date <= task.cutoff).map(p => p.record);
  assert(task.cutoff < task.target.date && !JSON.stringify(records).includes(task.target.url));
  const observations = records.map(r => JSON.stringify(r));
  const argv = ['directions', '--idea', task.idea, ...observations.flatMap(o => ['--observation', o])];
  const row = { id: task.id, pool: records.map(r => r.id), inputBytes: Buffer.byteLength(JSON.stringify(argv)) };
  const order = i % 2 ? ['new', 'old'] : ['old', 'new'];
  for (const side of order) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-compare-'));
    try {
      if (side === 'new') {
        const input = JSON.stringify(records);
        fs.writeFileSync(path.join(cwd, 'knowledge.json'), input);
        const { wallMs, stdoutBytes } = invoke(cli[side], cwd, ['knowledge', '--input', 'knowledge.json']);
        row.import = { wallMs, stdoutBytes, inputBytes: Buffer.byteLength(input) };
      }
      const run = invoke(cli[side], cwd, argv);
      assert.equal(run.output.idea, task.idea);
      assert.deepEqual(run.output.investigations.map(o => o.observation), observations);
      if (side === 'new') assert(Array.isArray(run.output.cards), 'Missing directions.cards');
      row[side] = { audit: audit(run.output, task.pair, records, task.idea, observations), ...run };
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
  report.runs.push(row);
}
const sum = f => report.runs.reduce((n, r) => n + f(r), 0);
report.summary = { cases: cases.length, importMs: sum(r => r.import.wallMs), importBytes: sum(r => r.import.inputBytes) };
for (const side of ['old', 'new']) {
  report.summary[side] = {
    pairLinked: sum(r => Number(r[side].audit.pairLinked)),
    directionsMs: sum(r => r[side].wallMs), stdoutBytes: sum(r => r[side].stdoutBytes),
  };
}
fs.writeFileSync(new URL('results.json', dir), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report.summary, null, 2));
