#!/usr/bin/env node
'use strict';
// Entry point for the skills:
//   cli.js check
//   cli.js start  --type <type> --size <size> [--max N | --keep N] [--max-week N] [--model ID]
//   cli.js step
//   cli.js finish --status done|stopped
//   cli.js report                             costs per kind of task, and how good the estimates were
//   cli.js history                            list past requests for labelling
//   cli.js history-save --labels "1-3=feature/large 4=skip"
// Every command also needs --data <folder>, and all but check and report need --session <id>.
//
// Exit code 0 covers "usage can't be read" too, so a broken check never blocks work.
// Exit code 2 means the command itself was wrong.

const { parseArgs } = require('node:util');
const { readUsage } = require('./usage');
const budget = require('./budget');
const { TYPES, SIZES, estimate } = require('./estimator');
const { openStorage } = require('./storage');
const history = require('./history');
const { report } = require('./report');

const COMMANDS = ['check', 'start', 'step', 'finish', 'report', 'history', 'history-save'];
const NEXT = {
  ok: 'Continue with the next step.',
  warn: 'Create or update HANDOFF.md now. Do the essential steps only, and ask the user before starting anything large.',
  finish: 'Finish the current step only. Keep steps small, check after each one, start no subagents or long runs.',
  stop: 'Stop now. Complete HANDOFF.md, run finish --status stopped, and tell the user when the limit resets.',
};
const NEXT_AT_START = {
  warn: 'Do the essential steps only, and keep HANDOFF.md up to date from the first step on.',
  finish: 'Only a small task is still safe. Ask the user whether to start it now or after the reset.',
};
const VERDICT = {
  fits: 'FITS. Do the whole task.',
  likely: 'LIKELY FITS, but fewer than three similar tasks were measured. Do the most valuable steps first.',
  tight: 'TIGHT. It usually fits, but not always. Do the most valuable steps first.',
  'too-big': 'TOO BIG. Tell the user, and agree on a smaller scope, a split or a later start before doing any work.',
  unknown: 'UNKNOWN. No similar task has been measured yet. Do the most valuable step first, then judge from its cost.',
  blocked: 'BLOCKED. The limit is already reached, so no task was started. Tell the user the numbers and the reset time.',
};

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}

function carryOn(reason) {
  console.log(`usage: unavailable, ${reason}`);
  console.log('next: Carry on without a budget, and tell the user that usage could not be checked.');
}

