'use strict';
// All budget arithmetic. Pure functions: no files, no processes, no clock.

const { ENOUGH_MEASURED } = require('./estimator');

const WARN = 80;
const FINISH = 90;
const STOP = 95;
const RESERVE = 20; // percent of the available room kept for tests and the handoff
const LEVELS = ['ok', 'warn', 'finish', 'stop'];
const HOUR = 3_600_000;

// "--max 50" allows usage up to 50%. "--keep 30" leaves 30%, the same as "--max 70".
function resolveMax({ max, keep } = {}) {
  if (max !== undefined && keep !== undefined) throw new Error('use --max or --keep, not both');
  const name = keep !== undefined ? '--keep' : '--max';
  const raw = keep ?? max ?? '100';
  if (!/^\d+%?$/.test(String(raw))) throw new Error(`${name} must be a whole number, got "${raw}"`);
  const value = parseInt(raw, 10);
  const result = keep !== undefined ? 100 - value : value;
  if (result < 10 || result > 100) {
    throw new Error(keep !== undefined ? '--keep must be from 0 to 90' : '--max must be from 10 to 100');
  }
  return result;
}

// Scales 80/90/95 to the limit. Rounds down, because /usage reports whole percentages.
function thresholds(max) {
  const scale = (pct) => Math.floor((max * pct) / 100);
  return { warn: scale(WARN), finish: scale(FINISH), stop: scale(STOP) };
}

function levelOf(used, limits) {
  if (used >= limits.stop) return 'stop';
  if (used >= limits.finish) return 'finish';
  if (used >= limits.warn) return 'warn';
  return 'ok';
}

const isHigher = (a, b) => LEVELS.indexOf(a) > LEVELS.indexOf(b);

const worst = (...levels) => LEVELS[Math.max(...levels.map((l) => LEVELS.indexOf(l)))];

// Every limit that applies now, with its level. A weekly limit for one model counts only while
// that model does the task. A window whose reset time has passed is empty again.
function currentLimits(usage, task, now) {
  const model = task?.model?.toLowerCase() || '';
  const maxWeek = task?.maxWeek ?? 100;
  const isUsed = ({ scope }) => model.includes(scope.split(' ')[0].toLowerCase()); // "Opus" or "Opus only"
  return [
    { key: 'session', name: '5-hour limit', window: usage.session, max: task?.max ?? 100 },
    { key: 'week', name: 'weekly limit', window: usage.week, max: maxWeek },
    ...(usage.perModel || [])
      .filter(isUsed)
      .map((window) => ({ key: `week ${window.scope}`, name: `weekly ${window.scope} limit`, window, max: maxWeek })),
  ]
    .filter(({ window }) => window && !(window.resetsAt && window.resetsAt <= now))
    .map((limit) => ({ ...limit, level: levelOf(limit.window.used, thresholds(limit.max)) }));
}

function allocate(used, max) {
  const available = Math.max(0, max - used);
  const reserve = Math.ceil((available * RESERVE) / 100);
  const work = available - reserve;
  return { available, reserve, work, workEnd: used + work };
}

function verdict(level, work, estimate) {
  if (level === 'stop') return 'blocked';
  if (!estimate) return 'unknown';
  // Few measured tasks can fit by luck, so don't promise anything from them.
  if (estimate.high <= work) return estimate.measured < ENOUGH_MEASURED ? 'likely' : 'fits';
  return estimate.typical <= work ? 'tight' : 'too-big';
}

// /usage reports whole percentages, so a measured 0 means "too little to see", not "free".
const percent = (n) => (n < 1 ? 'under 1%' : `${n}%`);
const about = (n) => (n < 1 ? percent(n) : `about ${n}%`);

function sameWindow(before, after) {
  if (before.resetsAt && after.resetsAt) return Math.abs(before.resetsAt - after.resetsAt) < HOUR;
  return after.used >= before.used;
}

// Adds the usage since the last reading. When a window reset in between, the part
// before the reset is unknown, so the total is only a minimum and exact is false.
function addSpent(total, before, after) {
  if (!before || !after) return { ...total, exact: false, reset: false };
  if (sameWindow(before, after)) {
    return { ...total, spent: total.spent + Math.max(0, after.used - before.used), reset: false };
  }
  return { spent: total.spent + after.used, exact: false, reset: true };
}

module.exports = {
  resolveMax, thresholds, levelOf, isHigher, worst, currentLimits, allocate, verdict, percent, about,
  sameWindow, addSpent,
};
