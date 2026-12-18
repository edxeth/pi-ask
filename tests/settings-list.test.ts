import assert from "node:assert/strict";
import test from "node:test";
import { type TuiMouseEvent, visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import type { AskConfig } from "../src/config/schema.ts";
import type { AskConfigNotice } from "../src/config/store.ts";
import { AskSettingsList, SETTINGS } from "../src/ui/settings-list.ts";

const WHITESPACE = /\s+/;
const SETTING_VALUE = /\[(?:on|off|resetall)\]/g;

const savedConfig: AskConfig = {
	shortcuts: DEFAULT_ASK_CONFIG.shortcuts,
	answer: {
		...DEFAULT_ASK_CONFIG.answer,
	},
	behaviour: {
		autoSubmitWhenAnsweredWithoutNotes: false,
		confirmDismissWhenDirty: true,
		doublePressReviewShortcuts: true,
		presentSingleAsMulti: false,
		showFooterHints: true,
	},
	keymaps: DEFAULT_ASK_CONFIG.keymaps,
	notifications: {
		channels: ["bell"],
		enabled: true,
	},
};

function plainTheme() {
	return {
		bg(_color: string, text: string) {
			return text;
		},
		fg(_color: string, text: string) {
			return text;
		},
	};
}

function createList(
	options: {
		notice?: AskConfigNotice;
		onClose?: () => void;
		onSave?: (config: AskConfig) => Promise<AskConfig>;
		savedConfig?: AskConfig;
		rows?: number;
	} = {}
) {
	const onClose =
		options.onClose ??
		(() => {
			// test callback intentionally unused
		});

	return new AskSettingsList(plainTheme(), {
		configPath: "/tmp/pi-ask.json",
		notice: options.notice,
		onClose,
		onSave: options.onSave ?? ((config) => Promise.resolve(config)),
		savedConfig: options.savedConfig ?? savedConfig,
		tui: {
			terminal: { rows: options.rows ?? 80 },
			requestRender() {
				// no-op in tests
			},
		},
	});
}

/** The overlay's title row names the extension. */
function hasTitleRow(lines: string[]): boolean {
	return lines.some(
		(line) => line.replace(/[\s│┃┌┐└┘─]/g, "") === "@fasalzein/pi-ask"
	);
}

test("settings list renders behaviour settings and config path", () => {
	const list = createList();
	const text = list.render(72).join("\n");

	assert(text.includes("┌"));
	assert(!text.includes("╭"));
	assert(hasTitleRow(text.split("\n")));
	assert(text.includes("Live settings"));
	assert(text.includes("Defaults for future asks"));
	assert(text.includes("Auto-submit when answered without notes"));
	assert(text.includes("[off]"));
	assert(text.includes("Confirm dismiss when dirty"));
	assert(text.includes("Present single-select as multi-select"));
	assert(text.includes("on"));
	assert(text.includes("Edit this config file to customize"));
	assert(text.includes("keymaps"));
	assert(text.includes("notifications"));
	assert(text.includes("extraction settings"));
	assert(text.includes("/tmp/pi-ask.json"));
	assert(text.includes("Esc / Ctrl+C / ? to close"));
	assert.equal(text.includes("Esc to cancel"), false);
	assert.equal(text.includes("Keymaps"), false);
	assert.equal(text.includes("Ctrl+S"), false);
	assert.equal(text.includes("Saved"), false);
});

test("settings list stays within narrow render width", () => {
	const list = createList();
	const lines = list.render(28);

	assert(lines.every((line) => visibleWidth(line) <= 28));
	const text = lines.join("\n");
	assert(text.includes("/tmp/pi-ask"));
	assert(text.includes("n"));
});

test("settings list saves behaviour changes immediately without success feedback", async () => {
	let saved: AskConfig | undefined;

	const list = createList({
		onSave: (config) => {
			saved = config;

			return Promise.resolve(config);
		},
	});

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));

	const text = list.render(72).join("\n");
	assert.equal(saved?.behaviour.autoSubmitWhenAnsweredWithoutNotes, true);
	assert.equal(saved?.behaviour.confirmDismissWhenDirty, true);
	assert.equal(saved?.behaviour.doublePressReviewShortcuts, true);
	assert.equal(saved?.behaviour.presentSingleAsMulti, false);
	assert.equal(saved?.behaviour.showFooterHints, true);
	assert.equal(text.includes("Saved"), false);
});

