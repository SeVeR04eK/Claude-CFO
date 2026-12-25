'use strict';
// Reads subscription usage from Claude Code's own `/usage` command.
// These are plan limits in percent, not token prices or API costs.

const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Set on the nested `claude` process so this plugin's hook can ignore it.
const GUARD_ENV = 'CLAUDE_CFO_REFRESHING';
// Safe mode leaves out the user's plugins, hooks and MCP servers. A check then takes half the
// time and doesn't set any of them off. Without saved sessions, checks stay out of --resume.
const ARGS = ['-p', '/usage', '--safe-mode', '--no-session-persistence'];

const LINE = /^\s*Current (session|week)(?: \(([^)]+)\))?:\s*(\d+(?:\.\d+)?)% used(.*)$/gm;
const RESET =
  /^(?:([a-z]{3})[a-z]*\.? (\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?$/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function wallClock(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(utcMs));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return { year: get('year'), month: get('month') - 1, day: get('day'), hour: get('hour'), minute: get('minute') };
}

function zonedToUtc(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month, day, hour, minute);
  const offsetAt = (utcMs) => {
    const w = wallClock(utcMs, timeZone);
    return Date.UTC(w.year, w.month, w.day, w.hour, w.minute) - Math.floor(utcMs / 60000) * 60000;
  };
  // The second pass corrects guesses that land on the other side of a clock change.
  return wall - offsetAt(wall - offsetAt(wall));
}

// "Dec 25, 6:40pm (Europe/Warsaw)", "Dec 26, 7pm (...)" or "6:40pm (...)" -> UTC ms, or null.
function parseReset(text, now) {
  const m = RESET.exec((text || '').trim());
  if (!m) return null;
  try {
    const timeZone = m[6] || undefined;
    const minute = Number(m[4] || 0);
    let hour = Number(m[3]);
    if (m[5]) hour = (hour % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0);
    const today = wallClock(now, timeZone);

    if (m[1]) {
      const month = MONTHS.indexOf(m[1].toLowerCase());
      if (month < 0) return null;
      // The text has no year, so take the one that puts the date closest to now.
      return [today.year - 1, today.year, today.year + 1]
        .map((year) => zonedToUtc(year, month, Number(m[2]), hour, minute, timeZone))
        .reduce((best, at) => (Math.abs(at - now) < Math.abs(best - now) ? at : best));
    }
    const at = zonedToUtc(today.year, today.month, today.day, hour, minute, timeZone);
    return at >= now ? at : zonedToUtc(today.year, today.month, today.day + 1, hour, minute, timeZone);
  } catch {
    return null; // unknown time zone
  }
}

// Fields after "% used" are separated by "·" and vary between Claude Code
// versions, so look for the "resets" field instead of expecting a fixed order.
function parseUsage(text, now = Date.now()) {
  const windows = [];
  for (const [, kind, scope, used, rest] of text.matchAll(LINE)) {
    const field = rest.split('·').map((s) => s.trim()).find((s) => /^resets /i.test(s));
    const resetsText = field ? field.replace(/^resets /i, '') : null;
    windows.push({
      kind,
      scope: scope || null,
      used: Number(used),
      resetsText,
      resetsAt: parseReset(resetsText, now),
    });
  }
  return {
    session: windows.find((w) => w.kind === 'session') || null,
    week: windows.find((w) => w.kind === 'week' && (!w.scope || w.scope === 'all models')) || null,
    perModel: windows.filter((w) => w.kind === 'week' && w.scope && w.scope !== 'all models'),
  };
}

// IDE extensions bring their own `claude`, which may not be on PATH. Claude Code tells its shell
// commands where it is, but not its hooks, so the hook passes on what an earlier check found.
// The variable can also name `node`, for installs that run on it.
function findProgram(known, env = process.env) {
  const usable = (file) => file && /^claude(\.exe)?$/i.test(path.basename(file)) && fs.existsSync(file);
  return [env.CLAUDE_CODE_EXECPATH, known].find(usable) || null;
}

// Never throws: if usage can't be read, work should carry on without a budget.
function readUsage(knownProgram) {
  const readAt = Date.now();
  const program = findProgram(knownProgram);
  const options = {
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, [GUARD_ENV]: '1' },
  };
  let output;
  try {
    // `claude` on PATH may be a .cmd file, which only a shell can start.
    output = program ? execFileSync(program, ARGS, options) : execSync(`claude ${ARGS.join(' ')}`, options);
  } catch (e) {
    const detail = String(e.stderr || e.message).trim().split('\n')[0];
    return { ok: false, readAt, program, reason: `"claude -p /usage" failed: ${detail}` };
  }
  const usage = parseUsage(output, readAt);
  if (!usage.session) {
    const reason = 'no 5-hour figure in the /usage output (API key login, or a changed format)';
    return { ok: false, readAt, program, reason };
  }
  return { ok: true, readAt, program, ...usage };
}

module.exports = { GUARD_ENV, findProgram, parseReset, parseUsage, readUsage };
