'use strict';
// First estimates from past conversations. The logs hold token counts but no limit
// percentages, so tokens are weighted into units, and the current 5-hour window shows
// how many units make 1%. This is rough, and measured tasks replace it over time.
//
// The text of a conversation is only shown to Claude for labelling. It is never saved.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TYPES, SIZES } = require('./estimator');

const WINDOW = 5 * 3_600_000;
const MIN_USED = 5; // below this, rounding to whole percent distorts the result too much
const MIN_RESPONSES = 5; // shorter sessions are questions, not tasks
const MAX_PROMPTS = 120; // keeps the list short enough to read at a reasonable cost
const ENOUGH_PROMPTS = 3 * MAX_PROMPTS; // many of them turn out to be questions or without work
const EXCERPT = 160;

// Relative weights of [input, cache read], taken from the API price list, because the
// weights the limits really use are not published. The first match counts.
// Output weighs 5x the input for every model, cache writes 1.25x (5 min) or 2x (1 hour).
const WEIGHTS = [
  [/fable-5-2|mythos-5-2/, 8, 0.2],
  [/fable-5-1|mythos-5-1/, 10, 0.25],
  [/fable|mythos/, 10, 1],
  [/opus-5-[56]/, 4, 0.2],
  [/opus/, 5, 0.5],
  [/sonnet-5-[56]/, 2, 0.1],
  [/sonnet-5/, 2, 0.2],
  [/sonnet/, 3, 0.3],
  [/haiku-5/, 0.1, 0.01],
  [/haiku/, 1, 0.1],
];

function unitsOf(model, usage) {
  const match = WEIGHTS.find(([pattern]) => pattern.test(model || ''));
  if (!match) return 0;
  const [, input, cacheRead] = match;
  const read = usage.cache_read_input_tokens || 0;
  const written = usage.cache_creation_input_tokens || 0;
  const hourly = usage.cache_creation?.ephemeral_1h_input_tokens || 0;
  const fresh = usage.input_tokens || 0;
  // Haiku 5.5 weighs five times as much when the prompt is over 100,000 tokens.
  const long = /haiku-5/.test(model) && fresh + read + written > 100_000 ? 5 : 1;
  return (
    (long *
      (fresh * input +
        read * cacheRead +
        (written - hourly) * input * 1.25 +
        hourly * input * 2 +
        (usage.output_tokens || 0) * input * 5)) /
    1e6
  );
}

function promptText(entry) {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary || entry.isSidechain) return null;
  if (entry.origin && entry.origin.kind !== 'human') return null;
  const content = entry.message?.content;
  const text = Array.isArray(content)
    ? content.filter((c) => c.type === 'text').map((c) => c.text).join(' ')
    : content;
  if (typeof text !== 'string') return null;
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  const plain = command
    ? `${command[1]} ${args ? args[1] : ''}`
    : text.replace(/<([a-z_-]+)[^>]*>[\s\S]*?<\/\1>/g, ' '); // pasted text, reminders, command output
  return plain.replace(/\s+/g, ' ').trim() || null;
}

const logRoot = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

function logFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return logFiles(file);
    return entry.name.endsWith('.jsonl') ? [file] : [];
  });
}

// One group of files per session, latest first: <project>/<session>.jsonl and the logs of its
// subagents in <project>/<session>/.
function sessionGroups(root) {
  const groups = new Map();
  for (const file of logFiles(root)) {
    const [project, name] = path.relative(root, file).split(path.sep);
    const key = path.join(project, (name || '').replace(/\.jsonl$/, ''));
    const group = groups.get(key) || { files: [], changedAt: 0 };
    group.files.push(file);
    group.changedAt = Math.max(group.changedAt, fs.statSync(file).mtimeMs);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.changedAt - a.changedAt);
}

// Most of a log is the output of tools, so those lines are skipped before the slow parsing.
// Reading bytes also works for logs that are too long for one string.
function* entriesOf(file) {
  const bytes = fs.readFileSync(file);
  for (let start = 0; start < bytes.length; ) {
    const found = bytes.indexOf(10, start);
    const end = found < 0 ? bytes.length : found;
    const line = bytes.subarray(start, end);
    start = end + 1;
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    if (line.includes('"type":"tool_result"')) continue;
    try {
      yield JSON.parse(line.toString('utf8'));
    } catch {
      // a damaged line, or one that is still being written
    }
  }
}

// Logs can hold gigabytes. Reads everything since the given time, which calibrating needs, and
// from older sessions only as many as fit in the list.
function readLogs({ root = logRoot(), since = 0 } = {}) {
  // Keyed by ID, because one response spans several lines and resumed sessions repeat old ones.
  const responses = new Map();
  const prompts = new Map();
  for (const { files, changedAt } of sessionGroups(root)) {
    if (changedAt < since && prompts.size > ENOUGH_PROMPTS) break;
    for (const file of files) {
      for (const entry of entriesOf(file)) {
        const at = Date.parse(entry.timestamp);
        if (!at || !entry.sessionId) continue;
        if (entry.type === 'assistant' && entry.message?.usage) {
          const { id, model, usage } = entry.message;
          responses.set(id, { session: entry.sessionId, at, model, units: unitsOf(model, usage) });
        } else {
          const text = promptText(entry);
          if (text) prompts.set(entry.uuid, { session: entry.sessionId, at, text });
        }
      }
    }
  }
  return { responses: [...responses.values()], prompts: [...prompts.values()] };
}