function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (d) return `${d}d ${h}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function describe(name, window, now) {
  if (!window) return `${name}: no reading`;
  if (window.resetsAt) return `${name}: ${window.used}% used, resets in ${duration(window.resetsAt - now)} (${window.resetsText})`;
  return `${name}: ${window.used}% used${window.resetsText ? `, resets ${window.resetsText}` : ''}`;
}

function printUsage(usage) {
  console.log(describe('5h', usage.session, usage.readAt));
  console.log(describe('week', usage.week, usage.readAt));
  for (const w of usage.perModel) console.log(describe(`week, ${w.scope} only`, w, usage.readAt));
}

// The task's level is set by whichever window is closest to its limit.
const levelFor = (usage, task) =>
  budget.worst('ok', ...budget.currentLimits(usage, task, usage.readAt).map((l) => l.level));

function limitLine(name, max) {
  const t = budget.thresholds(max);
  return `limit ${name}: ${max}% (warn ${t.warn}%, finish ${t.finish}%, stop ${t.stop}%)`;
}

function check(usage, store, args) {
  printUsage(usage);
  const task = args.session && store.readTask(args.session);
  if (task) console.log(`${limitLine('5h', task.max)}, set by the current ${task.size} ${task.type} task`);
}

// What waiting for the next 5-hour window would change.
function waitingLine(usage, max, expected) {
  const work = budget.allocate(0, max).work;
  const enough = expected ? (expected.high <= work ? ', enough for this task' : ', still not enough to be sure') : '';
  return `waiting: the 5h window resets in ${duration(usage.session.resetsAt - usage.readAt)}, and then has ${work}% for work${enough}`;
}

const countText = ({ measured, fromHistory }) =>
  [measured && `${measured} measured`, fromHistory && `${fromHistory} from past conversations, rough`]
    .filter(Boolean)
    .join(' and ');

function start(usage, store, args) {
  const { max, maxWeek } = args;
  const room = budget.allocate(usage.session.used, max);
  const expected = estimate([...store.readCosts(), ...store.readHistory()], args);
  const level = levelFor(usage, args);
  const result = budget.verdict(level, room.work, expected);

  printUsage(usage);
  console.log(limitLine('5h', max));
  console.log(limitLine('week', maxWeek));
  console.log(`room: ${room.available}% (${room.work}% for work, ${room.reserve}% reserved for tests and the handoff)`);
  console.log(
    expected
      ? `estimate: ${budget.about(expected.typical)} (range ${expected.low}-${expected.high}%, ${countText(expected)}, ${expected.basis})`
      : 'estimate: none yet'
  );
  console.log(`verdict: ${VERDICT[result]}`);
  // A new 5-hour window doesn't help against a weekly limit.
  const weekFull = budget.currentLimits(usage, args, usage.readAt).some((l) => l.key !== 'session' && l.level === 'stop');
  if (['blocked', 'too-big', 'tight'].includes(result) && usage.session.resetsAt && !weekFull) {
    console.log(waitingLine(usage, max, expected));
  }
  if (result === 'blocked') return;
  if (level !== 'ok') {
    console.log(`status: ${level.toUpperCase()}`);
    console.log(`next: ${NEXT_AT_START[level]}`);
  }

  const unfinished = store.readTask(args.session);
  if (unfinished) {
    recordCost(store, advance(unfinished, usage), 'stopped', usage);
    console.log(`note: the ${unfinished.size} ${unfinished.type} task before this one was never finished, so it was saved as stopped`);
  }
  store.saveTask(args.session, {
    startedAt: usage.readAt,
    type: args.type,
    size: args.size,
    model: args.model || null,
    max,
    maxWeek,
    workEnd: room.workEnd,
    estimate: expected ? expected.typical : null,
    last: { session: usage.session, week: usage.week },
    total: { session: { spent: 0, exact: true }, week: { spent: 0, exact: true } },
  });
}

// Moves the task's running totals forward to the new reading.
function advance(task, usage) {
  const session = budget.addSpent(task.total.session, task.last.session, usage.session);
  const week = budget.addSpent(task.total.week, task.last.week, usage.week);
  return {
    ...task,
    workEnd: session.reset ? budget.allocate(usage.session.used, task.max).workEnd : task.workEnd,
    last: { session: usage.session, week: usage.week },
    total: {
      session: { spent: session.spent, exact: session.exact },
      week: { spent: week.spent, exact: week.exact },
    },
    reset: session.reset,
  };
}

const spentText = ({ spent, exact }) => (exact ? budget.percent(spent) : `at least ${spent}%`);

function step(usage, store, args) {
  const before = store.readTask(args.session);
  if (!before) fail('no task is running in this session, run start first');
  const task = advance(before, usage);
  store.saveTask(args.session, task);

  const level = levelFor(usage, task);
  const workLeft = Math.max(0, task.workEnd - usage.session.used);
  printUsage(usage);
  if (task.reset) console.log('note: the 5h window reset during this task, so the limit now applies to the new window');
  console.log(`spent on this task: ${spentText(task.total.session)}, left for work: ${workLeft}%`);
  console.log(`status: ${level.toUpperCase()}`);
  const wrapUp = !workLeft && (level === 'ok' || level === 'warn');
  console.log(`next: ${wrapUp ? 'The work share is used up. Run the tests and wrap up with what is done. ' : ''}${wrapUp && level === 'ok' ? '' : NEXT[level]}`.trim());
}

function recordCost(store, task, status, usage) {
  store.addCost({
    at: new Date(usage.readAt).toISOString(),
    type: task.type,
    size: task.size,
    model: task.model,
    status,
    spent: task.total.session.spent,
    exact: task.total.session.exact,
    spentWeek: task.total.week.spent,
    exactWeek: task.total.week.exact,
    estimate: task.estimate,
    minutes: Math.round((usage.readAt - task.startedAt) / 60_000),
  });
}

function finish(usage, store, args) {
  const before = store.readTask(args.session);
  if (!before) fail('no task is running in this session, nothing to finish');
  const task = advance(before, usage);
  recordCost(store, task, args.status, usage);
  store.clearTask(args.session);

  printUsage(usage);
  const guess = task.estimate === null ? 'no estimate' : `estimated ${budget.percent(task.estimate)}`;
  console.log(`cost: ${spentText(task.total.session)} of the 5h limit (${guess}), ${spentText(task.total.week)} of the week`);
  const counts = args.status === 'done' && task.total.session.exact;
  console.log(counts ? 'saved: will be used for future estimates' : 'saved: not used for estimates, because it is a partial measurement');
}

function listHistory(usage, store, args) {
  const logs = history.readLogs({ since: history.windowStart(usage.session.resetsAt) });
  const scale = history.calibrate(logs.responses, usage.session);
  if (scale.reason) {
    console.log(`history: can't be measured yet, because ${scale.reason}`);
    console.log('next: Tell the user why, and that /cfo:init will work later in a 5-hour window.');
    return;
  }
  const items = history.splitRequests(logs, args.session);
  if (!items.length) {
    console.log('history: no past conversations with enough work in them');
    return;
  }
  // Only the numbers are saved. The text below is shown once and forgotten.
  store.saveScan({ unitsPerPercent: scale.unitsPerPercent, items: items.map(({ text, ...numbers }) => numbers) });

  console.log(`history: ${items.length} requests, newest session first. Costs are off by ${scale.error}% or more.`);
  let session = null;
  for (const item of items) {
    if (item.session !== session) {
      session = item.session;
      console.log(`\nsession of ${new Date(item.at).toISOString().slice(0, 10)}`);
    }
    const cost = (item.units / scale.unitsPerPercent).toFixed(1);
    console.log(`${item.id} | ${cost}% | ${history.topModel(item.models)} | ${history.excerpt(item.text)}`);
  }
}

