# Review

The planner runs this when the orchestrator sends `review: <sha>`. A fresh sub-agent on `models.review` reads the code; the planner briefs it, checks its findings against the plan, and sends them on. The planner never reads the code itself.

The review runs while CI, the environment and any review bots run on the same commit. It does not wait for them.

## Brief the sub-agent

Give it: the OpenSpec change path, `<run>/discovery.md`, the PR URL, the commit, the previous round's file if any, the repository's `reviewer.md` note if there is one, and this list. Ask for findings only, each with severity, `path:line`, why it matters, and the smallest fix.

- **CRITICAL**: breaks production, loses or exposes data, a security hole, or a migration that can't roll out safely.
- **HIGH**: a bug on the critical path, a deviation from the plan the engineer didn't accept, a deploy that breaks or degrades an environment, a missing test for a changed flow.
- **MEDIUM**: maintainability, a simplification worth doing now, a weak test.
- **LOW**: style and nits.

### What it checks

1. **Aligned to the plan.** Acceptance criteria, flow and states, technical decisions. A deviation is fine when the engineer acknowledged it (`discovery.md`, `handoff/`, the bug files) or when it is small and keeps the intent; otherwise it is HIGH. Anything built that no line of the plan needs is a finding too. The same holds for the review: a fix that adds something the plan doesn't need is a suggestion for the PR summary, not a finding.
2. **Conventions.** The repository's own: its `CLAUDE.md`, contributor docs, the guides the note names, and the code around the change. Boundaries, naming, error handling, no duplicated logic, tests that test behavior.
3. **Simplify.** What can be deleted, reused, or done with less code. Unrequested abstractions, config for values that never change, scaffolding for later.
4. **Safe to merge and release.** Every place the change is deployed to or published (the note lists them): configuration, flags, migrations and their order, compatibility with the version still running or with existing users of a public API, new dependencies. Nothing may degrade the experience or create a denial-of-service risk (unbounded queries, loops or fan-out, missing limits or timeouts, lock contention).
5. **The critical path.** Trace the main flow end to end with the edge cases from `design.md`, and find the bugs.

## Check the findings, then send them

Reviewers are sometimes wrong. Confirm each finding you can judge from the plan. Drop those that contradict a decision the engineer made, and say so.

Write `<run>/review/round-<N>.md`: a table of findings (ID `R<N>-<k>`, severity, `path:line`, finding, fix), then the checks with no findings, one line each. Message the implementer with the counts and the path.

The implementer decides how to fix code findings, and may answer one as a false alarm with the reason. A false alarm on a CRITICAL or HIGH goes to the next round's sub-agent with that reason, not straight to closed.

## Rounds

1. The implementer fixes the review's and the bots' findings in one pass, pushes, and replies `fixed: <sha>`.
2. The next round reviews only what changed since the last reviewed commit (`git range-diff` after a rebase) plus anything the fixes touch. Use a fresh sub-agent, so it doesn't defend its earlier calls.
3. **Done** when no CRITICAL or HIGH finding is open, and every bot in `pr.review_bots` has finished on the head commit with its threads answered. MEDIUM findings are fixed when cheap; the rest go into the PR summary.
4. **Cap**: after `review.max_rounds` with a CRITICAL or HIGH open, or the same finding reopened, message the orchestrator `review blocked: <finding IDs>` with your recommendation.

When done: `review clean at <sha>: <n> rounds, <fixed> fixed, <deferred> deferred. See <run>/review/`.
