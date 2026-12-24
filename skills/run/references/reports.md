# Reports

Every message the orchestrator sends the engineer uses one of these templates. The engineer should get it in under a minute.

- Lead with the outcome. Problems in one line each, high level; details stay in the run files, linked.
- No logs, no SHAs beyond the head, no session IDs. Link PRs and files.
- Leave out empty sections.
- At most about 15 lines.

## Step report

When a step ends, whether or not it waits for approval.

```markdown
**<Step> done**: <one-line outcome>

- <key result>: PR <link> · CI <green/red> · env on <short sha>
- <what changed or was decided>

**Needs your call**
1. <decision>: <recommendation>

**Next**: <what the next step does>. Approve?
```

Per step, the key results are:

- **Plan**: change path, user story in one line, what's in and what's **not**, vetoable decisions.
- **Build**: PR, tasks done, checks run.
- **Review**: rounds, findings fixed by severity, false alarms, MEDIUM deferred, deploy-safety verdict.
- **QA**: mode, rounds, pass counts per round, bugs fixed, still open or escalated, runner model.

## Status report

When the engineer asks where things stand, or after a resume. A quick "status?" gets one line: `<change>: <step>, <state>; waiting on you: <ids or nothing>`. The full form, read from `live.json` when the dashboard is live:

```markdown
**<change>**: <step>, <running / waiting on you / blocked>

| Session | State | Doing | Last active |
|---|---|---|---|
| Planner | <working / idle / waiting on you / gone> | <one line> | <time> |
| Implementer | … | … | … |
| Tester | … | … | … |

**Waiting on you**: <H- and Q-items, or "nothing">
```

## Queue item

Every entry in `NEEDS_HUMAN.md`, and every question that changes something already decided:

```markdown
## H4: <the action, one line> (one tap | at the laptop | needs thought)
- Session: <name>, since <time>
- Decided before: <what the plan or the engineer said>
- What changed: <the new fact>
- Risk: <what goes wrong either way>
- Options: 1. <recommended> 2. <other>
- Meanwhile: <what continues>
```

## AFK report

When an AFK run ends.

```markdown
**Back from AFK**: <goal reached / stopped early: why>

**Done**
- <outcome with link>

**Waiting on you**
1. <H-item>: <the action, one line>

**Decisions I made without you** (veto if wrong)
- <decision>: <why>

**Next steps**
1. <what you do or approve next>

<time away> · <cost>
```

## Final report

When the run ends (Step 6). The AFK report's shape with the goal "PR ready for final review": the PR, its summary comments, what was tested and what wasn't, follow-ups, and the run's total time and cost .
