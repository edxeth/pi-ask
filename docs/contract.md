# Ask tool contract

`ask_user` collects user decisions, missing requirements and approvals. The first guideline directs the agent to ask about scope, behavior and design preferences, and to honor requested questions and workflow checkpoints. Several valid implementations alone do not warrant a question. The agent chooses internal names, architecture and implementation unless the user reserves those decisions.

This document defines the stable external behavior. It does not explain internal helper-by-helper implementation.

## Model-facing tool text

The extension uses one concise tool description and three guidelines. The schema requires a `context` string, which comes first; it has no question limit and omits option `value`. It derives unique machine values from labels while accepting valid explicit values from older calls. The description limits asks to decisions needed now. For a specific requested decision, ask that question only, without other requirements or confirmation questions. This does not limit explicitly requested multi-question rounds. The description also states what the user sees: `context` in the chat, then the form, which shows only prompts, option labels and descriptions and disappears after Submit. The `context` description lists what explains a decision: findings, why each decision matters, why an option is recommended, hints, and answers to the user's questions. Guideline 2 splits every ask: each question and its options go only in the form, with the recommended option marked, and everything that explains goes only in `context`, not in message text. Neither `context` nor message text restates a question or lists its options, even when a skill or prompt gives a text format for questions, and the guideline states that the user does not see thinking, tool output, or files. The `recommended` field asks for the reason in `context`, and an option `description` says what the option means. General follow-up rules live in guideline 3. Elaborate results add an answer-first instruction to model-facing content without changing transcript rendering. Configuration guidance is conditional; the system prompt is never replaced.

## Input

```ts
{
  context: string;
  title?: string;
  questions: Array<{
    id: string;
    label?: string;
    prompt: string;
    type?: "single" | "multi" | "preview";
    required?: boolean;
    options: Array<{
      label: string;
      description?: string;
      preview?: string;
      recommended?: boolean;
    }>;
  }>;
}
```

The public tool schema has no option `value` property. Supply a label; the tool derives a unique machine value before execution. Valid explicit values from older calls remain accepted.

## Input rules

- `context` is required in the public schema and must be non-blank after trimming; a missing or blank `context` that reaches tool execution returns an `invalid_input` issue at path `context` together with any question issues, and no form opens
- at least one question is required
- every question must have non-empty trimmed `id` and `prompt`
- every question must have at least one option
- question ids must be unique within one tool call
- option `value`s must be unique within a question; missing values derive from label slugs and avoid collisions with valid explicit and derived values in that question
- blank optional `title`, question `label`, option `description`, and option `preview` fields are treated as omitted
- question `label` falls back to `Q1`, `Q2`, ...
- option `label` is required in the public schema; before schema validation, a missing or blank string label is derived from a non-empty `value` by replacing hyphens and underscores with spaces and capitalizing the first character
- `recommended` is optional presentation metadata; zero, one, or multiple options may set it to `true`
- recommended options render warning-colored `(recommended)` followed by muted ` | <description>` on the row under the label, or only `(recommended)` when no description exists; recommendations never preselect an answer
- `type` defaults to `single`; before schema validation, a tool-call question that omits `type` and gives every option non-blank preview text becomes `preview`, because only preview questions show option previews
- `required` defaults to `false`
- `required` is metadata only; it never blocks submission
- preview questions require preview text for every declared option; option descriptions do not satisfy this requirement, and invalid preview payloads report a fix hint to add preview text or switch to `type: "single"`
- all questions get an internal `Type your own` option

## Output

```ts
{
  content: [{ type: "text"; text: string }];
  details: {
    title?: string;
    cancelled: boolean;
    cancelReason?: "user" | "aborted" | "ui_unavailable" | "invalid_input";
    error?: {
      kind: "invalid_input";
      issues: Array<{
        path: string;
        message: string;
      }>;
    };
    mode: "submit" | "elaborate";
    questions: Array<{
      id: string;
      label: string;
      prompt: string;
      type: "single" | "multi" | "preview";
      presentedType?: "single" | "multi" | "preview";
    }>;
    answers: Record<
      string,
      {
        values: string[];
        labels: string[];
        indices: number[];
        customText?: string;
        note?: string;
        optionNotes?: Record<string, string>;
      }
    >;
    continuation?: {
      strategy: "refine_only" | "resume";
      affectedQuestionIds: string[];
      preservedAnswers: Record<string, {
        values: string[];
        labels: string[];
        indices: number[];
        customText?: string;
        note?: string;
        optionNotes?: Record<string, string>;
      }>;
      questionStates: Record<string, {
        status: "answered" | "needs_clarification" | "unanswered";
      }>;
    };
    elaboration?: {
      instruction: string;
      nextAction: "clarify" | "clarify_then_reask";
      items: Array<
        | {
            target: { kind: "question" };
            question: {
              id: string;
              label: string;
              prompt: string;
              type: "single" | "multi" | "preview";
              presentedType?: "single" | "multi" | "preview";
              options: Array<{
                value: string;
                label: string;
                description?: string;
                preview?: string;
                recommended?: boolean;
              }>;
            };
            answered: boolean;
            answer?: {
              values: string[];
              labels: string[];
              indices: number[];
              customText?: string;
              note?: string;
              optionNotes?: Record<string, string>;
            };
            note: string;
          }
        | {
            target: { kind: "option"; optionValue: string };
            question: {
              id: string;
              label: string;
              prompt: string;
              type: "single" | "multi" | "preview";
              presentedType?: "single" | "multi" | "preview";
              options: Array<{
                value: string;
                label: string;
                description?: string;
                preview?: string;
                recommended?: boolean;
              }>;
            };
            option: {
              value: string;
              label: string;
              description?: string;
              preview?: string;
              recommended?: boolean;
            };
            selected: boolean;
            answered: boolean;
            answer?: {
              values: string[];
              labels: string[];
              indices: number[];
              customText?: string;
              note?: string;
              optionNotes?: Record<string, string>;
            };
            note: string;
          }
      >;
    };
  };
}
```

