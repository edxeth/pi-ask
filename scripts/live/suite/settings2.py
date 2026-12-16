"""Walk the ? settings view at five sizes and check that every label and description shows.

Usage: settings2.py            start pi at each size, capture the view, check it
       settings2.py --offline  check the frames already in $PI_ASK_LIVE_DIR/suite-out/walk

Before matching, the scrollbar glyphs, the value chips ([on] [off] [reset all]) and the cursor
marker are removed from the overlay text, because a label or a description that wraps beside a
chip is otherwise split by it. The config path and the config hint may wrap at any character,
so they also match with spaces removed.
"""

import glob
import re
import sys

import h

SETTINGS = [
    ("Auto-submit when answered without notes", "Auto-submit completed ask flows when no question or option notes were added."),
    (
        "Confirm dismiss when dirty",
        "Require a second cancel or dismiss action before discarding answered or drafted ask content.",
    ),
    (
        "Double-press review shortcuts",
        "Require pressing 1, 2, or 3 twice on the review tab before triggering Submit, Elaborate, or Cancel.",
    ),
    ("Notifications", "Emit one external notification when the ask flow opens and waits for input."),
    ("Show footer hints", "Show footer keymap hints at the bottom of the ask flow."),
    (
        "Present single-select as multi-select",
        "Default new and replayed ask flows to render single-select questions as multi-select. "
        "This is not hot-applied to the current flow; use the type hotkey there.",
    ),
    (
        "Reset config to defaults",
        "Reset behaviour, keymaps, notifications, and extraction settings to defaults. Press twice quickly to confirm.",
    ),
]
EXTRA = [
    "Minimize / restore: Alt+?",
    "Live settings",
    "Defaults for future asks",
    "Actions",
    "Edit this config file to customize keymaps, notifications, and extraction settings:",
    str(h.ASK_CONFIG_FILE),
]
SIZES = [(109, 28), (46, 33), (46, 18), (98, 10), (69, 10)]


def overlay_text(screen):
    """Text inside the settings overlay box, rows joined with spaces."""
    lines = screen.split("\n")
    top = next((line for line in lines if "┌" in line and "┐" in line), None)
    if top is None:
        return " ".join(" ".join(line.split()) for line in lines)
    c1, c2 = top.index("┌"), top.index("┐")
    rows = [" ".join(line.ljust(c2 + 1)[c1 + 1 : c2].replace("│", " ").split()) for line in lines]
    return " ".join(row for row in rows if row)


def clean(text):
    text = re.sub(r"[┃│▶]", " ", text)
    text = re.sub(r"\[(on|off|reset all)\]", " ", text)
    return " ".join(text.split())


def check(tag, frames):
    text = clean(" ".join(overlay_text(f) for f in frames))
    words = set(text.split())
    nospace = text.replace(" ", "")
    missing = []
    for label, description in SETTINGS:
        if label not in text:
            missing.append(("label", label))
        tokens = description.split()
        missing += [("word", w) for w in tokens if w not in words]
        for i in range(len(tokens) - 2):
            trigram = " ".join(tokens[i : i + 3])
            if trigram not in text:
                missing.append(("trigram", trigram))
    missing += [("extra", e) for e in EXTRA if e not in text and e.replace(" ", "") not in nospace]
    print(tag, "frames", len(frames), "missing", len(missing), "ellipsis", "\n".join(frames).count("…"))
    for m in missing[:12]:
        print("   MISSING", m)


def save_frame(tag, step, screen):
    with open(f"{h.OUT}/walk/{tag}_settings_{step}.txt", "w") as f:
        f.write(screen)


def capture(cols, rows):
    """Open the settings view, press Down until it stops changing, then Up as often; return all frames."""
    name = "tse"
    tag = f"many-long_{cols}x{rows}"
    h.start(name, cols, rows, "many-long")
    s = h.raw(name, "?", settle=1.0)
    h.save("", f"{tag}_settings_open", s)
    frames = [s]
    prev = s
    same = 0
    for i in range(1, 60):
        s = h.keys(name, "down", settle=0.45)
        save_frame(tag, f"d{i:02d}", s)
        frames.append(s)
        if i == 1:
            h.save("", f"{tag}_settings_down1", s)
        same = same + 1 if s == prev else 0
        if same >= 8:
            break
        prev = s
    h.save("", f"{tag}_settings_end", s)
    downs = len(frames)
    for i in range(1, 60):
        s = h.keys(name, "up", settle=0.45)
        save_frame(tag, f"u{i:02d}", s)
        frames.append(s)
        if i >= downs:
            break
    h.save("", f"{tag}_settings_up_end", s)
    h.kill(name)
    return frames


def saved_frames(cols, rows):
    tag = f"many-long_{cols}x{rows}"
    files = [f"{h.OUT}/{tag}_settings_open.txt"] + sorted(glob.glob(f"{h.OUT}/walk/{tag}_settings_[du]*.txt"))
    return [open(f).read() for f in files]


def main():
    offline = sys.argv[1:] == ["--offline"]
    for cols, rows in SIZES:
        frames = saved_frames(cols, rows) if offline else capture(cols, rows)
        check(f"many-long_{cols}x{rows}", frames)


main()
