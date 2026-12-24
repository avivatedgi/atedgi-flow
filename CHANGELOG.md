# Changelog

Versions follow [Semantic Versioning](https://semver.org). Before 1.0, a minor version may change the configuration or the format of a run's state; a patch never does.

## 0.1.0

The first release.

- **The flow**: an orchestrator takes a change from an OpenSpec plan to a reviewed, tested pull request through separate planner, implementer and tester sessions.
- **Configuration per repository**: `.atedgi-flow/config.yaml` for facts and commands, a note per role for the rest, and `/atedgi-flow:setup` to write them.
- **Optional steps**: turn off review or QA, choose what waits for your approval, and set the model for each kind of work.
- **AFK mode**: questions up front, unattended work to the goal you set, and one report at the end.
- **The dashboard**: a live view of every session, what waits on you, and the cost. Needs Claude Code 2.1.341 or newer.