## Live progress

While the TUI or RPC ask flow is open, `ask_user` sends a tool update after each committed answer change. Each update carries the answers so far in `details` and the same summary text shape as a submitted result in `content`. Navigation and review do not send updates. Updates stop when the flow ends, are not stored in the session, and are not sent to the model. The final result text is unchanged.

## Output rules

- `cancelled: true` means the user dismissed the flow, the run was aborted, UI was unavailable, or the payload was invalid before UI opened; every cancelled result includes `cancelReason`: `user` for cancel or dismiss (including command flows), `aborted` for a tool run interrupted by its abort signal, `ui_unavailable` for non-interactive modes, or `invalid_input` for payload validation failures. An aborted tool result says exactly: `The ask_user form was closed because the run was aborted. No answers were collected.` It contains no answers.
- semantically invalid payloads that reach tool execution return `error.kind === "invalid_input"` with structured `issues` and a transcript-friendly `Invalid ask_user payload:` message; the result is marked `isError: true`, so the model sees a failed tool call, and its rendered status is `Invalid tool payload`
- payloads missing schema-required fields fail Pi's schema validation before tool execution and use Pi's standard tool-error result without structured `details`
- `mode: "submit"` is normal completion; `mode: "elaborate"` means the user asked the agent to continue with follow-up clarification based on notes
- unanswered questions without notes are omitted from `answers`; note-only entries remain in `answers` to carry their notes, but all non-cancelled submitted result text includes `<label>: (no answer)` in summary mode and `? <label>: (no answer)` in transcript rendering
- in `mode: "elaborate"`, `answers` contains only committed answers; note-only entries move to `elaboration.items`
- `continuation.strategy === "refine_only"` means the next ask should refine the current flow rather than restart it
- `continuation.preservedAnswers` contains previously committed answers that should be kept as context and not re-asked
- `continuation.affectedQuestionIds` lists the only questions that should be revisited
- `continuation.questionStates` marks each question as `answered`, `needs_clarification`, or `unanswered`
- single-select answers still use arrays
- recommendation markers never change canonical submitted labels or values
- when `behaviour.presentSingleAsMulti` is enabled, requested single-select questions are presented and handled as multi-select in future/replayed ask flows; result question metadata keeps the requested `type`, adds `presentedType` when final presentation differs, and result text uses one compact note when any answered questions were presented differently
- `indices` are 1-based rendered option positions
- `customText` stores the free-form answer
- on single-select questions, saving free-form text clears selected options for that question
- on multi-select questions, `values` and `labels` include both selected options and `customText` when both are present
- on multi-select questions, selected options keep their original order and `customText` is appended last
- submitting free-form text on a multi-select question stays on the same question tab and marks the custom row selected
- on multi-select questions, toggling an empty custom row opens the free-form editor, while toggling a custom row with saved free-form text selects or deselects it without opening the editor or clearing the text
- saving or clearing free-form text on a multi-select question does not clear other selected options
- `note` stores a question-level note
- `optionNotes` includes only notes for selected options
- question notes may exist without a selected answer
- `elaboration.items` includes all question notes and all option notes, even for unselected options
- every elaboration item includes the full normalized question and option list for that question so referential notes like `above` remain understandable to the agent
- option-targeted elaboration items include the specific noted option plus whether it is currently selected
- question-targeted elaboration items include whether the question already has a committed answer
- `elaboration.instruction` tells the agent to answer the clarification directly first, then re-ask only the affected questions if a choice is still needed; elaborate result `content` also carries the short answer-first instruction so the model receives it
- when a submitted answer or note asks a question or asks for an explanation, agents answer it in `context` when they ask again, or in message text when they do not; when the user asks only for an explanation or asks for no form, agents do not call `ask_user`
- when a choice is still needed after that, agents should use another structured `ask_user` call, not plain-text choices
- when prior answers narrow the branch, agents should bundle the next 2-3 related unresolved decisions into one follow-up when possible; ask one at a time only when the next question materially depends on the previous answer
- `elaboration` is only present when `mode === "elaborate"`
- elaborate `content` text and transcript rendering describe each note directly using the full question prompt and option label, and include the current committed answer text when available, instead of a generic elaboration banner
- when the user selects `Elaborate` without adding notes, elaborate `content` text and transcript rendering still include the committed answer text so the agent can elaborate on that answer directly

## Supported UX

