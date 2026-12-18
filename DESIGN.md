---
name: pi-ask ask form
description: Terminal (pi-tui) form that pi mounts in place of its editor while an ask_user call waits for the user, and the ask_user rows in pi's chat transcript.
---

# pi-ask ask form

## Overview

The ask form is an inline `ctx.ui.custom()` component in pi's editor slot, not an overlay. It must work in fullscreen pi (`"tuiMode": "fullscreen"`, mouse on) and in regular TUI mode (no mouse), on desktop panes and on a phone (Samsung Galaxy S21 Ultra in the herdr-core mobile app). **Everything is shown in full, always** (owner rule, 2026-12-15): every question, prompt, option label, description, preview, note, typed answer, review answer, key hint and settings description is rendered completely, never collapsed, shortened, clipped or truncated, at any size; what does not fit scrolls inside the form. The only two exceptions are owner verdicts: the tab bar keeps its sliding window (every tab stays reachable with Tab/←→ and its labels are never cut), and the minimized bar shortens itself by width (the user chose to minimize). The chat transcript above it keeps enough rows to read the context the questions refer to, and the form can be minimized to a reminder bar so the whole transcript can be read.

## Colors

pi-ask has no colour tokens of its own. It uses pi's theme roles through `theme.fg` / `theme.bg`: `accent` (title, focus), `text`, `muted`, `dim` (hints, indicators), `border` (rules, scrollbar track), `selectedBg` (active tab), `success`, `warning`. New parts reuse these roles; they add no colour values.

## Layout

Terms: **available rows** = terminal rows minus the rows of pi's other dock children (status, widgets, footer), as `availableAskRows()` measures today.

