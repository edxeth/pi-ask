import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { AskConfigStore, getAskConfigStore } from "../src/config/store.ts";
import type { AskParams, AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { DIRTY_DISMISS_NOTICE } from "../src/ui/dismiss-guard.ts";
import { getReviewShortcutHint } from "../src/ui/review-shortcuts.ts";
import type { Theme } from "../src/ui/render-types.ts";
import { AskSettingsList, SETTINGS } from "../src/ui/settings-list.ts";
import { execResult } from "./pi-host-fakes.ts";

// SAFETY: the form and AskSettingsList read only fg, bg and bold of their theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as Theme;

const DOWN = "\u001b[B";
const UP = "\u001b[A";
const CTRL_C = "\u0003";
const MINIMIZE = "\u001b?";
const WHITESPACE = /\s+/;
const FRAME_GLYPHS = /[│┃┌┐└┘─▶]/g;

/** Distinct tokens: no token is a prefix or substring of another. */
const tokens = (count: number, stem: string) =>
	Array.from({ length: count }, (_, index) => `${stem}${index}z`);

interface TestComponent {
	focused?: boolean;
	handleInput(data: string): void;
	render(width: number): string[];
}

interface FakeTui {
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

/** The `ctx.ui.custom` factory as these tests call it: a TUI fake, no keybindings. */
type FlowFactory = (
	tui: FakeTui,
	flowTheme: Theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => TestComponent;

async function startFlow(
	params: AskParams,
	rows: number,
	columns: number,
	configNotice?: string
) {
	const store = getAskConfigStore();
	store.setConfig({
		...DEFAULT_ASK_CONFIG,
		notifications: { ...DEFAULT_ASK_CONFIG.notifications, enabled: false },
	});

	if (configNotice) {
		// Test seam: the next load reports a warning, as the store does after reading the file.
		const { config } = await store.ensureLoaded();

		store.ensureLoaded = async () => {
			store.ensureLoaded = AskConfigStore.prototype.ensureLoaded;

			return { config, notice: { kind: "warning", text: configNotice } };
		};
	}

	let component: TestComponent | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					component = factory(
						{
							terminal: { rows, columns },
							requestRender() {
								/* no paint loop */
							},
						},
						theme,
						{},
						resolve
					);
				});
			},
		},
	};

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional).
		// Its form reads only terminal, children and requestRender of the TUI and fg, bg
		// and bold of the theme, and schema-checks the keybindings; its factory returns
		// the ask component, which has handleInput and handleMouse.
		ctx as never,
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);
	component.focused = true;
	component.render(columns);

	return { component, flow };
}

async function finish(component: TestComponent, flow: Promise<unknown>) {
	component.handleInput(CTRL_C);
	component.handleInput(CTRL_C);
	await flow;
}

const compact = (text: string) =>
	text.replace(FRAME_GLYPHS, "").replace(/\s/g, "");

const frameWords = (lines: string[]) =>
	lines.join(" ").replace(FRAME_GLYPHS, " ").split(WHITESPACE).filter(Boolean);

const type = (component: TestComponent, text: string) => {
	for (const char of text) {
		component.handleInput(char);
	}
};

const manyLongOptions: AskParams = {
	questions: [
		{
			id: "q",
			prompt: "Which plan should we take for the migration of the database?",
			options: Array.from({ length: 6 }, (_, index) => ({
				value: `v${index}`,
				label: `Option ${index} with a fairly long label`,
				description: "A description that wraps over more than one row here.",
			})),
		},
	],
};