- the interactive form shows its title on one header row, after `[-]` and before the full-height toggle, cut from the end with `…` when it does not fit, so both buttons stay whole; the static, non-interactive render wraps a long title over as many lines as it needs
- tabbed multi-question flow; the tab bar shows `○`/`●` unanswered/answered markers and a `☰ Review` tab between `←` and `→` arrows, highlights the active tab, and keeps it visible on narrow terminals
- rules, preview frames, and the settings overlay frame use pi border colors and square corners; the custom-answer and note editor uses pi editor colors and completion-list styling
- custom-answer and note editors wrap long text at word boundaries inside their background bar; editor bars and the side-by-side preview box end one column before the right edge, and box text has one space of padding on each side; a stacked preview has no border and starts in column 1
- single-select, multi-select, and preview questions
- the preview box shows the focused option's label, its full description and every preview line at full height, with no scroll of its own: the form's scroll region scrolls it (see Height, scrolling and minimize). It sits beside the options when the terminal is wide and its widest line fits the right column; otherwise it is stacked under the options at full width. A prose line still wider than the space wraps, after the last space that fits or inside a longer word, and each continuation row starts with `↪`; nothing is cut, and plain-text spacing is kept without Markdown. Terminal escape sequences in preview text take no width and are never split; a colour or style that is active at a wrap carries onto the continuation row and is reset at each row end. A drawing line (one that contains a box-drawing, block or arrow character: U+2190–U+21FF, U+2500–U+259F, U+25B2–U+25C0) never wraps: when any drawing line of the focused preview is wider than the space, all its drawing lines pan sideways together with one shared offset (see Preview panning), while its prose lines keep wrapping. The widest line, drawing or prose, still decides between side by side and stacked. Beside the options, the list shows labels and the `(recommended)` marker only; the box heading shows the focused option's description. While the region scrolls, the option list stays beside the preview and only the preview moves (see Height, scrolling and minimize); under a stacked preview the focused option's label sticks on the region's top row. No rendered line is ever wider than the terminal.
- recommended options show the warning-colored `(recommended)` subtitle in standard and preview lists, without automatic selection
- active question type changes via configurable `main.changeQuestionType` hotkey, default `t`; non-preview questions toggle `single <-> multi`; preview questions toggle `preview <-> multi`
- inline free-form answers for all question types
- native pi-style `@` file path autocomplete inside free-form answer and note editors
- pi's `app.clipboard.pasteImage` key (default `Ctrl+V`, `Alt+V` on Windows; user remaps apply) in custom-answer and note editors works as in pi's main editor: a PNG, JPEG, GIF, or WebP clipboard image is saved to `<os tmpdir>/pi-clipboard-<uuid>.<ext>` and that path is inserted at the cursor; otherwise clipboard text is inserted. Clipboard errors are ignored. Results carry only the path text. Terminal (bracketed) paste is unchanged
- typing `/` at the start of text or after whitespace in custom-answer and note editors (including notes used for Elaborate) lists skills loaded by pi, including skills provided by other extensions; it works after prose and on later lines, but not inside a word. Arrow keys move the highlighted skill; Tab selects it and inserts `/skill:<name> `. Enter submits or saves literal text without selecting an automatically opened skill list, including a typed `/skill:` token. Enter retains pi's file-selection behavior for lists opened explicitly with Tab and for `@` mentions. If no skill matches a bare slash token, Tab falls back to pi's file path completion. When pi-better-skills provides shared autocomplete, its skill ranking is used; otherwise pi's registered skill command ranking applies. Other slash commands are not listed.
- submitted and elaborated results retain typed `/skill:name` tokens in the recorded answer or note; each distinct known skill is recorded in `details.resolvedSkills` and loaded after the ask result. For tool results, or idle command/recovery answers, pi-better-skills queues known, non-resident skills when present. An unknown or missing delivery outcome uses pi-ask’s block instead. While a command/recovery answer waits as a follow-up during streaming, pi-ask puts the block in that answer message rather than steering it into the current turn. Without pi-better-skills, pi-ask also appends pi’s block to the model-facing result. If a skill file cannot be read, the answer still arrives without that block. Unknown tokens are ignored; results without known tokens do not change
- question notes via `Shift+N`
- option notes via `n`
- number-key quick selection
- review tab shows a one-row action bar (`1 Submit │ 2 Elaborate │ 3 Cancel`, the focused action highlighted) above numbered question blocks; up/down move between actions, and the footer shows `↑↓ action`; each block shows its question label, question note, `→ answer` lines in the success color with option notes under their answers, or `unanswered` in the warning color; terminals too narrow for the bar show one action per row; on short terminals the action bar and the answers scroll together as one column, and a pending double-press prompt (`Press 2 again to …`) stays pinned above the key-hint row while the pinned rows fit in half the form, otherwise it moves to the end of the scroll region with the other notices; When a notice that asks for a second key press (the dirty-dismiss warning, the review double-press prompt, the question-type change notice) appears in the scroll region, the view scrolls to show the whole notice (its first lines when it is taller than the region) and stays there until the next key, so a second press never acts on a notice that was not on screen; this prompt and the dirty-dismiss notice keep the form's 1-space left margin on every wrapped line
- on the review tab, `Submit` and `Cancel` preview notes only for answered questions
- on the review tab, `Elaborate` preview expands to all question notes and all option notes, including notes on unselected options
- transcript-friendly call and result rendering; the call's `context` appears in the chat as a message above the `ask_user` row (see Execution and lifecycle); the row is a header `▸ Ask <title> · N questions` (`▸ Ask N questions` without a title, `▸ Ask` alone before a question has streamed) and one answer row per question: `●` answered or `○` unanswered, the label, then the answer in one shared column (`(typed)` before a typed-only answer, multi-select answers joined with `, `, question and option notes on their own rows); unanswered questions read `waiting` while the form is open and `no answer` after it closes; when the widest label plus 4 cells is more than 40% of the row width, each question takes two rows, the label and then the answer indented 2 cells; a cancelled, aborted or non-interactive ask shows one status row (`✗ Cancelled`, `✗ Stopped, the run was aborted`, or `✗ Not asked, pi was not in interactive mode`; a wrapped status row continues after the `✗ ` mark), an invalid payload shows `✗ Invalid ask` and one row per issue, and an elaborate result shows `More detail requested` with one `?` row per item; a last row `Some questions were shown as multi-select by your setting.` shows when any question, answered or not, was presented as multi-select; a label or issue path shows every whitespace run as one space, so no row holds a line break; the row and the `pending ask dismissed` marker show every title, label and answer in full and wrap at the terminal width, never cut (a 2-cell character in a box 1 cell wide makes its row 1 cell too wide, pi-tui's own limit); collapsed and expanded views are the same
- `/answer` command to convert the latest completed assistant message into an `AskParams` form through a synthetic `ask_user` tool call and open the ask UI
- `/answer` extraction may use an internal `freeform: true` option for open-ended questions with no explicit choices; these render as user-input-only questions with the label `Type your answer:`, no numbered option row, and no selection caret; this marker is not part of the public `ask_user` tool contract
- `/answer:again` command to replay the latest `/answer`-extracted form on the current branch
- `/ask:replay` command and configurable main-editor shortcut to replay the latest real `ask_user` form on the current branch; the shortcut uses the same missing-form notice, defaults to `ctrl+shift+r`, and can be disabled with `shortcuts.replay: null`; key changes require `/reload`
- automatic recovery of the newest unresolved `ask_user` form on startup, resume, fork, or in-session `/tree` navigation
- ask settings list with binary behaviour/notification toggles and a guarded reset-to-defaults action
- `?` in the ask flow and `/ask-settings` in pi open the same lightweight ask settings overlay
- settings attempt to persist immediately when changed: `Auto-submit when answered without notes`, `Confirm dismiss when dirty`, `Double-press review shortcuts`, `Notifications`, and `Show footer hints`; `Present single-select as multi-select` persists immediately when saving succeeds but applies only to new/replayed ask flows; save failures revert the setting and show a manual-edit message; resetting config to defaults requires pressing the reset action twice within a short confirmation window
- `Keymaps` is a persisted, context-aware config section for global, main-flow, editor, note-editor, and settings-modal actions
- the settings overlay scales to the terminal width and scrolls like the form within its height: the title row stays pinned; the wrapped key-hint rows (all hints shown, with the `↓ N` / `↑ N` count right-aligned on the last) stay pinned while the overlay's pinned rows fit in half of its height, and otherwise become the last lines of the scroll region, the count still on their last row; load warnings and save errors sit above the hints and count toward the overlay's height budget with the title and hints: pinned rows take at most half of it, past that the hints move to the end of the scroll region, then the warnings, and when no region row is left the title scrolls too; a section heading scrolls into view with its section's first setting; everything else scrolls in one region with the one-column `┃`/`│` scrollbar: the absolute config file path for customizing keymaps, notifications, and extraction settings, every setting (label and value) with its full description below it (no line cap, no `…`), and a read-only `Minimize / restore: <key>` row with the configured `global.minimize` key labels; the focused setting's block stays in view, ↓ on the last setting and ↑ on the first scroll through the lines beyond them before focus wraps, ↑/↓ scroll through a block taller than the view before moving, and the wheel scrolls the region; below 10 rows the top and bottom rules are dropped; scroll-region text keeps one blank column before the scrollbar column, in the settings view and the form alike
- if the flow is already on the review tab, all questions are answered, and no notes exist, enabling auto-submit can complete the current ask flow immediately
- elaborate results are phrased as direct follow-up instructions, for example: `User asked to elaborate on question "Which option would you like to select?" option "Option A" with note "why this one?"`

