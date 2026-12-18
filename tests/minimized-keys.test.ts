import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import type { AskConfig } from "../src/config/schema.ts";
import { normalizeConfiguredKeymaps } from "../src/constants/keymaps.ts";
import { getMinimizedInputCommand } from "../src/ui/input.ts";

const KITTY_ESC = "\x1b[27u";
const KITTY_ENTER = "\x1b[13u";

/** A valid config, as the reviewer's repro builds it. */
function remapped(edit: (config: AskConfig) => void): AskConfig {
	const config = structuredClone(DEFAULT_ASK_CONFIG);
	edit(config);
	const result = normalizeConfiguredKeymaps(config.keymaps);
	assert.ok(result.ok, result.ok ? "" : result.error);

	return config;
}

// F14: while minimized, Esc does nothing even when global.dismiss is bound to Esc.
test("minimized: Esc is ignored when global.dismiss is remapped to esc", () => {
	const config = remapped((c) => {
		c.keymaps.global.dismiss = ["esc"];
		c.keymaps.main.cancel = ["q"];
		c.keymaps.editor.close = ["q"];
		c.keymaps.noteEditor.close = ["q"];
	});

	assert.equal(getMinimizedInputCommand(config, "\x1b"), "ignore");
	assert.equal(getMinimizedInputCommand(config, KITTY_ESC), "ignore");
});

// F14: while minimized, Enter always restores, also when global.dismiss is bound to Enter.
test("minimized: Enter restores when global.dismiss is remapped to enter", () => {
	const config = remapped((c) => {
		c.keymaps.global.dismiss = ["enter"];
		c.keymaps.main.confirm = ["c"];
		c.keymaps.editor.submit = ["ctrl+k"];
		c.keymaps.noteEditor.save = ["ctrl+k"];
	});

	assert.equal(getMinimizedInputCommand(config, "\r"), "restore");
	assert.equal(getMinimizedInputCommand(config, KITTY_ENTER), "restore");
});

// F14: Esc does nothing while minimized even when it is the minimize key.
test("minimized: Esc is ignored when global.minimize is remapped to esc", () => {
	const config = remapped((c) => {
		c.keymaps.global.minimize = ["esc"];
		c.keymaps.main.cancel = ["q"];
		c.keymaps.editor.close = ["q"];
		c.keymaps.noteEditor.close = ["q"];
		c.keymaps.settingsModal.close = ["q", "ctrl+c", "?"];
	});

	assert.equal(getMinimizedInputCommand(config, "\x1b"), "ignore");
});

// F14: other configured keys keep working while minimized: the minimize key restores, dismiss dismisses.
test("minimized: remapped minimize and dismiss keys other than Enter and Esc keep working", () => {
	const config = remapped((c) => {
		c.keymaps.global.dismiss = ["ctrl+d"];
		c.keymaps.global.minimize = ["ctrl+g"];
	});

	assert.equal(getMinimizedInputCommand(config, "\x04"), "dismiss");
	assert.equal(getMinimizedInputCommand(config, "\x07"), "restore");
	assert.equal(getMinimizedInputCommand(config, "\x03"), "ignore");
	assert.equal(getMinimizedInputCommand(config, "\r"), "restore");
	assert.equal(getMinimizedInputCommand(config, "\x1b"), "ignore");
});
