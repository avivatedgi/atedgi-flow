<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
    <img alt="atedgi-flow: from an idea to a tested pull request" src="assets/banner-light.svg" width="620">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/avivatedgi/atedgi-flow/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/avivatedgi/atedgi-flow/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/avivatedgi/atedgi-flow/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/avivatedgi/atedgi-flow?label=release"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://code.claude.com/docs/en/plugins"><img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude_Code-plugin-8b5cf6.svg"></a>
</p>

<p align="center">
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="docs/how-it-works.md">How it works</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/dashboard.md">Dashboard</a> ·
  <a href="docs/troubleshooting.md">Troubleshooting</a>
</p>

**atedgi-flow is a Claude Code plugin that runs a change the way a small team would.** One session plans it with you, another builds it, a third tests it, and none of them approves its own work. You approve the plan, answer questions, and merge.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/flow-dark.svg">
    <img alt="You talk to the orchestrator. It runs five steps: the planner plans, the implementer builds, the planner reviews, the tester runs QA, and you merge. Review findings and QA bugs go back to the build." src="assets/flow-light.svg" width="900">
  </picture>
</p>

## Why

One long session that plans, codes and tests tends to agree with itself. It forgets early decisions as its context fills up, and it stops the moment it needs you. atedgi-flow is built around those three problems:

- **Separate judgment.** The planner never reads the implementation itself, so its view of the design isn't shaped by how it was built. The implementer doesn't review its own code, and the tester doesn't change it.
- **Memory on disk.** The plan, findings, bugs and test results are files. A session that dies is restarted and picks up where it was.
- **Questions first.** Each step asks what it needs in one round, then runs. In [AFK mode](docs/how-it-works.md#afk-mode), the run goes on while you're away.

It is a good fit for a feature or a risky change. For a typo, use a normal session: a run starts several sessions and many sub-agents, and costs accordingly. The final report includes the cost.

## Quick start

**1. Install the plugin**, for your user rather than for one project:

```bash
claude plugin install atedgi-flow --marketplace avivatedgi/atedgi-flow
```

**2. Set up a repository**, once. In Claude Code:

```text
/atedgi-flow:setup
```

It reads your CI, scripts and docs, asks what it can't find out, and writes a `.atedgi-flow/` folder for you to commit.

**3. Run a change:**

```text
/atedgi-flow:run let users export the report as CSV
```

The [getting started guide](docs/getting-started.md) walks through a first run step by step.

<details>
<summary><b>Requirements</b></summary>
<br>

| You need | For |
|---|---|
| [Claude Code](https://code.claude.com/docs) | Everything. The dashboard needs 2.1.341 or newer; the flow works without it |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec), initialized in the repository | The plan. Setup offers to help |
| [GitHub CLI](https://cli.github.com), signed in | Pull requests and CI |
| Python 3.10 or newer with PyYAML, or [uv](https://docs.astral.sh/uv/) | Reading the configuration |
| `git` and `jq` | Worktrees and run state |

</details>

## What you get

| | |
|---|---|
| **A plan you approve** | An interview, then an [OpenSpec](https://github.com/Fission-AI/OpenSpec) change with acceptance criteria, rejected alternatives, what is *not* being built, and every decision made without asking you |
| **An independent review** | Against the plan, your conventions and every place a merge is deployed to. Rounds repeat until nothing serious is open |
| **QA with evidence** | A checklist ordered by risk, run in a browser or on the command line. Failures become bug files, get fixed, and are tested again |
| **A live dashboard** | What each session is doing, what waits on you, and the cost so far |
| **AFK mode** | Every question and login up front, then unattended work to the goal you set, and one short report at the end |
| **Guard rails** | It never merges, never touches production, and keeps test passwords out of the model |

## The dashboard

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dashboard-dark.svg">
    <img alt="The dashboard: a card for each session with its state, context and cost, review and QA progress, and what is waiting on you" src="assets/dashboard-light.svg" width="900">
  </picture>
  <br>
  <sub>An illustration with example data.</sub>
</p>

It is the same in every session of a run, and silent outside one. Open it with `/atedgi-flow`. [More about the dashboard](docs/dashboard.md)

## Commands

| Command | Does |
|---|---|
| `/atedgi-flow:setup` | Sets up a repository, or changes its setup |
| `/atedgi-flow:run <what you want>` | Starts a run |
| `/atedgi-flow:run qa <PR>` | Tests a pull request that already exists |
| `/atedgi-flow:run resume <run dir>` | Continues a run |
| `/atedgi-flow` | Shows the status and opens the dashboard |
| `/atedgi-flow history` | Compares finished runs |

## Make it yours

Nothing about your stack is built in. Facts and commands go in `.atedgi-flow/config.yaml`:

```yaml
checks:
  - { name: test, run: npm test, when: any source file changed }

environment:
  kind: preview
  url: https://pr-{pr}.preview.example.com
  status: ./scripts/preview.sh commit {pr}

pr:
  labels: [needs-review]
```

What doesn't fit a key goes in a note per role, in plain words: how sign-in works in `tester.md`, where a merge is deployed in `reviewer.md`. Personal preferences stay out of git in `config.local.yaml`.

You can turn off review or QA, choose where you approve, set the model for each kind of work, and decide what may happen while you're away. The roles, the order of the steps and your approval of the plan are fixed.

[Every key and ready-made recipes](docs/configuration.md) · Examples: [a web app with previews](examples/web-app-preview/.atedgi-flow/config.yaml), [a command-line tool](examples/cli-library/.atedgi-flow/config.yaml)

## Updates

Claude Code doesn't update plugins from outside its own marketplaces by itself. To get the [latest release](https://github.com/avivatedgi/atedgi-flow/releases):

```bash
claude plugin marketplace update atedgi && claude plugin update atedgi-flow@atedgi
```

Then restart your sessions. To have it happen by itself, open `/plugin`, choose **Marketplaces**, then **atedgi**, and turn on auto-update.

## Documentation

| Read | To |
|---|---|
| [Getting started](docs/getting-started.md) | Do your first run |
| [How it works](docs/how-it-works.md) | Understand the sessions, the steps, the state on disk and the safety rules |
| [Configuration](docs/configuration.md) | Adapt it to a repository |
| [Dashboard](docs/dashboard.md) | See and steer a run |
| [Troubleshooting](docs/troubleshooting.md) | Fix a run that is stuck, and find answers to common questions |
| [Changelog](CHANGELOG.md) | See what changed |

## Contributing

The project is young, and its configuration may still change between 0.x versions. Bug reports and ideas are welcome in [issues](https://github.com/avivatedgi/atedgi-flow/issues). To work on the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
