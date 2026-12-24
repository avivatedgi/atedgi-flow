#!/usr/bin/env python3
"""Read or change STATE.json in one atomic write.

    state.py <run dir> get [key ...]
    state.py <run dir> set key=value [key=value ...]

`set` creates the run directory when it is missing, so Step 0 writes the first
STATE.json with one call. Name the run directory by its absolute path: the
atedgi-flow mod binds the orchestrator to the run whose STATE.json a command it
runs writes, and reads the run from the command line.

Keys are dotted paths (`afk.on`, `qa.cap`). A value is read as JSON when it
parses (`true`, `5`, `null`, `["a"]`, `{"x": 1}`) and as a string otherwise,
so `step=qa-run` and `afk.since=2026-01-01T10:00:00Z` need no quotes. One call
changes every field of a step change together, replacing several file edits.
"""

from __future__ import annotations

import json
import os
import sys


def parse(value: str):
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return value


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[1] not in ("get", "set"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path = os.path.join(argv[0], "STATE.json")
    state = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as handle:
            state = json.load(handle)

    if argv[1] == "get":
        for key in argv[2:] or [""]:
            value = state
            for part in [p for p in key.split(".") if p]:
                value = value.get(part) if isinstance(value, dict) else None
            print(json.dumps(value) if key == "" or not isinstance(value, str) else value)
        return 0

    for pair in argv[2:]:
        key, sep, value = pair.partition("=")
        if not sep or not key:
            print(f"not key=value: {pair}", file=sys.stderr)
            return 2
        *parents, leaf = key.split(".")
        node = state
        for part in parents:
            node = node.setdefault(part, {})
            if not isinstance(node, dict):
                print(f"{key}: {part} is not an object", file=sys.stderr)
                return 2
        node[leaf] = parse(value)

    os.makedirs(argv[0], exist_ok=True)
    # The runs folder ignores itself, so no repository has to add it to a .gitignore.
    ignore = os.path.join(os.path.dirname(os.path.abspath(argv[0])), ".gitignore")
    if not os.path.exists(ignore):
        with open(ignore, "w", encoding="utf-8") as handle:
            handle.write("*\n")
    temporary = f"{path}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(state, handle, indent=2)
        handle.write("\n")
    os.replace(temporary, path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
