---
name: plan
description: Plan and carry out a large task so it fits the Claude 5-hour and weekly usage limits, re-checking usage between steps and leaving a handoff if the limit gets close. Use before long work such as building a feature, a big refactor or many subagents, when the user sets a usage limit for a task, or when continuing from HANDOFF.md. Not for quick fixes or questions.
argument-hint: "[--max N | --keep N] [--max-week N] <task>"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" *)
---

# Plan a task within the usage limits

Request: $ARGUMENTS

You judge the task: its type, its size and the order of the steps. The script does everything with
numbers. Use its figures and instructions as printed. Don't calculate, estimate or adjust percentages
yourself.

Every command below has this form, called CLI from here on:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" <command> --data "${CLAUDE_PLUGIN_DATA}" --session "${CLAUDE_SESSION_ID}"
```

## 1. Classify

If the request has no task, use the work already being discussed, or ask. If it continues from
`HANDOFF.md`, read that file first, then treat the remaining work as the task and use the limit it lists,
unless the user gives a new one.

Look at only as much of the project as you need to judge the size. Then pick one type and one size from
"Types and sizes" at the end.

## 2. Start

```
CLI start --type <type> --size <size> --model <your exact model ID>
```

Add a limit only when the user gave one:

- `--max 50`: usage of the 5-hour window may reach 50%
- `--keep 30`: leave 30% of the window unused, the same as `--max 70`
- `--max-week 60`: the same as `--max`, for the weekly limit

If the user's wording could mean either "use up to" or "leave", ask which one. Never put the task text
in the command.

Follow the printed verdict, and the `next:` line if there is one. On BLOCKED or TOO BIG, talk to the user
before doing any work, and offer to wait if the `waiting:` line says that this helps. If nobody can answer,
as in an unattended run, do the most valuable part that fits, or nothing on BLOCKED, and hand off the rest.

## 3. Plan

Split the task into steps that each leave the project working. Order them like this:

1. What the rest depends on, or what could prove the whole approach wrong
2. The core of what the user asked for
3. Tests for that core
4. Extras: edge polish, refactoring, docs

If the task is too big for one window, plan the part that fits now. The rest goes into `HANDOFF.md`.

Show the user the usage line, the verdict and the steps in a few lines, then start. Wait for an answer only
if the verdict says to.

## 4. Work

After each step, run `CLI step` and follow its `next:` line. Judge whether the next step fits from what
the earlier ones cost.

- Don't check in the middle of a step, or after trivial ones. Each check takes a few seconds.
- Subagents use the same limits. Start one only when it saves more than it costs, for example to keep long
  output out of this conversation.
- Don't comment on usage while the status is OK.
- If usage is unavailable, tell the user once and carry on without a budget.

## 5. Hand off

At the first WARN, or when part of the task has to wait, write `HANDOFF.md` in the project root using the
template at the end, and keep it current after each step. If a `HANDOFF.md` that this task didn't write
already exists, ask before replacing it. Don't commit it unless the user wants that.

The handoff must make sense to a new session that has seen none of this conversation.

## 6. Finish

- Everything done: `CLI finish --status done`. If this task wrote or continued a `HANDOFF.md`, say
  that it is no longer needed.
- Stopped early for any reason: complete `HANDOFF.md`, then `CLI finish --status stopped`. Tell the user
  they can continue later, in a new session too, with `/cfo:plan continue from HANDOFF.md`.

Use `done` only when the whole task is finished, because those costs become future estimates.

End with what was done, what was not, the cost line, and the reset time if the limit stopped the work.

## Types and sizes

Pick by what most of the work will be. Consistent choices matter more than perfect ones, because
estimates compare tasks with the same labels.

| Type | Use for |
|---|---|
| `fix` | Finding and fixing a bug |
| `feature` | New behaviour, including its own tests |
| `refactor` | Changing structure while behaviour stays the same |
| `tests` | Mainly writing or repairing tests |
| `ui` | Mainly layout, styling or animation |
| `research` | Reading, comparing or explaining, with little or no code |
| `docs` | Mainly writing documentation |
| `setup` | Project scaffolding, tooling, configuration, deployment |

| Size | Roughly |
|---|---|
| `small` | 1-2 files, and the approach is clear |
| `medium` | 3-8 files, or one part that needs investigation |
| `large` | More than 8 files, several parts, or an unclear approach |

If a task falls between two sizes, choose the larger one.

## HANDOFF.md template

```markdown
# Handoff: <task>

Updated: <date and time>
Limit: <the --max, --keep or --max-week the user set, or "default">

## Goal
<What the user asked for, including requirements they added along the way>

## Done
- <finished step, and how it was checked>

## Left, in order
1. <next step, specific enough to start without asking>

## State
- Files changed: <paths>
- Unfinished edits: <paths and what is missing, or "none">
- Tests: <command, and the last result>
- Run it with: <command>

## Decisions and open problems
- <decision and its reason, or a question for the user>
```
