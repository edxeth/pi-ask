#!/usr/bin/env python3
"""Write a minimal pi session whose last turn is an unanswered ask_user call.

Usage: make_session.py FIXTURE
FIXTURE is a payload name in fixtures/ (many-long, one-huge, natural-12q) or a path to
an ask_user arguments JSON file. Prints the session path, under $PI_ASK_LIVE_DIR/fork.

`pi --fork <path>` then reopens the form: pi-ask's pending-ask recovery finds an
assistant message that stopped for tool use with an ask_user call that has no tool
result, and rebuilds the form from the call's arguments.
"""

import json
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from livekit import FIXTURES_DIR, FORK_DIR, MODEL, WORK_DIR


def resolve_fixture(fixture):
    path = Path(fixture)
    if path.suffix == ".json" and path.is_file():
        return path
    path = FIXTURES_DIR / f"{fixture}.json"
    if not path.is_file():
        raise SystemExit(f"make_session: no payload fixture {fixture!r} ({path} missing)")
    return path


def entry_id():
    return uuid.uuid4().hex[:8]


def build_session(arguments, label):
    now = datetime.now(timezone.utc)
    iso = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    millis = int(now.timestamp() * 1000)
    provider, _, model = MODEL.partition("/")
    user_id, assistant_id = entry_id(), entry_id()
    zero_cost = {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}
    return [
        {"type": "session", "version": 3, "id": str(uuid.uuid4()), "timestamp": iso, "cwd": str(WORK_DIR)},
        {
            "type": "message",
            "id": user_id,
            "parentId": None,
            "timestamp": iso,
            "message": {
                "role": "user",
                "content": [{"type": "text", "text": f"Ask me the questions of the live kit fixture {label}."}],
                "timestamp": millis,
            },
        },
        {
            "type": "message",
            "id": assistant_id,
            "parentId": user_id,
            "timestamp": iso,
            "message": {
                "role": "assistant",
                "content": [
                    {"type": "toolCall", "id": f"toolu_live_{uuid.uuid4().hex[:20]}", "name": "ask_user", "arguments": arguments}
                ],
                "api": "anthropic-messages",
                "provider": provider,
                "model": model,
                "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": zero_cost},
                "stopReason": "toolUse",
                "timestamp": millis,
            },
        },
    ]


def make_session(fixture):
    source = resolve_fixture(fixture)
    arguments = json.loads(source.read_text(encoding="utf-8"))
    FORK_DIR.mkdir(parents=True, exist_ok=True)
    target = FORK_DIR / f"{source.stem}.session.jsonl"
    lines = "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in build_session(arguments, source.stem))
    # Parallel suite jobs may write the same file: write a private copy, then rename it into place.
    temp = target.with_name(f".{target.name}.{os.getpid()}")
    temp.write_text(lines, encoding="utf-8")
    os.replace(temp, target)
    return target


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    print(make_session(sys.argv[1]))
