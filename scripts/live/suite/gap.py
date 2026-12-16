"""Check the one-column gap left of the form's scrollbar in every saved capture.

Usage: gap.py
Reads $PI_ASK_LIVE_DIR/suite-out/*.txt and walk/*.txt whose name carries a size (_COLSxROWS).
In each form row below the title and tab rows, column COLS-1 (1-based) must be blank.
Settings and minimized captures are skipped.
"""

import glob
import os
import re

import h

HINT = re.compile(r"↑↓|Enter|Esc|Shift|Press|Unsaved|↓ \d|↑ \d")


def violations(path, cols):
    """(rows checked, [(file, row, text)]) for one capture, or None when no form is open."""
    lines = open(path).read().split("\n")
    start, end = h.form_bounds(lines)
    if start is None:
        return None
    name = os.path.basename(path)
    rows = 0
    found = []
    for i in range(start + 2, end):
        line = lines[i].ljust(cols)
        if line.strip() and set(line.strip()) <= set("─┃│"):
            continue
        rows += 1
        if line[cols - 2] != " ":
            found.append((name, i + 1, line.rstrip()))
    return rows, found


def main():
    files = sorted(glob.glob(h.OUT + "/*.txt") + glob.glob(h.OUT + "/walk/*.txt"))
    captures = 0
    rows = 0
    found = []
    for path in files:
        name = os.path.basename(path)
        size = re.search(r"_(\d+)x(\d+)", name)
        if "settings" in name or "minimized" in name or not size:
            continue
        result = violations(path, int(size.group(1)))
        if result is None:
            continue
        captures += 1
        rows += result[0]
        found += result[1]
    print("captures checked", captures, "rows", rows, "violations", len(found))
    kinds = {}
    for v in found[:400]:
        kinds.setdefault("hint/notice" if HINT.search(v[2]) else "content", []).append(v)
    for kind, items in kinds.items():
        print(kind, len(items))
        for v in items[:6]:
            print("  ", v)


main()
