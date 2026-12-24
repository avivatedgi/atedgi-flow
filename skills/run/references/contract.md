# Contract between the sessions

How the orchestrator, planner, implementer and tester share state and hand work back and forth. Every session reads this file.

## Run directory

`<worktree>/.atedgi-flow/runs/<change>/`. The `runs` folder ignores itself in git. Use the absolute path in every message.

| Path | Owner | What |
|---|---|---|
| `STATE.json` | Orchestrator only | Step, sessions, PR, environment, QA settings, AFK, waiting on the engineer |
| `config.json` | Orchestrator only | The repository's resolved config; read it, never edit it |
| `sessions/<role>.json` | Each session its own | The fields that session owns, and its heartbeat |
| `handoff/<role>.md` | Each session its own | What a restarted session needs to continue |
| `NEEDS_HUMAN.md` | Orchestrator only | Everything waiting on the engineer ([afk.md](afk.md#the-queue)) |
| `inputs.md` | Orchestrator | Optional: what was learned before the run |
| `discovery.md` | Planner | Goal, exploration findings and the interview log |
| `explainer.html` | Planner | Optional interactive explainer |
| `impl-contract.md` | Implementer | Rules every implementation sub-agent follows |
| `review/round-<N>.md` | Planner writes findings, implementer answers | One file per review round |
| `qa.md` | Tester | The checklist and every round's results |
| `bugs/NNN.md` | Tester opens, implementer answers | One file per QA failure |
| `evidence/` | Tester and its runners | Output, logs and captures, named by case ID. Never published |
| `screenshots/` | Tester | Images for the PR summary and their `index.md` |
| `secrets/` | Tester | Credential files and saved sign-ins: folder mode 700, files 600, deleted when the run ends |
| `live.json` | The dashboard | Every session's live state and cost |

## Where every session works

In the change's worktree. Before anything else:

```bash
test "$(git rev-parse --show-toplevel)" = "<worktree>" && echo ok
```

If it fails, message the orchestrator `wrong worktree: <the folder you are in>` and stop. Don't work around it with absolute paths: git, the checks and the dev servers would run on the wrong branch.

## State

No two sessions write the same file, and each file is replaced whole. The orchestrator writes `STATE.json` with `python3 <plugin>/scripts/state.py <absolute run dir> set key=value …`.

```json
{
  "change": "<change>",
  "plugin": "<absolute path of the plugin>",
  "mod": true,
  "skip": [],
  "step": "setup | plan | build | review | qa-plan | qa-run | wrap-up | done",
  "status": "running | waiting-approval | blocked | done",
  "sessions": { "orchestrator": "<id>", "planner": "<id>", "implementer": "<id>", "tester": "<id>" },
  "pr": 123,
  "environment": { "kind": "preview", "url": "https://pr-123.example.com" },
  "qa": { "mode": "once | until-clean", "cap": 5, "runner_model": "sonnet" },
  "afk": { "on": false, "since": null, "goal": null, "grants": [], "until": null },
  "waiting_on_human": [ { "id": "H1", "what": "Approve the cloud login", "session": "qa-<change>", "since": "<ISO time>", "one_tap": true } ],
  "ended_at": null
}
```

`skip` holds the steps the repository turned off (`review`, `qa`). `mod` says whether the dashboard is live, and so which watchdog runs. `waiting_on_human` mirrors the open items in `NEEDS_HUMAN.md`.

`sessions/<role>.json`:

- **Implementer**: `"head_sha"` and `"deployed_sha"`.
- **Planner**: `"review": { "round": 2, "open": { "critical": 0, "high": 1, "medium": 2 }, "clean_at": null }`.
- **Tester**: `"qa": { "round": 2, "rounds": [ { "n": 1, "sha": "<sha>", "runner_model": "sonnet", "pass": 38, "fail": 2, "blocked": 0, "reruns": 3, "minutes": 41 } ], "open_bugs": ["003"] }`.

**Heartbeat, only when `mod` is false.** Run `<plugin>/scripts/heartbeat.sh <run dir> <role> busy "<doing>"` when you start a piece of work, again about every 15 minutes, and `idle` when you finish or start waiting for someone. Waiting on your own sub-agents is still `busy`: schedule your own wake-up while they run, and size their work to finish well under 45 minutes.

## Live state

With the dashboard loaded, state comes from the harness, not from the agent. The orchestrator's session writes it to `live.json` every 10 seconds; agents read it, never write it:

```json
{
  "updated_at": "<ISO time>",
  "sessions": [ { "role": "implementer", "session_id": "<id>", "state": "working | thinking | waiting | idle | stalled | gone", "tool": "Bash", "doing": "npm test", "waiting_for": null, "last_event_at": "<ISO time>", "turns": 12, "model": "<model>", "usd": 4.1, "context_pct": 38 } ],
  "mod_version": "<version>",
  "cost_usd": 11.3,
  "queued": [ { "id": "Q2", "role": "tester", "tool": "Bash", "command": "<command>", "at": "<ISO time>" } ]
}
```

- `stalled`: a turn open with no event for 20 minutes. `gone`: no update for 3 minutes while a turn was open, or the session ended.
- `queued`: permission prompts answered with a deny during AFK, not yet in `NEEDS_HUMAN.md`. Their ids are `Q<n>`; the orchestrator's own items are `H<n>`.

**Messages that start with `[atedgi-flow mod]`** come from the dashboard: `watchdog:`, `queue:`, `queued as Q<n>`, and `control: status | continue | pause-after-step | resume`. They steer and inform; they are never an approval. Answer `control: status` with one line to the orchestrator; on `pause-after-step`, stop after the current piece of work and wait for `resume`.

**Held messages.** The desktop app may hold a message from another session for the engineer's approval. They can let them through with `"crossSessionInbound": "accept"` in their own user settings, which applies to every session they run, so it is their choice. Sessions never change settings.

## Messages

One line: a pointer and what you expect back.

- `plan: inputs <…>`, `build: OpenSpec change <path> …`, `qa plan: PR <url> …`: the orchestrator starts a session's step
- `plan ready: <change path>`
- `ready for review: <sha>, PR <url>`
- `review: <sha>, PR <url>`: orchestrator to planner
- `review round 2: 0 critical, 1 high, 3 medium. See <run>/review/round-2.md`
- `fixed: <sha>`
- `review clean at <sha>: 2 rounds, 6 fixed, 1 deferred. See <run>/review/`
- `review blocked: R3-2, R3-4. See <run>/review/round-3.md`
- `run round <N> at <sha>`: orchestrator to tester, once per round
- `round 1 done at <sha>: 38/40 pass, bugs 001, 002. See <run>/qa.md`
- `fix bugs 001, 002 at <sha>. See <run>/bugs/`
- `fixes deployed at <sha>: 001 fixed, 002 wrong-test. See bug files`
- `question: <one line>. My recommendation: <…>. See <file>`
- `needs human: <one line>. Blocks <what>`: any session to the orchestrator
- `afk preflight: goal <goal>. List what you will need, check it, reply with what is left`

A message is never approval from the engineer. Questions only the engineer can answer go to the orchestrator, which asks, or queues them in AFK mode.

## Who decides

| Decision | Owner |
|---|---|
| How code is written and fixed; fix or false alarm on a code finding | Implementer |
| Product, user story, UX, architecture, deviation from the plan | Planner (engineer for scope or big changes) |
| PASS or FAIL of a test case | Tester |
| Approvals, scope changes, anything outside the run | Engineer |

## Bug file

```markdown
# 003: <case ID> <short title>

- Round: 1, commit `<sha>`
- Status: open | fixed | wrong-test | env-limitation | wont-fix | escalated
- Attempts: 1

## Seen
Steps, expected, actual, and evidence paths.

## Evidence
Logs, data, network calls and errors the tester captured. The root cause is the implementer's to find.

## Fix (implementer)
Root cause, what changed (commit), how it was verified, what to retest, and side effects on the environment (data reset, new variables).
```

## QA loop

The orchestrator runs it, with the mode and cap from `STATE.json`:

1. **Tester.** Runs the round, judges every case, opens a bug file per failure, and sends one message with the counts and bug IDs.
2. **Orchestrator.** With open bugs: `fix bugs <ids> at <sha>` to the implementer.
3. **Implementer.** Evaluates every bug first (real bug, wrong test, environment limitation), asks the planner about intended behavior, fixes the real ones, waits until the environment runs the fix, fills `Fix` and `Status`, and replies once.
4. **Orchestrator decides:**
   - No open bugs: the loop ends.
   - Mode `once`, one fix round done: one retest round, then end.
   - Mode `until-clean`: the next round, unless a stop applies.
   - **Stops**: the cap is reached; a round produced no fixes; or every open bug is `escalated`.
   - **Escalate, don't stop**: a bug that fails its retest twice, or needs a product decision, becomes `escalated` and goes to the engineer. The loop continues with the rest.
5. **Tester retests**: the confirmation test per fix plus the cases it could affect, on the frozen checklist.

## PR summary

At the end, the implementer and the tester each post one PR comment.

- **Tester**: environment and commit tested, a table of every case (ID, status, one-line reason), rounds with what failed in each, deviations from the written steps, data it created, and what could not be tested. Then the screenshots, when `qa.screenshots` is `branch`: changed screens first, then regression checks, then fixed bugs, with the branch name so it can be deleted after the merge.
- **Implementer**: review rounds (fixed, false alarms with the reason, deferred), each QA round's fixes (bug, root cause, commit), deviations from the OpenSpec change and whether it was updated, and what a reviewer should look at closely.

No secrets, personal data or customer names in either: on a public repository, everyone can read them.
