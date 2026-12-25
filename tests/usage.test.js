'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseUsage, parseReset } = require('../scripts/usage');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('reads the 2.1.358 format, which has an extra field before the reset time', () => {
  const usage = parseUsage(fixture('usage-2.1.358.txt'), Date.parse('2026-12-25T13:28:00Z'));
  assert.equal(usage.session.used, 3);
  assert.equal(usage.session.resetsAt, Date.parse('2026-12-25T17:40:00Z'));
  assert.equal(usage.week.used, 0);
  assert.equal(usage.week.resetsAt, Date.parse('2026-12-26T18:00:00Z'));
});

test('reads the older format and keeps per-model limits apart', () => {
  const usage = parseUsage(fixture('usage-older.txt'), Date.parse('2026-09-25T10:00:00Z'));
  assert.equal(usage.session.used, 94);
  assert.equal(usage.session.resetsAt, Date.parse('2026-09-25T12:09:00Z'));
  assert.equal(usage.week.used, 96);
  assert.deepEqual(usage.perModel.map((w) => [w.scope, w.used]), [['Fable', 4]]);
});

test('handles a missing reset time, Windows line endings and unrelated text', () => {
  const usage = parseUsage('Current session: 0% used\r\nCurrent week (all models): 5% used\r\n');
  assert.equal(usage.session.used, 0);
  assert.equal(usage.session.resetsAt, null);
  assert.equal(usage.week.used, 5);
  assert.equal(parseUsage('You are using an API key').session, null);
});

test('reset times cross midnight, the new year and clock changes', () => {
  const at = (text, now) => new Date(parseReset(text, Date.parse(now))).toISOString();
  assert.equal(at('1:30am (UTC)', '2026-06-01T23:00:00Z'), '2026-06-02T01:30:00.000Z');
  assert.equal(at('Jan 2, 7pm (UTC)', '2026-12-30T00:00:00Z'), '2027-01-02T19:00:00.000Z');
  assert.equal(at('12am (UTC)', '2026-06-01T23:00:00Z'), '2026-06-02T00:00:00.000Z');
  assert.equal(at('Oct 25, 7pm (Europe/Warsaw)', '2026-10-24T12:00:00Z'), '2026-10-25T18:00:00.000Z');
  assert.equal(parseReset('soon', Date.now()), null);
  assert.equal(parseReset('7pm (Not/AZone)', Date.now()), null);
});
