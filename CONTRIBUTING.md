# Contributing

## How we track work

Every piece of work lives in a [GitHub issue](https://github.com/Prot10/agent-communication/issues). If it is not in an issue, nobody else knows it is happening.

- **Type** says what it is: Bug, Feature or Task.
- **Assignee** says who is on it. No assignee means anyone can take it.
- **Status** says where it stands: Backlog, Todo, In progress, In review, Done (or Not planned, Duplicate). Change it from the issue's side panel.
- **Labels** say where the change is: `area:server`, `area:mod`, `area:protocol`, `area:client-core`, `area:deployment`. Two more: `needs-decision`, the maintainers agree before anyone builds it and the outcome goes into [decisions](docs/decisions.md); `needs-person`, only a person at the app can check it.
- **Sub-issues** split big work into pieces that each land as one pull request; "blocked by" says which piece waits on which.

GitHub moves the status by itself: assigning an issue sets Todo, a draft pull request that closes it sets In progress, marking it ready sets In review, the merge sets Done.

## The loop

1. **Find or open the issue** before you start, and assign yourself. If someone else has it In progress or In review, talk to them first.
2. **Branch** from `main` as `<type>/<issue>-<words>`: `fix/14-gate-path`, `feat/9-panel-inbox`. Never `claude/...`.
3. **Commit in semantic blocks**: [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with the package as scope (`feat(server): …`, `fix(claude-mod): …`, `docs: …`). Each commit passes the checks on its own. No AI attribution lines.
4. **Open a pull request** whose description says `Closes #<issue>` (`Part of #<issue>` when it does not finish it). CI must pass: `check (18)`, `check (19)`, `mod`, `container`. A review is welcome but not required: once CI passes, the author merges, by rebase, so the semantic commits land on `main` as they are.
5. **Stopping halfway?** Comment on the issue: what is done, what is left, where the branch is.

`main` takes no direct push. Coding agents follow the same loop through the `issue-tracking` skill in `.claude/skills/`.

## Useful views

- Your queue: `gh issue list --assignee @me`
- Free to take: `gh issue list --no-assignee`
- To decide together: `gh issue list --label needs-decision`

Types, sub-issues and "blocked by" from the command line need gh 2.94 or later.

## Before you start

Setup, layout and commands: [development](docs/development.md). Tests and what each level covers: [testing](docs/testing.md). Read [decisions](docs/decisions.md) before changing a rule or a number.

## Security

Never report a vulnerability in a public issue: open [a private security advisory](https://github.com/Prot10/agent-communication/security/advisories/new).