## Height, scrolling and minimize

- Everything is shown in full: every question, prompt, option label, description, preview, note, typed answer, review answer, key hint and settings description is rendered completely at every size, never collapsed, shortened, clipped or truncated; what does not fit scrolls. The two exceptions: the tab bar's sliding window (every tab stays reachable with Tab/←→, and a label wider than the row wraps instead of being cut) and the minimized bar, which shortens itself by width.
- The interactive form uses only the rows its content needs. Available rows exclude pi's other dock rows, such as status, widgets, and the footer. Full height, the default, leaves one available row for chat. Half height limits the form to half the available rows, rounded down, with a minimum budget of 10 rows. Both modes can use all available rows when 10 or fewer remain. These limits apply in fullscreen and regular mode.
- Short screens: a form under 10 rows (fewer than 10 rows available) drops its top and bottom rules, so the scroll region gets those rows.
- When the whole form fits, it keeps its blank spacer rows. Otherwise the top rule, the title row (`[-]` first, the full-height toggle `[^]` at its right end) and the first tab row (with `n/N` right-aligned when not every tab fits; the buttons move here when the ask has no title, `[-]` before the tabs and `[^]` after them) stay pinned at the top, and the bottom rule at the bottom. The other tab rows, the prompt, notices and the key-hint rows stay pinned only while all pinned rows fit in half of the form (the pinned-rows limit); otherwise they move into the scroll region in the order below.
- Key hints: every hint is shown; hints wrap hint by hint to as many rows as they need, and the scroll count sits right-aligned on the last row. No hint is dropped.
- Pinned-rows limit: the pinned rows (title row, tab rows, pinned prompt, notices, key-hint rows) never take more than half of the form's rows, rounded down. Above that, they move into the scroll region in this order until the limit holds: (1) the key-hint rows, to the end of the region, with the scroll count on their last row; (2) the prompt, to the start of the region; (3) the notices, to the end of the region, before the hints; (4) the tab-bar rows after the first, to the start of the region. The title row with `[-]` (or, with no title, the row that carries it) and the first tab row always stay pinned. The form never exceeds its height budget, and nothing but the header title is cut.
- Narrow widths: at every width of 2 columns or more, nothing but the header title and the minimized bar's text is truncated, and no line is wider than the terminal; a word that does not fit its row is hard-broken across rows. The title row drops the full-height toggle under 9 columns, its title under 5, and shows `-` for `[-]` under 3. Without a title, under 22 columns the header buttons get their own pinned row, `[-]` at the left and the toggle at the right; the toggle leaves that row under 7 columns. Under 9 columns the tab bar drops its arrows and shows only the active tab, wrapped; the `n/N` position takes its own row when it cannot share the tab row. A `↓ N`/`↑ N` count wider than its row is left out, and the scrollbar still shows the position. Under 8 columns the settings overlay has no borders or rules, and a setting whose label and value do not fit side by side shows the value on the next row. At widths 2 to 4, margins and indents drop so text keeps at least 2 cells (a two-cell character such as `漢` always fits), and at width 2 a full row gives up its scrollbar cell. Forms of 1 or 2 rows lay their header out to the region width, so `[-]` sits beside the scrollbar there and keeps its click target while it shows. An editor is never drawn narrower than 3 cells; on a narrower row a line that ends in the cursor cell loses that cell, never its text.
- The prompt with its selection count stays pinned under the tab row while its wrapped rows are at most one third of the form's rows and all pinned rows fit in half of the form (the pinned-rows limit); otherwise it scrolls as the first part of the scroll region.
- Everything else of the tab (options, descriptions, previews, notes, editors, review answers and submit actions) scrolls as one column. Nothing the agent sent is truncated or unreachable: every line can be brought on screen by scrolling.
- While content overflows, a one-column scrollbar (`┃` thumb, `│` track) sits at the right edge of the scroll region, and the last key-hint row shows `↓ N` (lines below) or `↑ N` (lines above when none are below) right-aligned, wherever that row is: pinned at the bottom, or at the end of the scroll region past the pinned-rows limit. With footer hints off the count has a row of its own; a count wider than its row is left out (see Narrow widths).
- A new ask and a newly opened tab start at the top of the scroll region, so a prompt too tall to pin is read first. Keys move focus and the view follows the whole focused block, or its first row when the block is taller than the region. The wheel over any row of the form scrolls the region and suspends focus-follow until the next key. `main.pageUp`/`main.pageDown` scroll by a page (`Shift+↑/↓` also in fullscreen, where pi's transcript takes PageUp/PageDown). `main.previewUp`/`main.previewDown` (`[`/`]`) scroll the region by half its height.
- Option column beside a preview: the side-by-side block (the option list and the preview box beside it) scrolls in the one scroll region, but the list is drawn at the top of the block's rows in view, never above the block's first row or below its last, so under ↓, `[`/`]`, the wheel and the page keys only the preview moves. The one scrollbar and the `↓ N`/`↑ N` count track the region. When the whole list does not fit the block's rows in view, it shows a window of the list that starts at an option's first row and holds every row of the focused option's label, from the first option that allows it; when even the focused label does not fit there, the list scrolls with the region. While an answer or note editor is open, the list scrolls with the region.
- Sticky label above a stacked preview: while the focused option's block (its label, the options below it and its stacked preview) fills the scroll region and its label's first row is above the view, every row of the label (a wrapped label included, without its description) sticks at the region's top and the rest scrolls under it. When the label's rows would take more than a third of the region's rows (rounded down), nothing sticks and the block scrolls as plain content, so a sticky label is never cut; a region under 3 rows shows no sticky row. No line is hidden behind the sticky rows: the arrow edge rule, the page keys (a page is the content rows in view) and the wheel reach every line, the region scrolls one line further at its end, and the `↓ N`/`↑ N` count does not count the sticky rows. An open answer or note editor keeps its own sticky label, the label's first row. Non-preview questions are unchanged.
- Preview panning: while the focused preview's drawing lines pan, `main.previewLeft`/`main.previewRight` (`<`/`>`) move their shared offset by 8 columns, clamped at 0 and where the end of the widest drawing line is in view. Drawing lines then show in a view one column narrower on each side; the left reserved column shows `‹` while columns are hidden on the left, the right one `›` while the line goes on past the view, otherwise a space, so a marker never covers a character. The offset resets when focus moves to another option or tab, and panning keeps the vertical scroll position. The key hints add `[ ] scroll` on a preview question while the form overflows and `< > pan` while a preview pans, with the configured key labels.
- Arrow keys at the edges (for terminals without Shift or a wheel): ↓ scrolls down by half the scroll region (at least one line, never past the block's end) while the focused block ends below the view, or while focus is on the last item and lines below it are hidden; otherwise it moves focus. ↑ scrolls up by half the region while the focused block starts above the view, or while focus is on the first item and lines above it are hidden (a scrolling prompt); otherwise it moves focus. A preview belongs to its focused option's block (stacked under the options or beside them), so ↓ scrolls through every preview line before focus moves to the next option. Beside the options the focused block is the whole side-by-side block, from the box's top row to the preview's end, so when focus moves to another option by any key the view shows the new block from its first row, with the new preview's top line. On the review tab the answers sit on one side of the actions: ↓ on the last action scrolls down through answers below them, ↑ on the first action scrolls up through answers above them, and the opposite arrow scrolls back to the actions before it moves focus. Plain ↑, ↓ and Tab therefore reach every line of every tab, with `<`/`>` for the hidden columns of panning drawing lines; no Shift, `[`/`]` or wheel is needed. Inside an editor the arrows move the cursor; when the cursor cannot move further that way (an empty editor, or its first or last row), ↑/↓ apply this edge rule, so content after the last option stays reachable.
- Custom-answer and note editors show every line inline. While an editor has focus and its block is taller than the region, its option label stays as the top row and the view keeps the cursor line visible. When the region has a single row, it shows the cursor line instead of the label. Every row of the editor's completion list stays visible.
- `global.minimize` (default `Alt+?` and `Alt+/`, since the herdr app sends Alt+? as Alt+/) or a left click on `[-]` minimizes the form to one highlighted row in place of the editor: `[+]` first, then `N questions waiting`, extended with the title and `· M answered` when the width allows. Narrow rows drop the title, then the answered count, then cut the text from the end with `…`; the bar stays one row and `[+]` stays whole (a bare `+` under 5 columns). pi's editor stays hidden and pi stays reported as blocked. In pi fullscreen mode the bar's row is the whole editor slot: pi's 3-row slot minimum is lowered while minimized and put back on restore and when the ask ends, so no blank rows stay under the bar.
- `global.maximize` (default `Alt+M`) or a left click on `[^]`, at the right end of the header row, gives the form every available row but one instead of half of them; the button shows `[v]` and the same key or a click on it returns the form to half height. The form is still only as tall as its content, so a short ask does not change. Toggling keeps focus and the same line at the top of the view, also when the pinned rows change or the full-height form fits; the toggle works in the form and its editors, but not in settings. The selected height survives minimize and restore. New asks use the last height you chose until you quit pi. Where the header row has no room for the toggle (see Narrow widths), the key is the only way to toggle full height.
- In the form, its editors, and the minimized bar, pi-ask gives its own bindings priority. On pi 1.4.0 or later, it passes unused Ctrl, Alt, Super, and function key shortcuts to the previous editor's `onExtensionShortcut` handler when available. It does not pass plain text, pastes, or `shortcuts.replay` to that handler. Earlier versions of pi cannot restore the form after another inline dialog closes.
- While minimized: Enter, the minimize key or a left click on the bar restore the same tab, focus, scroll position and editor text; Esc does nothing; `global.dismiss` keeps its behaviour, and its dirty-ask confirmation restores the form. Enter always restores and Esc always does nothing while minimized, also when a configurable binding (`global.dismiss`, `global.minimize` or another) is set to Enter or Esc; every other configured key works as usual; the wheel over the bar and the fullscreen transcript keys scroll the transcript. Every new ask opens expanded. Every mouse action has a key path.

## Keyboard behavior

Main flow:

- `global.minimize` minimizes or restores the form; default: `Alt+?`
- `global.settings` opens ask settings; default: `?`
- `global.dismiss` dismisses the active ask surface; default: `Ctrl+C`
- `main.nextTab` / `main.previousTab` move between tabs; defaults: `Tab`/`Right`, `Shift+Tab`/`Left`
- `main.nextOption` / `main.previousOption` move between options, or between review actions; defaults: `Down`, `Up`
- `main.pageUp` / `main.pageDown` scroll the form by one page of its scroll region (under a sticky label, a page is the content rows in view under all the sticky label rows, so no line is skipped); on a question, focus moves to the first (down) or last (up) option that starts in the new page; on the review tab and beside a side-by-side preview, whose option list stays in view, focus stays; they do nothing when nothing overflows; defaults: `Shift+Up` / `PageUp`, `Shift+Down` / `PageDown`; in pi fullscreen mode, pi's transcript takes `PageUp`, `PageDown` and its top and bottom keys (`Home` / `End` before pi 1.0.3, `Ctrl+Home` / `Ctrl+End` from 1.0.3) before the ask flow, so `Shift+Up` / `Shift+Down` scroll the form
- `main.previewUp` / `main.previewDown` scroll the form's scroll region up or down by half its height, without moving option focus, so a full-height preview is read without the arrows; they do nothing when nothing overflows; defaults: `[` and `]`
- `main.previewLeft` / `main.previewRight` pan the focused preview's drawing lines by 8 columns (see Preview panning); they do nothing while no preview pans and are typed as text inside the answer and note editors; defaults: `<` and `>`
- `main.confirm`, `main.cancel`, and `main.toggle` confirm, cancel, or toggle; defaults: `Enter`, `Esc`, `Space`
- `main.changeQuestionType` changes the active question type (non-preview: `single <-> multi`; preview: `preview <-> multi`); default: `t`; destructive `multi -> single` changes require pressing the type hotkey again, with no timeout, and the pending confirmation clears on other navigation/actions
- `main.optionNote` and `main.questionNote` open option/question notes; defaults: `n`, `Shift+N`
- an open or saved question note sits one blank row below the prompt
- question options and settings rows use the same ` ▶ ` focus pointer; multi-select options use `[ ]` and `[✓]`, and the question shows `Pick any · N of M selected` for predefined options (plus a selected custom answer, if any), followed by one blank line; saved option notes start in the same column as the option description
- question footers show the configured up/down and next-tab navigation, plus fixed `1-9` shortcuts; editor footers do not advertise tab navigation
- footers show every hint: a hint that does not fit the current row starts the next row, and a hint wider than the row wraps; no hint is dropped
- on a short terminal, the form scrolls as described in Height, scrolling and minimize: the prompt and its selection count stay pinned only under the one-third rule and the pinned-rows limit, review actions scroll with the answers as one column, and the scrollbar with the `↓ N` / `↑ N` line count is the only overflow cue; there are no counts of hidden options or questions
- in pi fullscreen mode, the wheel over any row of the form scrolls the form's scroll region, previews included; scrolling does not move selection, and the next key restores list focus-follow; at a scroll boundary, the wheel event passes through to pi. Regular mode leaves mouse input to the terminal.
- in pi fullscreen mode, a tap (a left press and release on the same target, or a click) on any row of an option as drawn (its label, its `(recommended)` marker or its description, in the option column beside a preview wherever the column is drawn, or a sticky label row) focuses that option as the arrows would: the view follows it, the preview changes and its pan offset resets. A tap never selects, toggles or confirms; Enter and Space still do. A tap on the focused option keeps the view. A tap on a tab in the tab row opens it, and a tap on the tab row's `←` or `→` opens the previous or next tab, as Shift+Tab and Tab do. On the review tab a tap on an action focuses it without running it. While a confirmation notice (the dirty-dismiss warning, the review double-press prompt, the question-type change that asks for a second press) or the settings view is open, taps do nothing; an informational notice, such as the one after a question-type change, does not stop them. While the custom-answer editor or a note editor (an option's or the question's) is open, a tap on another option leaves the editor and focuses that option as ↑/↓ in an empty editor do, and a tap on another tab or on the tab row's `←` or `→` leaves the editor and opens that tab as Tab and Shift+Tab in an empty editor do; either way the draft is saved as `esc` saves it and nothing is selected. A tap on the editor's own rows (the focused option's rows, the editor rows) or on the open tab does nothing. The wheel, `[-]`, `[^]` and the minimized bar keep their behaviour.
- pi `tui.select` up/down/confirm bindings also navigate and confirm when they do not conflict with an ask binding; pi select cancel never cancels an ask, and `Ctrl+C` still dismisses
- `1..9` is fixed and selects or toggles the matching option; on the review tab, `1`, `2`, and `3` trigger `Submit`, `Elaborate`, and `Cancel`
- when `Double-press review shortcuts` is enabled, review-tab `1`, `2`, and `3` require the same key twice without a timeout, and the review screen shows an inline hint for the pending action

Editing flow:

- `editor.submit` submits the current custom-answer editor input and closes the editor; default: `Enter`
- `noteEditor.save` saves the current note editor and keeps the ask flow open; default: `Enter`
- `editor.close` / `noteEditor.close` save draft and close the editor; default: `Esc`
- `global.dismiss` dismisses the entire flow immediately without saving the current editor draft when no dirty-dismiss confirmation is pending
- `global.settings` opens ask settings when the editor is empty; otherwise the key is delegated to the editor as text/input
- when editor has text, arrow keys and `Tab` stay in the editor so the cursor can move while typing; in pi fullscreen mode before pi 1.0.3, `Home` and `End` scroll pi's transcript, so `Ctrl+A` / `Ctrl+E` move to the line start or end; from pi 1.0.3, `Home` and `End` move the cursor and `Ctrl+Home` / `Ctrl+End` scroll the transcript
- when editor is empty, editor-context `*WhenEmpty` navigation actions move options or tabs without requiring the editor close binding first
- `@` remains a fixed file-reference affordance in editors; `/` at the start of text or after whitespace opens pi skill completion; Tab selects the highlighted skill, and Enter saves or submits literal text without selecting an automatically opened skill list

Settings modal:

- `settingsModal.close` closes settings; defaults: `Esc`, `Ctrl+C`, `?`
- `settingsModal.nextOption` / `settingsModal.previousOption` move between settings; defaults: `Down`, `Up`
- `settingsModal.toggle` toggles the highlighted setting and attempts to save immediately; if saving fails, the setting reverts and an error is shown; on the reset action, the same binding must be pressed twice within a short confirmation window; defaults: `Enter`, `Space`

Dirty dismiss:

- when `Confirm dismiss when dirty` is enabled, cancelling or dismissing a dirty ask flow requires the same action a second time; another notice on screen, such as the one after a question-type change, does not count as the first one
- the dirty-dismiss warning stays visible until the user changes tabs in the ask flow

## Execution and lifecycle

pi-ask sets no footer status while an ask flow is open: the form's tab row, or its minimized bar, shows which question waits. It does not change the terminal title either, because pi has no API to restore it. This also applies to recovered TUI asks and RPC dialogs.

`ask_user` registers with `exposure: "model-only"`: pi declares it to the model, and codemode scripts and other tools cannot call it through `ctx.executeTool()`. It stays declared when `codemode.mode` is `"only"`.

`ask_user` draws its own transcript rows (`renderShell: "self"`). The call row shows `context` as Markdown with the padding of an assistant message and the OSC 133 markers pi puts around its messages, so pi's fullscreen previous and next message keys stop at its first row; then the header and answer rows in the box of pi's default tool shell: `outputPad` columns on each side and one tinted blank row above the header and one below the last row. The box has the pending background while the call's arguments stream or its tool runs or its form is open in this pi process (a recovered ask's form included; a recovered ask's row shows only its header, because its answers return as a user message, not as a result in that row), the success background once it has a result, and the error background for an error result. In TUI mode the tool reports the empty answers once when the form opens, so the box lists every question as `waiting` from the start; RPC clients get no such update. A call with no result and no open form (an unresolved call after a restart, or pi's HTML export, which renders every call as partial and puts each call inside its own status box) has no box and no background, so an export never shows a finished call as running; an export taken while a call still streams or waits behind another tool shows that call with the pending background. While the call streams, `context` appears as it arrives. In TUI mode the form opens below the transcript after the call ends, so `context` stays visible above it, and the answer returns as the tool result in the same turn. A call without `context` shows only the header row.