test("settings list shows save failures and reverts the toggle", async () => {
	const list = createList({
		onSave: () => Promise.reject(new Error("disk nope")),
	});

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));

	const text = list.render(72).join("\n");
	assert(text.includes("disk nope"));
	assert(text.includes("Auto-submit when answered without notes"));
	assert(text.includes("[off]"));
});

test("settings list renders load warnings", () => {
	const list = createList({
		notice: {
			kind: "warning",
			text: "Unable to save ask config; edit it manually.",
		},
	});

	const text = list.render(72).join("\n");

	assert(text.includes("Unable to save ask config; edit it manually."));
});

test("settings list clears load warnings after successful save", async () => {
	const list = createList({
		notice: {
			kind: "warning",
			text: "Unable to save ask config; edit it manually.",
		},
	});

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));

	const text = list.render(72).join("\n");

	assert.equal(
		text.includes("Unable to save ask config; edit it manually."),
		false
	);
});

test("settings list uses configured navigation and close keys", async () => {
	let saved: AskConfig | undefined;

	const customConfig: AskConfig = {
		...savedConfig,
		keymaps: {
			...savedConfig.keymaps,
			settingsModal: {
				...savedConfig.keymaps.settingsModal,
				nextOption: ["j"],
				previousOption: ["k"],
				toggle: ["x"],
				close: ["q"],
			},
		},
	};

	const list = createList({
		onSave: (config) => {
			saved = config;

			return Promise.resolve(config);
		},
		savedConfig: customConfig,
	});

	list.handleInput("j");
	list.handleInput("x");
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(saved?.behaviour.confirmDismissWhenDirty, false);
});

test("settings list resets config to defaults after double press", async () => {
	let saveCount = 0;
	let saved: AskConfig | undefined;

	const customConfig: AskConfig = {
		...savedConfig,
		behaviour: {
			...savedConfig.behaviour,
			autoSubmitWhenAnsweredWithoutNotes: true,
			showFooterHints: false,
		},
		notifications: {
			...savedConfig.notifications,
			enabled: false,
		},
	};

	const list = createList({
		onSave: (config) => {
			saveCount += 1;
			saved = config;

			return Promise.resolve(config);
		},
		savedConfig: customConfig,
	});

	list.handleInput("\x1b[A");
	list.handleInput(" ");
	assert.equal(saveCount, 0);
	assert(list.render(72).join("\n").includes("[confirm reset]"));

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(saveCount, 1);
	assert.deepEqual(saved, DEFAULT_ASK_CONFIG);
});

test("settings list closes with configured keys and dispose idempotently", () => {
	let closed = 0;

	const list = createList({
		onClose: () => {
			closed += 1;
		},
	});

	list.handleInput("?");
	list.handleInput("\u0003");
	list.dispose();
	assert.equal(closed, 1);
});

test("settings keeps the close hint and focused setting visible on a short terminal", () => {
	const list = createList({ rows: 12 });
	const first = list.render(72);
	assert(first.length <= 10);
	assert(first.join("\n").includes("Auto-submit when answered without notes"));
	assert(first.join("\n").includes("Esc / Ctrl+C / ? to close"));
	assert(first.at(-1)?.includes("└"));

	// ↑ scrolls up to the top first (edge rule), then wraps to reset.
	for (let press = 0; press < 10; press++) {
		list.handleInput("\x1b[A");

		if (list.render(72).join("\n").includes("▶ Reset config")) {
			break;
		}
	}

	const last = list.render(72);
	assert(last.length <= 10);
	assert(last.join("\n").includes("[reset all]"));
	assert(last.join("\n").includes("Esc / Ctrl+C / ? to close"));
	assert(last.at(-1)?.includes("└"));
});

