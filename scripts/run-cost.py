#!/usr/bin/env python3
"""Estimate what a run cost, from the Claude Code transcripts of its sessions.

    run-cost.py <run dir> [--since ISO-time] [--json]

Finds every transcript under ~/.claude/projects written since the run
directory was created that names the run directory (the orchestrator and each
role session), adds the sub-agent transcripts beside each one, and prices
every model call once at API list prices. Prints one row per session, its
sub-agents apart, and where the money went: output, cache reads, cache writes.
Use it when the mod's live.json has no cost.

The prices are list prices per million tokens and change over time: update
PRICES when they do. A model missing from PRICES is counted, not priced.
"""

from __future__ import annotations

import argparse
import collections
import glob
import json
import os
import re
import sys
from datetime import datetime, timezone

# model: (input, output, cache read) in USD per million tokens. A cache write
# costs 1.25x input for the 5-minute cache and 2x input for the 1-hour cache.
PRICES = {
    "claude-fable-5-2": (8.00, 40.00, 0.20),
    "claude-opus-5-6": (4.00, 20.00, 0.20),
    "claude-sonnet-5-6": (2.00, 10.00, 0.10),
    "claude-opus-5-5": (4.00, 20.00, 0.20),
    "claude-sonnet-5-5": (2.00, 10.00, 0.10),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
}
PARTS = ("input", "output", "cache read", "cache write")


ROLE = re.compile(r"^[ \t]*You are the (planner|implementer|tester) in an atedgi-flow run", re.M)


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(block.get("text", "") for block in content if isinstance(block, dict))

    return ""


def role_of(path: str, run: str) -> str | None:
    """planner, implementer or tester from the session's first prompt; orchestrator
    when the session ran the skill and wrote this run's STATE.json; None for any
    other session, such as one that only read about the run."""
    first = None
    ran_skill = wrote_state = False
    state = f"{run}/STATE.json"
    with open(path, encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if first is not None and "atedgi-flow:run" not in line and state not in line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            message = row.get("message") or {}
            if row.get("type") == "user" and not row.get("isMeta"):
                text = text_of(message.get("content"))
                # The desktop app opens a started session's first prompt with a reminder block.
                text = re.sub(r"\A\s*(<system-reminder>.*?</system-reminder>\s*)+", "", text, flags=re.S)
                if first is None and text.strip() and not text.startswith("<"):
                    first = text
                    found = ROLE.search(first)
                    if found:
                        return found.group(1)
                if "<command-name>/atedgi-flow:run</command-name>" in text:
                    ran_skill = True
            if row.get("type") == "assistant" and isinstance(message.get("content"), list):
                for block in message["content"]:
                    if not isinstance(block, dict) or block.get("type") != "tool_use":
                        continue
                    tool_input = block.get("input") or {}
                    if block.get("name") == "Skill" and tool_input.get("skill") == "atedgi-flow:run":
                        ran_skill = True
                    if block.get("name") in ("Write", "Edit") and tool_input.get("file_path") == state:
                        wrote_state = True

    return "orchestrator" if ran_skill and wrote_state else None


def price(files: list[str], since: str | None) -> tuple[collections.Counter, collections.Counter, set[str]]:
    dollars: collections.Counter = collections.Counter()
    calls: collections.Counter = collections.Counter()
    unpriced: set[str] = set()
    seen: set[str] = set()
    for path in files:
        with open(path, encoding="utf-8", errors="replace") as handle:
            for line in handle:
                if '"assistant"' not in line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if row.get("type") != "assistant" or (since and row.get("timestamp", "") < since):
                    continue
                message = row.get("message") or {}
                key = message.get("id")
                if not key or key in seen:
                    continue
                seen.add(key)
                model = message.get("model", "")
                usage = message.get("usage") or {}
                calls[model] += 1
                if model not in PRICES:
                    unpriced.add(model)
                    continue
                rate_in, rate_out, rate_read = PRICES[model]
                created = usage.get("cache_creation") or {}
                hour = created.get("ephemeral_1h_input_tokens")
                five = created.get("ephemeral_5m_input_tokens")
                if hour is None and five is None:
                    hour, five = usage.get("cache_creation_input_tokens", 0) or 0, 0
                dollars["input"] += (usage.get("input_tokens", 0) or 0) * rate_in / 1e6
                dollars["output"] += (usage.get("output_tokens", 0) or 0) * rate_out / 1e6
                dollars["cache read"] += (usage.get("cache_read_input_tokens", 0) or 0) * rate_read / 1e6
                dollars["cache write"] += ((hour or 0) * 2 + (five or 0) * 1.25) * rate_in / 1e6

    return dollars, calls, unpriced


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("run", help="the run directory (absolute)")
    parser.add_argument("--since", help="count only calls at or after this ISO time")
    parser.add_argument("--json", action="store_true", help="print JSON instead of a table")
    options = parser.parse_args()

    run = os.path.abspath(options.run).rstrip("/")
    info = os.stat(run)
    born = getattr(info, "st_birthtime", info.st_ctime)
    since = options.since or datetime.fromtimestamp(born, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    root = os.path.expanduser("~/.claude/projects")

    sessions = []
    for path in glob.glob(f"{root}/*/*.jsonl"):
        if os.path.getmtime(path) < born:
            continue
        with open(path, encoding="utf-8", errors="replace") as handle:
            if run not in handle.read():
                continue
        subagents = sorted(glob.glob(f"{path[: -len('.jsonl')]}/**/*.jsonl", recursive=True))
        role = role_of(path, run)
        if role is not None:
            sessions.append((role, path, subagents))

    rows = []
    total: collections.Counter = collections.Counter()
    unpriced_all: set[str] = set()
    for role, path, subagents in sorted(sessions):
        for part, files in (("main", [path]), ("sub-agents", subagents)):
            if not files:
                continue
            dollars, calls, unpriced = price(files, since)
            if not calls:
                continue
            total.update(dollars)
            unpriced_all |= unpriced
            rows.append(
                {
                    "role": role,
                    "part": part,
                    "transcript": os.path.basename(path),
                    "usd": round(sum(dollars.values()), 2),
                    "by_part": {k: round(dollars[k], 2) for k in PARTS},
                    "calls": dict(calls),
                }
            )

    if options.json:
        print(
            json.dumps(
                {
                    "since": since,
                    "rows": rows,
                    "usd": round(sum(total.values()), 2),
                    "unpriced_models": sorted(unpriced_all),
                },
                indent=2,
            )
        )
        return 0
    if not rows:
        print(f"No transcript names {run} since {since}.")
        return 1
    print(f"Cost of {run} since {since}Z, at list prices:")
    for row in rows:
        parts = "  ".join(f"{k} ${row['by_part'][k]:.2f}" for k in PARTS[1:])
        models = ", ".join(f"{m.replace('claude-', '')} x{n}" for m, n in sorted(row["calls"].items()))
        print(f"  {row['role']:<13} {row['part']:<10} ${row['usd']:7.2f}   {parts}   ({models})")
    parts = "  ".join(f"{k} ${total[k]:.2f}" for k in PARTS[1:])
    print(f"  {'total':<24} ${sum(total.values()):7.2f}   {parts}")
    if unpriced_all:
        print(f"  not priced (add to PRICES): {', '.join(sorted(unpriced_all))}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
