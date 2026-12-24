#!/usr/bin/env python3
"""Draw the README's images, each in a light and a dark version, and the plugin icon.

    python3 assets/build.py

Writes the SVG files next to this script. With `rsvg-convert` installed it also
writes .claude-plugin/icon.png. Edit this file, not the images.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from html import escape

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"
MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"

# The dashboard's own role colours (hooks/ui.tsx).
ORCHESTRATOR, PLANNER, IMPLEMENTER, TESTER = "#8b5cf6", "#0ea5e9", "#f59e0b", "#10b981"
GREEN, YELLOW, RED, GREY = "#22c55e", "#eab308", "#ef4444", "#9ca3af"

THEMES = {
    "light": {
        "text": "#1f2328",
        "dim": "#59636e",
        "line": "#d1d9e0",
        "card": "#ffffff",
        "panel": "#f6f8fa",
        "track": "#e4e8ec",
    },
    "dark": {
        "text": "#f0f6fc",
        "dim": "#9198a1",
        "line": "#3d444d",
        "card": "#151b23",
        "panel": "#0d1117",
        "track": "#2a313c",
    },
}


def text(x, y, value, size, fill, weight=400, anchor="start", font=FONT):
    return (
        f'<text x="{x}" y="{y}" font-family="{font}" font-size="{size}" font-weight="{weight}" '
        f'fill="{fill}" text-anchor="{anchor}">{escape(value)}</text>'
    )


def box(x, y, w, h, fill, stroke, radius=12, width=1.5):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"/>'


def badge(x, y, letter, hue, radius=15):
    return f'<circle cx="{x}" cy="{y}" r="{radius}" fill="{hue}"/>' + text(
        x, y + radius * 0.36, letter, radius, "#ffffff", 700, "middle"
    )


def svg(w, h, title, body):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img">'
        f"<title>{escape(title)}</title>{''.join(body)}</svg>\n"
    )


def mark(x, y, scale):
    """The logo: one path through the four sessions."""
    nodes = [(12, 76, ORCHESTRATOR), (36, 24, PLANNER), (64, 76, IMPLEMENTER), (88, 24, TESTER)]
    path = "M12 76 C12 36 36 64 36 24 M36 24 C36 64 64 36 64 76 M64 76 C64 36 88 64 88 24"
    stops = "".join(f'<stop offset="{i / 3:.2f}" stop-color="{hue}"/>' for i, (_, _, hue) in enumerate(nodes))
    return (
        f'<g transform="translate({x} {y}) scale({scale})">'
        f'<defs><linearGradient id="path" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="88" y2="0">{stops}</linearGradient></defs>'
        f'<path d="{path}" fill="none" stroke="url(#path)" stroke-width="8" stroke-linecap="round"/>'
        + "".join(f'<circle cx="{a}" cy="{b}" r="11" fill="{hue}"/>' for a, b, hue in nodes)
        + "</g>"
    )


def banner(c):
    return svg(
        760,
        150,
        "atedgi-flow",
        [
            mark(130, 20, 1.1),
            text(268, 82, "atedgi-flow", 60, c["text"], 700),
            text(271, 116, "From an idea to a tested pull request.", 21, c["dim"]),
        ],
    )


def arrow(path, colour, dashed=False):
    dash = ' stroke-dasharray="5 5"' if dashed else ""
    return f'<path d="{path}" fill="none" stroke="{colour}" stroke-width="2"{dash} marker-end="url(#head)"/>'


def flow(c):
    head = (
        '<defs><marker id="head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" '
        f'orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{c["dim"]}"/></marker></defs>'
    )
    body = [head]
    # The orchestrator, above everything.
    body += [box(250, 14, 500, 74, c["card"], ORCHESTRATOR, 14, 2), badge(286, 51, "O", ORCHESTRATOR)]
    body += [text(314, 46, "Orchestrator", 18, c["text"], 700)]
    body += [text(314, 69, "The session you talk to. Routes, tracks and reports.", 14.5, c["dim"])]
    body += [box(20, 26, 130, 50, c["panel"], c["line"], 25), text(85, 57, "You", 17, c["text"], 600, "middle")]
    body += [arrow("M156 51 H242", c["dim"])]
    steps = [
        ("1", "Plan", "Planner", "P", PLANNER, ["Interviews you, writes", "an OpenSpec change"]),
        ("2", "Build", "Implementer", "I", IMPLEMENTER, ["Writes the code, opens", "the pull request"]),
        ("3", "Review", "Planner", "P", PLANNER, ["Checks the build", "against the plan"]),
        ("4", "QA", "Tester", "T", TESTER, ["Runs a checklist and", "judges every case"]),
        ("5", "Wrap up", "You", "✓", GREEN, ["Read the report", "and merge"]),
    ]
    w, gap, y = 180, 20, 142
    for i, (_, step, who, letter, hue, lines) in enumerate(steps):
        x = 10 + i * (w + gap)
        body += [
            box(x, y, w, 148, c["card"], c["line"], 14),
            f'<rect x="{x + 16}" y="{y}" width="{w - 32}" height="4" rx="2" fill="{hue}"/>',
        ]
        body += [text(x + 16, y + 38, step, 20, c["text"], 700)]
        body += [badge(x + 28, y + 65, letter, hue, 11), text(x + 47, y + 70, who, 14.5, c["text"], 600)]
        body += [text(x + 16, y + 102 + n * 20, line, 14, c["dim"]) for n, line in enumerate(lines)]
        if i < len(steps) - 1:
            body += [arrow(f"M{x + w + 2} {y + 74} H{x + w + gap - 3}", c["dim"])]
    # The orchestrator starts each step; the loops send findings back to the build.
    body += [f'<path d="M500 88 V114 M100 134 V114 H900 V134" fill="none" stroke="{c["line"]}" stroke-width="2"/>']
    body += [f'<path d="M{100 + i * 200} 114 V136" stroke="{c["line"]}" stroke-width="2"/>' for i in range(1, 4)]
    body += [arrow("M500 296 V322 H320 V298", c["dim"], True), arrow("M700 296 V344 H280 V298", c["dim"], True)]
    body += [
        text(410, 316, "findings", 13, c["dim"], 500, "middle"),
        text(590, 338, "bugs", 13, c["dim"], 500, "middle"),
    ]
    return svg(
        1000,
        358,
        "You talk to the orchestrator, which runs plan, build, review, QA and wrap up. Findings and bugs go back to the build.",
        body,
    )


def dashboard(c):
    body = [box(1, 1, 998, 528, c["panel"], c["line"], 14)]

    def pill(x, y, label, colour, w):
        return box(x, y, w, 26, "none", colour, 13) + text(x + w / 2, y + 18, label, 13, colour, 600, "middle")

    # The band.
    body += [
        f'<circle cx="30" cy="34" r="6" fill="{RED}"/>',
        text(46, 39, "atedgi-flow export-csv", 15, c["text"], 700),
    ]
    x = 226
    for label, state in (("Plan", 0), ("Build", 0), ("Review", 0), ("QA 2/5", 1), ("Wrap", 2)):
        sign, colour = (("✓", GREEN), ("●", ORCHESTRATOR), ("○", c["dim"]))[state]
        body += [text(x, 39, f"{sign} {label}", 14, colour, 700 if state == 1 else 500)]
        x += 30 + len(label) * 7
    body += [pill(588, 21, "review ✓", GREEN, 86), pill(682, 21, "QA 22/24", YELLOW, 88)]
    body += [
        f'<rect x="780" y="20" width="142" height="28" rx="8" fill="{ORCHESTRATOR}"/>',
        text(851, 39, "1 waiting on you", 13.5, "#ffffff", 600, "middle"),
    ]
    body += [text(976, 39, "$14.20", 14, c["dim"], 400, "end")]
    body += [f'<path d="M1 66 H999" stroke="{c["line"]}" stroke-width="1.5"/>']
    # Tabs.
    x = 24
    for i, (label, w) in enumerate(
        (
            ("Overview", 92),
            ("Orchestrator", 112),
            ("Planner", 82),
            ("Implementer", 112),
            ("Tester", 74),
            ("Timeline", 86),
        )
    ):
        body += [box(x, 82, w, 30, ORCHESTRATOR if i == 0 else c["card"], ORCHESTRATOR if i == 0 else c["line"], 8)]
        body += [text(x + w / 2, 102, label, 13.5, "#ffffff" if i == 0 else c["text"], 600, "middle")]
        x += w + 8
    # Session cards.
    cards = [
        ("O", "Orchestrator", ORCHESTRATOR, "idle", GREY, "", 31, "$2.10"),
        ("P", "Planner", PLANNER, "idle", GREY, "", 44, "$4.35"),
        ("I", "Implementer", IMPLEMENTER, "working", GREEN, "Bash · npm test -- export", 52, "$5.05"),
        ("T", "Tester", TESTER, "waiting on you", RED, "permission prompt", 27, "$2.70"),
    ]
    for i, (letter, name, hue, state, colour, doing, context, cost) in enumerate(cards):
        x, y = 24 + (i % 2) * 304, 128 + (i // 2) * 138
        body += [box(x, y, 292, 126, c["card"], colour if state != "idle" else c["line"], 10)]
        body += [badge(x + 26, y + 28, letter, hue, 12), text(x + 47, y + 33, name, 15.5, c["text"], 700)]
        body += [
            f'<circle cx="{x + 162}" cy="{y + 28}" r="4.5" fill="{colour}"/>',
            text(x + 173, y + 33, state, 13.5, colour if state != "idle" else c["dim"], 600),
        ]
        body += [
            text(
                x + 16,
                y + 62,
                doing or "last turn ended",
                13,
                c["text"] if doing else c["dim"],
                font=MONO if doing.startswith("Bash") else FONT,
            )
        ]
        body += [
            text(x + 16, y + 86, "context", 12.5, c["dim"]),
            text(x + 276, y + 86, f"{context}% · {cost}", 12.5, c["dim"], anchor="end"),
        ]
        body += [
            f'<rect x="{x + 16}" y="{y + 99}" width="260" height="6" rx="3" fill="{c["track"]}"/>',
            f'<rect x="{x + 16}" y="{y + 99}" width="{2.6 * context}" height="6" rx="3" fill="{hue}"/>',
        ]
    # Progress, waiting, cost.
    right = 640
    body += [box(right, 128, 336, 126, c["card"], c["line"], 10), text(right + 16, 155, "Progress", 15, c["text"], 700)]
    for n, (label, value, share, colour) in enumerate(
        (("Review round 2", "clean", 1, GREEN), ("QA round 2 of 5", "22/24", 22 / 24, YELLOW))
    ):
        y = 181 + n * 38
        body += [text(right + 16, y, label, 13, c["dim"]), text(right + 320, y, value, 13, colour, 600, "end")]
        body += [
            f'<rect x="{right + 16}" y="{y + 8}" width="304" height="6" rx="3" fill="{c["track"]}"/>',
            f'<rect x="{right + 16}" y="{y + 8}" width="{304 * share:.0f}" height="6" rx="3" fill="{colour}"/>',
        ]
    body += [
        box(right, 266, 336, 126, c["card"], c["line"], 10),
        text(right + 16, 293, "Waiting on you", 15, c["text"], 700),
    ]
    body += [
        text(right + 16, 324, "H2", 14, RED, 700),
        text(right + 44, 324, "one tap", 13, ORCHESTRATOR, 600),
        text(right + 98, 324, "Allow the test database reset", 13.5, c["text"]),
    ]
    body += [
        box(right + 16, 344, 78, 30, c["panel"], c["line"], 8),
        text(right + 55, 364, "Answer", 13.5, c["text"], 600, "middle"),
    ]
    # The bottom row: steering and cost.
    body += [
        box(24, 404, 952, 104, c["card"], c["line"], 10),
        text(40, 431, "Cost by session", 15, c["text"], 700),
        text(960, 431, "$14.20", 15, c["text"], 700, "end"),
    ]
    x = 40
    for name, hue, share in (
        ("Orchestrator", ORCHESTRATOR, 2.10),
        ("Planner", PLANNER, 4.35),
        ("Implementer", IMPLEMENTER, 5.05),
        ("Tester", TESTER, 2.70),
    ):
        w = 920 * share / 14.20
        body += [
            f'<rect x="{x:.1f}" y="447" width="{w - 3:.1f}" height="12" rx="3" fill="{hue}"/>',
            text(f"{x:.1f}", 484, f"{name} ${share:.2f}", 13, c["dim"]),
        ]
        x += w
    return svg(1000, 530, "The dashboard during a QA round, with example data", body)


def main():
    for theme, colours in THEMES.items():
        for name, draw in (("banner", banner), ("flow", flow), ("dashboard", dashboard)):
            with open(os.path.join(HERE, f"{name}-{theme}.svg"), "w", encoding="utf-8") as handle:
                handle.write(draw(colours))
    icon = svg(512, 512, "atedgi-flow", ['<rect width="512" height="512" rx="112" fill="#0d1117"/>', mark(66, 66, 3.8)])
    if shutil.which("rsvg-convert"):
        target = os.path.join(HERE, "..", ".claude-plugin", "icon.png")
        subprocess.run(["rsvg-convert", "-w", "512", "-o", target], input=icon.encode(), check=True)


if __name__ == "__main__":
    main()