test("settings stays inside a narrow, short viewport", () => {
	const list = createList({ rows: 16 });
	list.handleInput("\x1b[A");
	const lines = list.render(28);
	assert(lines.length <= 14);
	assert(lines.every((line) => visibleWidth(line) <= 28));
	assert(lines.join("\n").includes("reset all"));
	assert(lines.join("\n").includes("Esc / Ctrl+C / ?"));
	assert(lines.join("\n").includes("close"));
});

test("short settings shows a save failure while reverting the focused toggle", async () => {
	const list = createList({
		rows: 12,
		onSave: () => Promise.reject(new Error("disk nope")),
	});

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));
	const lines = list.render(72);
	const text = lines.join("\n");
	assert(lines.length <= 10);
	assert(text.includes("Auto-submit when answered without notes"));
	assert(text.includes("[off]"));
	assert(text.includes("disk nope"));
	assert(text.includes("Esc / Ctrl+C / ? to close"));
});

const SETTING_ROW_LABELS = [
	"Auto-submit when answered",
	"Confirm dismiss when dirty",
	"Double-press review shortcuts",
	"Notifications",
	"Show footer hints",
	"Present single-select as multi-select",
	"Reset config to defaults",
];

const FOOTER_TEXT = "Enter / Space to change";
const SCROLL_COUNT = /[↑↓] \d+ *│$/;
const BELOW_COUNT = /↓ \d+ *│$/;
const THUMB = /┃│$/;

const LAYOUT_CASES = [
	{ width: 100, rows: 40 },
	{ width: 50, rows: 40 },
	{ width: 100, rows: 16 },
	{ width: 50, rows: 16 },
];

function innerText(line: string): string {
	return line.slice(1, -1);
}

function isBlank(line: string): boolean {
	return innerText(line).trim() === "";
}

/** The form's scroll cue: a scrollbar thumb and a `↓ N` / `↑ N` count on the hint row. */
function hasScrollCue(lines: string[]): boolean {
	return (
		lines.some((line) => THUMB.test(line)) &&
		lines.some((line) => SCROLL_COUNT.test(line))
	);
}

function visibleSettingCount(lines: string[]): number {
	const text = lines.join("\n");

	// A label may wrap, so its first two words identify its row.
	return SETTING_ROW_LABELS.filter((label) =>
		text.includes(label.split(" ").slice(0, 2).join(" "))
	).length;
}

for (const { width, rows } of LAYOUT_CASES) {
	test(`settings pads the cursor one column from the border at ${width}x${rows}`, () => {
		const list = createList({ rows });
		const first = list.render(width);
		assert(first.some((line) => line.startsWith("│ ▶ Auto-submit")));
		list.handleInput("\x1b[B");
		const second = list.render(width);
		assert(second.some((line) => line.startsWith("│   Auto-submit")));
		assert(second.some((line) => line.startsWith("│ ▶ Confirm dismiss")));

		for (const line of [...first, ...second]) {
			assert.equal(line.startsWith("│▶"), false);
			assert(visibleWidth(line) <= width);
		}
	});

	test(`settings never shows more than two blank lines in a row at ${width}x${rows}`, () => {
		const list = createList({ rows });

		for (const step of SETTING_ROW_LABELS.keys()) {
			const lines = list.render(width);
			let run = 0;

			for (const line of lines) {
				run = isBlank(line) ? run + 1 : 0;
				assert(run <= 2, `step ${step}: blank run of ${run}`);
			}

			list.handleInput("\x1b[B");
		}
	});
}

