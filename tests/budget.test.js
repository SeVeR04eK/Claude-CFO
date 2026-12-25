'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const b = require('../scripts/budget');
const { estimate } = require('../scripts/estimator');

test('thresholds scale with the limit', () => {
  assert.deepEqual(b.thresholds(100), { warn: 80, finish: 90, stop: 95 });
  assert.deepEqual(b.thresholds(50), { warn: 40, finish: 45, stop: 47 });
  assert.deepEqual(b.thresholds(70), { warn: 56, finish: 63, stop: 66 });
});

test('--keep is the opposite of --max, and bad values are rejected', () => {
  assert.equal(b.resolveMax({}), 100);
  assert.equal(b.resolveMax({ max: '50' }), 50);
  assert.equal(b.resolveMax({ max: '50%' }), 50);
  assert.equal(b.resolveMax({ keep: '30' }), 70);
  for (const bad of [{ max: '0' }, { max: '101' }, { max: 'half' }, { max: '-5' }, { keep: '95' }, { max: '50', keep: '30' }]) {
    assert.throws(() => b.resolveMax(bad), JSON.stringify(bad));
  }
});

test('levels start exactly at their threshold', () => {
  const limits = b.thresholds(50);
  assert.deepEqual([39, 40, 44, 45, 46, 47, 60].map((u) => b.levelOf(u, limits)),
    ['ok', 'warn', 'warn', 'finish', 'finish', 'stop', 'stop']);
  assert.equal(b.worst('ok', 'finish', 'warn'), 'finish');
});

test('a weekly limit for one model counts only for tasks on that model', () => {
  const window = (used, extra) => ({ used, resetsAt: 1000, ...extra });
  const usage = { session: window(10), week: window(20), perModel: [window(96, { scope: 'Fable' }), window(85, { scope: 'Opus only' })] };
  const levels = (task, now = 0) => b.currentLimits(usage, task, now).map((l) => l.level);
  assert.deepEqual(levels(null), ['ok', 'ok']);
  assert.deepEqual(levels({ max: 100, maxWeek: 100, model: 'claude-fable-5-2' }), ['ok', 'ok', 'stop']);
  assert.deepEqual(levels({ max: 100, maxWeek: 100, model: 'claude-opus-5-6' }), ['ok', 'ok', 'warn']);
  assert.deepEqual(levels(null, 1001), [], 'finished windows are empty again');
});

test('a fifth of the room is reserved', () => {
  assert.deepEqual(b.allocate(10, 50), { available: 40, reserve: 8, work: 32, workEnd: 42 });
  assert.deepEqual(b.allocate(60, 50), { available: 0, reserve: 0, work: 0, workEnd: 60 });
});

test('verdict compares the estimate with the work share', () => {
  const e = { typical: 12, high: 18, measured: 3 };
  assert.equal(b.verdict('ok', 32, e), 'fits');
  assert.equal(b.verdict('ok', 32, { ...e, measured: 2 }), 'likely');
  assert.equal(b.verdict('ok', 15, e), 'tight');
  assert.equal(b.verdict('ok', 10, e), 'too-big');
  assert.equal(b.verdict('ok', 32, null), 'unknown');
  assert.equal(b.verdict('stop', 32, e), 'blocked');
});

test('spent usage adds up, and a window reset makes it inexact', () => {
  const zero = { spent: 0, exact: true };
  const at = (used, hours) => ({ used, resetsAt: hours * 3_600_000 });
  assert.deepEqual(b.addSpent(zero, at(10, 5), at(18, 5)), { spent: 8, exact: true, reset: false });
  assert.deepEqual(b.addSpent({ spent: 8, exact: true }, at(18, 5), at(4, 10)), { spent: 12, exact: false, reset: true });
  // The new window can already be higher than the old one was.
  assert.equal(b.addSpent(zero, at(5, 5), at(9, 10)).reset, true);
  assert.equal(b.addSpent(zero, null, at(9, 10)).exact, false);
});

test('estimates use the closest history and ignore partial measurements', () => {
  const rec = (spent, extra) => ({ type: 'feature', size: 'medium', model: 'opus', status: 'done', exact: true, spent, ...extra });
  const want = { type: 'feature', size: 'medium', model: 'opus' };
  assert.equal(estimate([], want), null);
  assert.equal(estimate([rec(5, { status: 'stopped' }), rec(5, { exact: false })], want), null);
  assert.deepEqual(estimate([rec(8), rec(12), rec(18), rec(90, { model: 'sonnet' })], want),
    { typical: 12, low: 8, high: 18, measured: 3, fromHistory: 0, basis: 'same type, size and model' });
  const past = [rec(40, { source: 'history' }), rec(50, { source: 'history' })];
  assert.deepEqual([estimate([rec(8), ...past], want)].map((e) => [e.typical, e.measured, e.fromHistory]), [[40, 1, 2]]);
  assert.equal(estimate([rec(8), rec(12), rec(18), ...past], want).typical, 12, 'enough measured tasks replace the history');
  const cheaperNow = [...Array(20).fill(rec(60)), ...Array(10).fill(rec(12))];
  assert.deepEqual([estimate(cheaperNow, want)].map((e) => [e.typical, e.high, e.measured]), [[12, 12, 10]], 'old tasks stop counting');
  assert.equal(estimate([rec(4, { model: 'sonnet' })], want).basis, 'same type and size, other models');
  assert.equal(estimate([rec(4, { type: 'ui' })], want).basis, 'same size, other task types');
});
