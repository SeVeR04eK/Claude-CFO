<img src=".claude-plugin/icon.png" alt="" width="96">

# Claude CFO

[![CI](https://github.com/SeVeR04eK/Claude-CFO/actions/workflows/ci.yml/badge.svg)](https://github.com/SeVeR04eK/Claude-CFO/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Claude Code plugin that keeps large tasks within your 5-hour and weekly usage limits. It plans each task
against what is left, checks again between steps, and stops with a clean handoff instead of being cut off in
the middle. Over time it learns what each kind of task really costs you.

Claude judges the task: its type, size and step order. Scripts do all the arithmetic, limits and history.

Unofficial. Not affiliated with Anthropic.

## Install

You need Claude Code 2.1.169 or newer, Node.js 20 or newer, and a Claude subscription. Inside Claude Code:

```
/plugin marketplace add SeVeR04eK/Claude-CFO
/plugin install cfo@claude-cfo
```

Restart Claude Code, then run `/cfo:init` once to get first estimates from your past conversations.

## Use

```
/cfo:plan --max 50 add login with Google and GitHub
```

Before any work starts, Claude gets the facts it has to plan with:

```
5h: 34% used, resets in 2h 10m (Dec 25, 8:10pm (Europe/Warsaw))
week: 5% used, resets in 1d 1h (Dec 26, 7pm (Europe/Warsaw))
limit 5h: 50% (warn 40%, finish 45%, stop 47%)
limit week: 100% (warn 80%, finish 90%, stop 95%)
room: 16% (12% for work, 4% reserved for tests and the handoff)
estimate: about 18% (range 14-25%, 4 measured, same type, size and model)
verdict: TOO BIG. Tell the user, and agree on a smaller scope, a split or a later start before doing any work.
waiting: the 5h window resets in 2h 10m, and then has 40% for work, enough for this task
```

| Command | Does |
|---|---|
| `/cfo:plan <task>` | Plans the task, does it, and re-checks usage between steps |
| `/cfo:plan --max 50 <task>` | The same, but the 5-hour window may only reach 50% |
| `/cfo:plan --keep 30 <task>` | Leaves 30% of the window unused (same as `--max 70`) |
| `/cfo:plan continue from HANDOFF.md` | Picks up a task that was stopped by a limit |
| `/cfo:check` | Shows usage and reset times |
| `/cfo:report` | Shows what each kind of task costs you, and how good the estimates were |
| `/cfo:init` | Makes first estimates from your past conversations, normally run once |

`--max-week N` does the same as `--max` for the weekly limits. Claude also uses all of these except `/cfo:init`
by itself when they fit, for example when you ask how much of your limit is left.

## How the limit works

Thresholds scale with the limit you set:

| Limit | Warn | Finish the step | Stop |
|---|---|---|---|
| 100% (default) | 80% | 90% | 95% |
| 70% | 56% | 63% | 66% |
| 50% | 40% | 45% | 47% |

The limit covers the whole window, not just the task. At 10% used with `--max 50`, the task has 40%: 32%
for work, and a fifth (8%) kept for tests and the handoff. Near the limit, Claude writes `HANDOFF.md` so
a new session can continue.

If the 5-hour window resets during a task, the same limit applies to the new window. If your plan has a
separate weekly limit for one model, it counts for tasks on that model.

## Estimates

An estimate comes from your latest ten tasks of the same type and size, on the same model when there are any.
New installations have none, so `/cfo:init` makes rough ones: it reads the logs that Claude Code keeps on your
computer, adds up the tokens of every request, and lets Claude group and label them.

The logs hold no limit percentages, so the plugin compares the tokens of the current 5-hour window with its
usage, weighted by the API price list. Run it when at least 5% of the window is used; 20% or more is better.
Usage on claude.ai or other devices makes past tasks look more expensive than they were. After three measured
tasks of the same kind, only the measured ones count.

Claude reads the first 160 characters of up to 120 past requests for this, which uses some of your limit.

## The hook

Claude can forget to check, so a hook also watches the limits when you send a message and after Claude
edits a file, runs a command, uses a subagent, or works with web or MCP tools. Below the first threshold it
says nothing.

- **Warnings:** one at each threshold for each limit, so at most three per 5-hour window and three per week
- **Hard limit:** once the last threshold is reached, new subagents and workflows are blocked. Files and
  commands still work, so Claude can save its work
- **Speed:** it reads the last saved figure, which takes about 0.1 seconds. A new figure is fetched in the
  background every 3 minutes, or every minute near a limit

It works without `/cfo:plan` too, with the default thresholds. To turn it off, disable the plugin with
`/plugin`.

## Your data

Stored on your computer only, in `~/.claude/plugins/data/`: the latest usage reading, the running
task's limit, and one line per finished or past task with its type, size, model and cost. Your messages and
task descriptions are not saved. The plugin sends nothing anywhere itself. It only starts `claude`, which
asks Anthropic for your usage.

## Problems

| What you see | What it means |
|---|---|
| `usage: unavailable`, no 5-hour figure | You are logged in with an API key, which has no such limits, or Claude Code changed the text of `/usage`. For the second, please [open an issue](https://github.com/SeVeR04eK/Claude-CFO/issues) |
| `usage: unavailable`, unknown option | Claude Code is older than 2.1.169. Run `claude update` |
| `node` not found after every tool call | Node.js is not installed or not on your PATH |
| Estimates are wrong after changing your plan | Delete `costs.jsonl` in the data folder, then run `/cfo:init` again |
| `/cfo:init` can't measure yet | Less than 5% of the current 5-hour window is used. Try again later in a window |

## Limitations

- Usage comes from `claude -p "/usage"`, which takes about 3 seconds. If it can't be read, work continues
  without a budget.
- Percentages are whole numbers, so the cost of small tasks is rough.
- Usage is counted for your whole account. Other sessions or claude.ai chats running at the same time are
  counted as part of the task.
- Apart from new subagents and workflows, the limits are instructions to Claude, not a hard block. The hook
  runs only at the moments listed above, not before every request to the model.
- These are subscription limits. The plugin doesn't track API costs in money.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and the tests, and [CHANGELOG.md](CHANGELOG.md) for
what changed. To try a local copy for one session:

```
git clone https://github.com/SeVeR04eK/Claude-CFO.git
claude --plugin-dir "./Claude-CFO"
```
