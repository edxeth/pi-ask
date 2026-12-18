import assert from "node:assert/strict";
import test from "node:test";
import { setKittyProtocolActive } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { migrateAskConfig } from "../src/config/migrate.ts";
import {
	type AskKeyBinding,
	DEFAULT_ASK_KEYMAPS,
	matchesBinding,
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
				maximize: ["f8"],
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

// F7 round 2: legacy terminals send Ctrl+[ as Esc, Ctrl+I as Tab and Ctrl+M as Enter.
test("control-character aliases of Esc, Tab and Enter conflict with the actions on those keys", () => {
	for (const key of ["ctrl+[", "ctrl+i", "ctrl+m"]) {
		const error = rejection((keymaps) => {
			keymaps.global.minimize = [key];
		});

		assert.match(error, MINIMIZE_ACTION);
	}

	const settings = rejection((keymaps) => {
		keymaps.global.minimize = ["ctrl+["];
		keymaps.main.cancel = ["q"];
		keymaps.editor.close = ["q"];
		keymaps.noteEditor.close = ["q"];
	});

	assert.match(settings, SETTINGS_CLOSE_ACTION);
});

const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");
const DIGITS = "0123456789".split("");
const SYMBOLS = "`-=[]\\;',./!@#$%^&*()_+|~{}:<>?".split("");

const SPECIALS = [
	"esc",
	"enter",
	"tab",
	"space",
	"backspace",
	"delete",
	"insert",
	"clear",
	"home",
	"end",
	"pageUp",
	"pageDown",
	"up",
	"down",
	"left",
	"right",
	"f1",
	"f2",
	"f3",
	"f4",
	"f5",
	"f6",
	"f7",
	"f8",
	"f9",
	"f10",
	"f11",
	"f12",
];

const MODIFIERS = ["ctrl", "shift", "alt", "super"];

/** Every subset of the modifiers, in pi-ask's canonical order. */
const MODIFIER_SETS = Array.from({ length: 2 ** MODIFIERS.length }, (_, mask) =>
	MODIFIERS.filter((_, index) => Math.floor(mask / 2 ** index) % 2 === 1)
);

function allKeyIds(): string[] {
	return [...LETTERS, ...DIGITS, ...SYMBOLS, ...SPECIALS].flatMap((base) =>
		MODIFIER_SETS.map((modifiers) => [...modifiers, base].join("+"))
	);
}

/** Raw legacy input: every 7-bit byte, alone and after ESC (Alt). */
function legacyInputs(): string[] {
	const inputs: string[] = [];

	for (let code = 0; code < 128; code++) {
		inputs.push(String.fromCharCode(code), `\x1b${String.fromCharCode(code)}`);
	}

	return inputs;
}

function binding(key: string): AskKeyBinding {
	return {
		contexts: [],
		description: "",
		id: "main.test",
		keys: [key],
		kind: "command",
		label: key,
	};
}

/** Key pairs that pi-ask's own matching (pi-tui's matchesKey) fires for the same input. */
function keyPairsSharingInput(): [string, string][] {
	const keys = allKeyIds();
	const pairs = new Map<string, [string, string]>();

	for (const kitty of [false, true]) {
		setKittyProtocolActive(kitty);

		try {
			for (const input of legacyInputs()) {
				const matched = keys.filter((key) =>
					matchesBinding(input, binding(key))
				);

				for (const first of matched) {
					for (const second of matched) {
						if (first < second) {
							pairs.set(`${first} ${second}`, [first, second]);
						}
					}
				}
			}
		} finally {
			setKittyProtocolActive(false);
		}
	}

	return [...pairs.values()];
}

function editorKeymapsWith(first: string, second: string) {
	const keymaps = structuredClone(DEFAULT_ASK_KEYMAPS);
	keymaps.global = {
		dismiss: ["f10"],
		settings: ["f11"],
		minimize: ["f12"],
		maximize: ["f8"],
	};
	keymaps.editor = {
		submit: ["f1"],
		close: ["f2"],
		nextTabWhenEmpty: [first],
		previousTabWhenEmpty: [second],
		nextOptionWhenEmpty: ["f3"],
		previousOptionWhenEmpty: ["f4"],
	};

	return keymaps;
}

// F7 round 2: every key pair that matching fires for one input is one key for conflicts, in pi-tui's legacy and kitty modes.
test("every key pair that pi-tui matches with the same input bytes is rejected as a conflict", () => {
	const pairs = keyPairsSharingInput();
	// The aliases pi-ask's conflict check models; a pi-tui change to them fails here.
	assert.deepEqual(pairs.map((pair) => pair.join(" ")).sort(), [
		"alt+b alt+left",
		"alt+backspace ctrl+alt+h",
		"alt+down alt+n",
		"alt+enter ctrl+alt+m",
		"alt+f alt+right",
		"alt+p alt+up",
		"backspace ctrl+h",
		"ctrl+- ctrl+_",
		"ctrl+[ esc",
		"ctrl+alt+- ctrl+alt+_",
		"ctrl+i tab",
		"ctrl+j enter",
		"ctrl+j shift+enter",
		"ctrl+m enter",
	]);

	for (const [first, second] of pairs) {
		const result = normalizeConfiguredKeymaps(editorKeymapsWith(first, second));
		assert.equal(result.ok, false, `${first} and ${second} share input`);
	}
});

// F7 round 2: the alias rule goes exactly as far as matching: near keys with their own bytes stay valid.
test("keys that pi-tui tells apart stay valid next to each other", () => {
	for (const [first, second] of [
		["enter", "shift+enter"],
		["esc", "alt+["],
		["tab", "ctrl+shift+i"],
		["ctrl+-", "ctrl+shift+-"],
		["alt+b", "alt+shift+left"],
	]) {
		const result = normalizeConfiguredKeymaps(editorKeymapsWith(first, second));
		assert.ok(
			result.ok,
			`${first} and ${second} should be distinct: ${result.ok ? "" : result.error}`
		);
	}
});
