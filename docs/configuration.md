# pi-ask configuration

This file is the source of truth for configuring `@fasalzein/pi-ask`.

The tool has one prompt format. It uses concise guidelines, option labels with derived machine values, and no question limit. Valid explicit values from older calls still work. The required `context` argument holds the explanation, and the chat shows it above the form. Guideline 2 puts each question and its options only in the form and everything that explains only in `context`, without restating the questions in `context` or message text. Follow-up rules are in guideline 3: answer a question or explanation request in `context` when asking again, or in message text otherwise; when a choice remains, use another structured call instead of plain-text choices. Bundle 2-3 related unresolved decisions when possible. Configuration guidance appears only when the user mentions `/ask-settings`, `pi-ask setting` or `pi-ask settings`, `keymap`, or `keybinding` (case-insensitive). Mentions of `ask_user`, `/answer`, `pi-ask` alone, or `ask settings` do not trigger it. There is no prompt-mode environment variable or config key.

When changing pi-ask settings:

1. Edit the config file.
2. Validate keymaps against the rules below.
3. Run `/reload` or restart pi so the new config is picked up.

pi-ask treats this file as user-owned config. It does not rewrite or back up the file just because it was loaded, migrated, or found invalid. Settings toggled in `/ask-settings` are saved only when the file is writable; if saving fails, pi-ask reverts the toggle and shows the config path to edit manually.

## Config file path

Default path:

`<agent-dir>/pi-ask.json`

`<agent-dir>` is pi's agent directory: `PI_CODING_AGENT_DIR` (or `pi --agent-dir`) when set, otherwise `~/.pi/agent`. The file sits there beside other extensions' config files.

If the file does not exist yet, pi-ask attempts to create it with the current default settings when the extension loads to register the replay shortcut. If the config location is read-only or managed outside pi-ask, pi-ask uses built-in defaults for the session and leaves disk unchanged.

If the current file is missing, pi-ask reads these earlier locations as a fallback, in this order: `<agent-dir>/extensions/pi-ask.json` (pi-ask 1.2 and earlier), the upstream `<agent-dir>/extensions/eko24ive-pi-ask.json`, and the older `<agent-dir>/eko24ive-pi-ask.json`. The current file wins when it exists. Loading never changes either legacy file; saving always writes `pi-ask.json` and never renames or backs up a legacy file.

## Config versions and migrations

`schemaVersion` identifies the persisted config shape. pi-ask migrates older supported schema versions forward in memory before validation. Migrations preserve existing user-provided values and add new fields from defaults when needed, but loading a config does not rewrite the file.

Unsupported future versions or invalid files are left unchanged and defaults are loaded for the current session. Fix the file, then run `/reload` or restart pi.

## Config shape

```json
{
  "schemaVersion": 5,
  "shortcuts": { "replay": "ctrl+shift+r" },
  "answer": {
    "extractionModels": [
      { "provider": "openai-codex", "id": "<model-id>" },
      { "provider": "github-copilot", "id": "<model-id>" },
      { "provider": "anthropic", "id": "<model-id>" }
    ],
    "extractionTimeoutMs": 30000,
    "extractionRetries": 1
  },
  "behaviour": {
    "autoSubmitWhenAnsweredWithoutNotes": false,
    "confirmDismissWhenDirty": true,
    "doublePressReviewShortcuts": true,
    "presentSingleAsMulti": false,
    "showFooterHints": true
  },
  "keymaps": {
    "global": { "dismiss": ["ctrl+c"], "settings": ["?"], "minimize": ["alt+?", "alt+/"], "maximize": ["alt+m"] },
    "main": {
      "confirm": ["enter"],
      "cancel": ["esc"],
      "toggle": ["space"],
      "changeQuestionType": ["t"],
      "nextTab": ["tab", "right"],
      "previousTab": ["shift+tab", "left"],
      "nextOption": ["down"],
      "previousOption": ["up"],
      "pageUp": ["shift+up", "pageUp"],
      "pageDown": ["shift+down", "pageDown"],
      "previewUp": ["["],
      "previewDown": ["]"],
      "previewLeft": ["<"],
      "previewRight": [">"],
      "optionNote": ["n"],
      "questionNote": ["shift+n"]
    },
    "editor": {
      "submit": ["enter"],
      "close": ["esc"],
      "nextTabWhenEmpty": ["tab", "right"],
      "previousTabWhenEmpty": ["shift+tab", "left"],
      "nextOptionWhenEmpty": ["down"],
      "previousOptionWhenEmpty": ["up"]
    },
    "noteEditor": {
      "save": ["enter"],
      "close": ["esc"],
      "nextTabWhenEmpty": ["tab", "right"],
      "previousTabWhenEmpty": ["shift+tab", "left"],
      "nextOptionWhenEmpty": ["down"],
      "previousOptionWhenEmpty": ["up"]
    },
    "settingsModal": {
      "close": ["esc", "ctrl+c", "?"],
      "nextOption": ["down"],
      "previousOption": ["up"],
      "toggle": ["enter", "space"]
    }
  },
  "notifications": {
    "enabled": true,
    "channels": ["bell"]
  }
}
```

