# The QA plan

A checklist ordered by risk, short enough to be run, where every case has one goal and an outcome that can be observed.

## Work out what to test

1. **What changed.** Read the PR's diff and the OpenSpec change. Group the changes by what a user touches: a screen, a command, an endpoint, a job, stored data. Write one sentence per group on what behaves differently now.
2. **Who depends on it.** Have a sub-agent list what else uses the changed code. Those are the regression candidates.
3. **What can go wrong.** For each changed behavior and each dependent, rate how likely a defect is and how much it would hurt, 1 to 3 each. Permissions, data loss, money, migrations and shared components never hurt less than 2. The product of the two sets the priority: **P0** (6 to 9, or an acceptance criterion), **P1** (3 to 4), **P2** (1 to 2).

## Agree on the size

Show the engineer the groups and the risks, and ask in one round:

- which areas to cover: acceptance, edge cases, permissions, regressions, upgrade and rollout, performance. Offer only those that apply, recommended ones first;
- how deep: P0 only, P0 and P1, or everything, each with its number of cases.

Never more than `qa.max_cases`. Drop P2 first, then near-duplicates; never a P0. What was cut goes under `## Not covered`, one line each.

## Write the cases

Refer only to screens, buttons, commands and messages the code shows exist. Each case has:

- **ID and priority**, such as `B3 P0`; the letter is its batch;
- **Goal**: the behavior it proves;
- **Setup**: user and test data, by name;
- **Steps**: exact actions;
- **Expected**: concrete values on the screen, in the output, or in the data. Never "works";
- **Evidence**: what to capture so it can be judged without running it again.

Group cases into batches that share data and a user, 5 to 10 each, and give each batch a lane ([tester.md](tester.md#lanes)).

## The file

`<run>/qa.md`, in this order:

1. **Header**: PR, commit, number of cases, environment, users.
2. **Test data**: each item once, by name, and how it is built.
3. **Cases**, by batch, P0 first.
4. **Lanes**: which batches run together and which wait for another.
5. **Screenshots**: which cases, which screen and state.
6. **Not covered**.
7. **Rounds**, added as they run: commit, runner model, a table of case, verdict and note, and the counts.
8. **New findings**, for what turns up outside the checklist.

Count the cases from the table, not from memory.