- **Height budget**: the form is as tall as its content, at most 50% of the available rows (rounded down), and never less than 10 rows (or all available rows when fewer than 10 exist). The rest of the screen stays transcript. The same budget applies in fullscreen and in regular mode. At full height (`[^]` or Alt+M, see Full-height toggle) the limit is every available row but one, which stays transcript (pi's fullscreen transcript keeps a 1-row minimum).

  Available rows exclude pi's own blank spacer row above the editor slot and its 3-row footer (measured on the rig, pi 1.10.0).

  | Size (measured, herdr app on S21 Ultra default display) | Transcript rows above the form (incl. pi's spacer) / form rows, measured |
  |---|---|
  | 48x40 | 19 / 18 |
  | 46x33 phone portrait | 16 / 14 |
  | 109x28 desktop pane | 13 / 12 |
  | 48x22 | 9 / 10 |
  | 46x18 phone portrait, keyboard open | 5 / 10 (floor) |
  | 98x10 / 69x10 phone landscape | 1 / 6 (all available) |

- **Short screens**: when the form gets fewer than 10 rows (only when fewer than 10 rows are available), its top and bottom rules are dropped, so the scroll region gets those rows. Minimize is how the transcript is read there.

- **Frame rows** of a form that scrolls, top to bottom: top rule; title row (`[-]`, the title on one row cut from the end, the full-height toggle at the right end); tab row (tabs, and the position `n/N` right-aligned when not every tab fits); [pinned prompt]; scroll region; key-hint row; bottom rule. The prompt, notices, key-hint rows and any tab rows after the first are pinned only within the pinned-rows limit below; past it they are part of the scroll region. The blank spacer rows of today's layout appear only when the whole form fits without scrolling. With no title, `[-]` starts the tab row and the toggle ends it.
- **Pinned prompt**: the current question's prompt (with its selection count line) stays pinned under the tab row while its wrapped rows are at most one third of the form's rows (rounded down) and all pinned rows fit in half of the form (pinned-rows limit); otherwise it scrolls as the first part of the scroll region. Nothing is cut: a scrolled prompt is reached by scrolling.
- **Scroll region**: everything else of the current tab scrolls as one column: prompt (when not pinned), options with descriptions and recommended marks, previews, notes, the custom-answer and note editors, review answers and submit actions.
- **Key hints** (round 4, verdict A): every hint is shown; the hints wrap to as many rows as they need at the bottom of the form while all pinned rows fit in half of the form, and otherwise become the last lines of the scroll region (pinned-rows limit); the scroll count sits right-aligned on their last row either way. No hint is dropped.
- **Pinned-rows limit** (round 4; extended after review): the pinned rows (title row, tab rows, pinned prompt, notices, key-hint rows) never take more than half of the form's rows, rounded down. Above that, they move into the scroll region in this order until the limit holds:
  1. the key-hint rows, to the end of the region (the scroll count travels with them);
  2. the prompt, to the start of the region (as under its one-third rule);
  3. the notices, to the end of the region, before the hints;
  4. the tab-bar rows after the first, to the start of the region.

  The title row with `[-]` (or, when there is no title, the row that carries it) and the first tab row always stay pinned. The form never exceeds its height budget, and nothing but the header title is cut either way.
- **Narrow widths**: at every width of 2 columns or more, nothing but the header title and the minimized bar's text is truncated, and no line is wider than the terminal; indents, borders and editors shrink to the width, and a word that does not fit its row is hard-broken across rows. The title row drops the full-height toggle under 9 columns, its title under 5, and shows `-` for `[-]` under 3. Without a title, under 22 columns the header buttons get their own pinned row, `[-]` at the left and the toggle at the right; the toggle leaves that row under 7 columns. Under 9 columns the tab bar drops its arrows and shows only the active tab, wrapped; the `n/N` position takes its own row when it cannot share the tab row. A `↓ N`/`↑ N` count wider than its row is left out, and the scrollbar still shows the position. Under 8 columns the settings overlay has no borders or rules, and a setting whose label and value do not fit side by side shows the value on the next row. At widths 2 to 4, margins and indents drop so text keeps at least 2 cells (a two-cell character such as `漢` always fits), and at width 2 a full row gives up its scrollbar cell. Forms of 1 or 2 rows lay their header out to the region width, so `[-]` sits beside the scrollbar there and keeps its click target while it shows. An editor is never drawn narrower than 3 cells; on a narrower row a line that ends in the cursor cell loses that cell, never its text.
- **Tab bar** (round 4, verdict B): keeps today's sliding window with `←` `→` and the `n/N` position; a tab label is never cut (a label wider than the row wraps).

## Components

- **Scroll cue** (verdict iii): scroll-region content wraps at width − 3 (1-space left margin, text, 1 blank gap column, bar column), whether or not the bar shows, so text never touches the bar and never reflows when overflow starts. A one-column scrollbar at the right edge of the scroll region, thumb `┃` and track `│` (pi's own scrollbar glyphs), shown only while the content overflows; plus `↓ N` right-aligned in the last key-hint row, pinned or scrolled (N = content lines below the view), or `↑ N` when nothing is below but lines are above. No indicator rows.
- **Scrolling and focus**: arrow keys move focus and the view follows it: the whole focused block (label, description, editor) when it fits, otherwise its label at the top. The wheel, or a swipe that the terminal sends as wheel events, over any row of the form scrolls the scroll region freely and suspends focus-follow until the next key. Page keys (`keymaps.main.pageUp/pageDown`, Shift+↑/↓ by default; PageUp/PageDown stay with the fullscreen transcript) scroll by a page. Previews have no inner scroll (see Preview).
- **Full-height toggle**: `[^]` alone at the right end of the header row gives the form every available row but one; it then shows `[v]`, which returns the form to half height. A left click on `[^]`/`[v]` toggles; the key is `keymaps.global.maximize`, default `["alt+m"]`, listed in the settings view like the minimize key. The form stays as tall as its content. Toggling keeps the same line at the top of the view. Full height survives minimize and restore; every new ask opens at half height.
- **Minimize button**: `[-]` (3 cells) first on the title row, in place of a leading icon, or first on the tab row (or its own button row) when the ask has no title, at every width, in `dim`. The title after it takes one row and is cut from the end with `…`, so `[-]` and the toggle stay whole. A left click on any of its cells minimizes the form. Shown whenever the form is expanded, also when it fits without scrolling.
- **Minimize key**: a new global keymap action `keymaps.global.minimize`, default `["alt+?", "alt+/"]` (configurable like every pi-ask keymap). It toggles between expanded and minimized from every view of the form: options, custom-answer editor, note editor, review, settings modal. Terminals that report Alt+? as Alt+Shift+/ must work too. It is listed in the settings/help view and docs, not in the key-hint row.
- **Minimized bar** (verdict B): exactly one row in place of the form, no rules, the whole row on `selectedBg`. First the button `[+]` (no `●` icon), then `N questions waiting` ("1 question waiting" for one), extended with the title and `· M answered` when the width allows (`[+] Billing database migration plan · 6 questions waiting · 2 answered`). When the row is too narrow, drop parts in this order: title, answered count; below that the text is cut from the end with `…`. The bar never wraps, and `[+]` stays whole (a bare `+` under 5 columns).
- **Preview** (round 4, verdict A): a preview is rendered at full height inside the scroll region, with no box of its own that scrolls and no cut lines. It sits beside the options when its widest line fits the right column; otherwise it is stacked at full width; a prose line still wider than the full width wraps, and each continuation line starts with `↪`. A **drawing line** (one that contains a box-drawing, block or arrow character, U+2190–U+21FF, U+2500–U+259F, U+25B2–U+25C0 such as ▲▶▼◀) never wraps: when any drawing line of the preview is wider than the space, all drawing lines of that preview pan together sideways with one shared offset (round 5, verdict C). `<` and `>` (new keymaps `keymaps.main.previewLeft` `["<"]` and `previewRight` `[">"]`, main view only) move the offset by 8 columns, clamped so the widest drawing line's end can be reached; while panning, drawing lines are shown in a view one column narrower on each side, and those reserved columns show `‹` (hidden columns on the left) and `›` (the line continues on the right) or a space, so a marker never covers a character. The offset resets when focus moves to another option or tab. Prose lines of the same preview keep wrapping. When the preview is stacked, its border is dropped so the content gets the full width. Terminal escape sequences in preview text take no width and are never split; a colour or style that is active at a wrap carries onto the continuation row and is reset at each row end. The key hints show `[ ] scroll` on a preview question while the form overflows and `< > pan` while a preview pans. The preview keys (`keymaps.main.previewUp/previewDown`, `[` `]`) scroll the scroll region by half its height, so they stay useful and no key is dead.
- **Option column beside a preview** (preview scroll round 1, verdict B, 2026-12-18): while a preview sits beside the options, the option column stays in view while the preview scrolls. The side-by-side block (the option column and the preview box beside it) still scrolls in the one scroll region, but the column is drawn at the top of the block's visible rows, never above the block's first row or below its last, so only the preview moves under ↓, `[` `]`, the wheel and the page keys. There is one scrollbar, and the `↓ N`/`↑ N` count tracks the region as before.
  - The focused block is the whole side-by-side block, from the box's top row to the end of the preview. ↓ walks through the preview by half the region (the arrow edge rule), then moves focus to the next option. When focus moves to another option by any key, the view shows the new block from its first row, so the new preview starts at its top line and the column stays in view.
  - When the whole column does not fit in the block's visible rows (short forms, phone landscape), it shows a window of the list that holds every row of the focused option's label and starts at an option's first row; moving focus brings any other option into the window. When even the focused label's rows do not fit there, the column scrolls with the region as before, so no label row is ever out of reach.
  - Page keys scroll the region by a page; beside the options, focus stays, because the list is always in view.
- **Sticky label above a stacked preview** (preview scroll round 1, verdict B, 2026-12-18): while the focused option's block (its label, the options below it and its stacked preview) fills the scroll region and its label row has scrolled above the view, every row of that label (a wrapped label included, without its description) sticks at the top of the region. When the label's rows would take more than a third of the region's rows (rounded down), nothing sticks and the block scrolls as before, so the sticky label is never cut (preview scroll round 2, after the phone check, 2026-12-18). The rows under it keep scrolling, and no line is hidden behind the sticky rows: plain ↓ still reaches every line, and the scroll count does not count the sticky rows. A region of a single row shows no sticky row. Non-preview questions are unchanged.
- **Tap to focus** (preview scroll round 2, 2026-12-18): in fullscreen mode (mouse on), a left click or a tap on any row of an option (its label, `(recommended)` marker or description, in the side-by-side column wherever the column is drawn, or on a sticky label row) focuses that option, exactly as if the arrows had moved focus there: the view follows, the preview changes, the pan offset resets. It never selects, toggles or confirms: Enter and Space still do. A tap on a tab in the tab row opens that tab, and a tap on the tab bar's `←`/`→` opens the previous/next tab, as the keys do. On the review tab a tap on an action focuses it without running it. Taps act only in the main view: while a confirmation notice or the settings view is open they do nothing new; an informational notice (such as `Question type changed from single to multi.`) does not stop them (review fix, 2026-12-18). While the custom-answer or note editor of an option is open, a tap on another option leaves the editor and focuses that option the way ↑/↓ leave it (the typed text is kept, nothing is selected); taps on the editor's own rows do nothing, and a tap on a tab or on `←`/`→` saves the draft as Esc does and opens that tab, like Tab (owner, phone recheck, 2026-12-18). Press and release on the same target act, like the existing buttons. Every tap has its key path (arrows, Tab, ←/→).
- **Settings view (`?`)**: every setting's description is shown in full (no line cap, no `…`); the view scrolls like the form (pinned title; wrapped hints pinned while the overlay's pinned rows fit in half of its height, otherwise the last lines of the scroll region; scroll region with scrollbar, arrow edge rule, wheel, no rules under 10 rows), inside the overlay's own height budget. Load warnings and save errors count toward the overlay's height budget with the title and hints: pinned rows take at most half of it; past that the hints move to the end of the scroll region, then the warnings, and when no region row is left the title scrolls too. A section heading scrolls into view with its section's first setting. The reset action shows its label "Reset config to defaults" with `[reset all]` at the right, like the toggles.
- **Arrow keys at the edges** (round 3, verdict A): the phone's herdr app sends swipes to its own scrollback and has no Shift key, so plain arrows must reach every line.
  - ↓: when the focused block ends below the view, scroll down by half the scroll region (at least 1 line, not past the block's end) instead of moving focus; otherwise move focus to the next item.
  - ↑: when the focused block starts above the view, scroll up by half the region; when focus is on the first item and lines above it are hidden (a prompt that scrolls), scroll up by half the region; otherwise move focus to the previous item.
  - A preview shown below its option (stacked) is part of that option's block, so ↓ scrolls through it before focus moves. Beside the options, the block starts at the preview box's top row (see Option column beside a preview). On the review tab the actions row sits above the answers: ↓ on the last action scrolls down through the answers, ↑ scrolls back up (the rule also covers the reverse order). Plain arrows alone reach every line of every tab; no Shift, `[` `]` or wheel is needed.
  - Inside an editor the arrows keep moving the cursor. When the cursor cannot move further that way (an empty editor, or its first or last row), ↑/↓ apply the edge rule above, so content after the last option stays reachable.
- **Opening position**: a new ask and a newly opened tab start at the top of the scroll region, so a scrolling prompt is read first; focus-follow resumes with the first key. (Builder's call, confirmed by the owner in round 4.)
- **Long typed answer** (verdict A): the custom-answer and note editors show every line inline under their option, without a height cap. While an editor has focus and its block is taller than the scroll region, the option label row sticks at the top of the scroll region and the view keeps the cursor line visible. When the region has a single row, it shows the cursor line instead of the label. Every row of the editor's completion list stays visible.

## Transcript rows

What an `ask_user` call leaves in pi's chat transcript (round 1, 2026-12-18). It follows pi's other tool rows and pi-subagents' `▸ Launch <name>` rows. It uses only pi theme roles and shows everything in full: nothing is cut, long text wraps. The one exception is pi-tui's own: a 2-cell character (CJK, emoji) in a box 1 cell wide makes its row 1 cell too wide (owner, after review, 2026-12-18).

- **Context**: the call's `context` stays as it is today: Markdown with the padding of an assistant message, above the box and outside it.
- **Box**: the rows sit in a box like pi's default tool shell. The box has `outputPad` columns on each side and one tinted blank row above the header and one below the last row. The background is `toolPendingBg` while the call streams or its form is open in this pi process, `toolSuccessBg` once it has a result, and `toolErrorBg` for an error result. A row drawn as partial for a call that is not live in this pi process (pi's HTML export, which draws every call as partial, or an unresolved call after a restart) has no background, so an export never marks a finished call as running. An export taken while a call still streams or waits behind another tool shows that call as pending, which it is (after review, 2026-12-18).
- **Header** (the call slot; it does not depend on the result): `▸ `, then `Ask` in bold `toolTitle`. With a title, the title follows in bold `accent`, then `· 3 questions` in `dim`. Without a title, `3 questions` follows in `muted`. Use `1 question` for one. While the call streams with no questions yet, the header is `▸ Ask` alone. The header shows no question labels. A long title wraps, and its later rows are indented 2 cells.
- **Answer rows** (round 1, Columns): one row per question, in order.
  - `●` in `success` marks an answered question, `○` in `dim` an unanswered one. The label is in `muted`, padded to the widest label, followed by 2 spaces. The answer is in `text` and starts in one shared answer column. When an answer wraps, its later rows start in that column.
  - Multi-select answers are joined with `, `. An answer the user typed alone starts with `(typed) ` in `dim`.
  - An unanswered question shows `waiting` in `dim` while the form is open, and `no answer` in `dim` after it closes.
  - A question note sits on its own row in the answer column: `note ` in `dim`, then the note in `muted`. An option note is `<option> note ` in `dim`, then the note in `muted`, under its answer. Notes also show under an unanswered question.
  - The presentation note, when some questions were shown as multi-select by the user's setting, is the last row: `Some questions were shown as multi-select by your setting.` in `dim`, starting at the box edge.
- **Stacked fallback**: when `4 + widest label` is more than 40% of the box's inner width, every question takes two rows: `●`/`○` and the label, then the answer indented 2 cells. Notes are indented 2 cells too. At phone width (46 columns) this applies to labels over about 13 cells.
- **Form open**: when the form of a running call opens, pi-ask reports the empty answers once, so the box lists every question as `waiting` from the start. Each answer change updates the rows, as it does today. A recovered ask (reopened after a restart) is different: its row shows only the header, with the pending background, while its form is open, because its answers return as a user message, not as a result in that row (owner, after review, 2026-12-18).
- **Other endings**: these are one status row under the header, with no answer rows. When a status row wraps, its later rows start after the `✗ ` mark.
  - User cancel: `✗ Cancelled` in `warning`.
  - Aborted run: `✗ Stopped, the run was aborted` in `warning`.
  - No interactive UI: `✗ Not asked, pi was not in interactive mode` in `warning`.
- **Invalid payload** (`toolErrorBg`): `✗ Invalid ask` in `error`, then one row per issue: the path in `muted`, then the message in `text`, in the same columns as the answer rows.
- **Elaborate**: `More detail requested` in bold `accent`, then one row per item: `?` in `accent`, the question label in `muted` in the label column, then the option label (when the item names one) in `text` and ` · ` in `dim`, then the note in `text`. With no items, the rows show the questions that have answers, as `after <answer>`. With nothing at all, the status row stands alone.
- **No details**: when the result has no ask details (pi's schema check failed), the first text content shows in `muted`, as today.
- **Collapsed and expanded** (Ctrl+O) look the same, because nothing is ever collapsed.
- **`ask saved` marker** (round 1, Hide it): the `ask:payload` entry's renderer returns nothing, so pi shows no row and no blank row (pi 0.99 and 1.10 behave the same). The entry, its `/tree` label, `/ask:replay` and restart recovery are unchanged.
- **`pending ask dismissed` marker** (build review, 2026-12-18): pi-ask writes this entry after a recovered ask is dismissed and also after it is answered, and the entry does not record which. So it reads the neutral `Closed` in `muted`, indented 1 cell like a tool row's padding. Ended rows and this marker carry no `/ask:replay` hint (owner, after review, 2026-12-18).
- **Model-facing text**: the summary text, stored entries, `/tree` labels and remote events do not change. Only the transcript rendering changes.

## Do's and Don'ts

- Do keep every line of the ask reachable by scrolling at every size; never truncate, clip, collapse or drop a prompt, label, description, preview, answer, key hint or settings description.
- Do give every mouse action a key path: regular mode has no mouse.
- Don't let the form take more than its height budget, so the chat stays readable.
- Don't add colours or glyph sets beyond pi's theme roles and its scrollbar glyphs. The transcript rows use the form's `●` `○` marks, pi-subagents' `▸`, and `✗` and `?`, the same as other pi tool rows.
- Do give every state in the transcript rows a mark or a word, so no state depends on colour alone. A live ask shows without colour this way: before its form opens (arguments streaming, or the call waiting behind another tool), its row is the header alone, with no answer or status rows, and pi shows its working indicator; once the form opens, the form or its minimized bar below the transcript is the cue. The pending tint is secondary (owner, after review, 2026-12-18).

## Build decisions

### Tree
- component group / height budget -> B: form at most 50% of available rows, floor 10 rows (round 1, 2026-12-15)
- component group / pinned parts -> C: title and tab rows and key-hint row pinned, prompt pinned while it fits one third of the form (round 1, 2026-12-15); bounded by the pinned-rows limit (review, 2026-12-16)
- component group / scroll cue -> iii: scrollbar column plus ↓ N in the key-hint row (round 1, 2026-12-15)
- component / long typed answer -> A: inline, full height, label sticks, view follows cursor (round 1, 2026-12-15)
- component / minimize button -> A: [ – ] at every width (round 2, 2026-12-15)
- component / minimized bar -> B: one highlighted row, no rules (round 2, 2026-12-15)
- component / restore triggers -> click on the bar, Enter, or the key; Esc does nothing while minimized (round 2, 2026-12-15)
- component / minimize key -> alt+? (owner's own pick, confirmed, round 2, 2026-12-15); alt+/ added as a second default because the herdr app sends Alt+? as Alt+/ (owner, 2026-12-16)
- component / new ask while minimized before -> opens expanded (round 2, 2026-12-15)
- component group / forms under 10 rows -> A: drop top and bottom rules (round 3, 2026-12-15)
- component / arrow keys at edges -> A: arrows scroll at the edges and through tall blocks (round 3, 2026-12-15)
- product rule / everything shown in full, never collapsed or truncated (owner, 2026-12-15); extended to pi-ask's own chat lines (ask_user call header, transcript entry labels) (owner, final review, 2026-12-15)
- approval / final build accepted by the owner; commit on the designer branch approved (2026-12-15)
- component group / tabs that do not fit -> B: keep the sliding window, labels never cut (round 4, 2026-12-15)
- component group / key hints that do not fit -> A: wrap, all visible; unpinned to the end of the scroll region past the pinned-rows limit (round 4, 2026-12-15)
- component / previews -> A: full height in the scroll region, never cut; stacked, then wrapped with ↪ (round 4, 2026-12-15)
- component / option list while a side-by-side preview scrolls -> B: the option column stays in view, only the preview scrolls; one scrollbar; the next option's preview starts at its top line (preview scroll round 1, 2026-12-18)
- component / orientation while a stacked preview scrolls -> B: the focused option's label sticks on the top row of the region, like the typed-answer label (preview scroll round 1, 2026-12-18)
- component / wrapped sticky label -> every label row sticks while they take at most a third of the region, otherwise nothing sticks; never cut (preview scroll round 2, after the phone check, 2026-12-18)
- component / footer status `question N of M` -> dropped: it took a footer row of its own on the phone and repeats the tab row and the minimized bar (preview scroll round 2, 2026-12-18)
- component / touch -> tap focuses: a tap on an option focuses it, a tap on a tab opens it; choosing stays on Enter/Space (preview scroll round 2, 2026-12-18)
- component / tap while an option editor is open -> leaves the editor and focuses the tapped option, like ↑/↓; typed text kept (owner, phone recheck, 2026-12-18); a tab tap saves the draft and opens the tab (owner, 2026-12-18)
- component / editor open beside a preview -> the list scrolls with the region and the editor keeps its own sticky label (builder's call, accepted by the owner, preview scroll round 2, 2026-12-18)
- facts / phone terminal at the owner's current Herdr font -> 39x30 portrait, 39x15 keyboard open, 85x9 landscape (60x9 with the sidebar); Herdr's bar has esc, ctrl, alt, tab, an arrows popup and Enter, no Shift; taps on `[-]`, `[^]` and the bar arrive as clicks, vertical swipes as wheel events (phone check, 2026-12-18)
- component / minimized bar shortening -> keep (round 4, 2026-12-15)
- component / minimize and restore buttons -> `[-]` and `[+]` like pi-subagents' panels; the bar drops `[ Show · <key> ]` (owner, 2026-12-16)
- component / blank rows under the minimized bar -> removed (owner, 2026-12-16)
- component / full-height mode -> form grows to every row above pi's footer, not a whole-terminal overlay; `[^]`/`[v]` left of `[-]`; key Alt+M (owner, 2026-12-16)
- component / header buttons -> `[-]`/`[+]` first in the header row in place of the leading icon (the bar's `●` is removed); `[^]`/`[v]` alone at the right end; the header title is cut from the end so both stay whole (owner, 2026-12-18)
- component / preview lines wider than the screen -> C: drawings pan sideways with < >, prose wraps; stacked previews lose their border (round 5, 2026-12-15)
- component / opening position -> top of the scroll region (round 4, 2026-12-15)
- component group / transcript rows -> Columns: answers in one shared column, stacked when labels are too wide; header `▸ Ask <title> · N questions`; tinted box in every state like other tool rows; `waiting` while the form is open (round 1, 2026-12-18)
- component / `ask saved` marker -> Hide it: no visible row, the entry stays (round 1, 2026-12-18)
- component / `pending ask dismissed` marker -> neutral `Closed · /ask:replay reopens it`, because the entry is also written after an answered recovered ask (build review, 2026-12-18)
- component / replay hint -> dropped from the `Cancelled` and `Stopped` rows and the `Closed` marker: `/ask:replay` reopens the newest saved ask on the branch, so the hint pointed older rows at the wrong ask (owner, after review, 2026-12-18)
- component / live versus finished row -> no visual change: before the form opens, the bare header and pi's working indicator show that the ask is live; after it opens, the form or its minimized bar does; the pending tint is secondary (owner, after review, 2026-12-18)
- component / reopened ask row -> header only while its form is open, because its answers return as a user message (owner, after review, 2026-12-18)
- product rule / everything in full, transcript rows -> a 2-cell character (CJK, emoji) in a box 1 cell wide makes its row 1 cell too wide, pi-tui's own limit, accepted (owner, after review, 2026-12-18)
- component / export of a live call -> an export taken while a call still streams or waits behind another tool shows it as pending; a finished call never does (after review, 2026-12-18)
- approval / transcript rows build accepted by the owner (build review, 2026-12-18)
- facts / phone sizes -> measured 46x33, 46x18, 98x10, 69x10 replace the guesses; desktop 109x28 (round 3, 2026-12-15)

### Layout
See Layout above; this document is the reference. The frames sketched in the design rounds are not kept in the repository, and where they differ this document wins: round 1 drew a 60% height budget (approved: 50%), and round 2 drew bar B with the key label Alt+M (approved key: Alt+?).

### States
- **expanded** (default): the form as in Layout. Every new ask opens expanded, also when the previous ask was minimized.
- **minimized**: the one-row bar, with no blank rows under it (pi's fullscreen dock gives the editor slot a minimum of 3 rows, chat-viewport.js `minSize: 3`; pi-ask lowers it while minimized and puts it back on restore and when the ask ends); pi's editor stays hidden and pi keeps reporting `blocked` on the question. The transcript gets every other row.
  - Restore: a left click anywhere on the bar, Enter, or the minimize key. Restoring returns to the same tab, focus, scroll position, open editor and typed text.
  - Esc does nothing while minimized, and Enter always restores, also when a keymap binds Enter or Esc to another action (dismiss included). The global dismiss key (Ctrl+C) keeps its behaviour, with its dirty-ask confirmation, which restores the form to show the confirmation.
  - Every other key is ignored by the bar. Fullscreen transcript keys (PageUp/PageDown etc.) and the wheel outside the form keep scrolling the transcript; a wheel over the bar is not handled, so pi scrolls the transcript.
  - Regular TUI mode: same bar; Enter and the key restore (no mouse).
- Remote answers, abort and cancellation work in both states as today.

### Copy
- Bar: `[+] 6 questions waiting`, `[+] 1 question waiting`, extended form `[+] <title> · 6 questions waiting · 2 answered`.
- Minimize button: `[-]` (ASCII hyphen), like pi-subagents' panel marks.
- Full-height toggle: `[^]` at half height, `[v]` at full height.

### References
The rules above are checked by the test suite (`tests/full-view.test.ts`, `tests/form-layout.test.ts`, `tests/arrow-reach.test.ts`, `tests/paging.test.ts`, `tests/preview-pan.test.ts`, `tests/minimize.test.ts`, `tests/settings-list.test.ts`, `tests/preview-scroll.test.ts`, `tests/tap-focus.test.ts`, `tests/footer-status.test.ts`) and by live runs with `pi -e ./src/index.ts` at the sizes in the Layout table. Screen captures of those runs are not committed.

### Builder deviations accepted (2026-12-15)
- The dirty-dismiss notice stays pinned above the key-hint row while all pinned rows fit in half of the form; past the pinned-rows limit it moves to the end of the scroll region, before the hints. When a notice that asks for a second key press (the dirty-dismiss warning, the review double-press prompt, the question-type change notice) appears in the scroll region, the view scrolls to show the whole notice (its first lines when it is taller than the region) and stays there until the next key, so a second press never acts on a notice that was not on screen.
- "N questions waiting" counts all questions of the ask.
- "· M answered" appears only when M > 0.
- Scrollbar thumb uses theme `border`, track `dim`.
- Page keys do nothing when the content does not overflow.

### Builder deviations accepted, build 2 (2026-12-15)
- ↓ on the last item also scrolls while lines below it are hidden (mirror of the ↑ rule).
- The settings view has no fixed height; it scrolls.
- With unpinned hints, the `↓ N` / `↑ N` count travels with them; the scrollbar is the cue in view.
- The count takes its own row when the last hint row has no room for it.
- Side-by-side previews keep their border (stacked ones lose it, round 5).
- Build 4: a preview, stacked or side by side, is part of its option's block for the arrow edge rule. (Side by side, the block now starts at the preview box's top row: preview scroll round 1, 2026-12-18.) The `?` settings view shows a read-only row "Minimize / restore: <key>" below the settings list.

### Builder deviations, preview scroll build 2 (2026-12-18)
- The third rule rounds down, so a region of fewer than 3 rows shows no sticky label.
- A tap on the option that already has focus, or on the open tab, does nothing and keeps the view.
- Taps stay off while the dirty-dismiss warning shows (a confirmation notice); keys still work.

### Open for the build
- Touch (phone check over ADB, 2026-12-18, pi in fullscreen mode): taps reach pi as mouse clicks (`[-]`, `[^]`, the minimized bar work) and a vertical swipe over the form arrives as wheel events and scrolls it; one downward swipe inside the form did nothing, so swipe reliability is not settled; horizontal swipes and long-presses do nothing. Phone recheck (2026-12-18): `[` `]` `<` `>` from the Samsung keyboard work; taps focus options and tabs; 6 of 6 vertical swipes scrolled the form. Herdr's `alt` then `?` opened settings (the Alt was lost) and `alt` then `/` did nothing, while `alt` then `m` and `hc keys alt+/` work. Byte log (2026-12-18): with the bar's `alt` armed, the herdr app sends every symbol key (and drops Shift too) as the bare character, while letters, digits, Enter and Backspace keep the Alt; pi-ask already accepts Alt+?, Alt+/ and Shift+Alt+? whenever the Alt arrives. Owner: keep the minimize keys as they are (Shift+Alt+?); on the phone `[-]` minimizes until the herdr app keeps Alt on symbol keys. Every touch path has a key path: Alt (sticky on the app's key bar) then ?, arrows, Enter.
