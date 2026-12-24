# Configuration

A repository adapts atedgi-flow through a `.atedgi-flow/` folder. `/atedgi-flow:setup` writes it with you.

| File | In git | Holds |
|---|---|---|
| `config.yaml` | yes | Facts and commands, checked by the plugin |
| `orchestrator.md`, `planner.md`, `implementer.md`, `reviewer.md`, `tester.md` | yes | Role notes: what doesn't fit a key |
| `config.local.yaml` | no | One person's overrides, same keys as `config.yaml` |
| `runs/` | no | The state of each run |

The defaults, `config.yaml` and `config.local.yaml` are merged in that order, key by key. A list replaces the whole list. Check the result with:

```bash
python3 <plugin>/scripts/config.py <repository>
```

A new worktree has no git-ignored files, so files missing there are read from the repository's main checkout.

**Key or note?** A key is for a value or a command the flow uses at a known moment. A note is for knowledge: how sign-in works, which guide to follow, what looks like a bug and isn't. A note wins over the plugin's own instructions, except on its ground rules: approval of the plan, never merging, never touching shared or production environments, and secrets staying out of the model.

The config holds commands that sessions run on your machine. Treat a `.atedgi-flow/` folder from someone else's repository like its Makefile: read it first.

## Placeholders

Commands and `environment.url` may use `{pr}`, `{sha}`, `{branch}`, `{change}`, `{url}`, `{run}` (the run directory) and `{worktree}`.

## Keys

### General

| Key | Default | Meaning |
|---|---|---|
| `version` | `1` | Format of this file |
| `base_branch` | `main` | The branch PRs merge into |
| `branch_name` | `feat-<slug>` | How branches are named. Free text with `<slug>` and `<ticket>` |
| `ticket.system` | `none` | `github`, `jira`, `linear` or any name the sessions have a tool for |
| `ticket.required` | `false` | Whether a run needs a ticket |
| `worktree.dir` | `../<repo>-worktrees/<change>` | Where a run's worktree goes |
| `worktree.setup` | none | Command run once in a new worktree, such as an install |

### Flow

The roles and the order of steps are fixed. A repository chooses which optional steps run and where it wants to approve.

| Key | Default | Meaning |
|---|---|---|
| `steps.review` | `true` | The planner's review of the build |
| `steps.qa` | `true` | The QA plan and the QA loop |
| `approvals` | `[plan, review, qa-plan, qa]` | Steps that stop for approval. `plan` is required |
| `review.max_rounds` | `3` | Rounds before an open finding goes to you |

### Models

`models.<kind>` is a model name, `ask` (asked when a run starts), or `{ model, effort }`. Roles: `planner`, `implementer`, `tester`. Kinds of sub-agent work: `explore`, `everyday`, `frontend`, `complex`, `review`, `qa_runner`. Add your own, such as `database`, and the planner can assign tasks to it. An effort applies to sub-agents.

| Key | Default |
|---|---|
| `models.planner`, `models.tester` | `opus` |
| `models.implementer`, `models.frontend` | `ask` |
| `models.explore` | `{ model: haiku, effort: high }` |
| `models.everyday` | `{ model: sonnet, effort: medium }` |
| `models.complex`, `models.review` | `{ model: opus, effort: high }` |
| `models.qa_runner` | `{ model: sonnet, effort: high }` |

### Checks and pull requests

| Key | Default | Meaning |
|---|---|---|
| `checks[]` | none | `name`, `run`, `when` it applies, and `exclusive: true` when it is too heavy to run beside another |
| `pr.draft` | `false` | Open PRs as drafts |
| `pr.labels`, `pr.remove_labels` | none | Labels set and removed when the PR opens |
| `pr.instructions` | none | How to write the PR: text, or a path to a guide |
| `pr.review_bots[]` | none | `name`, and `check`, its name in `gh pr checks`. Rounds wait for them |
| `pr.bot_wait_minutes` | `20` | How long to wait for them |

### Environment

`environment.kind` says where the change runs for QA:

- `none`: nowhere. QA runs the product from the worktree: a library, a command-line tool.
- `local`: on this machine. Needs `start`.
- `preview`: a deployment per PR. Needs `status`.

Every command is optional otherwise. What isn't set is skipped.

| Key | The command |
|---|---|
| `url` | (not a command) the address to test |
| `start`, `stop` | start and stop a local environment |
| `status` | prints the commit the environment runs |
| `wait` | blocks until the environment runs `{sha}` |
| `wake` | wakes an environment that sleeps when idle |
| `logs` | prints recent logs |
| `db_read`, `db_write` | runs SQL against the run's own database |
| `scale_up`, `scale_down` | gives the environment more resources for a QA round, and puts them back |

### QA

| Key | Default | Meaning |
|---|---|---|
| `qa.mode` | `ask` | `once` (one fix round and its retest), `until-clean`, or `ask` |
| `qa.max_rounds` | `5` | Cap for `until-clean` |
| `qa.max_cases` | `40` | Largest checklist |
| `qa.browser` | `true` | Whether cases use a browser |
| `qa.viewport` | `[1920, 1080]` | Browser size for cases and screenshots |
| `qa.users[]` | none | Test users: `name`, `login`, `password_command` (prints the password; it goes to a file, never to the model), `notes` |
| `qa.screenshots` | `local` | `none`, `local` (kept in the run), or `branch` (committed to a branch and shown in the PR) |
| `qa.screenshots_branch` | `atedgi-flow-screenshots-pr<N>` | Another branch name, when branch rules need one |

### AFK

| Key | Default | Meaning |
|---|---|---|
| `afk.preflight[]` | none | Checked before you leave: `name`, `run` (exit 0 is ready), `fix` (what you do otherwise) |
| `afk.grants[]` | none | What sessions may do alone while you are away: `name`, `run`, `when`. You pick from the list each time |

## Recipes

**A preview deployment per PR.** Say where it is and how to tell which commit it runs:

```yaml
environment:
  kind: preview
  url: https://pr-{pr}.preview.example.com
  status: ./scripts/preview.sh commit {pr}
  wait: ./scripts/preview.sh wait {pr} {sha}
```

**A local server.** The tester starts it from the worktree and stops it at the end:

```yaml
environment:
  kind: local
  url: http://localhost:3000
  start: npm run dev
```

**A library or a command-line tool.** Nothing to deploy and no screens:

```yaml
qa:
  browser: false
  screenshots: none
```

**No QA step.** Review and CI are enough for this repository:

```yaml
steps: { qa: false }
approvals: [plan, review]
```

**A heavy test suite.** Never run it beside another check:

```yaml
checks:
  - { name: e2e, run: npm run e2e, when: a screen or an API route changed, exclusive: true }
```

**Cheaper runs, only for you.** In `config.local.yaml`:

```yaml
models:
  implementer: sonnet
  tester: sonnet
```

## Role notes

All optional. Useful headings:

| Note | What goes in it |
|---|---|
| `orchestrator.md` | Extra questions to ask at the start, how to find or create a ticket, who to tell when a run ends |
| `planner.md` | Product context, design and copy guides, where architecture decisions are recorded |
| `implementer.md` | Toolchain pins, code generation, migrations after a rebase, first-deploy quirks |
| `reviewer.md` | Every place a merge is deployed to, compatibility rules, guides to check against |
| `tester.md` | Sign-in, test data, known limits of the environment, what looks like a bug and isn't |
