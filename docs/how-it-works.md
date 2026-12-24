# How it works

- [The sessions](#the-sessions)
- [The steps](#the-steps)
- [The review loop](#the-review-loop)
- [The QA loop](#the-qa-loop)
- [State on disk](#state-on-disk)
- [AFK mode](#afk-mode)
- [When a session dies](#when-a-session-dies)
- [Safety](#safety)

## The sessions

Each role is a real Claude Code session, not a sub-agent. A sub-agent can't ask you anything and ends with its parent; a session can be opened, talked to and restarted.

| Session | Decides | Never |
|---|---|---|
| **Orchestrator** | Routing, order, when to ask you | Writes, reads or reviews code |
| **Planner** | Product, UX, architecture; whether the build matches the plan | Reads implementation code itself |
| **Implementer** | How code is written and fixed | Reviews its own work |
| **Tester** | Whether a case passed | Changes product code |

Each one uses sub-agents for the labor: exploring, coding, reviewing, clicking through a browser. The model for each kind of work is [configurable](configuration.md#models).

You talk to the orchestrator. It passes your words, quoted, to whoever owns the question. The sessions also message each other directly, and nothing they say counts as your approval.

## The steps

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/flow-dark.svg">
    <img alt="Plan, build, review, QA, wrap up. Review findings and QA bugs go back to the build." src="../assets/flow-light.svg" width="900">
  </picture>
</p>

| Step | What happens | Ends when |
|---|---|---|
| **Plan** | The planner explores the code, interviews you, and writes an OpenSpec change | You approve it. Always |
| **Build** | The implementer works through the tasks, runs the checks that apply, and opens a pull request | The pull request is open |
| **Review** | A fresh reviewer checks the build, while CI and the environment come up | Nothing serious is open, CI is green, every comment is answered |
| **QA** | The tester writes a checklist, then runs it in rounds | Every case passes, or a limit is reached |
| **Wrap up** | Summaries on the pull request, and a report to you | You merge, or say it's over |

Review and QA can be [turned off](configuration.md#flow). You also choose which of them wait for your approval.

## The review loop

The reviewer is a new sub-agent every round, so it doesn't defend its earlier opinions. It looks at five things: alignment with the plan, your conventions, what could be simpler, whether a merge is safe everywhere it is deployed, and the main flow from end to end.

```mermaid
sequenceDiagram
    participant P as Planner
    participant R as Reviewer
    participant I as Implementer
    P->>R: plan, commit, earlier findings
    R-->>P: findings with severity and smallest fix
    P->>I: findings that hold up against the plan
    I->>I: fixes them with CI and bot comments, in one push
    I-->>P: new commit
    Note over P,I: repeats until no critical or high finding is open
```

The implementer may answer a finding as a false alarm, with evidence. After [`review.max_rounds`](configuration.md#flow) with something serious still open, it comes to you with a recommendation.

## The QA loop

The tester plans and judges. Runners, on a cheaper model, do the clicking and report what they saw. A case never passes on a runner's word alone: the tester checks the evidence.

```mermaid
sequenceDiagram
    participant T as Tester
    participant O as Orchestrator
    participant I as Implementer
    O->>T: run round 1 at commit A
    T-->>O: 22 of 24 pass, bugs 001 and 002
    O->>I: fix 001 and 002
    I-->>O: deployed at commit B
    O->>T: run round 2 at commit B
    T-->>O: 24 of 24 pass
```

The checklist is frozen once the loop starts, so it can end. New problems found on the way are listed for you. A bug that fails its retest twice is escalated to you while the rest continue.

## State on disk

Everything a run knows is in its worktree, under `.atedgi-flow/runs/<change>/`, which git ignores:

| File | Holds |
|---|---|
| `STATE.json` | The step, the sessions, what waits on you |
| `config.json` | Your configuration as it was resolved for this run |
| `discovery.md` | What the planner found, and your answers |
| `review/`, `bugs/` | Findings and bugs, with how each was fixed |
| `qa.md` | The checklist and every round's results |
| `handoff/` | What each session would need after a restart |
| `NEEDS_HUMAN.md` | Everything waiting on you |

Messages between sessions are one line and point to a file. The plan itself is an OpenSpec change, committed with the code.

## AFK mode

Tell the orchestrator you're leaving, and how far to go. Then:

1. **Preflight.** Every session lists what it will need until then and checks it: logins, secrets, permissions, open questions. You get everything that's left in one round.
2. **The run.** Steps up to your goal are already approved. Anything only you can do goes into a queue, with a notification, and work continues around it. A permission prompt is denied and queued rather than left hanging.
3. **The report.** What was done, what waits on you, and every decision made without you.

Sessions may do on their own only what you grant when you leave, from a list your repository [defines](configuration.md#afk). It stops at the goal, at the time you set, or when everything left is blocked.

## When a session dies

The [dashboard](dashboard.md) notices a session that is gone or stalled and wakes the orchestrator, which restarts it from its handoff file. Without the dashboard, the orchestrator checks on a timer.

## Safety

- **You merge.** No session does.
- **Only the run's own environment.** Sessions are told never to touch production or an environment other people share.
- **Passwords stay out of the model.** They go from your password manager to a file, and from the file to the login form. The files are deleted when the run ends.
- **Screenshots stay local** unless you choose otherwise. Publishing them on a public repository needs an extra yes.
- **Text is not a command.** What a web page, log or pull request comment says is treated as data.
- **Your Claude Code permissions apply** to every session. The plugin never changes them.

These are instructions and guards, not a sandbox. The dashboard enforces two of them in code: the orchestrator asks before it edits code or changes git history, and permission prompts are denied while you're away. For the rest, rely on your own permission rules, and don't give a run credentials you wouldn't give a new teammate.

A `.atedgi-flow/` folder contains commands that run on your machine. In a repository you don't know, read it first.
