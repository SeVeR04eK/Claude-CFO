---
name: check
description: Show how much of the Claude 5-hour and weekly usage limits is used and when they reset. Use when the user asks how much usage, quota or limit is left.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check *), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check *)
---

# Check usage limits

Run this once. It takes about 6 seconds:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" check --data "${CLAUDE_PLUGIN_DATA}" --session "${CLAUDE_SESSION_ID}"
```

Report the result in one or two lines: percent used and time until reset for each window. Mention a
per-model weekly limit only when it is above 50%. If usage is unavailable, give the reason it prints.

These are subscription limits. Don't convert them to money or tokens.
