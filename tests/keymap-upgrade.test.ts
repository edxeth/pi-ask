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
	assert.deepEqual(result.config.keymaps.global.minimize, ["alt+?"]);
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
test("schema v5 keymaps keep global.settings on alt+shift+/ and leave minimize unbound with a notice", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.global.settings = ["alt+shift+/"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.global.settings, ["shift+alt+/"]);
	assert.deepEqual(result.config.keymaps.global.minimize, []);
	assert.match(result.notice ?? "", MINIMIZE_NOTICE);
	assert.doesNotMatch(result.notice ?? "", DEFAULT_KEYMAPS_FALLBACK);
});

// F6: the settings overlay runs the minimize key, so its bindings count against the minimize default.
test("schema v5 keymaps keep settingsModal.close on alt+? and leave minimize unbound", () => {
	const keymaps = keymapsBeforeNewActions();
	keymaps.settingsModal.close = ["esc", "alt+?"];

	const result = migrateAskConfig(v5File(keymaps));

	assert.deepEqual(result.config.keymaps.settingsModal.close, ["esc", "alt+?"]);
	assert.deepEqual(result.config.keymaps.global.minimize, []);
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
