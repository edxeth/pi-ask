"""Check, character by character, that the preview drawings of a walk were fully shown.

Usage: pancover.py FIXTURE TAG COLS
Reads the walk captures of the preview tab (TAG_t6_*, the Topology tab of many-long) and
TAG_preview_pan* from panshots.py. A preview row is either shown whole (fit mode: content in
columns 1..COLS-2, no markers) or panned (content in columns 2..COLS-4, with ‹ at column 1
when the view starts after offset 0 and › at column COLS-3 when more follows).
"""

import glob
import json
import os
import re
import sys

import h

DRAW = re.compile("[\u2190-\u21ff\u2500-\u259f\u25b2-\u25c0]")


def drawing_lines(fixture):
    found = []
    for q in fixture["questions"]:
        for o in q["options"]:
            for line in (o.get("preview") or "").split("\n"):
                if DRAW.search(line):
                    found.append((o["label"][:18], line.rstrip()))
    return found


def candidate_rows(path, cols):
    """Form rows that hold a drawing line, without the scrollbar column."""
    lines = open(path).read().split("\n")
    start, end = h.form_bounds(lines)
    if start is None:
        return []
    rows = [line.ljust(cols)[: cols - 1] for line in lines[start + 1 : end]]
    return [r for r in rows if r[0] == " " and r[1] in " ‹" and DRAW.search(r) and r.strip()[:1] not in "↑↓"]


def match_row(row, lines, cover, cols):
    """Mark the characters this row shows; return whether any line matched it."""
    fit = row[1 : cols - 2]
    fit_text = fit.rstrip()
    left, pan, right = row[1], row[2 : cols - 4], row[cols - 4]
    pan_text = pan.rstrip()
    ok = False
    for line in lines:
        _, text = line
        if text[: len(fit)].rstrip() == fit_text and len(text.rstrip()) <= len(fit) and row[1] == " ":
            ok = True
            cover[line] = [True] * len(text)
        width = len(pan)
        for offset in range(max(1, len(text))):
            if not pan_text.strip() or text[offset : offset + width].rstrip() != pan_text:
                continue
            left_ok = (left == "‹") == (offset > 0)
            right_ok = (right == "›") == (len(text.rstrip()) > offset + width) and right in " ›"
            if left_ok and right_ok:
                ok = True
                for i in range(offset, min(len(text), offset + width)):
                    cover[line][i] = True
    return ok


def main():
    fx, tag, cols = sys.argv[1], sys.argv[2], int(sys.argv[3])
    fixture = json.loads((h.FIXTURES_DIR / f"{fx}.json").read_text(encoding="utf-8"))
    lines = drawing_lines(fixture)
    files = sorted(glob.glob(f"{h.OUT}/walk/{tag}_t6_*.txt")) + sorted(glob.glob(f"{h.OUT}/{tag}_preview_pan*.txt"))
    cover = {line: [False] * len(line[1]) for line in lines}
    rows = 0
    unmatched = []
    for path in files:
        for row in candidate_rows(path, cols):
            if not row[1 : cols - 2].strip():
                continue
            rows += 1
            if not match_row(row, lines, cover, cols):
                unmatched.append((os.path.basename(path), row))
    uncovered = []
    for (label, text), marks in cover.items():
        first = next((i for i, ch in enumerate(text) if ch != " " and not marks[i]), None)
        if first is not None:
            uncovered.append((label, text, first))
    print(
        f"{tag}: {len(lines)} drawing lines, {rows} captured drawing rows; "
        f"lines with an uncovered char: {len(uncovered)}; rows with no line/offset/marker match: {len(unmatched)}"
    )
    for u in uncovered[:10]:
        print("  UNCOVERED", u)
    for u in unmatched[:10]:
        print("  UNMATCHED", u)


main()
