'use strict';
// Runs the real command line against a fake `claude` placed first on PATH.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./helpers');

test('a whole task: start, step, finish, then a better estimate', (t) => {
  const c = setup(t);
  c.setUsage(10);
  let r = c.run('start', '--type', 'feature', '--size', 'medium', '--max', '50');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /warn 40%, finish 45%, stop 47%/);
  assert.match(r.out, /room: 40% \(32% for work, 8% reserved/);
  assert.match(r.out, /verdict: UNKNOWN/);

  c.setUsage(18);
  r = c.run('step');
  assert.match(r.out, /spent on this task: 8%, left for work: 24%/);
  assert.match(r.out, /status: OK/);

  c.setUsage(22);
  r = c.run('finish', '--status', 'done');
  assert.match(r.out, /cost: 12% of the 5h limit \(no estimate\)/);
  assert.deepEqual(fs.readdirSync(path.join(c.data, 'sessions')), [], 'the finished task is removed');
  assert.equal(c.run('step').code, 2);

  r = c.run('start', '--type', 'feature', '--size', 'medium', '--max', '50');
  assert.match(r.out, /estimate: about 12%/);
  assert.match(r.out, /verdict: LIKELY FITS/);
});

test('each level gives its own instruction', (t) => {
  const c = setup(t);
  c.setUsage(0);
  c.run('start', '--type', 'fix', '--size', 'small', '--max', '50');
  for (const [used, status] of [[39, 'OK'], [40, 'WARN'], [45, 'FINISH'], [47, 'STOP']]) {
    c.setUsage(used);
    assert.match(c.run('step').out, new RegExp(`status: ${status}`));
  }
});

test('starting near the limit says so, and says what waiting would change', (t) => {
  const c = setup(t);
  const start = () => c.run('start', '--type', 'fix', '--size', 'small').out;
  c.setUsage(0);
  c.run('start', '--type', 'fix', '--size', 'small');
  c.setUsage(12);
  c.run('finish', '--status', 'done');

  assert.doesNotMatch(start(), /status:|waiting:/, 'nothing to say with plenty of room');
  c.setUsage(82);
  assert.match(start(), /verdict: LIKELY FITS[\s\S]*status: WARN\nnext: Do the essential steps/);
  c.setUsage(91);
  assert.match(start(), /verdict: TOO BIG[\s\S]*waiting: .*has 80% for work, enough for this task\nstatus: FINISH/);
  c.setUsage(96);
  assert.match(start(), /verdict: BLOCKED.*\nwaiting: the 5h window resets in/);
  c.setUsage(10, 96);
  assert.doesNotMatch(start(), /waiting:/, 'a new 5-hour window does not help against the weekly limit');
});

test('a task ends even when usage is unreadable, so its limit does not stay in force', (t) => {
  const c = setup(t);
  c.setUsage(5);
  c.run('start', '--type', 'fix', '--size', 'small', '--max', '50');
  c.setRaw('something went wrong');
  const r = c.run('finish', '--status', 'done');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /cost: unknown/);
  assert.deepEqual(fs.readdirSync(path.join(c.data, 'sessions')), []);
  assert.match(c.run('report').out, /nothing recorded yet/);
});

test('a task that was never finished is saved as stopped when the next one starts', (t) => {
  const c = setup(t);
  c.setUsage(5);
  c.run('start', '--type', 'ui', '--size', 'large');
  c.setUsage(25);
  assert.match(c.run('start', '--type', 'fix', '--size', 'small').out, /large ui task before this one was never finished/);
  assert.match(c.run('report').out, /ui\/large: 20%, no estimate, stopped early/);
});

test('a cost too small to measure is not shown as free', (t) => {
  const c = setup(t);
  c.setUsage(5);
  c.run('start', '--type', 'docs', '--size', 'small');
  assert.match(c.run('step').out, /spent on this task: under 1%/);
  assert.match(c.run('finish', '--status', 'done').out, /cost: under 1% of the 5h limit \(no estimate\), under 1% of the week/);
  assert.match(c.run('start', '--type', 'docs', '--size', 'small').out, /estimate: under 1% \(range 0-0%, 1 measured/);
  assert.match(c.run('report').out, /docs\/small: under 1%, range 0-0%/);
});

test('the weekly limit counts too', (t) => {
  const c = setup(t);
  c.setUsage(5, 10);
  c.run('start', '--type', 'fix', '--size', 'small');
  c.setUsage(6, 96);
  assert.match(c.run('step').out, /status: STOP/);
});

test('a weekly limit for the model in use counts too', (t) => {
  const c = setup(t);
  c.setRaw(
    'Current session: 5% used · resets Dec 25, 6:40pm (UTC)\n' +
      'Current week (all models): 10% used · resets Dec 26, 7pm (UTC)\n' +
      'Current week (Fable): 97% used · resets Dec 26, 7pm (UTC)\n'
  );
  const start = (model) => c.run('start', '--type', 'fix', '--size', 'small', '--model', model).out;
  assert.match(start('claude-fable-5-2'), /verdict: BLOCKED/);
  assert.match(start('claude-opus-5-6'), /verdict: UNKNOWN/);
});

test('a task cannot start once the limit is reached', (t) => {
  const c = setup(t);
  c.setUsage(48);
  assert.match(c.run('start', '--type', 'fix', '--size', 'small', '--max', '50').out, /verdict: BLOCKED/);
  assert.equal(c.run('step').code, 2);
});

test('a window reset during a task is reported and kept out of estimates', (t) => {
  const c = setup(t);
  c.setUsage(30, 10, '1:40pm');
  c.run('start', '--type', 'ui', '--size', 'large');
  c.setUsage(4, 11, '6:40pm');
  assert.match(c.run('step').out, /window reset during this task/);
  assert.match(c.run('finish', '--status', 'done').out, /at least 4%.*[\s\S]*not used for estimates/);
  assert.match(c.run('start', '--type', 'ui', '--size', 'large').out, /estimate: none yet/);
});

test('a data folder that can not be written never blocks work', (t) => {
  const c = setup(t);
  c.setUsage(5);
  fs.writeFileSync(c.data, 'a file where the folder should be');
  const r = c.run('start', '--type', 'fix', '--size', 'small');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /usage: unavailable, .*[\s\S]*next: Carry on/);
});

test('unreadable usage never blocks work, but wrong arguments are errors', (t) => {
  const c = setup(t);
  c.setRaw('You are using an API key\n');
  const r = c.run('start', '--type', 'fix', '--size', 'small');
  assert.equal(r.code, 0);
  assert.match(r.out, /usage: unavailable/);

  c.setUsage(5);
  assert.equal(c.run('start', '--type', 'magic', '--size', 'small').code, 2);
  assert.equal(c.run('start', '--type', 'fix', '--size', 'small', '--max', '500').code, 2);
  assert.equal(c.run('dance').code, 2);
});
