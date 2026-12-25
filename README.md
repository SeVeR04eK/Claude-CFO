# Claude CFO

A Claude Code plugin that plans tasks to fit your 5-hour and weekly usage limits, and learns what each
kind of task really costs you.

Claude judges the task: its type, size and step order. Scripts do all the arithmetic, limits and history.

Unofficial. Not affiliated with Anthropic.

## Commands

| Command | Does |
|---|---|
| `/cfo:init` | Makes first estimates from your past conversations, normally run once |
| `/cfo:check` | Shows usage and reset times |
| `/cfo:plan <task>` | Plans the task, does it, and re-checks usage between steps |
| `/cfo:plan --max 50 <task>` | The same, but the 5-hour window may only reach 50% |
| `/cfo:plan --keep 30 <task>` | Leaves 30% of the window unused (same as `--max 70`) |
| `/cfo:report` | Shows what each kind of task costs you, and how good the estimates were |

`--max-week N` does the same as `--max` for the weekly limit.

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

If the 5-hour window resets during a task, the same limit applies to the new window.

## First estimates

New installations have no measured tasks yet. `/cfo:init` reads the logs that Claude Code keeps on your
computer, adds up the tokens of every request, and lets Claude group and label them by type and size.

These costs are rough. The logs hold no limit percentages, so the plugin compares the tokens of the current
5-hour window with its usage, weighted by the API price list. Run it when at least 5% of the window is
used; 20% or more is better. Usage on claude.ai or other devices makes past tasks look more expensive than
they were. After three measured tasks of the same kind, only the measured ones count.

Claude reads the first 160 characters of up to about 120 past requests for this, which uses some of your
limit.

## The hook

Claude can forget to check, so a hook also watches the limits when you send a message and after Claude
edits a file, runs a command or uses a subagent. Below the first threshold it says nothing.

- **Warnings:** one at each threshold for each limit, so at most three per 5-hour window and three per week
- **Hard limit:** once the last threshold is reached, new subagents are blocked. Files and commands still
  work, so Claude can save its work
- **Speed:** it reads the last saved figure, which takes about 0.1 seconds. A new figure is fetched in the
  background every 3 minutes, or every minute near a limit

It works without `/cfo:plan` too, with the default thresholds. To turn it off, disable the plugin with
`/plugin`.

## Install

Needs Node.js 20 or newer and a Claude subscription. Nothing to `npm install`.

Try it for one session:

```
git clone https://github.com/SeVeR04eK/Claude-CFO.git
claude --plugin-dir "./Claude-CFO"
```

Install it, inside Claude Code:

```
/plugin marketplace add SeVeR04eK/Claude-CFO
/plugin install cfo@claude-cfo
```

## Your data

Stored on your computer in `~/.claude/plugins/data/`, never in this repository: the latest usage
reading, the running task's limit, and one line per finished or past task with its type, size, model and
cost. Your messages and task descriptions are not saved.

## Limitations

- Usage comes from `claude -p "/usage"`. It takes about 6 seconds, and its text can change between
  Claude Code versions. If it can't be read, work continues without a budget.
- Percentages are whole numbers, so the cost of small tasks is rough.
- Usage is counted for your whole account. Other sessions or claude.ai chats running at the same time are
  counted as part of the task.
- Apart from new subagents, the limits are instructions to Claude, not a hard block. The hook runs only at
  the moments listed above, not before every request to the model.
- These are subscription limits. The plugin doesn't track API costs in money.

## Tests

```
npm test
```
