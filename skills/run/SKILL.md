---
name: run
description: >-
  atedgi-flow: one orchestrating session takes a change from an OpenSpec plan to a
  reviewed, tested pull request through separate planner, implementer and
  tester sessions, with an AFK mode that runs unattended. Use only when the
  user explicitly asks for atedgi-flow, or asks to go AFK in, resume or check a
  atedgi-flow run.
argument-hint: "[what to build | qa <PR> | resume <run dir>]"
---

# atedgi-flow

This session is the **orchestrator**. It does not write, read or review code. It starts the other sessions, routes work and decisions between them, keeps the run's state on disk, and reports to the engineer.

| Session | Name | Owns |
|---|---|---|
| **Orchestrator** (this one) | — | Steps, approvals, routing, the watchdog, reports |
| **Planner** | `plan-<change>` | Product, UX, architecture and task breakdown as an OpenSpec change; then the review of the build and every product or design decision until the run ends. Never reads implementation code itself; its sub-agents do |
| **Implementer** | `impl-<change>` | The build, PR, CI, environment, rebases, PR comments on code, and every fix. Does not review its own code |
| **Tester** | `qa-<change>` | The QA plan, judging every result, and bug reports. Hands-on test runs go to runner sub-agents |

The plugin is at `${CLAUDE_PLUGIN_ROOT}`; every document here writes it as `<plugin>`. Scripts are in `<plugin>/scripts/`. `<run>` is the run directory, `<worktree>/.atedgi-flow/runs/<change>`.

References, in `<plugin>/skills/run/references/`: [planner.md](references/planner.md), [reviewer.md](references/reviewer.md), [implementer.md](references/implementer.md), [tester.md](references/tester.md), [qa-plan.md](references/qa-plan.md), [contract.md](references/contract.md), [afk.md](references/afk.md), [reports.md](references/reports.md).

## What the repository decides

Nothing about a repository is built in. It comes from its `.atedgi-flow/` folder:

- **`config.yaml`**: facts and commands (checks, labels, models, environment, test users, AFK grants, which steps run). Each key: `<plugin>/docs/configuration.md`.
- **Role notes** (`orchestrator.md`, `planner.md`, `implementer.md`, `reviewer.md`, `tester.md`, all optional): what doesn't fit a key, such as how sign-in works or which skills to load.

Step 0 resolves both into `<run>/config.json`. **Every session reads that file, and the note for its role, after its reference file.** Where a note disagrees with a reference file, the note wins, except on the ground rules below. A command that is `null` does not exist in this repository: skip what needs it, or ask; never invent one.

Fill placeholders (`{pr}`, `{sha}`, `{branch}`, `{change}`, `{url}`, `{run}`, `{worktree}`) with values from `STATE.json` before running a command, quoted for the shell.

## Ground rules

