'use strict';
// Turns the recorded tasks into a readable summary. Pure: records in, lines out.

const { percent, about } = require('./budget');
const { TYPES, SIZES, estimate } = require('./estimator');

const RECENT = 5;

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function costLines(records) {
  const lines = [];
  for (const type of TYPES) {
    for (const size of SIZES) {
      const own = records.filter((r) => r.type === type && r.size === size);
      const e = estimate(own, { type, size });
      if (!e) continue;
      const source = [e.measured && `${e.measured} measured`, e.fromHistory && `${e.fromHistory} rough`].filter(Boolean);
      lines.push(`${type}/${size}: ${about(e.typical)}, range ${e.low}-${e.high}% (${source.join(', ')})`);
    }
  }
  return lines;
}

function accuracyLine(costs) {
  const compared = costs.filter((r) => r.status === 'done' && r.exact && Number.isFinite(r.estimate));
  if (!compared.length) return 'accuracy: no finished task had an estimate yet';
  const off = median(compared.map((r) => Math.abs(r.spent - r.estimate)));
  const over = compared.filter((r) => r.spent > r.estimate).length;
  return `accuracy: typically ${off} percentage points off, and ${over} of ${compared.length} tasks cost more than estimated`;
}

function recentLines(costs) {
  return costs.slice(-RECENT).reverse().map((r) => {
    const spent = r.exact ? percent(r.spent) : `at least ${r.spent}%`;
    const guess = Number.isFinite(r.estimate) ? `estimated ${percent(r.estimate)}` : 'no estimate';
    return `${r.at.slice(0, 10)} ${r.type}/${r.size}: ${spent}, ${guess}${r.status === 'stopped' ? ', stopped early' : ''}`;
  });
}

function report(costs, history) {
  if (!costs.length && !history.length) {
    return ['report: nothing recorded yet', 'next: Suggest /cfo:init for first estimates, or /cfo:plan for the next large task.'];
  }
  return [
    'cost per task, in percent of the 5h limit:',
    ...costLines([...costs, ...history]),
    '',
    accuracyLine(costs),
    ...(costs.length ? ['', 'latest tasks:', ...recentLines(costs)] : []),
  ];
}

module.exports = { report };
