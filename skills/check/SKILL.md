---
name: check
description: Show how much of the Claude 5-hour and weekly usage limits is used and when they reset. Use when the user asks how much usage, quota or limit is left, or when a limit resets. Not for API prices or bills.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check *)
---

# Usage limits right now

```!
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check --data "${CLAUDE_PLUGIN_DATA}" --session "${CLAUDE_SESSION_ID}"
```

This was measured just now, so don't check again. Report it in one or two lines: percent used and time
until reset for each window. Mention a weekly limit for one model only when it is above 50%. If usage is
unavailable, give the reason printed above.

These are subscription limits. Don't convert them to money or tokens.
