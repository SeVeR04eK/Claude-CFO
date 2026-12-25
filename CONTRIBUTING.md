# Contributing

Every change goes through a pull request to `main`.

1. Create a branch from `main`: `feature/`, `fix/`, `docs/` or `refactor/`, then a short name.
2. Commit with [Conventional Commits](https://www.conventionalcommits.org/), such as
   `feat(plan): add a weekly limit`. Scopes: `usage`, `plan`, `hook`, `init`, `report`.
3. Run `npm test` and `claude plugin validate .`
4. Open a pull request, fill in the template and wait for CI.
5. Merge it:
   - **Create a merge commit** when every commit is clean and makes sense on its own.
   - **Squash and merge** otherwise, with a Conventional Commit title.
6. Delete the branch on GitHub and locally.

## Rules for the code

- Claude judges, scripts calculate. Skills never ask Claude to do arithmetic or to decide on a limit.
- Failing to read usage must never stop the user's work.
- No dependencies. The plugin runs from a plain copy of this repository.
- Personal data stays in the plugin's data folder and never enters the repository. Store numbers and
  labels, never the text of a conversation.
- Comments explain why, not what.
