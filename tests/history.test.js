'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../scripts/history');
const { TYPES, SIZES } = require('../scripts/estimator');
const { setup } = require('./helpers');

const MINUTE = 60_000;
const MTOK = 1_000_000;

test('weighs tokens by model and kind', () => {
  const units = (model, usage) => Math.round(h.unitsOf(model, usage) * 1000) / 1000;
  assert.equal(units('claude-opus-5-6', { input_tokens: MTOK, output_tokens: MTOK }), 24);
  assert.equal(units('claude-opus-5-6', { cache_read_input_tokens: MTOK }), 0.2);
  assert.equal(units('claude-sonnet-5-6', { cache_creation_input_tokens: MTOK, cache_creation: { ephemeral_1h_input_tokens: MTOK } }), 4);
  assert.equal(units('claude-sonnet-5-6', { cache_creation_input_tokens: MTOK }), 2.5);
  assert.equal(units('claude-haiku-5-5', { input_tokens: 50_000 }), 0.005);
  assert.equal(units('claude-haiku-5-5', { input_tokens: 200_000 }), 0.1);
  assert.equal(units('<synthetic>', { output_tokens: MTOK }), 0);
});

test('takes only what a person typed, without pasted or system text', () => {
  const user = (content, extra) => h.promptText({ type: 'user', message: { content }, ...extra });
  assert.equal(user('fix  the\nlogin'), 'fix the login');
  assert.equal(user([{ type: 'text', text: 'and this' }]), 'and this');
  assert.equal(user([{ type: 'tool_result', content: 'x' }]), null);
  assert.equal(user('look <pasted_content id="1">secret</pasted_content> here'), 'look here');
  assert.equal(user('<command-name>/cfo:plan</command-name><command-args>build it</command-args>'), '/cfo:plan build it');
  for (const extra of [{ isMeta: true }, { isSidechain: true }, { isCompactSummary: true }, { origin: { kind: 'peer' } }]) {
    assert.equal(user('text', extra), null);
  }
});

test('splits sessions into requests and leaves out the running one', () => {
  const work = (session, at, n) => Array.from({ length: n }, () => ({ session, at, model: 'claude-opus-5-6', units: 1 }));
  const items = h.splitRequests({
    prompts: [
      { session: 'a', at: 10, text: 'first' }, { session: 'a', at: 20, text: 'second' }, { session: 'a', at: 30, text: 'no work' },
      { session: 'b', at: 100, text: 'newer' }, { session: 'now', at: 200, text: 'running' }, { session: 'q', at: 5, text: 'a question' },
    ],
    responses: [...work('a', 11, 3), ...work('a', 21, 4), ...work('b', 101, 5), ...work('now', 201, 9), ...work('q', 6, 1)],
  }, 'now');
  assert.deepEqual(items.map((i) => [i.id, i.text, i.units]), [[1, 'newer', 5], [2, 'first', 3], [3, 'second', 4]]);
});

test('shows only the end of a very long session', () => {
  const session = 'a';
  const count = h.MAX_PROMPTS + 30;
  const prompts = Array.from({ length: count }, (_, i) => ({ session, at: 10 * i, text: `request ${i}` }));
  const responses = prompts.map((p) => ({ session, at: p.at + 1, model: 'claude-opus-5-6', units: 1 }));
  const items = h.splitRequests({ prompts, responses }, 'now');
  assert.equal(items.length, h.MAX_PROMPTS);
  assert.equal(items.at(-1).text, `request ${count - 1}`);
});

test('reads recent sessions with their subagents, and old ones only while the list is short', (t) => {
  const root = path.join(setup(t).dir, 'projects');
  const log = (file, prompts, daysAgo) => {
    const at = new Date(Date.now() - daysAgo * 24 * 60 * MINUTE);
    const session = file.split('/')[1].replace('.jsonl', '');
    const lines = Array.from({ length: prompts }, (_, i) => ({ type: 'user', uuid: `${file}-${i}`, message: { content: 'do it' } }));
    lines.push({ type: 'assistant', message: { id: file, model: 'claude-opus-5-6', usage: { output_tokens: 1 } } });
    lines.push({ type: 'user', uuid: `${file}-tool`, message: { content: [{ type: 'tool_result', content: 'x' }] } });
    const text = lines.map((l) => JSON.stringify({ sessionId: session, timestamp: at.toISOString(), ...l })).join('\n');
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    fs.utimesSync(full, at, at);
  };
  log('p/new.jsonl', 5, 0);
  log('p/new/subagents/agent-1.jsonl', 0, 0);
  log('p/week.jsonl', 400, 7);
  log('q/month.jsonl', 5, 30);

  const day = 24 * 60 * MINUTE;
  const count = (since) => {
    const logs = h.readLogs({ root, since });
    return [logs.prompts.length, logs.responses.length];
  };
  assert.deepEqual(count(Date.now() - day), [405, 3], 'the oldest session is not needed');
  assert.deepEqual(count(Date.now() - 60 * day), [410, 4], 'everything since the given time is read');
});

