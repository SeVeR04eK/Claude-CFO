'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { decide, needsRefresh } = require('../scripts/hook');
const { openStorage } = require('../scripts/storage');
const { setup } = require('./helpers');

const NOW = Date.parse('2026-12-25T13:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const reading = (session, week = 10, extra = {}) => ({
  ok: true,
  readAt: NOW - MINUTE,
  session: { used: session, resetsText: '6:40pm', resetsAt: NOW + 4 * HOUR },
  week: { used: week, resetsText: 'Dec 26, 7pm', resetsAt: NOW + 30 * HOUR },
  ...extra,
});
const prompt = { hook_event_name: 'UserPromptSubmit', session_id: 's1' };
const text = (result) => result.output?.additionalContext;

test('silent below the first threshold, then one warning per level', () => {
  let warned = null;
  const seen = [];
  for (const used of [10, 79, 80, 85, 91, 92, 96, 99]) {
    const result = decide(prompt, { usage: reading(used), task: null, warned, now: NOW });
    warned = result.warned;
    seen.push(Boolean(result.output));
  }
  assert.deepEqual(seen, [false, false, true, false, true, false, true, false]);
});

test('uses the limit of the running task', () => {
  const task = { max: 50, maxWeek: 100 };
  const result = decide(prompt, { usage: reading(41), task, warned: null, now: NOW });
  assert.match(text(result), /41% used of the 50% the user allowed.*run its step command.*or finish it/);
  assert.equal(decide(prompt, { usage: reading(41), task: null, warned: null, now: NOW }).output, undefined);
});

test('a new window or a new limit starts the warnings over', () => {
  const { warned } = decide(prompt, { usage: reading(82), task: null, warned: null, now: NOW });
  const later = reading(83);
  later.session.resetsAt += 5 * HOUR;
  assert.match(text(decide(prompt, { usage: later, task: null, warned, now: NOW })), /83%/);
  assert.match(text(decide(prompt, { usage: reading(82), task: { max: 90, maxWeek: 100 }, warned, now: NOW })), /90%/);
});

test('the weekly limit warns by itself', () => {
  assert.match(text(decide(prompt, { usage: reading(5, 96), task: null, warned: null, now: NOW })), /weekly limit: 96%.*Stop/);
});

test('blocks subagents only once a limit is reached', () => {
  const launch = { hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's1' };
  assert.deepEqual(decide(launch, { usage: reading(94), task: null, warned: null, now: NOW }), {});
  const { output } = decide(launch, { usage: reading(95), task: null, warned: null, now: NOW });
  assert.equal(output.permissionDecision, 'deny');
  assert.match(output.permissionDecisionReason, /5-hour limit: 95% used/);
});

test('runs for tools that can use much of a limit, and only for those', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8'));
  const runsFor = (event, tool) => {
    const { matcher } = hooks[event][0];
    // Claude Code compares plain lists by name and uses everything else as a regular expression.
    return /^[\w|]+$/.test(matcher) ? matcher.split('|').includes(tool) : new RegExp(matcher).test(tool);
  };
  for (const tool of ['Agent', 'Task', 'Workflow']) {
    assert.ok(runsFor('PreToolUse', tool), tool);
    assert.ok(runsFor('PostToolUse', tool), tool);
  }
  for (const tool of ['Edit', 'Bash', 'PowerShell', 'WebSearch', 'mcp__github__search']) {
    assert.ok(!runsFor('PreToolUse', tool), tool);
    assert.ok(runsFor('PostToolUse', tool), tool);
  }
  for (const tool of ['Read', 'Grep', 'TaskCreate', 'TodoWrite', 'ListAgents']) {
    assert.ok(!runsFor('PreToolUse', tool), tool);
    assert.ok(!runsFor('PostToolUse', tool), tool);
  }
});

test('a subagent only hears about the last level', () => {
  const inside = { hook_event_name: 'PostToolUse', tool_name: 'Bash', session_id: 's1', agent_id: 'a1' };
  assert.equal(decide(inside, { usage: reading(91), task: null, warned: null, now: NOW }).output, undefined);
  assert.match(text(decide(inside, { usage: reading(95), task: null, warned: null, now: NOW })), /end your turn with a handoff/);
});

test('old readings and finished windows neither warn nor block', () => {
  const launch = { hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's1' };
  const old = reading(99, 10, { readAt: NOW - 16 * MINUTE });
  const over = reading(99);
  over.session.resetsAt = NOW - 1;
  for (const usage of [old, over, null, { ok: false, readAt: NOW }]) {
    assert.deepEqual(decide(launch, { usage, task: null, warned: null, now: NOW }), {});
  }
});

