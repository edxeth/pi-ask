import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	DEFAULT_ASK_CONFIG,
	normalizeAskConfig,
} from "../src/config/defaults.ts";
import { migrateAskConfig } from "../src/config/migrate.ts";
import type { AskConfigKeymaps } from "../src/config/schema.ts";
import { AskConfigStore } from "../src/config/store.ts";
import { getFooterHints } from "../src/constants/keymaps.ts";
import { createInitialState } from "../src/state/create.ts";
import { getInputCommand } from "../src/ui/input.ts";

const MINIMIZE_NOTICE = /global\.minimize.*Alt\+\?/;
const PREVIEW_LEFT_NOTICE = /main\.previewLeft.*</;
const DEFAULT_KEYMAPS_FALLBACK = /Using default ask keymaps/;
const PREVIEW_RIGHT_NOTICE = /main\.previewRight.*>/;
const SETTINGS_NOTICE = /global\.settings.*\?/;
const TYPE_NOTICE = /main\.changeQuestionType.*T/;

type PartialKeymaps = {
	[C in keyof AskConfigKeymaps]: Partial<AskConfigKeymaps[C]>;
};

/** A keymap block as a pi-ask release before minimize and preview panning wrote it. */
function keymapsBeforeNewActions(): PartialKeymaps {
	const keymaps: PartialKeymaps = structuredClone(DEFAULT_ASK_CONFIG.keymaps);
	keymaps.global.minimize = undefined;
	keymaps.main.previewLeft = undefined;
	keymaps.main.previewRight = undefined;

	return keymaps;
}

function v5File(keymaps: PartialKeymaps) {
	return {
		schemaVersion: 5,
		behaviour: { ...DEFAULT_ASK_CONFIG.behaviour, showFooterHints: false },
		keymaps,
	};
}

// F6: a new default key that an existing binding already uses is left out; the user's keymaps stay.
test("schema v5 keymaps keep a user's < binding and leave previewLeft unbound with a notice", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.main.optionNote = ["<"];
	keymaps.main.confirm = ["ctrl+k"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.main.optionNote, ["<"]);
	assert.deepEqual(result.config.keymaps.main.confirm, ["ctrl+k"]);
	assert.deepEqual(result.config.keymaps.main.previewLeft, []);
	assert.deepEqual(result.config.keymaps.main.previewRight, [">"]);
	assert.deepEqual(result.config.keymaps.global.minimize, ["alt+?", "alt+/"]);
	assert.equal(result.config.behaviour.showFooterHints, false);
	assert.match(result.notice ?? "", PREVIEW_LEFT_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);

	const state = createInitialState({
		questions: [
			{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	assert.equal(
		getInputCommand(state, result.config, "<").kind,
		"openOptionNote"
	);
});

// F6: equivalent encodings count as the same key: alt+shift+/ is the key alt+? sends in kitty.
test("schema v5 keymaps keep global.settings on alt+shift+/ and bind minimize only to alt+/, with a notice", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.global.settings = ["alt+shift+/"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.global.settings, ["shift+alt+/"]);
	assert.deepEqual(result.config.keymaps.global.minimize, ["alt+/"]);
	assert.match(result.notice ?? "", MINIMIZE_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});

// F6: the settings overlay runs the minimize key, so its bindings count against the minimize default.
test("schema v5 keymaps keep settingsModal.close on alt+? and bind minimize only to alt+/", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.settingsModal.close = ["esc", "alt+?"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.settingsModal.close, ["esc", "alt+?"]);
	assert.deepEqual(result.config.keymaps.global.minimize, ["alt+/"]);
	assert.match(result.notice ?? "", MINIMIZE_NOTICE);
});

// F6: only contexts active at the same time collide; the answer editor never runs main keys.
test("a new main default is added when only an inactive context uses its key", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.editor.submit = ["enter", ">"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.editor.submit, ["enter", ">"]);
	assert.deepEqual(result.config.keymaps.main.previewRight, [">"]);
	assert.equal(result.notice, undefined);
});

// F6: a v4 file goes through the same upgrade as a v5 file without the new actions.
test("schema v4 keymaps keep a user's > binding through the v5 migration", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.main.questionNote = [">"];
	keymaps.main.changeQuestionType = undefined;

	const result = migrateAskConfig({ schemaVersion: 4, keymaps });

	assert.deepEqual(result.config.keymaps.main.questionNote, [">"]);
	assert.deepEqual(result.config.keymaps.main.previewRight, []);
	assert.match(result.notice ?? "", PREVIEW_RIGHT_NOTICE);
});

