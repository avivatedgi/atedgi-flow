#!/usr/bin/env python3
"""Check that QA screenshots are whole-viewport captures of the expected size.

    check-screenshot.py <width> <height> <png> [<png> ...]

Prints one line per file and exits 1 when any file is not a PNG of exactly
that size: an element crop, a full-page capture or a browser left at another
size. A crop made on purpose (to keep other people's data out) is expected to
fail; note it in screenshots/index.md.
"""

from __future__ import annotations

import struct
import sys

PNG = b"\x89PNG\r\n\x1a\n"


def size_of(path: str) -> tuple[int, int] | None:
    with open(path, "rb") as handle:
        head = handle.read(24)
    if len(head) < 24 or not head.startswith(PNG) or head[12:16] != b"IHDR":
        return None

    return struct.unpack(">II", head[16:24])


def main(argv: list[str]) -> int:
    if len(argv) < 3 or not argv[0].isdigit() or not argv[1].isdigit():
        print(__doc__.strip(), file=sys.stderr)
        return 2
    want = (int(argv[0]), int(argv[1]))
    bad = 0
    for path in argv[2:]:
        got = size_of(path)
        if got == want:
            print(f"ok    {path}")
            continue
        bad += 1
        print(f"FAIL  {path}: {'not a PNG' if got is None else f'{got[0]}x{got[1]}'}, expected {want[0]}x{want[1]}")

    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