`ask_user` requests sequential execution. When one assistant message calls it alongside other tools, pi runs the entire batch one call at a time. A pre-aborted call does not open the UI; aborting an open flow closes it and emits the remote `completed` event. On session shutdown, open flows close. An interrupted recovered ask has no dismissal marker or tool result, so startup can reopen it again.

## Configuration advice

Pi-ask leaves the system prompt unchanged. When the expanded user prompt mentions `/ask-settings`, `pi-ask setting` or `pi-ask settings`, `keymap`, or `keybinding` (case-insensitive), pi-ask sends the configuration-doc sentence as a hidden model-facing message. Mentions of `ask_user`, `/answer`, `pi-ask` alone, or `ask settings` do not trigger it. It sends only one copy while that message remains in the model context, and sends it again after compaction removes it. A typed `/ask-settings` extension command runs before prompt matching and does not trigger this message.

## Non-TUI and non-interactive modes

pi-ask never changes the active tool list. Print and JSON sessions keep `ask_user` active, so a model that needs a user decision gets the `Needs user input` result below and can stop. The configuration-doc trigger also runs in headless sessions when the user's prompt matches.

The rich ask flow uses `ctx.ui.custom()` only in TUI mode. In RPC mode with a UI, pi-ask uses pi dialogs: single and preview options show labels and preview text before selection, multi options use repeated checkbox-prefixed selects with Done, and custom answers use input. The last select offers Submit or Cancel. Dismissing any dialog cancels as `user`; aborting cancels as `aborted`. RPC does not offer notes or Elaborate. Every dialog receives an abort signal. If `ask_user` is called directly without an interactive UI, it keeps the existing `Needs user input: ask_user requires interactive TUI mode.` content and `cancelReason: "ui_unavailable"` details.

