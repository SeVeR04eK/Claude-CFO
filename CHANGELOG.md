# Changelog

Notable changes to Claude CFO. Versions follow [Semantic Versioning](https://semver.org/).

## 1.0.0 - 2026-12-25

First stable release. Needs Claude Code 2.1.169 or newer.

### Added

- Weekly limits for a single model count for tasks on that model
- Starting close to a limit says what is still safe to do, and what waiting for the reset would change
- The hook blocks `Workflow` at the limit, and watches usage during web and MCP work too
- Evals that check when Claude uses each skill

### Changed

- Usage checks take about 3 seconds instead of 6. They no longer start your plugins, hooks and MCP servers,
  and no longer appear in `claude --resume`
- `/cfo:check` and `/cfo:report` answer in one step
- `/cfo:init` reads only recent logs, so it stays fast on computers with gigabytes of them
- Estimates use the latest ten measured tasks

### Fixed

- A task's limit stayed in force when usage couldn't be read at its end
- A step could end in an error when the hook read a file at the same moment
- `/cfo:init` printed a longer list than Claude could see after a very long session
- On Windows, the background check could keep Claude from deleting the worktree of a finished subagent
- Costs too small to measure were shown as 0%

## 0.4.0 - 2026-12-25

- `/cfo:report` shows task costs and how good the estimates were

## 0.3.0 - 2026-12-25

- `/cfo:init` makes first estimates from past conversations

## 0.2.0 - 2026-12-25

- A hook warns near a limit and blocks new subagents at it

## 0.1.0 - 2026-12-25

- `/cfo:check` and `/cfo:plan`
