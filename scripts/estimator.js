'use strict';
// Estimates a task's cost from finished tasks. Claude picks the type and size;
// the numbers only ever come from measured history.

const TYPES = ['fix', 'feature', 'refactor', 'tests', 'ui', 'research', 'docs', 'setup'];
const SIZES = ['small', 'medium', 'large'];

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

// Uses the closest history available, and says which history that was.
function estimate(records, { type, size, model }) {
  const usable = records.filter((r) => r.status === 'done' && r.exact && Number.isFinite(r.spent));
  const tiers = [
    ['same type, size and model', (r) => r.type === type && r.size === size && model && r.model === model],
    ['same type and size, other models', (r) => r.type === type && r.size === size],
    ['same size, other task types', (r) => r.size === size],
  ];
  for (const [basis, matches] of tiers) {
    const costs = usable.filter(matches).map((r) => r.spent).sort((a, b) => a - b);
    if (!costs.length) continue;
    // With few samples, percentiles would hide the extremes, so show the full range.
    const [low, high] = costs.length < 5 ? [costs[0], costs.at(-1)] : [quantile(costs, 0.1), quantile(costs, 0.9)];
    return {
      typical: Math.round(quantile(costs, 0.5)),
      low: Math.floor(low),
      high: Math.ceil(high),
      samples: costs.length,
      basis,
    };
  }
  return null;
}

module.exports = { TYPES, SIZES, estimate };