test('refreshes every 3 minutes, more often near a limit, and rarely after a failure', () => {
  const aged = (used, minutes) => reading(used, 10, { readAt: NOW - minutes * MINUTE });
  assert.equal(needsRefresh(null, null, NOW), true);
  assert.equal(needsRefresh(aged(10, 2), null, NOW), false);
  assert.equal(needsRefresh(aged(10, 4), null, NOW), true);
  assert.equal(needsRefresh(aged(85, 2), null, NOW), true);
  assert.equal(needsRefresh({ ok: false, readAt: NOW - 9 * MINUTE }, null, NOW), false);
  assert.equal(needsRefresh({ ok: false, readAt: NOW - 11 * MINUTE }, null, NOW), true);
});

test('the real hook refreshes in the background, then warns and blocks', async (t) => {
  const c = setup(t);
  const at = new Date(Date.now() + 2 * HOUR);
  const month = at.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const reset = `${month} ${at.getUTCDate()}, ${at.getUTCHours() % 12 || 12}${at.getUTCHours() < 12 ? 'am' : 'pm'} (UTC)`;
  c.setRaw(`Current session: 96% used · 3h of 5h · resets ${reset}\n`);

  const first = c.hook('UserPromptSubmit');
  assert.deepEqual([first.code, first.out, first.err], [0, '', '']);

  const usageFile = path.join(c.data, 'usage.json');
  const lock = path.join(c.data, 'refresh.lock');
  for (let i = 0; i < 100 && !(fs.existsSync(usageFile) && !fs.existsSync(lock)); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(JSON.parse(fs.readFileSync(usageFile, 'utf8')).session.used, 96);
  const cwd = fs.readFileSync(path.join(c.dir, 'cwd.txt'), 'utf8').trim();
  assert.equal(path.basename(cwd), 'data', 'does not run in the project folder');

  const warning = JSON.parse(c.hook('PostToolUse', { tool_name: 'Bash' }).out).hookSpecificOutput;
  assert.equal(warning.hookEventName, 'PostToolUse');
  assert.match(warning.additionalContext, /96% used/);
  assert.equal(c.hook('PostToolUse', { tool_name: 'Bash' }).out, '', 'warns only once');
  assert.match(c.hook('PreToolUse', { tool_name: 'Agent' }).out, /"permissionDecision":"deny"/);
});

test('hooks of parallel tools give a warning only once', async (t) => {
  const c = setup(t);
  const now = Date.now();
  openStorage(c.data).saveUsage({ ...reading(96), readAt: now, session: { used: 96, resetsText: 'soon', resetsAt: now + HOUR } });
  const outputs = await Promise.all(
    Array.from({ length: 5 }, () => new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'hook.js')], { env: c.env });
      let out = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.on('close', () => resolve(out));
      child.stdin.end(JSON.stringify({ session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Bash' }));
    }))
  );
  assert.equal(outputs.filter(Boolean).length, 1);
});

test('bad input is ignored silently', (t) => {
  const c = setup(t);
  c.setUsage(5);
  assert.deepEqual(Object.values(c.hook('UserPromptSubmit', { session_id: undefined })), [0, '', '']);
});

test('saving works while other processes read and write the same file', async (t) => {
  const c = setup(t);
  openStorage(c.data).saveUsage({ used: 0 });
  const code = `
    const store = require(${JSON.stringify(path.join(__dirname, '..', 'scripts', 'storage'))}).openStorage(process.argv[1]);
    for (let i = 0; i < 40; i++) {
      store.saveUsage({ used: i });
      if (!store.readUsage()) process.exit(3);
    }`;
  const codes = await Promise.all(
    Array.from({ length: 3 }, () => new Promise((resolve) => {
      spawn(process.execPath, ['-e', code, c.data], { stdio: 'ignore' }).on('close', resolve);
    }))
  );
  assert.deepEqual(codes, [0, 0, 0]);
  assert.deepEqual(fs.readdirSync(c.data), ['usage.json'], 'no temporary files are left');
});

test('one refresh at a time, an abandoned lock expires, and old sessions are removed', (t) => {
  const c = setup(t);
  const store = openStorage(c.data);
  assert.equal(store.lockRefresh(Date.now()), true);
  assert.equal(store.lockRefresh(Date.now()), false);
  assert.equal(store.lockRefresh(Date.now() + 3 * MINUTE), true);
  store.unlockRefresh();

  store.saveTask('old', {});
  store.addCost({ spent: 1 });
  store.prune(Date.now() + 24 * HOUR);
  assert.notEqual(store.readTask('old'), null);
  store.prune(Date.now() + 8 * 24 * HOUR);
  assert.equal(store.readTask('old'), null);
  assert.equal(store.readCosts().length, 1);
});
