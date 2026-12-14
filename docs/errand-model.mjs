// Exact enumeration of a two-fact example, not an implementation of ERRAND.
// Run: node docs/errand-model.mjs
import assert from 'node:assert/strict';

const price = 0.05; // loss units per paid observation
const p = 0.4; // each independent fact holds with probability p
const worlds = [true, false].flatMap(A => [true, false].map(B => ({
  A, B, mass: (A ? p : 1 - p) * (B ? p : 1 - p),
})));
const adopt = { id: 'use', correct: w => w.A && w.B };
const tasks = [adopt];

// Branch probabilities remain unconditional so branches can be added without reweighting.
function decide(states, tasks) {
  const distinct = new Map(tasks.map(task => [task.id, task]));
  let mistakes = 0;
  for (const { correct } of distinct.values()) {
    const weight = value => states.reduce((s, w) => s + (correct(w) === value ? w.mass : 0), 0);
    mistakes += Math.min(weight(true), weight(false));
  }
  return { mistakes, checks: 0 };
}
function observe(states, key, paid, next) {
  const branches = [true, false].map(v => next(states.filter(w => w[key] === v)));
  return {
    mistakes: branches[0].mistakes + branches[1].mistakes,
    checks: branches[0].checks + branches[1].checks + (paid ? states.reduce((s, w) => s + w.mass, 0) : 0),
  };
}
const loss = x => x.mistakes + price * x.checks;
function best(states, keys, steps) {
  let chosen = decide(states, tasks);
  if (steps > 0) for (const key of keys) {
    const check = observe(states, key, true, branch => best(branch, keys.filter(k => k !== key), steps - 1));
    if (loss(check) < loss(chosen)) chosen = check;
  }
  return chosen;
}
const stop = decide(worlds, tasks);
const oneStep = best(worlds, ['A', 'B'], 1);
const both = observe(worlds, 'A', true, s => observe(s, 'B', true, t => decide(t, tasks)));
const twoSteps = best(worlds, ['A', 'B'], 2);
// Waiting uses one time slot. A free observation of A may arrive before the final paid slot.
const freeA = observe(worlds, 'A', false, s => best(s, ['B'], 1));
const wait = chance => ({
  mistakes: chance * freeA.mistakes + (1 - chance) * oneStep.mistakes,
  checks: chance * freeA.checks + (1 - chance) * oneStep.checks,
});
const approx = (x, y) => assert.ok(Math.abs(x - y) < 1e-10);
approx(decide(worlds, [adopt, adopt]).mistakes, stop.mistakes);
approx(decide(worlds, [adopt, { ...adopt, id: 'second task' }]).mistakes, 2 * stop.mistakes);
approx(stop.mistakes, 0.16);
approx(oneStep.checks, 0);
approx(twoSteps.checks, 1.4);
approx(loss(twoSteps), 0.07);
approx(loss(wait(0.9)), 0.034);

for (const [policy, result] of Object.entries({ stop, oneStep, both, twoSteps, wait90: wait(0.9) })) {
  console.log(policy, 'error', result.mistakes.toFixed(3), 'checks', result.checks.toFixed(3), 'loss', loss(result).toFixed(3));
}
console.log('Waiting breaks even when P(free A) =', ((loss(oneStep) - loss(twoSteps)) / (loss(oneStep) - loss(freeA))).toFixed(4));
