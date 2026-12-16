"""Helpers for the live suite: start pi on a fixture, press keys, inject raw input, save screens.

Captures go to $PI_ASK_LIVE_DIR/suite-out (OUT); walks go to OUT/walk.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from livekit import ASK_CONFIG_FILE, FIXTURES_DIR, QHC, SUITE_OUT, fifo_path, hc_env  # noqa: E402,F401
from start_pi import start_pi  # noqa: E402

OUT = str(SUITE_OUT)
os.makedirs(f"{OUT}/walk", exist_ok=True)
LONG = (FIXTURES_DIR / "long-answer.txt").read_text(encoding="utf-8").strip()


def qhc(*args, timeout=30):
    return subprocess.run([str(QHC), *args], capture_output=True, text=True, env=hc_env(), timeout=timeout)


def start(name, cols, rows, fixture="many-long"):
    """Start pi on a fixture and return the screen once the form is open."""
    start_pi(name, cols, rows, fixture)
    for _ in range(60):
        time.sleep(1)
        if "[ – ]" in read(name):
            time.sleep(1.5)
            return read(name)
    raise SystemExit("form did not open:\n" + read(name))


def read(name):
    return qhc("read", name).stdout


def keys(name, *k, settle=0.6):
    r = qhc("keys", name, *k)
    if r.returncode:
        raise SystemExit(f"keys {k}: {r.stdout}{r.stderr}")
    time.sleep(settle)
    return read(name)


def raw(name, data, settle=0.7):
    with open(fifo_path(name), "wb") as f:
        f.write(data.encode() if isinstance(data, str) else data)
    time.sleep(settle)
    return read(name)


def click(name, c, r):
    return raw(name, f"\033[<0;{c};{r}M\033[<0;{c};{r}m")


def wheel(name, c, r, up=False, n=1):
    return raw(name, (f"\033[<{64 if up else 65};{c};{r}M") * n)


def paste(name, text):
    return raw(name, "\033[200~" + text + "\033[201~", settle=1.0)


def save(_subdir, fname, screen):
    path = f"{OUT}/{fname}.txt"
    with open(path, "w") as f:
        f.write(screen)
    return path


def wsave(prefix, tag, s):
    with open(f"{OUT}/_walk_{prefix}_{tag}.txt", "w") as f:
        f.write(s)


def kill(name):
    qhc("kill", name)
    time.sleep(0.5)
    qhc("rm", name)


def goto_option(n, mark, maxn=40):
    s = read(n)
    for i in range(maxn):
        if mark in s:
            return s, i
        s = keys(n, "down", settle=0.4)
    raise SystemExit("never reached " + mark + "\n" + s)


def find(s, sub):
    """1-based (row, col) of the first occurrence of sub on the screen, or None."""
    for i, line in enumerate(s.split("\n")):
        j = line.find(sub)
        if j >= 0:
            return i + 1, j + 1
    return None


def form_bounds(lines):
    """(start, end) rows of the open form: from the title row with [ – ] to the bottom rule.

    The bottom rule is the last full-width row of ─ after the title; pi's footer follows it.
    end is len(lines) when no rule is found, start is None when no form is open.
    """
    start = next((i for i, line in enumerate(lines) if "[ – ]" in line), None)
    if start is None:
        return None, len(lines)
    rules = [i for i in range(start + 1, len(lines)) if lines[i].startswith("─") and set(lines[i].rstrip()) == {"─"}]
    return start, rules[-1] if rules else len(lines)


def formpart(s):
    lines = s.split("\n")
    a, b = form_bounds(lines)
    return "\n".join(lines[a:b]) if a is not None else ""


def has_marker(s):
    return any(("›" in line or "‹" in line) for line in formpart(s).split("\n"))


def panscan(n, tag, s, save_capture):
    """At the current scroll position press > until the view stops changing, saving each; then < back."""
    k = 0
    prev = s
    back = s
    while k < 12:
        s2 = raw(n, ">", settle=0.45)
        if s2 == prev:
            break
        k += 1
        save_capture(f"pan{k}", s2)
        prev = s2
    for _ in range(k):
        back = raw(n, "<", settle=0.45)
    if k and back != s:
        print("WARN pan back differs", tag)
    return k


def _walk_downs(n, tag, t, s, caps, maxdown, still, pan, stop_at_custom):
    """From screen s press Down until `still` identical screens in a row; save each new screen.

    Returns (last screen, pan captures).
    """
    prev = s
    same = 0
    npan = 0
    for i in range(1, maxdown + 1):
        s = keys(n, "down", settle=0.45)
        if s == prev:
            same += 1
            if same >= still:
                break
            continue
        same = 0
        caps.append(s)
        _write(f"{OUT}/walk/{tag}_t{t}_s{i:03d}.txt", s)
        prev = s
        if pan and has_marker(s):

            def save_pan(name, sx, t=t, i=i):
                caps.append(sx)
                _write(f"{OUT}/walk/{tag}_t{t}_s{i:03d}_{name}.txt", sx)

            npan += panscan(n, tag, s, save_pan)
        focus = [line for line in s.split("\n") if "▶" in line]
        if stop_at_custom and focus and "Type your own" in focus[0]:
            break
    return s, npan


def _write(path, s):
    with open(path, "w") as f:
        f.write(s)


def _is_review(s):
    return "Submit" in s and "Elaborate" in s


def walk2(n, tag, maxtabs=20, maxdown=120, still=6, pan=True):
    """Arrows-only walk: Down until `still` identical screens in a row, Tab to the next tab.

    < > pan only when a drawing marker shows. Captures go to OUT/walk/<tag>_t<tab>_s<step>.txt.
    """
    caps = []
    t = 0
    npan = 0
    while t < maxtabs:
        t += 1
        s = read(n)
        caps.append(s)
        _write(f"{OUT}/walk/{tag}_t{t}_s00.txt", s)
        s, k = _walk_downs(n, tag, t, s, caps, maxdown, still, pan, stop_at_custom=True)
        npan += k
        if "Esc close" in s:
            s = keys(n, "esc", settle=0.5)
            caps.append(s)
        if _is_review(s):
            break
        s = keys(n, "tab", settle=0.6)
        if _is_review(s):
            t += 1
            caps.append(s)
            _write(f"{OUT}/walk/{tag}_t{t}_s00.txt", s)
            _walk_downs(n, tag, t, s, caps, maxdown, still, pan=False, stop_at_custom=False)
            break
    print(tag, "captures", len(caps), "pan captures", npan)
    return caps
