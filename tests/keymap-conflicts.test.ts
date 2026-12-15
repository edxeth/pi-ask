import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { migrateAskConfig } from "../src/config/migrate.ts";
import {
	DEFAULT_ASK_KEYMAPS,
	normalizeConfiguredKeymaps,
} from "../src/constants/keymaps.ts";

const MINIMIZE_ACTION = /global\.minimize/;
const SETTINGS_ACTION = /global\.settings/;
const SETTINGS_CLOSE_ACTION = /settingsModal\.close/;
const DEFAULT_KEYMAPS_FALLBACK = /Using default ask keymaps for this session/;

function rejection(
	edit: (keymaps: typeof DEFAULT_ASK_KEYMAPS) => void
): string {
	const keymaps = structuredClone(DEFAULT_ASK_KEYMAPS);
	edit(keymaps);
	const result = normalizeConfiguredKeymaps(keymaps);
	assert.equal(result.ok, false, "keymaps should be rejected");
	return result.ok ? "" : result.error;
}

// F7: the default keymaps, with the settings overlay's ? close alias, stay valid.
test("default keymaps pass conflict validation", () => {
	assert.ok(normalizeConfiguredKeymaps(DEFAULT_ASK_KEYMAPS).ok);
});

// F7: global actions all run together, so equivalent encodings inside global conflict.
test("global.settings on alt+shift+/ conflicts with global.minimize on alt+?", () => {
	const error = rejection((keymaps) => {
		keymaps.global.settings = ["alt+shift+/"];
	});
	assert.match(error, MINIMIZE_ACTION);
	assert.match(error, SETTINGS_ACTION);
});

// F7: the minimize key runs in the settings overlay, so settingsModal bindings conflict with it.
test("settingsModal.close on alt+? conflicts with global.minimize", () => {
	const error = rejection((keymaps) => {
		keymaps.settingsModal.close = ["esc", "alt+?"];
	});
	assert.match(error, MINIMIZE_ACTION);
	assert.match(error, SETTINGS_CLOSE_ACTION);
	rejection((keymaps) => {
		keymaps.settingsModal.toggle = ["enter", "alt+shift+/"];
	});
});

// F7: equivalent encodings conflict inside every context, not only against global.
test("equivalent encodings conflict inside main, editor and note editor", () => {
	rejection((keymaps) => {
		keymaps.main.optionNote = ["alt+<"];
		keymaps.main.questionNote = ["alt+shift+,"];
	});
	rejection((keymaps) => {
		keymaps.editor.close = ["esc", "ctrl+{"];
		keymaps.editor.submit = ["enter", "ctrl+shift+["];
	});
	rejection((keymaps) => {
		keymaps.noteEditor.save = ["enter", "alt+!"];
		keymaps.noteEditor.close = ["esc", "shift+alt+1"];
	});
	// A kitty terminal reports a typed ? as shift+/ when it reports all keys.
	rejection((keymaps) => {
		keymaps.main.toggle = ["shift+/"];
	});
});

// F7: every modifier set and every shifted symbol: the symbol form and the Shift+base form are one key.
test("each shifted symbol conflicts with its Shift+base form under every modifier set", () => {
	const pairs: [string, string][] = [
		["?", "/"],
		["!", "1"],
		["@", "2"],
		["#", "3"],
		["$", "4"],
		["%", "5"],
		["^", "6"],
		["&", "7"],
		["*", "8"],
		["(", "9"],
		[")", "0"],
		["_", "-"],
		["{", "["],
		["}", "]"],
		["|", "\\"],
		[":", ";"],
		['"', "'"],
		["<", ","],
		[">", "."],
		["~", "`"],
	];
	const modifierSets = [
		[],
		["ctrl"],
		["alt"],
		["super"],
		["ctrl", "alt"],
		["ctrl", "alt", "super"],
	];
	for (const [symbol, base] of pairs) {
		for (const modifiers of modifierSets) {
			const symbolKey = [...modifiers, symbol].join("+");
			const baseKey = [...modifiers, "shift", base].join("+");
			if (["1", "2", "3", "4", "5", "6", "7", "8", "9"].includes(symbolKey)) {
				continue;
			}
			const keymaps = structuredClone(DEFAULT_ASK_KEYMAPS);
			keymaps.global = {
				dismiss: ["f10"],
				settings: ["f11"],
				minimize: ["f12"],
			};
			keymaps.editor.nextTabWhenEmpty = [symbolKey];
			keymaps.editor.previousTabWhenEmpty = [baseKey];
			const result = normalizeConfiguredKeymaps(keymaps);
			assert.equal(
				result.ok,
				false,
				`${symbolKey} and ${baseKey} should conflict`
			);
		}
	}
});

// F7: rejection keeps the existing behavior: default keymaps for the session and a notice naming the clash.
test("a conflicting config loads default keymaps with a notice and keeps its other settings", () => {
	const keymaps = structuredClone(DEFAULT_ASK_KEYMAPS);
	keymaps.global.settings = ["alt+shift+/"];
	keymaps.main.confirm = ["ctrl+k"];
	const result = migrateAskConfig({
		schemaVersion: 5,
		behaviour: { ...DEFAULT_ASK_CONFIG.behaviour, showFooterHints: false },
		keymaps,
	});
	assert.deepEqual(result.config.keymaps, DEFAULT_ASK_CONFIG.keymaps);
	assert.equal(result.config.behaviour.showFooterHints, false);
	assert.match(result.notice ?? "", MINIMIZE_ACTION);
	assert.match(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});