## Main editor replay shortcut

`shortcuts.replay` runs the same current-branch replay flow as `/ask:replay`, including its notice when no ask is available. The default is `"ctrl+shift+r"`. It is not a Pi 1.10.0 built-in binding or a pi-ask form binding. Set it to another supported Pi key id (for example `"alt+f7"`) or to `null` to turn it off. This is a main-editor shortcut, not a keymap inside the ask flow. Pi reports conflicts with other extension shortcuts and custom built-in keybindings at load. An invalid key id falls back to the default with a warning. Existing version 5 and legacy files without `shortcuts` use the default in memory; loading does not rewrite them. The shortcut registers at extension load, so run `/reload` or restart Pi after changing it. Settings saved during a session do not change the registered shortcut until reload.

## Answer extraction

These settings affect only the `/answer` command. Normal `ask_user` tool calls do not use an extraction model.

### `answer.extractionModels`

- type: array of `{ "provider": string, "id": string }`
- default: lightweight OpenAI Codex, GitHub Copilot, and Anthropic models
- effect: `/answer` tries configured models in order and uses the first model with available auth that is inside the current session model scope; an empty scope allows all available models
- fallback: if no configured model is usable, `/answer` tries the current chat model after validating its auth and scope
- auth check: use Pi's auth preflight before changing this list:

```bash
pi auth check --provider openai-codex --model gpt-5.4-mini
```

### `answer.extractionTimeoutMs`

- type: positive number
- default: `30000`
- effect: per-attempt extraction timeout in milliseconds

### `answer.extractionRetries`

- type: integer from `0` to `3`
- default: `1`
- effect: number of retry attempts after the model omits `ask_user`, returns invalid tool arguments, or produces an invalid JSON text fallback; retries include the previous error and response as feedback

## Behaviour

### `behaviour.autoSubmitWhenAnsweredWithoutNotes`

- type: boolean
- default: `false`
- effect: when enabled, a fully answered ask flow with no notes can auto-submit from the review tab

### `behaviour.confirmDismissWhenDirty`

- type: boolean
- default: `true`
- effect: when enabled, discarding a dirty ask flow requires a second cancel/dismiss action
- the warning stays visible until the user changes tabs in the ask flow
- dirty means there are saved answers/notes or unsaved editor draft text

### `behaviour.doublePressReviewShortcuts`

- type: boolean
- default: `true`
- effect: when enabled, review-tab number shortcuts (`1`, `2`, `3`) only trigger after pressing the same key twice
- the review screen shows an inline hint and keeps the pending shortcut armed until another review shortcut is pressed or the user leaves the tab

### `behaviour.presentSingleAsMulti`

- type: boolean
- default: `false`
- effect: future ask flows render requested `single` questions as `multi` questions
- result: the question keeps `type: "single"` and adds `presentedType: "multi"`; result text uses one compact note when any answered questions were presented differently
- scope: this is a default presentation policy for new/replayed ask flows; it is not hot-applied to the current ask flow
- current-flow override: use the configurable main-flow `changeQuestionType` hotkey (default `t`) to change the active question type live: non-preview questions toggle `single <-> multi`; preview questions toggle `preview <-> multi`
- destructive confirmation: changing `multi -> single` with multiple selected answers requires pressing the type hotkey again; the pending confirmation has no timeout and clears when another navigation/action is used

### `behaviour.showFooterHints`

- type: boolean
- default: `true`
- effect: when disabled, the ask flow hides the footer keymap hints

## Notifications

Notifications are best-effort external alerts emitted once per ask session, when the ask UI opens and is waiting for input.

### `notifications.enabled`

- type: boolean
- default: `true`
- effect: enables or disables external ask notifications
- settings UI: this is the only notification field toggled individually by `/ask-settings` or `?` in the ask flow

### `notifications.channels`