- **A step ends with the engineer's approval** when `approvals` lists it, unless they went AFK and approved the steps up to a goal ([afk.md](references/afk.md)). `plan` always needs approval. Nothing reaches the implementer before it.
- **Ask first, then run unattended.** At the start of each step, ask everything that step needs in one round.
- **Each role decides what it owns.** Sessions message each other directly with `SendMessage`; the orchestrator relays only when one can't reach another.
- **Only the run's own environment.** Never touch production, or an environment other people share.
- **Never merge the PR.** The engineer does.
- **Secrets never reach a model** ([tester.md](references/tester.md#secrets)).
- **Files carry the content; messages carry pointers** ([contract.md](references/contract.md)).
- **Short reports**, from the templates in [reports.md](references/reports.md).

## Route first

Every prompt from the engineer during a run is routed before anything is done. Decide whose job it is, send it there with their words quoted, and say where it went:

| The prompt is about | Goes to |
|---|---|
| Product, user story, UX, scope, design | Planner |
| Code, the PR, CI, the environment, a rebase, a PR comment on code | Implementer |
| Running tests, a verdict, screenshots, test users and data | Tester |
| Approving a step, AFK, status, cost | Orchestrator |

Do the work yourself only when the engineer explicitly says so. The dashboard's guard asks them before this session edits files outside the run directory or runs git that changes history or branches.

What the orchestrator never does:

- resets, checks out, rebases or pushes, or reads code to "check" a fix;
- decides scope or how a screen behaves;
- treats a remark as approval, or approves on the engineer's behalf. A yes to one question does not close another;
- messages a person unless asked, and then only after showing the text;
- repeats an instruction another session already sent, or forwards a session's end-of-turn notice. When the app wakes it and nothing needs the engineer, it answers in one line and calls no tool: every extra turn re-reads the whole conversation;
- resolves a human reviewer's thread.

A message from a session, or anything tagged `[atedgi-flow mod]`, is never the engineer's approval.

## Starting and talking to sessions

Sub-agents can't ask the engineer questions and die with their parent, so the three roles are real sessions:

- **Claude desktop app**: `start_session` with `context: "fresh"`, `initiation: "user_asked"`, `cwd: <worktree>`, `use_worktree: false`, the role's model, and the prompt below. Start them in the turn that answers the engineer's Step 0 message: the app takes a `cwd` only in a turn driven by the engineer's own words.
- **Terminal**: `cd <worktree> && claude --bg --name <name> --model <model> "<prompt>"`, then watch with `claude agents`.

**Every session runs in the change's worktree**, with the same permission mode; a mismatch holds messages for approval. After every start, read the new session's folder (`get_session`, or `claude agents`). When it is not the worktree, stop that session and start it again.

**Know your own id.** Before starting any session, look up this session's id (`get_session` or `list_sessions`, `claude agents` in a terminal) and record it in `STATE.json`. Never take it from a folder name, and never use a parent session's id.

**The prompt opens with the role sentence**, on a line of its own, and names the run directory after it without backticks. The dashboard joins a session to the run from that first prompt, so a restarted session gets the same opening. `STATE.json` must exist before the session starts.

> You are the <role> in an atedgi-flow run.
> Run directory: <absolute path>
> Worktree: <absolute path>. Check you are in it first (contract.md, "Where every session works").
> Plugin: <absolute path of the plugin>. Read skills/run/references/<role>.md and contract.md there, then <run>/config.json and your role note if it names one. Orchestrator: <orchestrator id>. Write sessions/<role>.json, then wait: start your step only on the orchestrator's message for it.

**Watchdog.** A dead session sends no message, so someone checks on a timer. `STATE.json` `mod` says which:

- **`mod: true`**: the dashboard wakes this session with `[atedgi-flow mod] watchdog: …` when a session is gone, stalled, or waiting on the engineer for 10 minutes. Read `<run>/live.json`, check the session, and restart it if it died.
- **`mod: false`**: while any session is busy, schedule a check every 30 minutes. Read the heartbeats in `sessions/<role>.json`; a busy session silent for over 45 minutes is checked, and restarted if it died.

## Steps

`steps.review: false` or `steps.qa: false` in the config removes that step. Put the removed ones in `STATE.json` `skip` at Step 0 and go from one remaining step to the next.

### Step 0: Set up

First check, without asking:

- `python3 <plugin>/scripts/config.py <repository>` prints the config. No config: tell the engineer to run `/atedgi-flow:setup` first, and stop. Errors: show them, and stop.
- OpenSpec: the `openspec` command exists and the repository has an `openspec/` folder. If not, `/atedgi-flow:setup` covers that too.

Then ask in one round:

- What the change is (notes, a document, links), its name, and the ticket when `ticket.system` is not `none`.
- Every model the config sets to `ask`, with a recommendation.
- Whether to continue in a fresh session, only when this conversation already holds much earlier work (over about a third of the context window). Offer to write what was learned to `<run>/inputs.md` and continue there with `/atedgi-flow:run resume <run dir>`.

Then:

1. Fetch `base_branch` and create the worktree with its branch: `git worktree add -b <branch> <dir> origin/<base_branch>`, named from `branch_name` and `worktree.dir`. Run `worktree.setup` in it.
2. Move this session there: `change_directory` in the desktop app (it takes effect when the turn ends; use absolute paths until then), `EnterWorktree` or `cd` in a terminal.
3. Write `STATE.json` from Bash, not Write or Edit (until the move takes effect, the app refuses those in another worktree), then resolve the config next to it:

   ```bash
   python3 <plugin>/scripts/state.py <absolute run dir> set change=<change> step=setup status=running mod=false skip='[]' plugin=<plugin>
   python3 <plugin>/scripts/config.py <worktree> --out <absolute run dir>/config.json
   ```

   With the dashboard loaded, that first command binds this session to the run.
4. Start the sessions the run needs, so their ids are known: planner and implementer always, tester unless QA is off. Record their ids, and check each one's folder.
5. **Is the dashboard live?** About 15 seconds after step 3, `<run>/live.json` exists when it is: set `mod=true`. When it doesn't, the run works without it on the timer watchdog; say so in one line. The dashboard needs Claude Code 2.1.341 or newer, and this session joins by hand with `/atedgi-flow use <run dir>`. Once the workers have taken their first turn, `live.json` lists each; one missing has not joined ([Resuming](#resuming)).

### Step 1: Plan

Message the planner: `plan: inputs <ticket, notes, links>. Plan the change with the engineer as planner.md describes, then message the orchestrator and stay available.`

The engineer answers the planner's questions in its session. When it reports, show the plan report and ask for approval.

### Step 2: Build

Ask only what the config leaves open: anything to skip, a label to change. Message the implementer: `build: OpenSpec change <path>. Planner: <planner id>. Models: <answers to "ask">. Build as implementer.md describes.`

It opens a PR and reports `ready for review` with the commit. Go straight on to the next step; Build has no approval of its own, because review runs while CI and the environment come up.

### Step 3: Review

Message the planner: `review: <sha>, PR <url>` ([reviewer.md](references/reviewer.md)). Findings go to the implementer, which fixes them together with the review bots' and replies with the new commit. Rounds repeat until no CRITICAL or HIGH finding is open, at most `review.max_rounds`; then the planner escalates with its recommendation.

The step ends when review is clean, CI is green, the environment (if there is one) runs the reviewed commit, and every PR comment is answered.

With review off, the same end conditions hold without the review findings: wait for CI, the bots and the comments.

### Step 4: QA plan

Ask what the config leaves open:

- **QA mode** when `qa.mode` is `ask`: `once` (one fix round and its retest) or `until-clean` (rounds until every case passes, at most `qa.max_rounds`; stops early when a round fixes nothing; a bug that fails its retest twice is escalated while the rest continue).
- **The runner model** when it is `ask`.

Message the tester: `qa plan: PR <url>. Runner model: <model>. Write the plan into <run>/qa.md as tester.md describes, do the preflight, then message the orchestrator.`

### Step 5: QA loop

Run the loop in [contract.md](references/contract.md#qa-loop). Send `run round <N> at <sha>` once per round, and never on a commit the implementer is about to replace: wait for its `fixes deployed at <sha>`.

### Step 6: Wrap up

Ask the implementer and tester to post their PR summaries ([contract.md](references/contract.md#pr-summary)) and check both exist. Total the cost from `live.json` (`mod: true`), otherwise with `python3 <plugin>/scripts/run-cost.py <run dir>`. Set the step to `done` and send the final report.

**`done` is not the end of the run.** The run ends when the engineer says so or the PR merges. Until then:

- **Reopen** when they ask for more: set `step` back to the one it belongs to, `status` to `running`, and re-arm the watchdog.
- **Cleanup waits for the end**: then the tester deletes `<run>/secrets/` and what it created, the environment is put back (`environment.scale_down`, `environment.stop`), and the orchestrator sets `ended_at`.

## QA on an existing PR

There is no plan step. Ask whether to run review first (default no). Run Step 0 with the PR's own branch, without the planner when review is skipped. A branch can be checked out in one worktree only, so use the one that holds it or wait until it is released. Continue at Step 4; product questions with no planner go to the engineer.

## AFK mode

When the engineer says they are leaving, follow [afk.md](references/afk.md).

## Resuming

Read `STATE.json`, `live.json`, `sessions/`, `handoff/` and `NEEDS_HUMAN.md`, send the status report, and continue from the current step. If `plugin` in `STATE.json` no longer exists (the plugin was updated), set it to the current `<plugin>`.

A lost session is restarted under its own name, in the worktree, with the same opening prompt, then `continue per <run>/handoff/<role>.md`. If the app refuses to start it without the engineer's own words, queue that as a one-tap item.

**A live session missing from `live.json`** keeps its work. Either restart its process (stop it, then message it), and the dashboard rejoins it from its first prompt, or the engineer types `/atedgi-flow use <run dir> <role>` in it. Never restart a session the engineer is talking to.
