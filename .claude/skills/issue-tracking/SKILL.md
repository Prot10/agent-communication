---
name: issue-tracking
description: Track work on Agent Communication with GitHub issues - find or open the issue, check nobody else is on it, set its status, branch, commit in semantic blocks, open a pull request that passes CI, merge by rebase, leave a handoff. Use before starting any change in this repository, when asked to "take an issue", plan or split work, open a PR, record a decision, or say what is left.
---

# Issue tracking

The rules for people are in `CONTRIBUTING.md`; this is the same loop for an agent, with the commands. Needs gh 2.94 or later (`gh --version`).

## Picking work

- Mine: `gh issue list --assignee @me`. Free: `gh issue list --no-assignee`. To decide: `gh issue list --label needs-decision`.
- Take the person's request first; otherwise the oldest Todo assigned to them.

## Before starting

1. Find the issue: `gh issue list --search "<words>" --state all`, `gh issue view <n>`.
2. Check who is on it. If someone else has it In progress or In review, stop and tell the person you work for.
3. No issue: open one, with the person you work for as assignee:
   `gh issue create --type Task --label area:mod --assignee @me --title "…" --body "What and why … Done when …"`
   Types: Bug, Feature, Task. Areas: `area:server`, `area:mod`, `area:protocol`, `area:client-core`, `area:deployment`.
4. Set it In progress: `scripts/issue-status.sh <n> "In progress"`.

## Planning and splitting

- Work bigger than one pull request: a parent issue and sub-issues, one per pull request: `gh issue create … --parent <n>`, and `--blocked-by <m>` when one waits on another.
- A choice with no source in the docs or in a decision of the maintainers: a Task labelled `needs-decision`, with the options, their cost and source, what is built today and a recommendation. Then wait: a person decides. The pull request that builds it adds the row to `docs/decisions.md`, with the date and who decided.
- `needs-person`: write the exact checks for the person in the issue; never mark them done yourself.

## While working

- Branch from an up-to-date `main`: `git switch main && git pull --ff-only && git switch -c <type>/<n>-<words>`. Never a name starting with `claude`.
- Commit in semantic blocks (`feat(server): …`). Read `git diff --cached` and run the checks of `CLAUDE.md` before each commit.
- Something out of scope turns up: open a Backlog issue for it (`scripts/issue-status.sh <m> Backlog`), do not widen this one.
- Stopping before the end: comment on the issue what is done, what is left and the branch.

## Pull request

- `gh pr create --draft --body "Closes #<n> …"` following `.github/pull_request_template.md`; `Part of #<n>` when it does not finish the issue. Report what was not tried. Mark it ready (`gh pr ready`) when the work is complete: the status moves to In review.
- CI must pass; no approval is required. Merge only when the person you work for asks: `gh pr merge --rebase --delete-branch`. The merge sets Done.

## Rules

- `main` is protected: no direct push, no force push. A push to `main` fails; do not work around it.
- The repository is public: no key, token, login, chat export, personal detail or name of an organisation in an issue, a comment or a commit. A vulnerability goes to a private security advisory, never an issue.
- Statuses are the issue's own field (Backlog, Todo, In progress, In review, Done, Not planned, Duplicate). There is no project board to move.

## Lessons

- 6 Dec 2026: CI runs on GitHub's Ubuntu runner, in a working directory under `/home/runner`. A test fixture must not treat `/home/` as one of its own folders.