// F6: an unbound new action survives normalization and saving; saving never resets keymaps.
test("an upgraded config keeps its keymaps through normalize, save and reload, and load writes nothing", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-ask-keymap-upgrade-"));
	const path = join(dir, "pi-ask.json");
	const keymaps = keymapsBeforeNewActions();
	keymaps.main.optionNote = ["<"];
	keymaps.global.settings = ["alt+shift+/"];
	keymaps.global.dismiss = ["ctrl+c", "alt+/"];
	const content = `${JSON.stringify(v5File(keymaps), null, 2)}\n`;
	await writeFile(path, content);

	try {
		const store = new AskConfigStore(path);
		const loaded = await store.ensureLoaded();
		assert.equal(await readFile(path, "utf-8"), content);
		assert.match(loaded.notice?.text ?? "", MINIMIZE_NOTICE);
		assert.match(loaded.notice?.text ?? "", PREVIEW_LEFT_NOTICE);

		assert.deepEqual(
			normalizeAskConfig(loaded.config).keymaps,
			loaded.config.keymaps
		);

		await store.save({
			...loaded.config,
			behaviour: { ...loaded.config.behaviour, showFooterHints: true },
		});
		const saved = JSON.parse(await readFile(path, "utf-8"));
		assert.deepEqual(saved.keymaps.main.optionNote, ["<"]);
		assert.equal("minimize" in saved.keymaps.global, false);
		assert.equal("previewLeft" in saved.keymaps.main, false);

		const reloaded = await new AskConfigStore(path).ensureLoaded();
		assert.deepEqual(reloaded.config.keymaps, loaded.config.keymaps);
		assert.equal(reloaded.config.behaviour.showFooterHints, true);
		assert.match(reloaded.notice?.text ?? "", MINIMIZE_NOTICE);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

// F6: a key hint for a pair where one action stays unbound shows only the bound key.
test("the pan hint shows only the bound key when previewLeft stays unbound", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.main.optionNote = ["<"];
	const { config } = migrateAskConfig(v5File(keymaps));
	const hints = getFooterHints(config, "default", { pan: true, scroll: false });
	assert.ok(hints.some((hint) => hint.text === "> pan"));
});

// F6 round 2: a legacy flat file (v1-v3) keeps its bindings; actions it never set get only free defaults.
test("legacy flat keymaps keep optionNote on < and confirm on ctrl+k, leaving previewLeft unbound", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-ask-flat-upgrade-"));
	const path = join(dir, "pi-ask.json");

	const content = JSON.stringify({
		schemaVersion: 3,
		keymaps: { optionNote: "<", confirm: "ctrl+k" },
	});

	await writeFile(path, content);

	try {
		const { config, notice } = await new AskConfigStore(path).ensureLoaded();
		assert.equal(await readFile(path, "utf-8"), content);
		assert.deepEqual(config.keymaps.main.optionNote, ["<"]);
		assert.deepEqual(config.keymaps.main.confirm, ["ctrl+k"]);
		assert.deepEqual(config.keymaps.editor.submit, ["ctrl+k"]);
		assert.deepEqual(config.keymaps.noteEditor.save, ["ctrl+k"]);
		assert.deepEqual(config.keymaps.main.previewLeft, []);
		assert.deepEqual(config.keymaps.main.previewRight, [">"]);
		assert.deepEqual(config.keymaps.global.minimize, ["alt+?", "alt+/"]);
		assert.match(notice?.text ?? "", PREVIEW_LEFT_NOTICE);
		assert.doesNotMatch(notice?.text ?? "", DEFAULT_KEYMAPS_FALLBACK);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

// F6 round 2: an old flat dismiss on alt+? stays; minimize, which the file never set, gets only its free alt+/.
test("legacy flat dismiss on alt+? keeps its key and binds minimize only to alt+/", () => {
	const result = migrateAskConfig({
		schemaVersion: 3,
		keymaps: { dismiss: "alt+?", confirm: "ctrl+k" },
	});

	assert.deepEqual(result.config.keymaps.global.dismiss, ["alt+?"]);
	assert.deepEqual(result.config.keymaps.main.confirm, ["ctrl+k"]);
	assert.deepEqual(result.config.keymaps.global.minimize, ["alt+/"]);
	assert.match(result.notice ?? "", MINIMIZE_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});

// F6 round 2: schema v1 flat files take the same path through every migration step.
test("schema v1 flat questionNote on > keeps its key and leaves previewRight unbound", () => {
	const result = migrateAskConfig({
		schemaVersion: 1,
		keymaps: { questionNote: ">" },
	});

	assert.deepEqual(result.config.keymaps.main.questionNote, [">"]);
	assert.deepEqual(result.config.keymaps.main.previewRight, []);
	assert.deepEqual(result.config.keymaps.main.previewLeft, ["<"]);
	assert.match(result.notice ?? "", PREVIEW_RIGHT_NOTICE);
});

// F6 round 2: every action a flat file did not set is a default, so global.settings yields to a flat cancel on ?.
test("legacy flat cancel on ? keeps its key and leaves global.settings unbound", () => {
	const result = migrateAskConfig({
		schemaVersion: 3,
		keymaps: { cancel: "?", confirm: "ctrl+k" },
	});

	assert.deepEqual(result.config.keymaps.main.cancel, ["?"]);
	assert.deepEqual(result.config.keymaps.editor.close, ["?"]);
	assert.deepEqual(result.config.keymaps.main.confirm, ["ctrl+k"]);
	assert.deepEqual(result.config.keymaps.global.settings, []);
	assert.deepEqual(result.config.keymaps.settingsModal.close, [
		"esc",
		"ctrl+c",
		"?",
	]);
	assert.match(result.notice ?? "", SETTINGS_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});

// F6 round 2: changeQuestionType came with schema v5; a v4 file that uses t keeps it.
test("schema v4 keymaps keep a user's toggle on t and leave changeQuestionType unbound", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.main.changeQuestionType = undefined;
	keymaps.main.toggle = ["t"];

	const result = migrateAskConfig({ schemaVersion: 4, keymaps });

	assert.deepEqual(result.config.keymaps.main.toggle, ["t"]);
	assert.deepEqual(result.config.keymaps.main.changeQuestionType, []);
	assert.match(result.notice ?? "", TYPE_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});
