# Live TUI kit

Dev tooling that runs the owner's live pi in a headless terminal of an exact size and drives the pi-ask form with keys, mouse, paste and resize input. Use it for visual checks that unit tests cannot make: layout at phone and desktop sizes, scrolling, minimize and restore, preview panning, the `?` settings view.

Run it outside `pnpm test`. Nothing here is part of the package.

## What it tests

pi loads its normal configuration: your `~/.pi/agent/settings.json`, your packages, and pi-ask from wherever pi discovers it, normally the checkout at `~/.pi/agent/extensions/pi-ask`. The kit tests **that installed copy**, not the worktree the scripts run from.

A second build (another worktree) cannot be loaded next to the installed one. `-e <worktree>/src/index.ts` would load a second copy, and these project-settings exclusions still loaded the installed copy: `"extensions": ["-~/.pi/agent/extensions/pi-ask"]`, the same with `/src/index.ts`, and `["!**/extensions/pi-ask/**"]`. Test a change live after it is in the installed checkout. (`pi --no-extensions -e <file>` loads only that file, but also drops every other extension, so the screen differs from the owner's.)

## Requirements

- `hc` (herdr-core) on `PATH`
- `python3` (standard library only) and `bash`
- auth for the model: `anthropic/claude-haiku-5-5` by default, override with `PI_ASK_LIVE_MODEL=provider/id`. Fixture runs reopen a saved form and make no model call until you submit or send a prompt.

## Isolation

All terminals run in a separate herdr-core session, `pi-ask-live`, with `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE` unset, so nothing appears in the owner's Herdr window and nothing takes focus. Never use the default hc session, `herdr-app`, `hc attach` or computer-use-linux for this work. `hc server status` starts a stopped core, so do not use it as a probe.

Runtime data (generated sessions, pi's session files, FIFOs, captures, logs, the working folder pi starts in) goes under `${PI_ASK_LIVE_DIR:-${TMPDIR:-/tmp}/pi-ask-live}`, called `$LIVE` below. Nothing is written inside the repository. Runs set `PULSE_SERVER=unix:/nonexistent` and `PI_NOTIFY_SOUND_CMD=true` so notifications make no sound.

## Commands

Paths are relative to the repository root.

- `scripts/live/qhc <hc args>`: `hc` bound to the `pi-ask-live` session. Use it for `ls`, `read`, `keys`, `send`, `wait`, `kill`, `rm`.
- `scripts/live/start_pi.py [--fixture NAME|PATH] NAME COLS ROWS [-- pi args]`: starts pi in a terminal named NAME at COLS x ROWS, with `--model $PI_ASK_LIVE_MODEL --thinking low --session-dir $LIVE/sessions`, in `$LIVE/work`. With `--fixture` it generates a pending-ask session for that payload and adds `--fork` on it; the form opens within a few seconds. NAME must not look like a terminal address (`t7`).
- `scripts/live/make_session.py FIXTURE`: writes `$LIVE/fork/<fixture>.session.jsonl` and prints its path.

```sh
scripts/live/start_pi.py --fixture many-long phone 46 33
scripts/live/qhc read phone            # screen as plain text; the form is open when "[-]" shows
scripts/live/qhc keys phone down tab shift+down esc pageup
scripts/live/qhc keys phone alt+shift+/   # minimize; enter or alt+shift+/ restores
scripts/live/qhc send phone "text"     # paste a prompt and press Enter
scripts/live/qhc wait phone --timeout 170   # returns when pi is idle or blocked on the form
scripts/live/qhc kill phone; scripts/live/qhc rm phone
```

## Raw input

`hc keys` cannot express mouse, bracketed paste or resize. `start_pi.py` runs pi under `ptyinject.py`, which feeds every write to `$LIVE/fifo/NAME.fifo` to pi as raw input:

- wheel down / up at 1-based column C, row R: `\033[<65;C;RM` / `\033[<64;C;RM`
- left click at C,R: `\033[<0;C;RM\033[<0;C;Rm`
- paste without Enter: `\033[200~TEXT\033[201~`
- resize pi's pty: `\0RESIZE COLS ROWS`. The hc screen keeps its size, so only shrink.

```sh
LIVE="${PI_ASK_LIVE_DIR:-${TMPDIR:-/tmp}/pi-ask-live}"
printf '\033[<0;2;18M\033[<0;2;18m' > "$LIVE/fifo/phone.fifo"   # click [-] at column 2, row 18 (it starts the header row)
```

## Fixtures and the session generator

`fixtures/` holds `ask_user` argument payloads:

- `many-long.json`: 6 questions (single, multi with 8 options, preview with ASCII diagrams), long prompts, 2-3 sentence option descriptions, long Markdown context.
- `one-huge.json`: 1 question with a ~950-character prompt and 10 long options.
- `natural-12q.json`: an offsite-planning ask written by a model (13 questions, long prompts, 5-7 options each).
- `long-answer.txt`: a ~650-character custom answer to paste.

`make_session.py` turns a payload into a minimal pi session (format: pi's `docs/session-format.md`): a version 3 header, a user message, and an assistant message with `stopReason: "toolUse"` whose only content is an `ask_user` tool call with the payload as arguments, and no tool result. On `session_start` with reason `fork`, pi-ask's pending-ask recovery (`src/pending-ask.ts`, `src/resume-pending-ask.ts`) finds that unresolved call and rebuilds the form from its arguments, since the session has no `ask:payload` entry (`src/ask-payload-store.ts`). `--fork` copies the session into `$LIVE/sessions`, so the generated file stays unchanged and can be reused.

For a new scenario, add a payload JSON to `fixtures/` or pass a path: `start_pi.py --fixture /path/to/payload.json ...`. Payloads must not contain private data.

## Sizes

| Size | Use |
| --- | --- |
| 46x33 | phone portrait |
| 46x18 | phone portrait with keyboard |
| 98x10 | phone landscape |
| 69x10 | phone landscape (narrower) |
| 109x28 | desktop pane |
| 48x22, 48x40, 100x18, 48x30 | earlier phone estimates, kept for coverage |

The phone sizes were measured in the herdr app on a Galaxy S21 Ultra.

## Regression suite

`suite/` holds the walks from the scroll and minimize work. `h.py` is the helper library (start on a fixture, keys, raw input, captures, the arrows-only walk). Jobs:

- `walk2run.py FIXTURE COLS ROWS`: arrows-only walk through every line of every tab, panning previews where a `‹`/`›` marker shows.
- `phone.py COLS ROWS`: prompt scrolling, long custom answer, minimize and restore by key and by click.
- `desk.py`: the same at 109x28, plus transcript scroll, Esc while minimized and the wheel over the bar.
- `extras.py`: keys ignored while minimized, Ctrl+C, notes, the settings view, the dirty-dismiss notice.
- `panshots.py`: preview panning with `<` `>` at 46x18.
- `custrun.py COLS ROWS`: long custom answer in the editor and on the review tab.
- `baseline_set.py`: initial screens of all fixtures at the older sizes.
- `settings2.py`: walks the `?` settings view at five sizes and checks that every label and description shows.

Run all of them with `bash scripts/live/suite/runall.sh` (one at a time) or `bash scripts/live/suite/runpar.sh` (the jobs in `jobs.txt`, 8 at once, about 13 minutes). Captures go to `$LIVE/suite-out`, walks to `$LIVE/suite-out/walk`, logs to `$LIVE/suite-out/logs` (runpar) or `$LIVE/suite-out/_log_*.txt` (runall). One job alone: `cd scripts/live/suite && python3 walk2run.py many-long 46 33`.

Then check the captures, from `scripts/live/suite`:

- `python3 cover.py many-long many-long_46x33`: every word and word trigram of the fixture's text appeared in the walk (repeat per walk tag, for example `one-huge one-huge_48x30`).
- `python3 pancover.py many-long many-long_46x18 46`: every character of every preview drawing appeared, whole or panned, with the right `‹` `›` markers.
- `python3 gap.py`: the column left of the scrollbar is blank in every form row of every capture.
- `settings2.py` prints its own missing count per size; `python3 settings2.py --offline` re-checks the saved frames without starting pi. A trigram counts only when its words share one frame, so at 10 rows a description that wraps across the visible edge can show missing trigrams while every word is present; check those frames by eye.

## Cleanup

```sh
scripts/live/qhc ls                           # kill and rm anything left
scripts/live/qhc kill NAME; scripts/live/qhc rm NAME
HC_SESSION=pi-ask-live hc server stop         # stop the scratch core
rm -rf "${PI_ASK_LIVE_DIR:-${TMPDIR:-/tmp}/pi-ask-live}"
```
