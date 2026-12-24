# Troubleshooting

Start with `/atedgi-flow`. It shows what each session is doing and what waits on you.

## Setup

**`no .atedgi-flow/config.yaml`**
Run `/atedgi-flow:setup`. If you have, commit the folder to the base branch, or keep it in the main checkout: a run looks in both.

**`config.py needs PyYAML`**
Install PyYAML for the `python3` on your `PATH`, or install [uv](https://docs.astral.sh/uv/), which the script then uses by itself.

**An `unknown key` error**
Usually a typo. Every key is in [Configuration](configuration.md#keys).

## During a run

**A session seems stuck**
Open it. Most often it is waiting for a permission prompt or an answer. The dashboard marks it "waiting on you".

**A message between sessions waits for my approval**
The desktop app may hold messages from other sessions. You can allow them with `"crossSessionInbound": "accept"` in your own user settings. That applies to every session you run, so it is your call.

**A session works in the wrong folder**
Every session checks this first and tells the orchestrator, which starts it again in the worktree.

**I closed everything. How do I continue?**
In a new session: `/atedgi-flow:run resume <run dir>`. The run directory is `.atedgi-flow/runs/<change>` in the change's worktree.

**CI is green but the run waits**
It also waits for the review bots you listed, for unanswered comments, and for the environment to run the latest commit.

## The dashboard

**Nothing shows**
It needs Claude Code 2.1.341 or newer: check `claude --version`. A session keeps the plugin version it started with, so restart it after an update.

**A session is missing from it**
Type `/atedgi-flow use <run dir> <role>` in that session.

## Questions

**Can I use it without OpenSpec?**
No. The plan is an OpenSpec change, and the build and the review both work from it.

**Can I use it without GitHub?**
Not today. Pull requests, CI and comments go through the GitHub CLI.

**What does a run cost?**
It depends on the change and the models. The dashboard shows it live, and the final report totals it at API list prices, which is not what a subscription charges. To spend less, set cheaper [models](configuration.md#models) or turn off a step.

**Can I add a role or change the order of the steps?**
No, but you can change what each role knows and does through [role notes](configuration.md#role-notes).

**Can two runs go at once?**
Yes. Each has its own worktree, branch and sessions. They share your machine, so mark heavy checks `exclusive` and watch the load.

**How do I remove it?**
`claude plugin uninstall atedgi-flow`. Delete `.atedgi-flow/` from the repository, and any worktrees you no longer need.

Something else? [Open an issue](https://github.com/avivatedgi/atedgi-flow/issues) with your Claude Code version and what `/atedgi-flow` shows. Leave out anything private.