function saveHistory(store, args) {
  const scan = store.readScan();
  if (!scan) fail('there is no list to label, run history first');
  let records;
  try {
    records = history.applyLabels(args.labels, scan.items, scan.unitsPerPercent);
  } catch (e) {
    fail(e.message);
  }
  store.saveHistory(records);
  store.clearScan();
  console.log(`saved: ${records.length} past tasks`);
  for (const type of TYPES) {
    for (const size of SIZES) {
      const e = estimate(records.filter((r) => r.type === type), { type, size });
      if (e && e.basis.startsWith('same type')) {
        console.log(`${type}/${size}: ${budget.about(e.typical)} (range ${e.low}-${e.high}%, ${e.fromHistory} tasks)`);
      }
    }
  }
}

function readArgs(argv) {
  const string = { type: 'string' };
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      data: string, session: string, type: string, size: string, model: string,
      max: string, keep: string, 'max-week': string, status: string, labels: string,
    },
  });
  const [command, ...extra] = positionals;
  if (extra.length) throw new Error(`unexpected "${extra.join(' ')}"`);
  if (!COMMANDS.includes(command)) throw new Error(`command must be one of: ${COMMANDS.join(', ')}`);
  // A leftover "${...}" means Claude Code did not fill in the variable.
  for (const name of ['data', 'session']) {
    if (values[name]?.includes('${')) throw new Error(`--${name} was not filled in: ${values[name]}`);
  }
  if (!values.data) throw new Error('--data is required');
  if (!['check', 'report'].includes(command) && !values.session) throw new Error('--session is required');

  const oneOf = (name, allowed) => {
    if (!allowed.includes(values[name])) throw new Error(`--${name} must be one of: ${allowed.join(', ')}`);
  };
  if (command === 'history-save' && !values.labels) throw new Error('--labels is required');
  if (command === 'finish') oneOf('status', ['done', 'stopped']);
  if (command === 'start') {
    oneOf('type', TYPES);
    oneOf('size', SIZES);
    return { ...values, command, max: budget.resolveMax(values), maxWeek: budget.resolveMax({ max: values['max-week'] }) };
  }
  return { ...values, command };
}

function main() {
  let args;
  try {
    args = readArgs(process.argv.slice(2));
  } catch (e) {
    fail(e.message);
  }
  const store = openStorage(args.data);
  if (args.command === 'history-save') return saveHistory(store, args);
  if (args.command === 'report') return console.log(report(store.readCosts(), store.readHistory()).join('\n'));
  const usage = readUsage();
  if (!usage.ok && args.command === 'finish') {
    // The task's limit must not stay in force after the task.
    store.clearTask(args.session);
    console.log(`usage: unavailable, ${usage.reason}`);
    console.log('cost: unknown, so nothing was saved for future estimates');
    return;
  }
  if (!usage.ok) return carryOn(usage.reason);
  store.saveUsage(usage);
  ({ check, start, step, finish, history: listHistory })[args.command](usage, store, args);
}

try {
  main();
} catch (e) {
  // For example a sandbox that doesn't allow writing to the data folder.
  carryOn(e.message);
}
