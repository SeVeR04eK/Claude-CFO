---
name: report
description: Show what each kind of task has cost of the Claude usage limits so far, and how accurate the estimates were. Use when the user asks what their tasks cost, where their usage goes, or how good the estimates are. Not for API prices or bills.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" report *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" report *)
---

# Task costs so far

```!
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" report --data "${CLAUDE_PLUGIN_DATA}"
```

If nothing is recorded yet, say so in one sentence with the suggested next step, and stop.

Show the costs as a table and the rest in a few lines. Use the numbers as printed, and don't calculate
new ones. "Rough" costs come from past conversations and are less reliable than measured ones.

Point out at most two things that help the user plan, such as a kind of task that takes most of a window
or estimates that are usually too low. Leave this out when there are fewer than three measured tasks.
