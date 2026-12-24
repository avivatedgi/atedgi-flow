# atedgi-flow

A Claude Code plugin that takes a change from an idea to a reviewed, tested pull request, using separate sessions that check each other's work.

```
        you ── approve ──┐
                         ▼
  orchestrator ─► planner ─► implementer ─► planner ─► tester ⇄ implementer ─► PR ready
                  OpenSpec     code, PR      review      QA        fixes        you merge
```

- **The planner** interviews you, writes an [OpenSpec](https://github.com/Fission-AI/OpenSpec) change, and later reviews the build against it.
- **The implementer** builds it, opens the PR, and fixes what review, CI and QA find.
- **The tester** writes a checklist ordered by risk, has runners execute it, and judges every result.
- **The orchestrator** is the session you talk to. It routes your words, keeps the state on disk, restarts sessions that die, and asks for your approval.

Going away? **AFK mode** asks every question up front, runs to the goal you set, queues what only you can unblock, and ends with a short report.

## Install

You need Claude Code, Python 3.10 or newer with PyYAML (or [uv](https://docs.astral.sh/uv/)), `git`, `jq`, the GitHub CLI signed in, and OpenSpec in the repository you use it on.

```bash
claude plugin install atedgi-flow --marketplace avivatedgi/atedgi-cc-flow
```

Install it for your user, not for one project: the sessions a run starts need it too.

## Use

1. **Once per repository**: `/atedgi-flow:setup`. It inspects the repository, asks what it can't find out, and writes a `.atedgi-flow/` folder. Commit it.
2. **Per change**: `/atedgi-flow:run <what you want>`. Also `/atedgi-flow:run qa <PR>` to test an existing PR, and `/atedgi-flow:run resume <run dir>`.
3. **Any time**: `/atedgi-flow` for the status and the [dashboard](docs/dashboard.md).

A run uses several sessions and many sub-agents. It suits a feature, not a typo. The final report includes the cost at list prices.

## Make it yours

Nothing about your stack is built in. The `.atedgi-flow/` folder says how your repository works:

| You want to | Use |
|---|---|
| Set the check commands, labels, models, review bots | `config.yaml` |
| Point QA at a preview deployment, a local server, or nothing | `environment` |
| Skip QA or review, or choose where you approve | `steps`, `approvals` |
| Explain sign-in, deploy targets, conventions, quirks | role notes: `planner.md`, `implementer.md`, `reviewer.md`, `tester.md` |
| Let sessions do something while you're away | `afk.grants` |
| Change something only for yourself | `config.local.yaml` |

Every key: [docs/configuration.md](docs/configuration.md). Examples: [a web app with previews](examples/web-app-preview/.atedgi-flow/config.yaml), [a command-line tool](examples/cli-library/.atedgi-flow/config.yaml).

What you can't change: the roles, the order of the steps, approval of the plan, and that you are the one who merges.

## Develop

| Path | Holds |
|---|---|
| `skills/run/` | The flow: the orchestrator's skill and a reference per role |
| `skills/setup/` | Writes a repository's `.atedgi-flow/` |
| `scripts/` | Config loader, run state, heartbeat, cost, screenshots |
| `hooks/`, `types/` | The dashboard |
| `tests/` | Tests for the dashboard and the scripts |

```bash
claude --plugin-dir .
```

```bash
claude plugin validate . && claude plugin test . && python3 -m unittest discover tests
```

## License

[MIT](LICENSE)