The public schema requires question `id` and `prompt` plus option `label`, has no question limit, and has no option `value` property. Before schema validation, the tool derives a missing option value from a slug of its label. Derived values are unique within each question, including against explicit values. For example, `Offline only` becomes `offline-only`; a collision gets a numeric suffix. Older calls with valid explicit values remain accepted; blank explicit values remain invalid. The schema restricts question `type` to `single`, `multi`, or `preview`. The tool validates trimmed text, uniqueness, option counts, and preview requirements during execution and returns structured issues. Non-interactive results show `Label [value]`; submitted answers carry normalized values. Result rendering falls back to Pi's raw tool-error text when schema validation prevents execution.

The ask flow subscribes to runtime settings updates while open. In practice, this means changing `Auto-submit when answered without notes`, `Confirm dismiss when dirty`, `Double-press review shortcuts`, `Notifications`, `Show footer hints`, resetting config to defaults, or reloading config-backed keymaps can affect the in-progress ask flow immediately instead of only future asks when the change is saved or otherwise applied in memory. Load-time migrations and invalid config handling do not rewrite, rename, or back up the config file; invalid files load defaults for the session and show a notice. A config written before a keymap action existed keeps every valid binding: the new action gets each default key that no binding active at the same time already uses, and a notice names each action and default key left out; such an action can stay unbound. A legacy flat keymap file (schema versions 1 to 3) is treated the same way for every action it did not set. Keymaps that bind one key to two actions active at the same time are invalid; the settings overlay counts `global.minimize` as active with its own keys. Equivalent encodings count as one key: a shifted symbol and Shift plus its base key (`alt+?` and `alt+shift+/`), and the keys pi-tui matches for the same terminal bytes (`ctrl+[` and Esc, `ctrl+i` and Tab, `ctrl+m` or `ctrl+j` and Enter, `ctrl+h` and Backspace, `alt+b`/`f`/`n`/`p` and Alt+arrows). `Present single-select as multi-select` is applied when an ask flow is created and does not rewrite question semantics for an already-open flow; use `main.changeQuestionType` for live per-question changes.

