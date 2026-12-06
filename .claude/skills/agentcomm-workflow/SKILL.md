---
name: agentcomm-workflow
description: Work on Agent Communication through GitHub - pick an issue, branch, commit in semantic blocks, open a pull request that passes CI and gets reviewed, record decisions. Use when starting any change in this repository, when asked to "take an issue", open a PR, or record a decision, and before any push.
---

# Working on Agent Communication

The rules for people are in `CONTRIBUTING.md`; this is the same flow for an agent, with the commands.

## Steps

1. Find or open the issue: `gh issue list --label "area: mod"`, `gh issue view <n>`. No issue, no change: open one with the matching form (`gh issue create --template bug.yml`). Move it on the board (project 2 of `Prot10`) to In progress when you start and In review when the PR is open.
2. Branch from an up-to-date `main`: `git switch main && git pull --ff-only && git switch -c fix/<n>-<words>`. Never a name starting with `claude`.
3. Work and commit in semantic blocks (`feat(server): …`). Read `git diff --cached` before each commit. Run the checks of `CLAUDE.md` before each one.
4. Push the branch and open the PR: `gh pr create --fill --body "Closes #<n> …"`, following `.github/pull_request_template.md`. Report what was not tried.
5. CI must pass; no approval is required. Merge by rebase (`gh pr merge --rebase --delete-branch`) once CI is green, and only when the person you work for asks.

## Rules

- `main` is protected: no direct push, no force push. A push to `main` fails; do not try to work around it.
- An issue labelled `decision` is decided by a person. Write the options with their sources in the issue, then wait. The pull request that builds it adds the row to `docs/decisions.md`, with the date and who decided.
- `needs-person`: list the exact checks for the person in the issue; never mark them done yourself.
- The repository is public: no key, token, login, chat export, personal detail or name of an organisation.

## Lessons

- 6 Dec 2026: CI runs on GitHub's Ubuntu runner, in a working directory under `/home/runner`. A test fixture must not treat `/home/` as one of its own folders.