// One item per request: the request and all the work until the next one.
function splitRequests({ responses, prompts }, currentSession) {
  const sessions = new Map();
  const of = (id) => sessions.get(id) || sessions.set(id, { prompts: [], responses: [] }).get(id);
  for (const p of prompts) of(p.session).prompts.push(p);
  for (const r of responses) of(r.session).responses.push(r);
  sessions.delete(currentSession); // still running, so its cost is not known yet

  const result = [];
  for (const [session, s] of sessions) {
    if (s.responses.length < MIN_RESPONSES) continue;
    s.prompts.sort((a, b) => a.at - b.at);
    const items = s.prompts.map((p) => ({ session, at: p.at, text: p.text, units: 0, models: {} }));
    for (const r of s.responses) {
      const item = items.findLast((i) => i.at <= r.at);
      if (!item) continue;
      item.units += r.units;
      item.models[r.model] = (item.models[r.model] || 0) + r.units;
    }
    const worked = items.filter((i) => i.units > 0);
    // Of a very long session only the end fits. Longer output would be cut off, and then
    // Claude would label requests that it can't see.
    if (worked.length) result.push(worked.slice(-MAX_PROMPTS));
  }
  // Newest sessions first, whole sessions only, until the list is long enough.
  result.sort((a, b) => b[0].at - a[0].at);
  const chosen = [];
  for (const items of result) {
    if (chosen.length + items.length > MAX_PROMPTS) break;
    chosen.push(...items);
  }
  return chosen.map((item, i) => ({ id: i + 1, ...item }));
}

// How many units make 1% of the 5-hour limit, or a reason why that can't be told yet.
function calibrate(responses, session) {
  if (!session.resetsAt) return { reason: 'the reset time of the 5-hour window could not be read' };
  if (session.used < MIN_USED) {
    return { reason: `only ${session.used}% of the 5-hour window is used, and at least ${MIN_USED}% is needed` };
  }
  const start = windowStart(session.resetsAt);
  const units = responses.filter((r) => r.at >= start && r.at < session.resetsAt).reduce((sum, r) => sum + r.units, 0);
  if (!units) return { reason: 'the logs show no work in the current 5-hour window' };
  return { unitsPerPercent: units / session.used, error: Math.round(50 / session.used) };
}

const topModel = (models) => Object.entries(models).sort((a, b) => b[1] - a[1])[0][0];

// "1-3=feature/large 4=skip" -> records without any text of the conversation.
function applyLabels(labels, items, unitsPerPercent) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const taken = new Set();
  return labels.trim().split(/[\s,]+/).flatMap((label) => {
    const m = /^(\d+)(?:-(\d+))?=(?:(skip)|([a-z]+)\/([a-z]+))$/.exec(label);
    if (!m) throw new Error(`"${label}" must look like 4=fix/small, 1-3=feature/large or 5=skip`);
    const [first, last] = [Number(m[1]), Number(m[2] || m[1])];
    if (last < first || last - first > MAX_PROMPTS * 10) throw new Error(`"${label}" is not a valid range`);
    const group = [];
    for (let id = first; id <= last; id++) {
      if (!byId.has(id)) throw new Error(`"${label}": there is no request ${id}`);
      if (taken.has(id)) throw new Error(`"${label}": request ${id} is already labelled`);
      taken.add(id);
      group.push(byId.get(id));
    }
    if (m[3]) return [];
    if (!TYPES.includes(m[4])) throw new Error(`"${label}": the type must be one of ${TYPES.join(', ')}`);
    if (!SIZES.includes(m[5])) throw new Error(`"${label}": the size must be one of ${SIZES.join(', ')}`);
    if (new Set(group.map((i) => i.session)).size > 1) throw new Error(`"${label}" covers more than one session`);

    const models = {};
    for (const item of group) for (const [k, v] of Object.entries(item.models)) models[k] = (models[k] || 0) + v;
    const units = group.reduce((sum, i) => sum + i.units, 0);
    return [{
      source: 'history',
      at: new Date(group[0].at).toISOString(),
      type: m[4],
      size: m[5],
      model: topModel(models),
      status: 'done',
      exact: true,
      spent: Math.round((units / unitsPerPercent) * 10) / 10,
    }];
  });
}

const excerpt = (text) => (text.length > EXCERPT ? `${text.slice(0, EXCERPT)}...` : text);

// When the window that ends at the given time began.
const windowStart = (resetsAt) => resetsAt - WINDOW;

module.exports = { MAX_PROMPTS, windowStart, unitsOf, promptText, readLogs, splitRequests, calibrate, applyLabels, topModel, excerpt };
