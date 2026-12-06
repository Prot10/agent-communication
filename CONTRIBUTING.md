# Contributing

## Flow

1. **An issue for every piece of work.** Bug, feature or decision: the forms say what to write. The issue is the brief, also for an agent. The [board](https://github.com/users/Prot10/projects/2) shows each one as Backlog, Ready, In progress, In review or Done.
2. **A branch from `main`**, named `<type>/<issue>-<words>`: `fix/14-gate-path`, `feat/9-panel-inbox`. Never `claude/...`.
3. **Commits in semantic blocks**, [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with the package as scope: `feat(server): …`, `fix(claude-mod): …`, `docs: …`. Each commit passes the checks on its own. No AI attribution lines.
4. **A pull request** whose description starts with `Closes #<issue>`. CI must pass (`check (18)`, `check (19)`, `mod`, `container`). A review is welcome but not required: once CI passes, the author may merge.
5. **Rebase merge**: the semantic commits land on `main` as they are, in a linear history. The branch is deleted.

`main` takes no direct push.

## Labels

| Label | Means |
|---|---|
| `bug`, `enhancement`, `documentation` | The kind of work |
| `area: server`, `area: mod`, `area: protocol`, `area: client-core`, `area: deployment` | Where the change is |
| `decision` | Needs a person's choice; the outcome goes into `docs/decisions.md` in the pull request that builds it |
| `needs-person` | Can only be checked by a person at the app |
| `good first issue`, `help wanted` | For newcomers |

## Before you start

Setup, layout and commands: [development](docs/development.md). Tests and what each level covers: [testing](docs/testing.md). Read [decisions](docs/decisions.md) before changing a rule or a number.
