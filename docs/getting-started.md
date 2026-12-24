# Getting started

This guide takes you from nothing to a first pull request. Pick a small, real change for it: something you'd review in one sitting.

## 1. Install

```bash
claude plugin install atedgi-flow --marketplace avivatedgi/atedgi-flow
```

Install it at user scope, the default. A run starts sessions in a new worktree, and a plugin enabled only in your current checkout may not be there.

Check the rest of what it needs:

```bash
openspec --version && gh auth status && jq --version && python3 -c "import yaml"
```

If the last part fails, install PyYAML or [uv](https://docs.astral.sh/uv/). To install OpenSpec, see [its README](https://github.com/Fission-AI/OpenSpec).

## 2. Set up the repository

Open Claude Code in the repository and type:

```text
/atedgi-flow:setup
```

It reads your CI configuration, scripts, recent pull requests and docs, then asks what it couldn't find out: how to test a change, how test users sign in, which steps you want to approve. The result:

```text
.atedgi-flow/
├── config.yaml     facts and commands
├── tester.md       notes for a role, only where needed
└── .gitignore
```

Read it, then commit it to your base branch. You can run setup again whenever something changes.

> [!TIP]
> Start small. A `config.yaml` with your test command is enough for a first run. Add notes when a session gets something wrong that a sentence would have prevented.

## 3. Start a run

```text
/atedgi-flow:run let users export the report as CSV
```

The session you type this in becomes the **orchestrator**. It asks a few questions (the name of the change, the models), creates a worktree with its own branch, and starts the planner, the implementer and the tester there.

## 4. Approve the plan

Open the planner's session. It has explored the code, and now interviews you: who is this for, what is out of scope, what happens when there is nothing to export. Each question comes with a recommendation.

It then writes an OpenSpec change. Read two parts closely before you approve it in the orchestrator's session:

- **"Decisions I made without asking"**, where you can veto anything;
- **"Not doing"**, which is where misunderstandings show up.

This is the cheapest moment to change your mind. Nothing is built before you approve.

## 5. Let it build and review

The implementer builds the plan and opens a pull request. The planner's reviewer checks it while CI runs, and the two go back and forth until nothing serious is open. You get a short report and approve the step.

You can talk to the orchestrator at any time. Say "the button should be on the toolbar" and it passes your words to the session that owns the question.

## 6. Test it

The tester writes a checklist and shows it to you with what it left out. Once you approve, it runs every case, files bugs, and tests the fixes again.

## 7. Merge

The final report says what was built, what was tested, what wasn't, and what it cost. The pull request has a summary from the implementer and one from the tester. Read the diff, and merge it yourself: the plugin never does.

Tell the orchestrator the run is over, so test data and saved sign-ins are cleaned up.

## Next

- Going to be away for a while? Say "I'm going AFK until 6pm" ([AFK mode](how-it-works.md#afk-mode)).
- Have a pull request that needs testing? `/atedgi-flow:run qa <PR>`.
- Something stuck? [Troubleshooting](troubleshooting.md).