- type: array
- default: `["bell"]`
- supported channels:
  - `"bell"` writes BEL (`\u0007`)
  - `"osc9"` writes an OSC 9 terminal notification
  - `"osc777"` writes an OSC 777 title/body notification
  - `{ "type": "command", "command": string }` runs a shell command
- effect: channels run in order; failures are ignored and never fail the ask flow
- command channels run through Pi with shell syntax (including pipes), a 5-second timeout, and the ask tool abort signal
- invalid channels are skipped; if none are valid, pi-ask falls back to `["bell"]`

Notification text:

```txt
Question waiting: <label or prompt>
```

Command channels receive these environment variables:

```sh
ASK_NOTIFY_EVENT=question.waiting
ASK_NOTIFY_TITLE="pi ask"
ASK_NOTIFY_MESSAGE="Question waiting: <label or prompt>"
```

cmux example:

```json
{
  "type": "command",
  "command": "cmux notify --title \"$ASK_NOTIFY_TITLE\" --body \"$ASK_NOTIFY_MESSAGE\""
}
```

## Keymaps

`keymaps` is context-aware. Each action accepts either one key id string or an array of key id strings.
Arrays are aliases: any listed key triggers the same action.

### Defaults

```json
"keymaps": {
  "global": {
    "dismiss": ["ctrl+c"],
    "settings": ["?"],
    "minimize": ["alt+?", "alt+/"],
    "maximize": ["alt+m"]
  },
  "main": {
    "confirm": ["enter"],
    "cancel": ["esc"],
    "changeQuestionType": ["t"],
    "toggle": ["space"],
    "nextTab": ["tab", "right"],
    "previousTab": ["shift+tab", "left"],
    "nextOption": ["down"],
    "previousOption": ["up"],
    "pageUp": ["shift+up", "pageUp"],
    "pageDown": ["shift+down", "pageDown"],
    "previewUp": ["["],
    "previewDown": ["]"],
    "previewLeft": ["<"],
    "previewRight": [">"],
    "optionNote": ["n"],
    "questionNote": ["shift+n"]
  },
  "editor": {
    "submit": ["enter"],
    "close": ["esc"],
    "nextTabWhenEmpty": ["tab", "right"],
    "previousTabWhenEmpty": ["shift+tab", "left"],
    "nextOptionWhenEmpty": ["down"],
    "previousOptionWhenEmpty": ["up"]
  },
  "noteEditor": {
    "save": ["enter"],
    "close": ["esc"],
    "nextTabWhenEmpty": ["tab", "right"],
    "previousTabWhenEmpty": ["shift+tab", "left"],
    "nextOptionWhenEmpty": ["down"],
    "previousOptionWhenEmpty": ["up"]
  },
  "settingsModal": {
    "close": ["esc", "ctrl+c", "?"],
    "nextOption": ["down"],
    "previousOption": ["up"],
    "toggle": ["enter", "space"]
  }
}
```

`global.minimize` (default `alt+?` and `alt+/`) minimizes the open ask form to a one-row reminder bar and restores it; it works from every view of the form, including the editors, the review tab and the settings overlay. A binding of a shifted symbol with a modifier also matches the form some terminals send for it, so `alt+?` matches `Alt+Shift+/` under legacy and kitty keyboard encoding. `alt+/` is a default too because the herdr app drops the Shift and sends Alt+? as Alt+/. Like the other global keys, it must not repeat a key of another pi-ask keymap that is active at the same time, including the settings overlay's keys (the shifted form counts as the same key; see Conflicts); the default is bound by none of pi's default keybindings, including the fullscreen transcript keys. A config file without `global.minimize` gets the default when no binding of yours uses it, without a schema version change (see Upgrading older keymaps).

`global.maximize` (default `alt+m`) toggles the open form between half height and every available row but one, from the main flow and the editors (not from the settings overlay). Like `global.minimize`, a config file without it gets the default when no binding of yours uses it.

While the form is minimized, Enter always restores it and Esc always does nothing. Both come before any keymap: a `global.dismiss`, `global.minimize` or other binding on Enter or Esc does not act on the minimized bar. Every other configured key works as usual there: the minimize key restores, and the dismiss key dismisses, with its dirty-ask confirmation.

### Contexts

- `global`: active in the main ask flow and editors; in the settings overlay only `global.minimize` is active
- `main`: question and review flow
- `editor`: custom answer editor
- `noteEditor`: question/option note editor
- `settingsModal`: `/ask-settings` and `?` settings overlay

