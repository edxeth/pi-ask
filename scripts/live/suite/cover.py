"""Check that a walk showed every word of a fixture's text.

Usage: cover.py FIXTURE TAG [EXTRA_CAPTURE...]
TAG is the walk file prefix, for example many-long_46x33. Every token and every word
trigram of the title, prompts, option labels and descriptions must appear in the form part
of the captures. Preview lines must appear whole, or token by token when wrapped. Preview
lines with drawing characters are left to pancover.py (set DRAWINCL=1 to check them here).
"""

import glob
import json
import os
import re
import sys

import h

DRAWING = re.compile("[\u2190-\u21ff\u2500-\u259f\u25b2-\u25c0]")


def clean(line):
    """Drop the scrollbar column and surrounding spaces."""
    return re.sub(r"[┃│]\s*$", "", line.rstrip()).strip()


def box_body(line):
    """A cleaned row without the preview box borders."""
    body = re.sub(r"^│ ?", "", line)
    return re.sub(r"\s*│$", "", body).rstrip()


def wrapped_preview_lines(screen):
    """Preview rows, plus rows joined with their ↪ continuation rows (with and without a space)."""
    found = set()
    prev = None
    for raw in screen.split("\n"):
        body = box_body(clean(raw))
        if body.startswith("↪ ") and prev is not None:
            cont = body[2:]
            found.add((prev + cont).strip())
            found.add((prev + " " + cont).strip())
            prev = prev + cont
        else:
            prev = body
        found.add(body.strip())
    return found


def segments(fixture):
    """(kind, text) pairs of all text the form must show."""
    segs = [("title", fixture.get("title", ""))]
    for q in fixture["questions"]:
        segs.append((f"prompt[{q['label']}]", q["prompt"]))
        for o in q["options"]:
            segs.append((f"label[{q['label']}]", o["label"]))
            if o.get("description"):
                segs.append((f"desc[{q['label']}:{o['label'][:20]}]", o["description"]))
            for line in (o.get("preview") or "").split("\n"):
                if line.strip():
                    segs.append((f"preview[{o['label'][:20]}]", line.strip()))
    return segs


def main():
    fx, tag, extra = sys.argv[1], sys.argv[2], sys.argv[3:]
    fixture = json.loads((h.FIXTURES_DIR / f"{fx}.json").read_text(encoding="utf-8"))
    files = sorted(glob.glob(f"{h.OUT}/walk/{tag}_t*_s*.txt")) + extra
    screens = [h.formpart(open(f).read()) for f in files]

    lines = []
    joined = []
    for screen in screens:
        cleaned = [clean(line) for line in screen.split("\n")]
        lines += cleaned
        joined.append(" ".join(x for x in cleaned if x))
    alltext = " ".join(joined)
    tokens = set(alltext.split())
    box_lines = {re.sub(r"^[│]\s?|\s*[│]$", "", line).strip() for line in lines}
    merged = set().union(*(wrapped_preview_lines(s) for s in screens))

    missing = []
    checked = 0
    drawing = []
    for kind, text in segments(fixture):
        words = text.split()
        if kind.startswith("preview"):
            if not os.environ.get("DRAWINCL") and DRAWING.search(text):
                drawing.append(text)
                continue
            checked += 1
            if text in box_lines or text in merged or any(text in line for line in lines):
                continue
            missing += [(kind, "PREVIEW-TOKEN", w) for w in words if w not in tokens]
            continue
        for w in words:
            checked += 1
            if w not in tokens:
                missing.append((kind, "TOKEN", w))
        for i in range(len(words) - 2):
            trigram = " ".join(words[i : i + 3])
            checked += 1
            if trigram not in alltext:
                missing.append((kind, "TRIGRAM", trigram))

    print(f"{tag}: ({len(drawing)} drawing lines excluded, see pancover.py)")
    print(f'{tag}: {len(files)} captures, {checked} checks, {len(missing)} missing; "…" count: {alltext.count("…")}')
    for m in missing[:60]:
        print("  MISSING", m)


main()
