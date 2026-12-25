'use strict';
// Runs the real command line against a fake `claude` placed first on PATH.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'scripts', 'cli.js');

// Not fs.rmSync, for the reason given in storage.js.
function removeFolder(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) removeFolder(file);
    else fs.unlinkSync(file);
  }
  fs.rmdirSync(dir);
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude cfo Андрей '));
  t.after(() => removeFolder(dir));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), '@type "%~dp0usage.txt"\r\n');
  fs.writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\ncat "$(dirname "$0")/usage.txt"\n', { mode: 0o755 });

  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  env[pathKey] = dir + path.delimiter + env[pathKey];
  const data = path.join(dir, 'data');

  return {
    data,
    setUsage(session, week = 10, reset = '6:40pm') {
      fs.writeFileSync(path.join(dir, 'usage.txt'),
        `Current session: ${session}% used · 1h of 5h · resets Dec 25, ${reset} (UTC)\n` +
        `Current week (all models): ${week}% used · day 6 of 7 · resets Dec 26, 7pm (UTC)\n`);
    },
    setRaw: (text) => fs.writeFileSync(path.join(dir, 'usage.txt'), text),
    run(...args) {
      const r = spawnSync(process.execPath, [CLI, ...args, '--data', data, '--session', 's1'], { env, encoding: 'utf8' });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
  };
}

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

test('the weekly limit counts too', (t) => {
  const c = setup(t);
  c.setUsage(5, 10);
  c.run('start', '--type', 'fix', '--size', 'small');
  c.setUsage(6, 96);
  assert.match(c.run('step').out, /status: STOP/);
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
