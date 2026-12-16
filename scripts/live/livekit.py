"""Shared paths and settings of the pi-ask live TUI kit.

Everything the kit writes at runtime lives under LIVE_DIR, outside the repository.
"""

import os
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent
FIXTURES_DIR = KIT_DIR / "fixtures"
QHC = KIT_DIR / "qhc"

LIVE_DIR = Path(
    os.environ.get("PI_ASK_LIVE_DIR")
    or Path(os.environ.get("TMPDIR") or "/tmp") / "pi-ask-live"
)
SESSIONS_DIR = LIVE_DIR / "sessions"
FORK_DIR = LIVE_DIR / "fork"
FIFO_DIR = LIVE_DIR / "fifo"
WORK_DIR = LIVE_DIR / "work"
SUITE_OUT = LIVE_DIR / "suite-out"

HC_SESSION = "pi-ask-live"
MODEL = os.environ.get("PI_ASK_LIVE_MODEL") or "anthropic/claude-haiku-5-5"
THINKING = "low"

# pi-ask's own config file, shown in the settings view.
ASK_CONFIG_FILE = Path.home() / ".pi" / "agent" / "extensions" / "pi-ask.json"


def hc_env(base=None):
    """Environment for hc: the scratch session, never the caller's terminal or scope."""
    env = dict(os.environ if base is None else base)
    env["HC_SESSION"] = HC_SESSION
    for key in ("HC_TERMINAL_ID", "HC_TERMINAL_SOCKET", "HC_SCOPE"):
        env.pop(key, None)
    return env


def fifo_path(name):
    return FIFO_DIR / f"{name}.fifo"
