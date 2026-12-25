#!/usr/bin/env node
'use strict';
// Safety net for when Claude forgets to check usage:
//   UserPromptSubmit, PostToolUse  warn once at each level (80/90/95% of the limit)
//   PreToolUse                     block new subagents and workflows once the limit is reached
//
// It only reads the saved reading, so Claude never waits for it. An old reading is
// refreshed by a separate process. Whatever goes wrong here, the work goes on.

const { spawn } = require('node:child_process');
const { GUARD_ENV, readUsage } = require('./usage');
const { currentLimits, isHigher, sameWindow } = require('./budget');
const { openStorage } = require('./storage');

const MINUTE = 60_000;
const REFRESH_AFTER = 3 * MINUTE;
const REFRESH_AFTER_NEAR_LIMIT = 1 * MINUTE;
// With an API key every reading fails, so don't start a process every few minutes for nothing.
const RETRY_AFTER_FAILURE = 10 * MINUTE;
// An older reading says too little about now to warn or block because of it.
const TRUST_FOR = 15 * MINUTE;

const ADVICE = {
  warn: 'Work economically: do what is essential, and ask the user before starting anything large.',
  finish: 'Finish the current step and start nothing large. Keep steps small.',
  stop:
    'Stop at the next safe point. Save the state in HANDOFF.md (done, left in order, changed files, how to ' +
    'test), then tell the user the numbers and when the limit resets.',
};
const SUBAGENT_STOP =
  'Stop now: end your turn with a handoff that says what you did, what is left, which files you changed and ' +
  'what is unfinished. Only your final message reaches the main conversation.';

function describe({ name, window, max }) {
  const cap = max < 100 ? ` of the ${max}% the user allowed` : '';
  return `${name}: ${window.used}% used${cap}${window.resetsText ? `, resets ${window.resetsText}` : ''}`;
}

// Without this, the limit of a task that nobody finished would hold for the rest of the session.
const taskHint = (task) =>
  task ? ' A planned task is open in this session: run its step command and follow it, or finish it if it is over.' : '';

// Returns the limits that reached a higher level since the last warning, and what to
// remember. A new window or a new limit set by the user starts over.
function newWarnings(limits, warned) {
  const next = {};
  const raised = [];
  for (const limit of limits) {
    const before = warned?.[limit.key];
    const known = before && before.max === limit.max && sameWindow(before.window, limit.window) ? before.level : 'ok';
    if (isHigher(limit.level, known)) raised.push(limit);
    next[limit.key] = {
      max: limit.max,
      window: { used: limit.window.used, resetsAt: limit.window.resetsAt },
      level: isHigher(limit.level, known) ? limit.level : known,
    };
  }
  return { raised, next };
}

function decide(input, { usage, task, warned, now }) {
  if (!usage?.ok || now - usage.readAt > TRUST_FOR) return {};
  const limits = currentLimits(usage, task, now);
  const event = input.hook_event_name;

  if (event === 'PreToolUse') {
    const reached = limits.filter((l) => l.level === 'stop');
    if (!reached.length) return {};
    return {
      output: {
        hookEventName: event,
        permissionDecision: 'deny',
        permissionDecisionReason:
          `Claude CFO blocked this call, because it starts new subagents. ${reached.map(describe).join('. ')}. Don't ` +
          'retry or work around it. Finish the current step yourself, and tell the user the numbers and the reset ' +
          `time.${taskHint(task)}`,
      },
    };
  }

  const { raised, next } = newWarnings(limits, warned);
  // A subagent can't plan the task or ask the user, so only the last level concerns it.
  const relevant = input.agent_id ? raised.filter((l) => l.level === 'stop') : raised;
  if (!relevant.length) return { warned: next };
  const top = relevant.reduce((a, b) => (isHigher(b.level, a.level) ? b : a));
  const advice = input.agent_id ? SUBAGENT_STOP : ADVICE[top.level];
  const planned = input.agent_id ? '' : taskHint(task);
  return {
    warned: next,
    output: {
      hookEventName: event,
      additionalContext: `Claude CFO: ${relevant.map(describe).join('. ')}. ${advice}${planned}`,
    },
  };
}

function needsRefresh(usage, task, now) {
  if (!usage) return true;
  if (!usage.ok) return now - usage.readAt > RETRY_AFTER_FAILURE;
  const near = currentLimits(usage, task, now).some((l) => l.level !== 'ok');
  const passed = [usage.session, usage.week].some((w) => w?.resetsAt && w.resetsAt <= now);
  return now - usage.readAt > (near || passed ? REFRESH_AFTER_NEAR_LIMIT : REFRESH_AFTER);
}

function readInput() {
  try {
    return JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
}

function main() {
  const dir = process.env.CLAUDE_PLUGIN_DATA;
  if (!dir) return;
  const store = openStorage(dir);

  if (process.argv[2] === '--refresh') {
    try {
      // Failures are saved too. Otherwise every tool call would try again.
      store.saveUsage(readUsage(store.readUsage()?.program));
      store.prune();
    } finally {
      store.unlockRefresh();
    }
    return;
  }

  // The refresh runs `claude`, which starts this hook again.
  if (process.env[GUARD_ENV]) return;
  const input = readInput();
  if (!input?.session_id) return;

  const now = Date.now();
  const usage = store.readUsage();
  const task = store.readTask(input.session_id);
  // Each subagent is warned separately, so it can't use up the warning of the main conversation.
  const reader = input.agent_id ? `${input.session_id}-${input.agent_id}` : input.session_id;

  const before = store.readWarned(reader);
  const { output, warned } = decide(input, { usage, task, warned: before, now });
  if (warned && JSON.stringify(warned) !== JSON.stringify(before)) store.saveWarned(reader, warned);
  const mayPrint = output && (output.permissionDecision || store.claimWarning(reader, now));
  if (mayPrint) console.log(JSON.stringify({ hookSpecificOutput: output }));

  if (needsRefresh(usage, task, now) && store.lockRefresh(now)) {
    // Runs in the data folder, because Windows can't delete a folder that a process runs in. In the
    // project folder it would stop Claude from removing the worktree of a finished subagent.
    const options = { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true };
    spawn(process.execPath, [__filename, '--refresh'], options).unref();
  }
}

if (require.main === module) {
  try {
    main();
  } catch {
    // Stay silent: an error here would be shown to the user after every tool call.
  }
}

module.exports = { decide, needsRefresh };
