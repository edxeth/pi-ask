# pi-ask.json lives in the agent directory

pi-ask reads and writes its config at `<agent-dir>/pi-ask.json`, where `<agent-dir>` is pi's agent directory (`PI_CODING_AGENT_DIR`, default `~/.pi/agent`), beside the owner's other extension config files (`pi-subagents.json`, `pi-context.json`, `pi-media.json`). Until 1.2 it used `<agent-dir>/extensions/pi-ask.json`. That file now loads as the first legacy fallback, ahead of the upstream `eko24ive-pi-ask.json` files, and saves go to the new path. Loading still never writes or moves a file. Keeping the `extensions/` subfolder was rejected, because it was the only extension config there and the owner looks for it in the agent directory.

This refines ADR 0004's config file point: the name `pi-ask.json` and its legacy fallback stand; the location changes.
