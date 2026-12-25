'use strict';
// Estimates a task's cost from finished tasks. Claude picks the type and size;
// the numbers only ever come from recorded tasks.

const TYPES = ['fix', 'feature', 'refactor', 'tests', 'ui', 'research', 'docs', 'setup'];
const SIZES = ['small', 'medium', 'large'];
// From this many measured tasks on, the rough costs from past conversations are ignored.
const ENOUGH_MEASURED = 3;
// Costs change with the plan, the models and how someone works, so old tasks stop counting.
const LATEST = 10;

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

// Expects the oldest records first. Uses the closest ones available, and says which those were.
function estimate(records, { type, size, model }) {
  const usable = records.filter((r) => r.status === 'done' && r.exact && Number.isFinite(r.spent));
  const tiers = [
    ['same type, size and model', (r) => r.type === type && r.size === size && model && r.model === model],
    ['same type and size, other models', (r) => r.type === type && r.size === size],
    ['same size, other task types', (r) => r.size === size],
  ];
  for (const [basis, matches] of tiers) {
    const found = usable.filter(matches);
    if (!found.length) continue;
    const measured = found.filter((r) => r.source !== 'history').slice(-LATEST);
    const rough = measured.length >= ENOUGH_MEASURED ? [] : found.filter((r) => r.source === 'history');
    const used = [...measured, ...rough];
    const costs = used.map((r) => r.spent).sort((a, b) => a - b);
    // With few samples, percentiles would hide the extremes, so show the full range.
    const [low, high] = costs.length < 5 ? [costs[0], costs.at(-1)] : [quantile(costs, 0.1), quantile(costs, 0.9)];
    return {
      typical: Math.round(quantile(costs, 0.5)),
      low: Math.floor(low),
      high: Math.ceil(high),
      measured: measured.length,
      fromHistory: rough.length,
      basis,
    };
  }
  return null;
}

module.exports = { TYPES, SIZES, ENOUGH_MEASURED, estimate };
