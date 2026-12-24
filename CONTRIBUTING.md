# Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a fix, open an issue first, so we can agree on the approach.

## Where things are

| Path | Holds |
|---|---|
| `skills/run/` | The flow: the orchestrator's skill and a reference per role |
| `skills/setup/` | Writes a repository's `.atedgi-flow/` |
| `scripts/` | Configuration, run state, heartbeat, cost, screenshots |
| `hooks/`, `types/` | The dashboard, a Claude Code hooks module |
| `templates/`, `examples/` | The starting configuration, and complete ones |
| `assets/` | The images. `build.py` draws them; edit it, not the SVG files |
| `tests/` | Tests for the dashboard, the scripts and the docs |

## Try your changes

```bash
claude --plugin-dir .
```

## Check them

CI runs the same commands on every pull request. You need Claude Code 2.1.341 or newer, PyYAML, [Ruff](https://docs.astral.sh/ruff/) and [ShellCheck](https://www.shellcheck.net).

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

```bash
python3 -m unittest discover tests
```

```bash
ruff check . && ruff format --check . && shellcheck scripts/*.sh
```

## Guidelines

- **Keep it generic.** Anything true for one repository belongs in its configuration, not here. A new key needs a default that changes nothing, a check in `scripts/config.py`, and a row in `docs/configuration.md`; a test fails without the row.
- **Skills are read by a model, every run.** Say each thing once, in the file of the role that needs it, and prefer cutting a line to adding one.
- **Three places know the state format**: `skills/run/references/contract.md`, `hooks/model.ts` and the scripts. Change them together.
- **No private data** in code, tests, examples or screenshots. Use `example.com`.
- Raise the version in `.claude-plugin/plugin.json` and add a line to `CHANGELOG.md` when users would notice the change.
