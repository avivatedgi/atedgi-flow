# Dashboard

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/dashboard-dark.svg">
    <img alt="The dashboard during a QA round, with example data" src="../assets/dashboard-light.svg" width="900">
  </picture>
  <br>
  <sub>An illustration with example data.</sub>
</p>

A live view of a run, the same in every session of it. It comes with the plugin and stays silent outside a run. Needs Claude Code 2.1.341 or newer; on an older version the flow works without it.

| Surface | What it shows |
|---|---|
| Band above the prompt | The run, the steps, review, QA and bug counts, a button for what waits on you, AFK, and the cost |
| Pane | **Overview**, a tab per session, and a **Timeline** |
| Session cards | `Status`, `Continue`, `Pause after step` and `Resume` send that session a message. In the orchestrator's pane, `Answer` and `Go AFK…` put text in your prompt box; you press Enter |

| Command | Does |
|---|---|
| `/atedgi-flow` | Status as text, and opens the pane. No model turn |
| `/atedgi-flow use <run dir> [role]` | Joins a run by hand |
| `/atedgi-flow history` | Compares finished runs: rounds, pass rate, minutes, cost |
| `/atedgi-flow off` | Leaves the run in this session |

## Who is part of a run

- A session whose first prompt has a line starting `You are the <role> in an atedgi-flow run`, followed by `Run directory: <path>` with a `STATE.json` in it.
- The session that runs `/atedgi-flow:run`, from the moment it writes the run's `STATE.json`. One orchestrator per run: a second one only views it.
- A session that types `/atedgi-flow use`.

## What it does for them

- **Live state** from the harness: working, thinking, waiting on you, idle, stalled (a turn open with no event for 20 minutes), gone. Mirrored to `<run>/live.json` for the agents.
- **No silent hangs while you are away.** During AFK, a permission prompt is answered with a deny and queued, and the session goes on with other work.
- **Route-first guard**, orchestrator only: before it edits files outside the run directory, runs git that changes history or branches, or merges a PR, you are asked. During AFK these are denied.
- **Watchdog**, orchestrator only: a session that is gone, stalled, or waiting on you for 10 minutes wakes the orchestrator and notifies you once.

The dashboard never approves anything. Every message it sends starts with `[atedgi-flow mod]`.

A running session keeps the version it started with. After updating the plugin, restart the sessions; the dashboard says so when it notices.