const oneOption: AskParams = {
	questions: [
		{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
	],
};

/**
 * Whether the frame shows the notice: all of it, or, when the scroll region
 * is shorter than the notice, its first words.
 */
function showsNotice(frame: string[], notice: string, whole: boolean): boolean {
	const text = compact(frame.join(""));

	if (whole) {
		return text.includes(compact(notice));
	}

	return text.includes(compact(notice.split(" ").slice(0, 1).join("")));
}

// Layout F13 (P0): a confirmation notice is visible in the frame where it first appears.
for (const [columns, rows] of [
	[20, 18],
	[46, 18],
	[69, 10],
	[46, 3],
	[46, 2],
	[20, 3],
] as const) {
	test(`the dirty-dismiss warning shows in the first frame after Ctrl+C in an open editor at ${columns}x${rows}`, async () => {
		for (const params of [oneOption, manyLongOptions]) {
			const { component, flow } = await startFlow(params, rows, columns);
			// The number of "Type your own" opens its editor.
			component.handleInput(String(params.questions[0].options.length + 1));
			component.render(columns);
			type(component, "typed");
			component.render(columns);
			component.handleInput(CTRL_C);
			const frame = component.render(columns);
			assert.ok(
				showsNotice(frame, DIRTY_DISMISS_NOTICE, rows >= 10),
				JSON.stringify(frame)
			);
			await finish(component, flow);
		}
	});

	test(`the dirty-dismiss warning shows in the first frame after Ctrl+C from the minimized bar at ${columns}x${rows}`, async () => {
		const { component, flow } = await startFlow(manyLongOptions, rows, columns);
		component.handleInput("7");
		component.render(columns);
		type(component, "typed");
		component.render(columns);
		component.handleInput(MINIMIZE);
		component.render(columns);
		component.handleInput(CTRL_C);
		const frame = component.render(columns);
		assert.ok(
			showsNotice(frame, DIRTY_DISMISS_NOTICE, rows >= 10),
			JSON.stringify(frame)
		);
		await finish(component, flow);
	});
}

// Layout F13 (P0): review's double-press prompt is visible in the frame where it first appears.
for (const [columns, rows] of [
	[15, 18],
	[20, 18],
	[46, 18],
	[46, 3],
] as const) {
	test(`review's press-again prompt shows in the first frame after its first press at ${columns}x${rows}`, async () => {
		const questions = Array.from({ length: 5 }, (_, index) => ({
			id: `q${index}`,
			label: `Q${index}`,
			prompt: "Pick",
			options: [{ value: "a", label: "A" }],
		}));

		const { component, flow } = await startFlow({ questions }, rows, columns);

		for (let press = 0; press < 5; press++) {
			component.handleInput("\t");
			component.render(columns);
		}

		component.handleInput("1");
		const frame = component.render(columns);
		assert.ok(
			showsNotice(frame, getReviewShortcutHint(0), rows >= 10),
			JSON.stringify(frame)
		);
		await finish(component, flow);
	});
}

/** Every word the form shows over a walk with plain arrows: down, then up. */
function walkWithArrows(
	component: TestComponent,
	columns: number,
	presses: number
): Set<string> {
	const seen = new Set<string>();

	const record = () => {
		const frame = component.render(columns);

		for (const line of frame) {
			assert.ok(visibleWidth(line) <= columns, JSON.stringify(line));
		}

		for (const word of frameWords(frame)) {
			seen.add(word);
		}
	};

	record();

	for (let press = 0; press < presses; press++) {
		component.handleInput(DOWN);
		record();
	}

	for (let press = 0; press < presses; press++) {
		component.handleInput(UP);
		record();
	}

	return seen;
}

// Layout F17: plain ↓ reaches content after an auto-opened last "Type your own" editor.
for (const [columns, rows] of [
	[20, 18],
	[46, 18],
	[46, 3],
] as const) {
	test(`plain arrows reach the key hints and notices after an auto-opened editor at ${columns}x${rows}`, async () => {
		const notice = tokens(30, "n").join(" ");
		// Expected: every word the editor state shows on a terminal tall enough for all of it.
		const tall = await startFlow(oneOption, 400, columns, notice);
		tall.component.handleInput(DOWN);
		const expected = frameWords(tall.component.render(columns));
		assert.ok(expected.includes("n29z"));
		await finish(tall.component, tall.flow);

		const { component, flow } = await startFlow(
			oneOption,
			rows,
			columns,
			notice
		);

		const seen = walkWithArrows(component, columns, 100);
		const missing = expected.filter((word) => !seen.has(word));
		assert.deepEqual(missing, [], `${columns}x${rows}: unreachable words`);
		await finish(component, flow);
	});
}

// Layout F17: inside the editor the arrows still move the cursor between lines.
test("↑ in a multi-line editor moves the cursor before any scrolling", async () => {
	const { component, flow } = await startFlow(oneOption, 18, 20);
	component.handleInput(DOWN);
	component.render(20);
	type(component, "ab");
	component.handleInput("\n");
	type(component, "cd");
	component.render(20);
	component.handleInput(UP);
	component.render(20);
	type(component, "X");
	const frame = compact(component.render(20).join(""));
	assert.ok(frame.includes("abX"), frame);
	await finish(component, flow);
});

// Layout F17: ↑ brings the editor back after ↓ scrolled past it, and typing still reaches it.
test("↑ after ↓ scrolled past an open editor scrolls back to it", async () => {
	const notice = tokens(30, "n").join(" ");
	const { component, flow } = await startFlow(oneOption, 18, 20, notice);
	component.handleInput(DOWN);
	component.render(20);
	let end = false;

	for (let press = 0; press < 20 && !end; press++) {
		component.handleInput(DOWN);
		end = frameWords(component.render(20)).includes("n29z");
	}

	assert.ok(end, "↓ never reached the notice's end");
	let back = false;

	for (let press = 0; press < 20 && !back; press++) {
		component.handleInput(UP);
		back = compact(component.render(20).join("")).includes("Typeyourown");
	}

	assert.ok(back, "the editor's option never came back into view");
	type(component, "QQ");
	assert.ok(compact(component.render(20).join("")).includes("QQ"));
	await finish(component, flow);
});

// Layout F18: real arrows through the controller reach every notice token at short heights; the
// pinned header keeps the title's start on one row.
for (const [columns, rows] of [
	[46, 18],
	[20, 18],
	[46, 3],
] as const) {
	test(`plain arrows reach every word of a long notice beside a long title at ${columns}x${rows}`, async () => {
		const title = tokens(90, "t");
		const notice = tokens(40, "n");
		const label = tokens(30, "l");

		const params: AskParams = {
			title: title.join(" "),
			questions: [
				{
					id: "q",
					label: label.join(" "),
					prompt: "Pick",
					options: [{ value: "a", label: "A" }],
				},
			],
		};

		const { component, flow } = await startFlow(
			params,
			rows,
			columns,
			notice.join(" ")
		);

		const seen = walkWithArrows(component, columns, 200);

		const missing = [title[0] ?? "", ...notice].filter(
			(word) => !seen.has(word)
		);

		assert.deepEqual(missing, [], `${columns}x${rows}: unreachable words`);
		await finish(component, flow);
	});
}

// Layout F18: at narrow widths plain arrows reach every label, description and the prompt.
for (const [columns, rows] of [
	[10, 6],
	[12, 6],
	[16, 4],
] as const) {
	test(`plain arrows reach every word of a narrow form at ${columns}x${rows}`, async () => {
		const descriptions = tokens(6, "d");

		const params: AskParams = {
			title: "Title",
			questions: [
				{
					id: "q",
					label: "Q",
					prompt: "Pick",
					options: [
						{
							value: "a",
							label: "Alpha",
							description: descriptions.slice(0, 3).join(" "),
						},
						{
							value: "b",
							label: "Beta",
							description: descriptions.slice(3).join(" "),
						},
					],
				},
			],
		};

		const { component, flow } = await startFlow(params, rows, columns);
		const seen = walkWithArrows(component, columns, 60);

		const missing = ["Pick", "Alpha", "Beta", ...descriptions].filter(
			(word) => !seen.has(word)
		);

		assert.deepEqual(missing, [], `${columns}x${rows}: unreachable words`);
		await finish(component, flow);
	});
}

function createSettings(rows: number, notice?: string) {
	return new AskSettingsList(theme, {
		configPath: "/tmp/pi-ask.json",
		notice: notice ? { kind: "warning", text: notice } : undefined,
		onClose() {
			// not closed in these tests
		},
		onSave: (config) => Promise.resolve(config),
		savedConfig: DEFAULT_ASK_CONFIG,
		tui: {
			terminal: { rows },
			requestRender() {
				// no paint loop
			},
		},
	});
}

/** The overlay's rows: pi gives it 90% of the terminal with a 1-row margin. */
const overlayBudget = (rows: number) =>
	Math.max(1, Math.min(Math.floor(rows * 0.9), rows - 2));

// Keymap F13 / layout F15: notices count toward the settings overlay's height budget.
test("settings with a long load notice never render more rows than the overlay budget", () => {
	const notice = tokens(60, "n").join(" ");

	for (const width of [2, 3, 4, 8, 10, 20, 37, 60]) {
		for (const rows of [3, 4, 6, 10, 18, 20]) {
			const list = createSettings(rows, notice);

			for (let press = 0; press < 80; press++) {
				const frame = list.render(width);
				assert.ok(
					frame.length <= overlayBudget(rows),
					`${width}x${rows}: ${frame.length} rows`
				);

				for (const line of frame) {
					assert.ok(visibleWidth(line) <= width, JSON.stringify(line));
				}

				list.handleInput(DOWN);
			}
		}
	}
});

// Keymap F13 / layout F15: a notice that does not fit scrolls and plain arrows reach it.
for (const [width, rows] of [
	[10, 20],
	[37, 18],
	[60, 10],
] as const) {
	test(`settings ↑ ↓ reach every word of a long load notice at ${width}x${rows}`, () => {
		const notice = tokens(60, "n");
		const list = createSettings(rows, notice.join(" "));
		const seen = new Set<string>();

		const record = () => {
			for (const word of frameWords(list.render(width))) {
				seen.add(word);
			}
		};

		record();

		for (let press = 0; press < 150; press++) {
			list.handleInput(DOWN);
			record();
		}

		for (let press = 0; press < 150; press++) {
			list.handleInput(UP);
			record();
		}

		const missing = notice.filter((word) => !seen.has(word));
		assert.deepEqual(missing, [], `${width}x${rows}: unreachable notice words`);
	});
}

// Layout F18: on a narrow, short overlay plain arrows reach every label and description word.
for (const width of [20, 25]) {
	test(`narrow settings ↑ ↓ reach every label and description word at width ${width}`, () => {
		const list = createSettings(20);
		const seen = new Set<string>();

		const record = () => {
			for (const word of frameWords(list.render(width))) {
				seen.add(word);
			}
		};

		record();

		for (const key of [DOWN, UP]) {
			for (let press = 0; press < 200; press++) {
				list.handleInput(key);
				record();
			}
		}

		// Expected: every word of the whole overlay on a terminal tall enough for all of it.
		const expected = frameWords(createSettings(5000).render(width));
		assert.ok(expected.length > SETTINGS.length * 3);
		const missing = expected.filter((word) => !seen.has(word));
		assert.deepEqual(missing, [], `width ${width}: unreachable words`);
	});
}

// Keymap F13 / layout F15: a save error counts toward the budget too.
test("settings with a save error and a load notice stay within the overlay budget", async () => {
	const list = new AskSettingsList(theme, {
		configPath: "/tmp/pi-ask.json",
		notice: { kind: "warning", text: tokens(30, "n").join(" ") },
		onClose() {
			// not closed here
		},
		onSave: () => Promise.reject(new Error(tokens(30, "e").join(" "))),
		savedConfig: DEFAULT_ASK_CONFIG,
		tui: {
			terminal: { rows: 12 },
			requestRender() {
				// no paint loop
			},
		},
	});

	list.handleInput(" ");
	await new Promise((resolve) => setImmediate(resolve));

	for (const width of [12, 30]) {
		const frame = list.render(width);
		assert.ok(frame.length <= overlayBudget(12), `${width}: ${frame.length}`);
	}
});