The main-flow `pageUp` / `pageDown` actions scroll the form's scroll region by a page: on a question, focus moves to an option that starts in the new page; on the review tab the action bar and the answers scroll together as one column, focus stays on the selected action, and the next arrow key brings it back into view. Their default aliases are Shift+Up / PageUp and Shift+Down / PageDown. In pi fullscreen mode, pi's transcript takes PageUp and PageDown first, so only Shift+Up / Shift+Down reach the ask flow. `previewUp` / `previewDown` scroll the form's scroll region by half its height without moving focus, so a long preview, which renders at full height, can be read; `[` and `]` are the defaults. `previewLeft` / `previewRight` pan the drawing lines of a preview that is wider than the space by 8 columns; `<` and `>` are the defaults, and they are typed as text inside the answer and note editors. These actions may be remapped when a terminal takes the defaults. Existing version 5 configs without these six actions receive their free default keys in memory (see Upgrading older keymaps); pi-ask does not rewrite the config file. Pi select up/down/confirm aliases also work in the ask flow. Pi select cancel is not used.

### Allowed bindings

Each action accepts any `pi-tui` key id string, as long as it is:

- supported by `pi-tui`
- not a fixed numeric shortcut (`1` through `9`)
- not bound to two actions that are active at the same time (see Conflicts)

Examples of valid bindings:

- `esc`
- `ctrl+c`
- `space`
- `enter`
- `n`
- `shift+n`
- `alt+f7`
- `ctrl+[` 
- `ctrl+shift+p`
- `super+k`

### Accepted alias normalization

Common aliases are normalized to canonical `pi-tui`-style strings.

Examples:

- `escape` -> `esc`
- `return` -> `enter`
- `control+c` -> `ctrl+c`
- `Shift+N` -> `shift+n`
- `pageup` -> `pageUp`
- `pagedown` -> `pageDown`

### Conflicts

Two actions that read the same key press must not share a key. These contexts are active at the same time:

- `global` with `main` (question and review flow)
- `global` with `editor`
- `global` with `noteEditor`
- `global.minimize` with `settingsModal`, because the minimize key also works in the settings overlay; `global.dismiss` and `global.settings` are not active there, so the default `settingsModal.close` keys `ctrl+c` and `?` stay valid

Every context is also checked against itself. Equivalent encodings count as one key: a shifted symbol and Shift plus its US-layout base key are the same key press, with or without other modifiers. So `alt+?` and `alt+shift+/`, `ctrl+{` and `ctrl+shift+[`, and `?` and `shift+/` conflict. Keys that terminals send as the same bytes are one key too, exactly as far as pi-tui matches them alike: `ctrl+[` and `esc`, `ctrl+i` and `tab`, `ctrl+m` and `enter`, `ctrl+j` and `enter` or `shift+enter`, `ctrl+alt+m` and `alt+enter`, `ctrl+h` and `backspace`, `ctrl+alt+h` and `alt+backspace`, `ctrl+-` and `ctrl+_` (also with `alt`), and `alt+b`, `alt+f`, `alt+n`, `alt+p` with `alt+left`, `alt+right`, `alt+down`, `alt+up`. So `global.minimize: ["ctrl+["]` conflicts with the default Esc keys of `main.cancel` and `settingsModal.close`. For example, `global.settings: ["alt+shift+/"]` next to the default `global.minimize: ["alt+?"]`, or `settingsModal.close: ["alt+?"]`, is a conflict. A conflict makes the keymaps invalid (see Invalid keymaps behavior); the notice names the two actions and the key.

### Upgrading older keymaps

