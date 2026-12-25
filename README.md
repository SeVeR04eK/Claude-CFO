<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/wordmark-dark.png" />
    <img src="assets/wordmark.png" alt="Claude CFO" width="360" />
  </picture>
</p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/package-json/v/SeVeR04eK/Claude-CFO?label=version&amp;color=12372A&amp;style=flat" alt="Version" /></a>
  &nbsp;
  <a href="https://github.com/SeVeR04eK/Claude-CFO/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/SeVeR04eK/Claude-CFO/ci.yml?branch=main&amp;label=tests&amp;color=12372A&amp;style=flat" alt="Test status" /></a>
  &nbsp;
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-12372A?style=flat" alt="MIT License" /></a>
</p>

**Claude CFO** plans big Claude Code tasks to fit your 5-hour and weekly usage limits. It tells you whether a task fits before any work starts. When a limit gets close, Claude writes a handoff instead of being cut off halfway through a change.

```sh
claude plugin marketplace add SeVeR04eK/Claude-CFO
claude plugin install cfo@claude-cfo
```

<p align="center">
  <img src="assets/plan.png" width="100%" alt="Example of /cfo:plan with a limit of 50%. Now, 34% of the window is used and the task needs about 18%, so it is too big. After the reset in 2 hours 10 minutes, it fits." />
</p>

[Commands](#commands) · [Near the limit](#near-the-limit) · [Estimates](#estimates) · [Your data](#your-data) · [Questions](#questions)

## Get started

You need Claude Code 2.1.169 or newer, Node.js 20 or newer, and a Claude subscription.

1. Run the two install commands above in a terminal, then restart Claude Code.
2. Run `/cfo:init` once. It makes first estimates from your past conversations.
3. Give it a big task:

> /cfo:plan --max 50 add login with Google and GitHub

Or say it in your own words:

> Refactor the payment module, but keep 30% of my 5-hour limit free.

## Commands

| Command | What it does |
|:--|:--|
| `/cfo:plan <task>` | Plans the task, does it, and checks usage between steps |
| `/cfo:check` | Shows how much is used and when it resets |
| `/cfo:report` | Shows what each kind of task costs you, and how good the estimates were |
| `/cfo:init` | Makes first estimates from past conversations. Run it once |

Claude also uses all of them except `/cfo:init` by itself, for example when you ask how much of your limit is left.

<details>
<summary>Set your own limit</summary>

<br />

| Option | Meaning |
|:--|:--|
| `--max 50` | The 5-hour window may reach 50% |
| `--keep 30` | 30% of the window stays free, the same as `--max 70` |
| `--max-week 60` | Weekly limits may reach 60% |

The limit covers the whole window, not just the task. With 10% used and `--max 50`, the task has 40%. A fifth of that is kept for tests and the handoff, so 32% is left for the work itself.

If the 5-hour window resets during a task, the same limit applies to the new window. If your plan has a separate weekly limit for one model, it counts for tasks on that model.

</details>

<details>
<summary>See what Claude gets to plan with</summary>

<br />

This is the output behind the picture above:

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

Claude judges the task: its type, its size and the order of the steps. Scripts do all the arithmetic.

</details>

## Near the limit

<p align="center">
  <img src="assets/levels.png" width="100%" alt="Below 80% the plugin stays silent. At 80% Claude does the essential steps first and starts a handoff file. At 90% it finishes only the current step. At 95% the handoff is saved and new subagents are blocked." />
</p>

The levels move with your limit. With `--max 50`, they are 40%, 45% and 47%.

`HANDOFF.md` lists what is done, what is left and how to test it, so a new session can pick the task up:

> /cfo:plan continue from HANDOFF.md

This works without `/cfo:plan` too. A small hook watches your usage in every session and speaks up once per level.

<details>
<summary>How the hook works</summary>

<br />

It runs when you send a message and after Claude edits a file, runs a command, uses a subagent, or works with web or MCP tools. It reads the last saved figure, which takes about 0.1 seconds. A new figure is fetched in the background every 3 minutes, or every minute near a limit.

You get at most three warnings per 5-hour window and three per week. To turn the hook off, disable the plugin with `/plugin`.

</details>

## Estimates

Every finished `/cfo:plan` task is measured. The next estimate comes from your latest ten tasks of the same type and size, so it follows your own projects, plan and models.

A new installation has no tasks to learn from yet. `/cfo:init` fills the gap with rough figures from your past conversations, and measured tasks replace them after three of a kind.

<details>
<summary>How past conversations turn into estimates</summary>

<br />

Claude Code keeps logs on your computer. The plugin adds up the tokens of each past request, and Claude groups and labels them by type and size. For that it reads the first 160 characters of up to 120 requests, which uses some of your limit.

The logs hold tokens, not limit percentages. The plugin compares the tokens of the current 5-hour window with its usage, weighted by the API price list. That needs at least 5% of the window to be used, and 20% or more works better. Usage on claude.ai or other devices makes past tasks look more expensive than they were.

</details>

## Your data

The plugin stores its data only on your computer, in `~/.claude/plugins/data/`: the latest usage reading, the limit of the running task, and one line per task with its type, size, model and cost. It never saves your messages or task descriptions.

It has no server and no tracking. It only starts `claude`, which asks Anthropic for your usage.

## Questions

**Can it really stop Claude?**<br />
It blocks new subagents and workflows once the limit is reached. Everything else is an instruction that Claude follows, not a hard block.

**Does checking use up my limit?**<br />
No. A check asks Claude Code for its usage figures without calling a model. It takes about 3 seconds.

**Why does a task cost "under 1%"?**<br />
Claude Code reports usage in whole percentages, so smaller costs can't be measured. That also makes the figures for small tasks rough.

**Does it count my other chats?**<br />
Yes. Limits belong to your whole account, so sessions and claude.ai chats running at the same time count as part of the task.

**It says that usage is unavailable. Why?**<br />
Either you are logged in with an API key, which has no such limits, or Claude Code is older than 2.1.169, or a new version changed its usage text. Work simply continues without a budget. In the last case, please [open an issue](https://github.com/SeVeR04eK/Claude-CFO/issues).

**I changed my plan, and now the estimates are wrong.**<br />
Delete `costs.jsonl` in the plugin's data folder, then run `/cfo:init` again.

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) explains the workflow, the tests and the evals. [CHANGELOG.md](CHANGELOG.md) lists what changed. To try a local copy for one session:

```sh
git clone https://github.com/SeVeR04eK/Claude-CFO.git
claude --plugin-dir ./Claude-CFO
```

## License

[MIT](LICENSE). Claude CFO is an independent project and is not affiliated with Anthropic.
