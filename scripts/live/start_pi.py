#!/usr/bin/env python3
"""Start live pi in a terminal of an exact size in the scratch hc session pi-ask-live.

Usage: start_pi.py [--fixture NAME|PATH] NAME COLS ROWS [-- extra pi args...]

--fixture builds a session with a pending ask for that payload (make_session.py) and
starts pi with --fork on it, so the form opens without a model call.
Raw input: write bytes to $PI_ASK_LIVE_DIR/fifo/NAME.fifo (see README.md).
"""

import argparse
import json
import subprocess
import sys

from livekit import FIFO_DIR, KIT_DIR, MODEL, SESSIONS_DIR, THINKING, WORK_DIR, fifo_path, hc_env
from make_session import make_session

# Keep runs silent: no notification sounds on the owner's speakers.
QUIET_ENV = {"PULSE_SERVER": "unix:/nonexistent", "PI_NOTIFY_SOUND_CMD": "true"}


def start_pi(name, cols, rows, fixture=None, extra=()):
    """Start pi; return hc's terminal record (address, name, cols, rows, pid)."""
    for folder in (FIFO_DIR, WORK_DIR, SESSIONS_DIR):
        folder.mkdir(parents=True, exist_ok=True)
    fifo = fifo_path(name)
    fifo.unlink(missing_ok=True)
    pi = ["pi", "--model", MODEL, "--thinking", THINKING, "--session-dir", str(SESSIONS_DIR)]
    if fixture:
        pi += ["--fork", str(make_session(fixture))]
    pi += list(extra)
    argv = [sys.executable, str(KIT_DIR / "ptyinject.py"), str(fifo), "--", *pi]
    run = {
        "argv": argv,
        "name": name,
        "size": {"cols": cols, "rows": rows},
        "no_parent": True,
        "cwd": str(WORK_DIR),
        "env": QUIET_ENV,
    }
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "hello", "params": {"generation": 1}},
        {"jsonrpc": "2.0", "id": 2, "method": "terminal.run", "params": run},
    ]
    proc = subprocess.run(
        ["hc", "connect"],
        input="".join(json.dumps(r) + "\n" for r in requests),
        capture_output=True,
        text=True,
        env=hc_env(),
        timeout=30,
    )
    for line in proc.stdout.splitlines():
        message = json.loads(line)
        if message.get("id") != 2:
            continue
        if "error" in message:
            raise SystemExit(f"terminal.run {name}: {json.dumps(message['error'])}")
        result = message["result"]
        return {key: result[key] for key in ("address", "name", "cols", "rows", "pid")}
    raise SystemExit(f"terminal.run {name}: no reply from hc connect\n{proc.stderr.strip()}")


def main():
    parser = argparse.ArgumentParser(description="Start live pi at an exact terminal size.")
    parser.add_argument("--fixture", help="payload name in fixtures/ or a payload JSON path")
    parser.add_argument("name")
    parser.add_argument("cols", type=int)
    parser.add_argument("rows", type=int)
    parser.add_argument("extra", nargs="*", help="extra pi arguments, after --")
    args = parser.parse_args()
    print(json.dumps(start_pi(args.name, args.cols, args.rows, args.fixture, args.extra)))


if __name__ == "__main__":
    main()