Some actions were added after a config file version: `global.minimize`, `main.changeQuestionType`, `main.pageUp`, `main.pageDown`, `main.previewUp`, `main.previewDown`, `main.previewLeft`, and `main.previewRight`. A legacy flat `keymaps` object (schema versions 1 to 3: `confirm`, `cancel`, `dismiss`, `toggle`, `optionNote`, `questionNote`) sets only the actions it names (with `confirm` and `cancel` also setting the editors' submit/save and close); every other action counts as not set. When an action is not set (missing from the config file, or one of the added actions set to an empty list), pi-ask keeps every binding you set and gives the action each of its default keys that no action active at the same time already uses, equivalent encodings included. A default key that is taken is left out, and the action may stay unbound; a notice in the ask form and the settings overlay names the action and the key, for example:

`Keymap main.previewLeft did not get its default key <, because main.optionNote already uses it. main.previewLeft has no key; set one in the config and restart pi or run /reload.`

Your keymaps are never replaced by the defaults because of a new action. Nothing is written to disk on load. Saving a setting from `/ask-settings` leaves an unbound new action out of the file, so its default is offered again once its key is free. To use the action, add a free key for it to the config and run `/reload`. While `global.minimize` has no key, the settings overlay shows `Minimize / restore: unbound`; a left click on `[-]` still minimizes in fullscreen pi.

### Fixed bindings

These are intentionally not configurable:

- `1..9` triggers option/review shortcuts
- when `behaviour.doublePressReviewShortcuts` is enabled, review-tab shortcuts `1`, `2`, and `3` require the same key twice
- `@` remains the file-reference affordance in editors

## Invalid keymaps behavior

If configured keymaps are invalid:

- valid `behaviour`, `notifications`, and `answer` settings still load
- invalid `keymaps` fall back to default keymaps for the current session
- ask remains usable
- a warning notice is shown
- after fixing the file, run `/reload` or restart pi

Invalid keymaps include:

- missing one of the required contexts or actions
- unsupported key syntax
- one key, in any equivalent encoding, bound to two actions that are active at the same time (see Conflicts)
- use of fixed numeric shortcuts (`1` through `9`)

## Example custom config

```json
{
  "schemaVersion": 5,
  "answer": {
    "extractionRetries": 1,
    "extractionTimeoutMs": 30000,
    "extractionModels": [
      { "provider": "openai-codex", "id": "<model-id>" }
    ]
  },
  "behaviour": {
    "autoSubmitWhenAnsweredWithoutNotes": true,
    "confirmDismissWhenDirty": true,
    "doublePressReviewShortcuts": true,
    "presentSingleAsMulti": false,
    "showFooterHints": false
  },
  "keymaps": {
    "global": {
      "dismiss": ["ctrl+c"],
      "settings": ["?"]
    },
    "main": {
      "confirm": ["ctrl+k"],
      "cancel": ["q"],
      "toggle": ["ctrl+t"],
      "changeQuestionType": ["t"],
      "nextTab": ["tab", "right"],
      "previousTab": ["shift+tab", "left"],
      "nextOption": ["down"],
      "previousOption": ["up"],
      "pageUp": ["shift+up", "pageUp"],
      "pageDown": ["shift+down", "pageDown"],
      "previewUp": ["["],
      "previewDown": ["]"],
      "previewLeft": ["<"],
      "previewRight": [">"],
      "optionNote": ["x"],
      "questionNote": ["shift+x"]
    },
    "editor": {
      "submit": ["ctrl+k"],
      "close": ["q"],
      "nextTabWhenEmpty": ["tab", "right"],
      "previousTabWhenEmpty": ["shift+tab", "left"],
      "nextOptionWhenEmpty": ["down"],
      "previousOptionWhenEmpty": ["up"]
    },
    "noteEditor": {
      "save": ["ctrl+k"],
      "close": ["q"],
      "nextTabWhenEmpty": ["tab", "right"],
      "previousTabWhenEmpty": ["shift+tab", "left"],
      "nextOptionWhenEmpty": ["down"],
      "previousOptionWhenEmpty": ["up"]
    },
    "settingsModal": {
      "close": ["esc", "ctrl+c", "?"],
      "nextOption": ["j", "down"],
      "previousOption": ["k", "up"],
      "toggle": ["enter", "space"]
    }
  },
  "notifications": {
    "enabled": true,
    "channels": [
      {
        "type": "command",
        "command": "cmux notify --title \"$ASK_NOTIFY_TITLE\" --body \"$ASK_NOTIFY_MESSAGE\""
      }
    ]
  }
}
```

## Agent editing rule

When editing this config for a user:

- preserve unrelated fields
- keep `schemaVersion` at `5`
- set `shortcuts.replay` to a supported Pi key id or `null` to disable the main-editor shortcut
- preserve `answer.extractionModels` as explicit provider/id pairs
- keep `answer.extractionRetries` between `0` and `3`
- do not assign fixed numeric shortcuts (`1` through `9`) to configurable actions
- do not bind one key, in any equivalent encoding (`alt+?` = `alt+shift+/`, `ctrl+[` = `esc`, `ctrl+i` = `tab`, `ctrl+m` = `enter`), to two actions that are active at the same time (see Conflicts), including `global.minimize` against `settingsModal`
- preserve existing `notifications.channels` unless the user asks to change notification targets
- only toggle `notifications.enabled` unless the user asks to configure channels
- use the settings reset action only when the user explicitly asks to restore pi-ask defaults
- use a `cmux notify` command channel when the user asks for cmux notifications
- after changing the file, tell the user to run `/reload` or restart pi