for (const width of [100, 50]) {
	// Replaces the fixed overlay height: DESIGN.md Settings view shows every description in full, so the height follows the focused description.
	// Rows 60: with every description shown, the list needs more rows at width 50.
	test(`tall settings shows every setting and one blank line before the footer as focus moves at width ${width}`, () => {
		const list = createList({ rows: 60 });

		for (let index = 0; index < SETTING_ROW_LABELS.length; index++) {
			const lines = list.render(width);
			const footer = lines.findIndex((line) => line.includes(FOOTER_TEXT));
			assert(isBlank(lines[footer - 1] ?? ""));
			assert(!isBlank(lines[footer - 2] ?? ""));
			assert.equal(hasScrollCue(lines), false);
			assert.equal(visibleSettingCount(lines), SETTING_ROW_LABELS.length);
			list.handleInput("\x1b[B");
		}
	});

	// The cue rows gave way to the form's scroll cue (DESIGN.md: no indicator rows).
	test(`short settings cues the settings hidden below at width ${width}`, () => {
		const lines = createList({ rows: 16 }).render(width);
		const hidden = SETTING_ROW_LABELS.length - visibleSettingCount(lines);
		assert(lines.length <= 14);
		assert(hidden > 0);
		assert(hasScrollCue(lines));
		assert(lines.some((line) => BELOW_COUNT.test(line)));
		assert(hasTitleRow(lines));
	});
}

for (const width of [80, 50]) {
	test(`short settings keeps the focused row visible while focus moves at width ${width}`, () => {
		const list = createList({ rows: 16 });

		for (const [step, label] of SETTING_ROW_LABELS.entries()) {
			const lines = list.render(width);
			const text = lines.join("\n");
			assert(lines.length <= 14, `step ${step} height`);
			assert(text.includes(FOOTER_TEXT.slice(0, 12)), `step ${step} footer`);
			assert(
				lines.some((line) =>
					line.startsWith(`│ ▶ ${label.split(" ").slice(0, 2).join(" ")}`)
				),
				`step ${step} focus on ${label}`
			);
			assert(hasScrollCue(lines), `step ${step} scroll cue`);
			list.handleInput("\x1b[B");
		}
	});
}

// DESIGN.md Settings view: every description in full, no line cap and no "…"; the view scrolls.
test("settings shows every word of each focused description at narrow widths", () => {
	for (const width of [40, 46]) {
		const list = createList({ rows: 60 });

		for (const setting of SETTINGS) {
			const text = list.render(width).join(" ");
			assert(!text.includes("…"), `${setting.label} at ${width}`);

			for (const word of setting.description
				.split(WHITESPACE)
				.filter(Boolean)) {
				assert(text.includes(word), `${setting.label} at ${width}: ${word}`);
			}

			list.handleInput("\x1b[B");
		}
	}
});

// Requirement (DESIGN.md minimize key): the settings view lists the minimize
// key, following the configured key, read-only and in full at narrow widths.
test("settings view lists the minimize key with its configured label", () => {
	const text = (list: AskSettingsList, width: number) =>
		list
			.render(width)
			.map((line) => line.replace(/[│┃]/g, " ").trim())
			.join(" ")
			.replace(/\s+/g, " ");

	assert(text(createList(), 72).includes("Minimize / restore: Alt+? / Alt+/"));
	assert(text(createList(), 72).includes("Full height / half height: Alt+M"));
	// At width 28 the row is reached by scrolling down with ↓.
	const narrow = createList();
	let narrowText = text(narrow, 28);

	for (let press = 0; press < 40 && !narrowText.includes("Minimize"); press++) {
		narrow.handleInput("\x1b[B");
		narrowText = text(narrow, 28);
	}

	assert(narrowText.includes("Minimize / restore: Alt+?"));

	const custom = {
		...savedConfig,
		keymaps: {
			...savedConfig.keymaps,
			global: { ...savedConfig.keymaps.global, minimize: ["ctrl+g"] },
		},
	};

	assert(
		text(createList({ savedConfig: custom }), 72).includes(
			"Minimize / restore: Ctrl+G"
		)
	);
});

// Requirement: an empty minimize binding reads as unbound, never as a dangling label.
test("settings view names an unbound minimize key", () => {
	const unbound = {
		...savedConfig,
		keymaps: {
			...savedConfig.keymaps,
			global: { ...savedConfig.keymaps.global, minimize: [] },
		},
	};

	const text = createList({ savedConfig: unbound })
		.render(72)
		.map((line) => line.replace(/[│┃]/g, " ").trim())
		.join(" ")
		.replace(/\s+/g, " ");

	assert(text.includes("Minimize / restore: unbound"), text);
});

