// Synthetic SGDet policy check. Run with node docs/sgg-estimator.mjs.
// Fixed object scores of 1, three directed edges, two predicates, K = 2.
// The nine logits are three relationness logits and three pairs of predicate logits.
import assert from 'node:assert/strict';

const edges = [0, 1, 2], labels = [0, 1];
const logit = p => Math.log(p / (1 - p));
const theta = [...[0.72, 0.55, 0.42].map(logit), ...[0.7, 0.3, 0.25, 0.75, 0.4, 0.6].map(Math.log)];
// hit[e][k] lists matched GT indices. Edges 0 and 1 can cover the same facts.
// Both labels are annotated for the same pair, yet GC allows only one per edge.
const hit = [[[0], [1]], [[0], [1]], [[], [2]]];
// Three GTs. Class 0 occurs once and class 1 twice. Synthetic q = (0.5, 0.02).
const w = [0.5, 0.02, 0.02].map((q, g) => 0.5 / 3 + 0.5 / (50 * q * (g === 0 ? 1 : 2)));
const sum = a => a.reduce((x, y) => x + y, 0);
const idx = (e, k) => 3 + 2 * e + k;
const gap = (a, b) => Math.max(...a.map((v, j) => Math.abs(v - b[j])));

function moments(rows) {
  const mean = f => sum(rows.map(r => r.prob * f(r)));
  assert.ok(Math.abs(mean(() => 1) - 1) < 1e-12);
  const gradient = theta.map((_, j) => mean(row => row.grad[j]));
  const trace = mean(row => sum(row.grad.map((x, j) => (x - gradient[j]) ** 2)));
  return { paths: rows.length, reward: mean(row => row.reward), gradient, trace };
}

function audit(x) {
  const mass = edges.map(e => 1 / (1 + Math.exp(-x[e])));
  const p = edges.map(e => {
    const a = labels.map(k => Math.exp(x[idx(e, k)]));
    return a.map(s => s / sum(a));
  });
  const coverage = (order, choices) => sum([...new Set(order.flatMap((e, t) => hit[e][choices[t]]))].map(g => w[g]));
  const best = edges.map(e => p[e][0] >= p[e][1] ? 0 : 1);
  const score = e => mass[e] * p[e][best[e]];
  const greedy = [...edges].sort((a, b) => score(b) - score(a)).slice(0, 2);
  const baseline = coverage(greedy, greedy.map(e => best[e]));
  const full = [], conditional = [];
  let maxConditionalError = 0;
  for (const i of edges) for (const j of edges) {
    if (i === j) continue;
    const order = [i, j];
    const den = sum(mass), rest = den - mass[i];
    const edgeProb = (mass[i] / den) * (mass[j] / rest);
    // d log PL(order) / d relationness logit, removing the entire chosen edge.
    const dLogEdge = edges.map(e => (1 - mass[e]) * (
      Number(e === i) - mass[e] / den + (e === i ? 0 : Number(e === j) - mass[e] / rest)));
    const givenOrder = [];
    for (const a of labels) for (const b of labels) {
      const choices = [a, b], reward = coverage(order, choices);
      const prob = p[i][a] * p[j][b];
      const dLog = x.map((_, h) => dLogEdge[h] ?? 0);
      order.forEach((e, t) => {
        for (const k of labels) dLog[idx(e, k)] = Number(choices[t] === k) - p[e][k];
      });
      const grad = dLog.map(s => (reward - baseline) * s);
      givenOrder.push({ prob, reward, grad });
      full.push({ prob: edgeProb * prob, reward, grad });
    }
    // V = sum_g w_g P(hit g | order). Different GTs need not be independent.
    const dV = x.map(() => 0);
    const value = sum(w.map((weight, g) => {
      const u = order.map(e => sum(labels.map(k => hit[e][k].includes(g) ? p[e][k] : 0)));
      order.forEach((e, t) => {
        for (const k of labels) dV[idx(e, k)] += weight * (1 - u[1 - t]) * p[e][k]
          * (Number(hit[e][k].includes(g)) - u[t]);
      });
      return weight * (1 - (1 - u[0]) * (1 - u[1]));
    }));
    const grad = dV.map((v, h) => v + (value - baseline) * (dLogEdge[h] ?? 0));
    conditional.push({ prob: edgeProb, reward: value, grad });
    const exact = moments(givenOrder);
    maxConditionalError = Math.max(maxConditionalError, Math.abs(value - exact.reward), gap(grad, exact.gradient));
  }
  return { full: moments(full), conditional: moments(conditional), maxConditionalError };
}

// Compare unscaled, single-sample reward gradients before clipping. The training
// loss multiplies gradients by -1/100, so its variance traces scale by 1/10000.
const { full, conditional, maxConditionalError } = audit(theta);
const h = 1e-5;
const numerical = theta.map((_, j) => {
  const f = step => audit(theta.map((v, i) => i === j ? v + step : v)).full.reward;
  return (f(h) - f(-h)) / (2 * h);
});
const error = gap(full.gradient, conditional.gradient);
const finiteDiffError = gap(numerical, conditional.gradient);
assert.ok(maxConditionalError < 1e-12 && Math.abs(full.reward - conditional.reward) < 1e-12);
assert.ok(error < 1e-12 && finiteDiffError < 1e-8);
assert.ok(conditional.trace < full.trace); // Strict for this example. Equality is possible in general.
console.log('Synthetic example only. Unscaled single-sample reward gradients.');
for (const [name, row] of Object.entries({ full, conditional })) {
  console.log(name, 'paths', row.paths, 'reward', row.reward.toFixed(9), 'variance trace', row.trace.toFixed(9));
}
console.log('Max absolute error across', theta.length, 'logits', error.toExponential(3),
  'finite difference', finiteDiffError.toExponential(3), 'per-order check', maxConditionalError.toExponential(3));