test('calibrates from the current window only, and not from too little usage', () => {
  const end = 100 * 60 * MINUTE;
  const responses = [{ at: end - 10 * MINUTE, units: 30 }, { at: end - 6 * 60 * MINUTE, units: 999 }];
  assert.deepEqual(h.calibrate(responses, { used: 10, resetsAt: end }), { unitsPerPercent: 3, error: 5 });
  assert.match(h.calibrate(responses, { used: 4, resetsAt: end }).reason, /only 4%/);
  assert.match(h.calibrate([], { used: 10, resetsAt: end }).reason, /no work/);
  assert.match(h.calibrate(responses, { used: 10, resetsAt: null }).reason, /reset time/);
});

test('labels become costs, and wrong labels are refused', () => {
  const item = (id, session, units) => ({ id, session, at: 0, units, models: { 'claude-opus-5-6': units } });
  const items = [item(1, 'a', 10), item(2, 'a', 5), item(3, 'b', 2)];
  const records = h.applyLabels('1-2=feature/large, 3=skip', items, 2);
  assert.deepEqual(records.map((r) => [r.type, r.size, r.spent, r.source, r.model]), [['feature', 'large', 7.5, 'history', 'claude-opus-5-6']]);
  for (const bad of ['1=feature', '9=skip', '1=magic/small', '1=fix/huge', '2-3=fix/small', '1=skip 1=skip', '2-1=skip', 'hello']) {
    assert.throws(() => h.applyLabels(bad, items, 2), bad);
  }
});

test('the whole way: logs, list, labels, estimate, and no text is saved', (t) => {
  const c = setup(t);
  const now = Date.now();
  const at = new Date(now + 60 * MINUTE);
  const month = at.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const time = `${at.getUTCHours() % 12 || 12}:${String(at.getUTCMinutes()).padStart(2, '0')}${at.getUTCHours() < 12 ? 'am' : 'pm'}`;
  c.setRaw(`Current session: 10% used · 4h of 5h · resets ${month} ${at.getUTCDate()}, ${time} (UTC)\n`);

  const line = (minutes, entry) => JSON.stringify({ sessionId: 'old', timestamp: new Date(now - minutes * MINUTE).toISOString(), ...entry });
  const lines = [line(60, { type: 'user', uuid: 'u1', message: { content: 'build the very private thing' } })];
  for (let i = 0; i < 6; i++) {
    const response = line(50 - i, { type: 'assistant', message: { id: `m${i}`, model: 'claude-opus-5-6', usage: { output_tokens: 1000 } } });
    lines.push(response, response); // the logs repeat a response for each of its parts
  }
  const project = path.join(c.dir, 'config', 'projects', 'p');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'old.jsonl'), lines.join('\n') + '\nbroken line\n');
  c.env.CLAUDE_CONFIG_DIR = path.join(c.dir, 'config');

  // All the work of the window is in this one task, so it cost all of the 10%.
  assert.match(c.run('history').out, /1 \| 10\.0% \| claude-opus-5-6 \| build the very private thing/);
  assert.equal(c.run('history-save', '--labels', '1=magic/large').code, 2);
  assert.match(c.run('history-save', '--labels', '1=feature/large').out, /feature\/large: about 10%/);

  const saved = fs.readdirSync(c.data).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(path.join(c.data, f), 'utf8')).join('');
  assert.doesNotMatch(saved, /private/);
  assert.match(c.run('start', '--type', 'feature', '--size', 'large').out, /about 10% .*1 from past conversations, rough/);
});

test('the init skill names exactly the types and sizes the script accepts', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'skills', 'init', 'SKILL.md'), 'utf8');
  const listed = (name) => [...text.split(`**${name}:**`)[1].split('\n-')[0].split('\n\n')[0].matchAll(/`(\w+)`/g)].map((m) => m[1]);
  assert.deepEqual(listed('Types'), TYPES);
  assert.deepEqual(listed('Sizes'), SIZES);
});
