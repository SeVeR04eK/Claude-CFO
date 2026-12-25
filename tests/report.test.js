'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { report } = require('../scripts/report');
const { openStorage } = require('../scripts/storage');
const { setup } = require('./helpers');

const task = (spent, extra) => ({
  at: '2026-12-25T13:00:00.000Z', type: 'feature', size: 'medium', status: 'done', exact: true, spent, estimate: null, ...extra,
});

test('shows costs per kind, accuracy and the latest tasks', () => {
  const text = report(
    [task(10), task(14, { estimate: 10 }), task(9, { estimate: 12 }), task(3, { type: 'fix', size: 'small', status: 'stopped' })],
    [task(30, { type: 'ui', size: 'large', source: 'history' })]
  ).join('\n');
  assert.match(text, /feature\/medium: about 10%, range 9-14% \(3 measured\)/);
  assert.match(text, /ui\/large: about 30%, range 30-30% \(1 rough\)/);
  assert.doesNotMatch(text, /^fix\/small: about/m, 'a stopped task says nothing about the full cost');
  assert.match(text, /typically 3\.5 percentage points off, and 1 of 2 tasks cost more/);
  assert.match(text, /latest tasks:\n2026-12-25 fix\/small: 3%, no estimate, stopped early\n/);
});

test('says so when there is nothing to report or to compare', () => {
  assert.match(report([], []).join('\n'), /nothing recorded yet/);
  assert.match(report([], [task(5, { source: 'history' })]).join('\n'), /no finished task had an estimate/);
});

test('works from the command line without reading usage', (t) => {
  const c = setup(t);
  c.setRaw('usage must not be read here');
  openStorage(c.data).addCost(task(7));
  const r = c.run('report');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /feature\/medium: about 7%/);
});
