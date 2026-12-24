# AFK mode

The engineer is leaving. Get everything the run will need from them now, then run unattended to the goal they set, and end with one short report. AFK can start at any step.

## 1. Set the goal (one round)

- **Goal**: how far to go. Default: through QA and the PR summaries, with the PR ready for final review. Other options: through build and review; through the next QA round only.
- **Until**: when they'll be back, if they know.
- **Pre-approvals**: the steps up to the goal. Anything outside it waits.
- **Grants**: what the sessions may do on their own meanwhile. Offer `afk.grants` from the config, each with its command and when it applies, plus these two: rebase the change's own branch onto the base branch and push it with `--force-with-lease`; wake the PR's own environment and restore its labels. Only what the engineer picks is granted.

Record everything in `STATE.json` (`afk`).

## 2. Preflight: one round, every session

Every session the goal needs must be running, so it can check its own access while the engineer is still here. If the goal includes QA and its questions haven't been asked, ask them in this round.

**The planner's interview is never skipped.** If the plan isn't approved yet, the planner interviews the engineer now; AFK starts once the plan is approved.

Message each session: `afk preflight: goal <goal>. List what you will need, check it, reply with what is left`. Collect the replies into `NEEDS_HUMAN.md ## Preflight`. Each session checks, rather than guesses:

| Need | Check |
|---|---|
| The repository's own | Run every `afk.preflight` command: exit 0 is ready; otherwise show the engineer its `fix`. |
| Logins | Every cloud, registry and `gh` login the run uses works now. Note any that expires before `until`. |
| Secrets | Fetch every secret into `<run>/secrets/` now, while a password manager can still ask ([tester.md](tester.md#secrets)). |
| Environment | It runs the PR head, it's awake, and its labels are set. |
| Browser | A browser tool is available to the tester, when `qa.browser` is on. |
| Sign-in | Every test user is signed in and the state is saved, or the engineer has agreed how it will be done. |
| Permissions | List every command you will run until the goal, cleanup included, and match each against the allow and deny rules in the settings files and hooks. **Never run one to find out.** For each that would prompt, give the exact rule the engineer can add. Never change permission settings or hooks yourself. |
| Decisions | Every open question for the engineer, asked now. |
| Disk and services | Enough free disk for the builds, and the container runtime is up when the checks need it. |
| The machine | Plugged in, and kept awake until past `until` (the app's keep-awake request, where there is one). |
| Remote Control | Notifications reach a phone only while it is connected. If it is off, ask the engineer to turn it on. |
| Other PRs | Whether this PR's base is another open PR, or another open PR touches the same files. |
| Branch | The branch name passes the repository's rules, or the first push fails. |
| Messages | Optionally, held messages between sessions ([contract.md](contract.md#live-state)). |

Ask the engineer, in one round, for everything left. Re-run the checks that failed. Only then: "You can go. Goal: <goal>. Back by <until>?"

## 3. Run unattended

- **Never stop on a blocker.** What only the engineer can do goes into the queue; the session goes on with everything that doesn't depend on it.
- **Use the grants** when needed, and log each use in `handoff/<role>.md`. Nothing outside them.
- **The watchdog** restarts a dead session once. A second death, or a restart the app refuses, is queued.
- **Permission prompts** that still come up are denied by the dashboard and queued as `Q<n>`. Don't retry the command or reach the same result another way.
- **Questions that need thought** are queued as `(needs thought)`. Take the planner's recommended option only when it is reversible and inside the approved plan, and record it under "Decisions I made without you".

## The queue

`<run>/NEEDS_HUMAN.md`, one entry per item, written only by the orchestrator. Other sessions send `needs human: …`. Each item says what was decided before, what changed, the risk and the options ([reports.md](reports.md#queue-item)).

### Notifications

Push a notification (the `PushNotification` tool, where there is one) for every queued item, sent only by the orchestrator. Lead with the action and say where it can be done:

- `(one tap)`: a yes/no or a choice; doable from a phone;
- `(at the laptop)`: a login page, a password manager prompt, a sign-in;
- `(needs thought)`: a design or scope question; the run continues around it.

Example: `atedgi-flow: approve the cloud login, at the laptop (QA blocked)`.

Never notify for progress. Two more, one each: the run stopped early, and a stalled session the watchdog could not restart.

When the engineer answers, re-check the queue and close what they unblocked.

## 4. Stop

At the first of these:

- the goal is reached;
- `until` passes;
- every remaining step is blocked on the queue;
- nothing progressed for 90 minutes after one watchdog restart: no commit, review round or judged case, and no session working. A long QA round counts as working while its runners run.

Set `afk.on` to false, send the AFK report ([reports.md](reports.md#afk-report)), and wait. Don't start anything new.