// F4: below 26 columns the settings overlay follows the real width: no line is wider, nothing is cut.
test("settings overlay fits every width of 2 or more without cutting a label", () => {
	for (const width of [2, 3, 4, 6, 8, 12, 20, 25]) {
		// A tall terminal shows the whole overlay at once; a short one scrolls it.
		const whole = createList({ rows: 5000 }).render(width);
		const short = createList({ rows: 20 });
		const frames = [whole];

		for (let press = 0; press < 40; press++) {
			frames.push(short.render(width));
			short.handleInput("\x1b[B");
		}

		for (const line of frames.flat()) {
			assert.ok(
				visibleWidth(line) <= width,
				`width ${width}: ${JSON.stringify(line)}`
			);
			assert.ok(
				!(line.includes("...") || line.includes("…")),
				`width ${width}: ${JSON.stringify(line)}`
			);
		}

		// The value sits after the first label row, so values are dropped before matching labels.
		const compact = whole
			.join("")
			.replace(/[\s│┃┌┐└┘─▶]/g, "")
			.replace(SETTING_VALUE, "");

		for (const setting of SETTINGS) {
			assert.ok(
				compact.includes(setting.label.replace(/\s/g, "")),
				`width ${width}: ${setting.label}`
			);
			assert.ok(
				compact.includes(setting.description.replace(/\s/g, "")),
				`width ${width}: ${setting.description}`
			);
		}

		// The title is the overlay's first content, wrapped but whole.
		assert.ok(compact.startsWith("@fasalzein/pi-ask"), `width ${width}: title`);
		assert.ok(
			compact.includes("Minimize/restore:Alt+?"),
			`width ${width}: minimize row`
		);
	}
});

// Phone and short sizes from DESIGN.md as [name, terminal rows, overlay width]:
// the overlay is 80% of the terminal's columns.
const SETTINGS_SIZES = [
	["46x33", 33, 36],
	["46x18", 18, 36],
	["98x10", 10, 78],
	["69x10", 10, 55],
] as const;

const DOWN = "\x1b[B";
const UP = "\x1b[A";
const BAR_GLYPH = /[│┃]/;

/** Words of one frame, without borders and the scrollbar. */
function frameWords(lines: string[]): string[] {
	return lines
		.map((line) => line.replace(/[│┃┌┐└┘─]/g, " "))
		.join(" ")
		.split(WHITESPACE)
		.filter(Boolean);
}

/** One frame's rows as plain text, borders and scrollbar removed. */
function frameRows(lines: string[]): string[] {
	return lines.map((line) => line.replace(/[│┃]/g, " ").trim());
}

// Owner rule "Everything is shown in full, always": plain ↑ ↓ alone reach
// every setting label, every word of every description and the minimize row.
for (const [name, rows, width] of SETTINGS_SIZES) {
	test(`settings ↑ ↓ reach every label, description and the minimize row at ${name}`, () => {
		const list = createList({ rows });
		const seen = new Set<string>();
		let minimizeRow = false;

		const record = (lines: string[]) => {
			for (const word of frameWords(lines)) {
				seen.add(word);
			}

			minimizeRow ||= frameRows(lines).some((row) =>
				row.includes("Minimize / restore: Alt+?")
			);
			assert(lines.every((line) => visibleWidth(line) <= width));
		};

		record(list.render(width));

		for (let press = 0; press < 60; press++) {
			list.handleInput(DOWN);
			record(list.render(width));
		}

		for (let press = 0; press < 60; press++) {
			list.handleInput(UP);
			record(list.render(width));
		}

		const expected = SETTINGS.flatMap((setting) => [
			...setting.label.split(WHITESPACE),
			...setting.description.split(WHITESPACE),
		]);

		const missing = expected.filter((word) => !seen.has(word));
		assert.deepEqual(missing, [], `${name}: unreachable words`);
		assert(minimizeRow, `${name}: minimize row unreachable`);
	});
}

