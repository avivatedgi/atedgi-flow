#!/usr/bin/env python3
"""Read a repository's atedgi-flow config, check it, and print it with defaults filled in.

    config.py <worktree>                 check, then print the resolved config as JSON
    config.py <worktree> --out <file>    write it there instead (the run's config.json)

Three layers, later ones win key by key (a list replaces the whole list):
    1. the defaults below
    2. .atedgi-flow/config.yaml         committed, shared by everyone in the repository
    3. .atedgi-flow/config.local.yaml   git-ignored, one person's own overrides

Files missing from the worktree are looked up in the repository's main checkout,
because a new worktree has no git-ignored files, and no config that is not on
the base branch yet. `notes` in the output lists the role notes that exist.

Exits 1 with one line per problem when the config is wrong. Needs PyYAML; when
it is missing and `uv` is installed, the script runs itself through `uv`.
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import re
import shutil
import subprocess
import sys

try:
    import yaml
except ImportError:
    if shutil.which("uv") and not os.environ.get("ATEDGI_FLOW_UV"):
        os.environ["ATEDGI_FLOW_UV"] = "1"
        os.execvp("uv", ["uv", "run", "--no-project", "--with", "pyyaml>=6,<7", "python", *sys.argv])
    raise SystemExit("config.py needs PyYAML: `python3 -m pip install pyyaml`, or install uv") from None

ROLES = ("orchestrator", "planner", "implementer", "reviewer", "tester")
EFFORTS = ("low", "medium", "high", "xhigh", "max")
APPROVALS = ("plan", "review", "qa-plan", "qa")
PLACEHOLDERS = {"pr", "sha", "branch", "change", "url", "run", "worktree"}

DEFAULTS = {
    "version": 1,
    "base_branch": "main",
    "branch_name": "feat-<slug>",
    "ticket": {"system": "none", "required": False},
    "worktree": {"dir": "../<repo>-worktrees/<change>", "setup": None},
    "steps": {"review": True, "qa": True},
    "approvals": list(APPROVALS),
    "models": {
        "planner": "opus",
        "implementer": "ask",
        "tester": "opus",
        "explore": {"model": "haiku", "effort": "high"},
        "everyday": {"model": "sonnet", "effort": "medium"},
        "frontend": "ask",
        "complex": {"model": "opus", "effort": "high"},
        "review": {"model": "opus", "effort": "high"},
        "qa_runner": {"model": "sonnet", "effort": "high"},
    },
    "checks": [],
    "pr": {
        "draft": False,
        "labels": [],
        "remove_labels": [],
        "instructions": None,
        "review_bots": [],
        "bot_wait_minutes": 20,
    },
    "review": {"max_rounds": 3},
    "environment": {
        "kind": "none",
        "url": None,
        "start": None,
        "stop": None,
        "status": None,
        "wait": None,
        "wake": None,
        "logs": None,
        "db_read": None,
        "db_write": None,
        "scale_up": None,
        "scale_down": None,
    },
    "qa": {
        "mode": "ask",
        "max_rounds": 5,
        "max_cases": 40,
        "browser": True,
        "viewport": [1920, 1080],
        "users": [],
        "screenshots": "local",
        "screenshots_branch": None,
    },
    "afk": {"grants": [], "preflight": []},
}

# Keys whose default does not say their type, and the fields of each list's items.
STRINGS_OR_NULL = {"worktree.setup", "pr.instructions", "qa.screenshots_branch"} | {
    f"environment.{key}" for key in DEFAULTS["environment"] if key != "kind"
}
CHOICES = {
    "environment.kind": ("none", "local", "preview"),
    "qa.mode": ("ask", "once", "until-clean"),
    "qa.screenshots": ("none", "local", "branch"),
}
# list key: (required fields, optional fields)
ITEMS = {
    "checks": ({"name", "run"}, {"when", "exclusive"}),
    "pr.review_bots": ({"name", "check"}, set()),
    "qa.users": ({"name"}, {"login", "password_command", "notes"}),
    "afk.grants": ({"name", "run"}, {"when"}),
    "afk.preflight": ({"name", "run"}, {"fix"}),
}
COMMAND_FIELDS = {"run", "password_command"}


def main_checkout(worktree: str) -> str | None:
    done = subprocess.run(
        ["git", "-C", worktree, "worktree", "list", "--porcelain"], capture_output=True, text=True, check=False
    )
    first = done.stdout.split("\n", 1)[0]
    return first[len("worktree ") :] if done.returncode == 0 and first.startswith("worktree ") else None


def find(name: str, places: list[str]) -> str | None:
    for place in places:
        path = os.path.join(place, ".atedgi-flow", name)
        if os.path.isfile(path):
            return path
    return None


def merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for key, value in over.items():
        out[key] = merge(out[key], value) if isinstance(value, dict) and isinstance(out.get(key), dict) else value
    return out


def check_placeholders(key: str, value: str, warnings: list[str]) -> None:
    for name in re.findall(r"(?<![$\w{])\{([a-z_]+)\}", value):
        if name not in PLACEHOLDERS:
            warnings.append(f"{key}: {{{name}}} is not an atedgi-flow placeholder ({', '.join(sorted(PLACEHOLDERS))})")


def check_model(key: str, value: object, problems: list[str]) -> None:
    if isinstance(value, str) and value:
        return
    if isinstance(value, dict) and isinstance(value.get("model"), str) and set(value) <= {"model", "effort"}:
        if value.get("effort", "high") in EFFORTS:
            return
    problems.append(f"{key}: expected a model name, `ask`, or {{ model, effort: {'|'.join(EFFORTS)} }}")


def check_items(key: str, items: list, problems: list[str], warnings: list[str]) -> None:
    required, optional = ITEMS[key]
    for index, item in enumerate(items):
        where = f"{key}[{index}]"
        if not isinstance(item, dict):
            problems.append(f"{where}: expected a mapping with {', '.join(sorted(required))}")
            continue
        for field in sorted(required - set(item)):
            problems.append(f"{where}: `{field}` is missing")
        for field, value in item.items():
            if field not in required | optional:
                problems.append(f"{where}.{field}: unknown key")
            elif field == "exclusive":
                if not isinstance(value, bool):
                    problems.append(f"{where}.exclusive: expected true or false")
            elif not isinstance(value, str) or not value:
                problems.append(f"{where}.{field}: expected text")
            elif field in COMMAND_FIELDS:
                check_placeholders(f"{where}.{field}", value, warnings)
        if key == "qa.users" and "password" in item:
            problems.append(f"{where}: never put a password in the config; use password_command")


def check(value: dict, default: dict, prefix: str, problems: list[str], warnings: list[str]) -> None:
    for name, one in value.items():
        key = f"{prefix}{name}"
        if name not in default:
            if prefix == "models.":
                check_model(key, one, problems)  # a repository may add its own scenarios
            else:
                problems.append(f"{key}: unknown key")
            continue
        expected = default[name]
        if prefix == "models.":
            check_model(key, one, problems)
        elif key in STRINGS_OR_NULL:
            if one is not None and not isinstance(one, str):
                problems.append(f"{key}: expected text")
            elif one and prefix == "environment.":
                check_placeholders(key, one, warnings)
        elif key in CHOICES:
            if one not in CHOICES[key]:
                problems.append(f"{key}: expected one of {', '.join(CHOICES[key])}")
        elif isinstance(expected, dict):
            if isinstance(one, dict):
                check(one, expected, f"{key}.", problems, warnings)
            else:
                problems.append(f"{key}: expected a mapping")
        elif key in ITEMS:
            if isinstance(one, list):
                check_items(key, one, problems, warnings)
            else:
                problems.append(f"{key}: expected a list")
        elif isinstance(expected, list):
            if not isinstance(one, list) or any(isinstance(x, (dict, list)) or x is None for x in one):
                problems.append(f"{key}: expected a list of values")
        elif isinstance(expected, bool):
            if not isinstance(one, bool):
                problems.append(f"{key}: expected true or false")
        elif isinstance(expected, int):
            if isinstance(one, bool) or not isinstance(one, int) or one < 1:
                problems.append(f"{key}: expected a positive whole number")
        elif not isinstance(one, str) or not one:
            problems.append(f"{key}: expected text")


def check_whole(config: dict, problems: list[str], warnings: list[str]) -> None:
    """Rules that need more than one key. Runs only when every key is well formed."""
    if config["version"] != 1:
        problems.append(f"version: this plugin reads version 1, not {config['version']}")
    for step in config["approvals"]:
        if step not in APPROVALS:
            problems.append(f"approvals: {step} is not one of {', '.join(APPROVALS)}")
    if "plan" not in config["approvals"]:
        problems.append("approvals: `plan` is always required")
    size = config["qa"]["viewport"]
    if len(size) != 2 or any(isinstance(n, bool) or not isinstance(n, int) or n < 1 for n in size):
        problems.append("qa.viewport: expected [width, height]")
    environment = config["environment"]
    if environment["kind"] == "local" and not environment["start"]:
        problems.append("environment.start: a local environment needs the command that starts it")
    if environment["kind"] == "preview" and not environment["status"]:
        problems.append("environment.status: a preview environment needs a command that prints the commit it runs")
    if config["steps"]["qa"] and config["qa"]["browser"] and not environment["url"]:
        warnings.append("qa.browser is on but environment.url is not set: the tester will ask for the address")
    if not config["checks"]:
        warnings.append("checks is empty: the implementer will look for the checks in the CI configuration")


def read(path: str, problems: list[str]) -> dict:
    try:
        with open(path, encoding="utf-8") as handle:
            value = yaml.safe_load(handle)
    except yaml.YAMLError as error:
        problems.append(f"{path}: not valid YAML: {' '.join(str(error).split())}")
        return {}
    if value is None:
        return {}
    if not isinstance(value, dict):
        problems.append(f"{path}: expected a mapping at the top level")
        return {}
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("worktree", help="the folder of the repository, or of the change's worktree")
    parser.add_argument("--out", help="write the resolved config to this file")
    options = parser.parse_args()

    worktree = os.path.abspath(options.worktree)
    main_dir = main_checkout(worktree)
    places = [worktree] + ([main_dir] if main_dir and os.path.realpath(main_dir) != os.path.realpath(worktree) else [])
    shared = find("config.yaml", places)
    if shared is None:
        print(f"no .atedgi-flow/config.yaml in {' or '.join(places)}: run /atedgi-flow:setup", file=sys.stderr)
        return 1

    problems: list[str] = []
    warnings: list[str] = []
    config = copy.deepcopy(DEFAULTS)
    sources = [path for path in (shared, find("config.local.yaml", places)) if path]
    for path in sources:
        layer = read(path, problems)
        before = len(problems)
        check(layer, DEFAULTS, "", problems, warnings)
        if len(problems) == before:
            config = merge(config, layer)
    if not problems:
        check_whole(config, problems, warnings)
    for line in warnings:
        print(f"warning: {line}", file=sys.stderr)
    if problems:
        for line in problems:
            print(f"error: {line}", file=sys.stderr)
        return 1

    config["sources"] = sources
    config["notes"] = {role: path for role in ROLES if (path := find(f"{role}.md", places))}
    text = json.dumps(config, indent=2) + "\n"
    if options.out:
        temporary = f"{options.out}.tmp"
        with open(temporary, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(temporary, options.out)
        print(f"wrote {options.out} from {', '.join(sources)}")
    else:
        print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