## Notifications

When enabled, pi-ask emits one best-effort external notification per ask session after the ask UI opens and waits for input. The default title is `pi ask`; the message is `Question waiting: <label or prompt>`. Channels run in configured order and failures never fail or cancel the ask flow. Command channels run through Pi with shell syntax, a 5-second timeout, and the ask tool abort signal.

## Remote inter-extension events

pi-ask exposes a local `pi.events` contract for trusted Pi extensions. It does not expose a network API and does not automate terminal keystrokes. RPC opens pi dialogs and also emits lifecycle events. A trusted in-process bridge can submit while an RPC dialog is open; its valid submission wins and closes the dialog. Headless integrations cannot open dialogs and need their own user interaction.

Channels:

- `pi-ask:started`
- `pi-ask:completed`
- `pi-ask:submit`
- `pi-ask:submit-result`

Remote submissions must be explicit `{ kind: "answer" }` or `{ kind: "cancel" }` responses. The started event carries the ask's non-blank `context` when it has one, so a remote UI can show the explanation before the questions. Remote answers use question ids and normalized option values from the started event. pi-ask validates ids and values, recomputes labels/indices, and does not infer approval semantics from labels.

See [`remote-events.md`](remote-events.md) for payload shapes, examples, and a local smoke test.

## Slash command replay/extraction

