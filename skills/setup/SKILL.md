---
name: setup
description: >-
  Set up atedgi-flow in a repository, or change its setup: inspects the repository,
  asks what it can't find out, and writes the .atedgi-flow/ folder (config.yaml and
  role notes). Use only when the user asks to set up, configure or adjust
  atedgi-flow, or when an atedgi-flow run found no config.
---

# Set up atedgi-flow

Write the repository's `.atedgi-flow/` folder, so runs know how to check, deploy and test it. The plugin is at `${CLAUDE_PLUGIN_ROOT}` (`<plugin>` below). Read `<plugin>/docs/configuration.md` first: it lists every key and says what belongs in a role note instead.

An existing `.atedgi-flow/` is edited, never replaced: change what the user asked for, keep the rest.

## 1. Inspect

Read, don't guess, and don't run anything that deploys or changes data:

- **OpenSpec**: `openspec --version`, an `openspec/` folder, and a propose and apply skill or command for Claude.
- **Checks**: the CI configuration first (it has the exact commands), then package scripts, Makefile, task runners. Note what each covers and which are too heavy to run side by side.
- **PRs**: the base branch, the branch names and labels recent PRs use, a PR template, branch rules (`gh api repos/{owner}/{repo}/rulesets`), and the bots that review (`gh pr checks` on a recent PR).
- **Environment**: preview deployments on PRs, a compose file, a dev server command and its port, and how to see which commit is deployed.
- **Testing**: whether there is a screen to test, seeded test users, how sign-in works, where test credentials are kept (never open them).
- **Deploy targets**: where a merge goes, how migrations run, feature flags.
- **Guides**: `CLAUDE.md`, contributor docs, project skills, design and copy guides.

## 2. Ask

One or two rounds, your finding as the first option each time. Only what you couldn't settle:

- the kind of environment for QA (none, local, preview) and its commands;
- whether review and QA should run, and which steps need approval;
- models, where the defaults don't fit;
- how test users sign in and the command that prints each password;
- what sessions may do alone while the user is away (`afk.grants`), and the logins to check before they leave (`afk.preflight`).

If OpenSpec is missing, say what it is for and give the commands to install and initialize it (https://github.com/Fission-AI/OpenSpec); run them only on the user's yes.

## 3. Write

Start from `<plugin>/templates/config.yaml`. Keep only keys that differ from the defaults, each with a short comment when the reason isn't obvious. Then:

- **Role notes**, only for what has no key: start from the headings in `docs/configuration.md`. Short, factual, no copy of guides that already exist (name their path).
- **`.atedgi-flow/.gitignore`** with `config.local.yaml` and `runs/`.
- Personal choices (own models, own grants) go in `config.local.yaml`, not in the shared file.

Never write a password, token, personal account, customer name or machine-specific path into a committed file. `password_command` holds the command that prints the password, not the password.

## 4. Check

- `python3 <plugin>/scripts/config.py <repository>` passes; explain any warning you leave.
- Run every read-only command once (`environment.status` on an open PR, `afk.preflight`). For the rest, show the user the command and say it was not run.
- Show the user the files, and say that a run reads them from the base branch once they are committed. Commit only when asked.