// Settings follow the form's scroll model: a scrollbar while content
// overflows, with one blank column between the text and the bar.
test("settings scroll region keeps a blank column before its scrollbar", () => {
	const width = 36;
	const list = createList({ rows: 18 });
	let barRows = 0;

	for (let press = 0; press < 20; press++) {
		for (const line of list.render(width)) {
			const cells = Array.from(line);

			// Bordered row: │ inner │, the bar is the last inner column.
			if (cells.length !== width || !BAR_GLYPH.test(cells[width - 2] ?? "")) {
				continue;
			}

			barRows++;
			assert.equal(cells[width - 3], " ", JSON.stringify(line));
		}

		list.handleInput(DOWN);
	}

	assert(barRows > 0, "no scrollbar rows");
});

// Focus-follow: the focused setting's block (label and description) is in view.
test("settings keep the focused setting's label and description in view at 46x33", () => {
	const list = createList({ rows: 33 });
	let previous = "";

	for (let press = 0; press < 40; press++) {
		const lines = list.render(36);
		const focus = frameRows(lines).find((row) => row.startsWith("▶")) ?? "";

		if (focus && focus !== previous) {
			const setting = SETTINGS.find((item) =>
				focus.includes(item.label.split(" ")[0] ?? "")
			);

			assert(setting, focus);
			const words = new Set(frameWords(lines));

			for (const word of setting.description.split(WHITESPACE)) {
				assert(words.has(word), `${setting.label}: ${word}`);
			}
		}

		previous = focus;
		list.handleInput(DOWN);
	}
});

// Arrow edge rule: ↓ on the last setting scrolls down to the minimize row
// before focus wraps; ↑ on the first scrolls up to the config notice.
test("settings ↓ on the last setting and ↑ on the first scroll before moving at 69x10", () => {
	const width = 55;
	const list = createList({ rows: 10 });
	const text = () => frameRows(list.render(width)).join("\n");
	// The view opens at the top; ↓ scrolls through the first block, then moves on.
	assert(text().includes("Edit this config"), "opens at the top");
	list.handleInput(DOWN);
	list.handleInput(DOWN);
	list.handleInput(UP);
	assert(text().includes("▶ Auto-submit"), "back on the first setting");
	assert(!text().includes("Edit this config"), "notice scrolled out");

	for (
		let press = 0;
		press < 10 && !text().includes("Edit this config");
		press++
	) {
		list.handleInput(UP);
		assert(!text().includes("▶ Reset config"), "focus stays on the first");
	}

	assert(text().includes("Edit this config"), "↑ on the first scrolls up");
	list.handleInput(UP); // At the top, ↑ wraps to the reset action, the last setting.
	assert(text().includes("▶ Reset config"));
	assert(!text().includes("Minimize / restore"), "minimize row starts hidden");

	for (
		let press = 0;
		press < 10 && !text().includes("Minimize / restore");
		press++
	) {
		list.handleInput(DOWN);
		assert(
			!text().includes("▶ Auto-submit"),
			"focus stays on the reset action"
		);
	}

	assert(text().includes("Minimize / restore: Alt+?"));
});

// Very short forms drop the rules, as the main form does.
test("settings drop the top and bottom rules below 10 rows", () => {
	const lines = createList({ rows: 10 }).render(55);
	assert(lines.length <= 8);
	assert(!lines.join("\n").includes("┌"));
	assert(!lines.join("\n").includes("└"));
	assert(createList({ rows: 18 }).render(36).at(-1)?.includes("└"));
});

// The wheel scrolls the settings region, like the form's.
test("settings wheel scrolls the region and stops at its end", () => {
	const list = createList({ rows: 18 });
	const first = list.render(36).join("\n");
	assert(!first.includes("Minimize / restore"));

	const wheel = (wheelDelta: number) => {
		const event: TuiMouseEvent = {
			alt: false,
			button: "none",
			ctrl: false,
			height: 18,
			screenX: 0,
			screenY: 0,
			shift: false,
			type: "wheel",
			wheelDelta,
			width: 36,
			x: 0,
			y: 0,
		};

		return list.handleMouse(event);
	};

	let handled = 0;

	for (let step = 0; step < 100 && wheel(3); step++) {
		handled++;
	}

	assert(handled > 0);
	assert(list.render(36).join("\n").includes("Minimize / restore: Alt+?"));
	assert.equal(wheel(3), undefined);
	assert(wheel(-3));
});