- valid `ask_user` payloads are persisted as branch custom entries before the UI opens, so `/ask:replay` can reopen them after cancel, `/resume`, or `/tree`
- `/answer` scans the current branch for the latest assistant message; if that message did not finish with `stop`, extraction is refused
- `/answer` sends the preceding user message as context with the latest assistant text and asks the extractor for one synthetic `ask_user` tool call
- missing or invalid tool calls and deferred model responses are retried according to `answer.extractionRetries`; deferred content is ignored, and raw or fenced JSON text remains supported as a last-resort fallback
- `{ "questions": [] }` from extraction means no questions were found and is not treated as an invalid ask payload
- command-flow cancellation closes with a notification and does not send a message to the agent
- submitted or elaborated command-flow results are sent back with user-message semantics
- replay commands scan only `ctx.sessionManager.getBranch()`, ignore sibling/future branch payloads, and revalidate stored payloads before opening the UI
- the TUI transcript shows no row for a stored `ask:payload` entry (its renderer returns nothing, so pi draws no blank row either), and `Closed`, indented 1 cell, for each `ask:pending-dismissed` entry (neutral wording, because pi-ask writes that entry after a recovered ask is answered as well as after it is dismissed); both remain custom session entries and are never added to model context
- each new stored `ask:payload` entry receives a `/tree` label: `ask: <title>`, or `ask: <first question label or prompt> (<count> question[s])` without a title; whitespace is collapsed, and the label is capped at 60 characters with an ellipsis when truncated. Labels and label changes do not enter model context

## Interrupted ask resume

- on `session_start` with reason `startup`, `resume`, or `fork`, or after a `session_tree` navigation, pi-ask finds the newest `ask_user` tool call on the active branch that has neither a tool result nor an `ask:pending-dismissed` entry
- recovery does not run for `new`, `reload`, or non-TUI sessions; another event cannot open a second recovered flow while one is open
- the matching valid `ask:payload` supplies the form; if it is missing or invalid, pi-ask validates and uses the original tool call arguments instead
- the recovery flow is detached from the session event, so an open form does not block other lifecycle handlers
- because the interrupted `execute` promise no longer exists, submit sends the result with the same user-message semantics as replay commands
- submit and cancel both append `ask:pending-dismissed`, which prevents another automatic reopen; `/ask:replay` still works
- when a recovered ask has a valid stored payload on the active branch, submit changes its `/tree` label to `ask: <detail> (answered)` and cancel changes it to `ask: <detail> (dismissed)`; the 60-character cap preserves the outcome suffix. If recovery uses the original tool arguments because no valid payload exists, there is no stored payload entry to label
- recovered flows emit remote lifecycle events with source `ask:resume`
- before each model request, a dismissed recovered `ask_user` call without a real tool result receives one non-error result directly after its assistant message: `This ask_user call was interrupted by a restart. Its outcome, if any, follows in a later user message.` This applies to both submitted and cancelled recovery; calls without a dismissal marker or with a real result are unchanged. A call whose placeholder an earlier request already sent keeps pi's `No result provided` placeholder: a later assistant message precedes its dismissal, or a request was sent while its recovered form was open (the dismissal marker then records `placeholderSent: true`). pi-ask keeps that second fact in memory until it saves the dismissal. If pi stops after sending such a request while neither the dismissal nor a later reply has been saved, a later recovery may replace that placeholder with the pi-ask result. This can lose prompt-cache reuse from that result onward, but no stored reply follows the placeholder, so no thinking block can be dropped. The result is added only to the outgoing request, not to the session file. The splice leaves pi's system messages (the stored prompt and later prompt or tool updates) where they are. Outside this accepted crash window, these rules keep pi-ask from changing any part of a request that was already sent; other extensions' request transforms are outside this guarantee.

The fallback message includes normalized pending questions and options so the caller can re-ask them manually. `details.questions` still contains normalized question metadata, while `details.answers` stays empty until a user responds.

## Source of truth

Behavior should be verified against:

1. `src/types.ts` and exported state/result helpers
2. `tests/*.test.ts`
3. this contract
