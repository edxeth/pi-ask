import assert from "node:assert/strict";
import test from "node:test";
import {
	type KeybindingDefinitions,
	type KeybindingsManager,
	TUI_KEYBINDINGS,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getKeyVariants } from "../src/constants/keymaps.ts";
import { createInitialState } from "../src/state/create.ts";
import { getFormRowBudget } from "../src/state/form-layout.ts";
import { moveOption, moveTab } from "../src/state/transitions.ts";
import { FULLSCREEN_TRANSCRIPT_ACTIONS } from "../src/ui/controller.ts";
import type { AskParams, AskQuestionInput } from "../src/types.ts";
import { getInputCommand } from "../src/ui/input.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import { execResult, useHalfHeight } from "./pi-host-fakes.ts";

const COUNT_ABOVE_IN_REGION = /↑ \d+ [│┃]$/;
const SETTINGS_COUNT_IN_REGION = /settings\s*↑ \d+ [│┃]$/;
const PREVIEW_LINE_NUMBER = / line (\d+) /;

// SAFETY: the render paths under test call only fg, bg and bold on the theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as never;

// SAFETY: renderAskScreen reads only getText and render from the editor.
const editor = { getText: () => "", render: () => [] } as never;
const COUNT_BELOW = /↓ (\d+)$/;
const COUNT_ABOVE = /↑ (\d+)$/;
const ANY_COUNT = /[↑↓] \d+$/;
const OPTION_ROW = /^ {1,3}[▶ ] ?\d+\./;

const params = {
	title: "Demo",
	questions: [
		{
			id: "q",
			prompt: "Choose",
			options: Array.from({ length: 16 }, (_, index) => ({
				value: `${index + 1}`,
				label: `Option ${index + 1}`,
			})),
		},
	],
};

/** Available rows: the form takes half of them (DESIGN.md height budget). */
function viewportFor(rows: number): AskViewport {
	return {
		rows,
		scrollTop: 0,
		optionStarts: [],
		regionRows: 0,
		maxTop: 0,
		formRows: 0,
	};
}

function render(
	state: ReturnType<typeof createInitialState>,
	width: number,
	viewport: AskViewport,
	extra: Partial<Parameters<typeof renderAskScreen>[0]> = {}
) {
	return renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width,
		editor,
		viewport,
		...extra,
	});
}

function reviewState(count: number, width?: number) {
	const questions = Array.from({ length: count }, (_, index) => {
		const question: AskQuestionInput = {
			id: `q${index + 1}`,
			prompt: `Question ${index + 1}`,
			options: [{ value: "yes", label: "Yes" }],
		};

		if (width) {
			question.label = `Question ${index + 1}`;
		}

		return question;
	});

	let state = createInitialState({ title: "Demo", questions });

	for (let index = 0; index < questions.length; index++) {
		state = moveTab(state, 1);
	}

	return state;
}

/** The TUI fields a test sets on top of the fake terminal. */
interface FakeTuiExtra {
	mode?: "fullscreen";
}

type FakeKeybindings = Partial<Pick<KeybindingsManager, "matches" | "getKeys">>;

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

async function openFlow(
	flowParams: AskParams,
	tuiExtra: FakeTuiExtra,
	keybindings: FakeKeybindings = {}
) {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	let component: FlowComponent | undefined;

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional)
		// here; its factory returns the ask controller component, and the fake tui, theme
		// and keybindings it receives carry every member this flow calls.
		{
			cwd: process.cwd(),
			mode: "tui",
			ui: {
				custom(factory: (...args: unknown[]) => FlowComponent) {
					return new Promise((resolve) => {
						component = factory(
							{
								terminal: { rows: 18, columns: 80 },
								requestRender() {
									// The fake does not schedule terminal paints.
								},
								...tuiExtra,
							},
							theme,
							keybindings,
							resolve
						);
					});
				},
			},
		} as never,
		flowParams,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow };
}

// Replaces the indicator-row counts: the hint row carries ↓ N / ↑ N (DESIGN.md scroll cue).
test("an 18-row form pins rule, title with [-], tabs and hint row, follows focus, and counts hidden lines", () => {
	let state = createInitialState(params);
	const viewport = viewportFor(36);
	const initial = render(state, 80, viewport);
	assert.equal(initial.length, 18);
	assert.ok(initial[0]?.includes("─"));
	assert.ok(initial[1]?.includes("Demo") && initial[1]?.includes("[-]"));
	assert.ok(initial[2]?.includes("Review"));
	// The pinned prompt keeps no spacer row while the form scrolls.
	assert.equal(initial[3]?.trim(), "Choose");
	assert.ok(initial[4]?.includes("1. Option 1"));
	assert.ok(initial.at(-2)?.includes("settings"));
	assert.match(initial.at(-2) ?? "", COUNT_BELOW);
	assert.ok(initial.at(-1)?.includes("─"));

	for (let index = 0; index < 16; index++) {
		state = moveOption(state, 1);
	}

	const lines = render(state, 80, viewport);
	assert.equal(lines.length, 18);
	assert.ok(lines.join("\n").includes("▶ 17. Type your own"));
	assert.match(lines.at(-2) ?? "", COUNT_ABOVE);
	assert.ok(lines.at(-2)?.includes("settings"));
});

// At 14 columns the wrapped hints pass the pinned-rows limit, so they scroll as the region's last lines with the count.
test("14-column terminals keep every ask line within width; the scrollbar shows and the count sits on the last hint row", () => {
	const width = 14;
	const viewport = viewportFor(18);

	const assertWithinWidth = (lines: string[]) => {
		for (const line of lines) {
			assert.ok(
				visibleWidth(line) <= width,
				`line exceeds width ${width}: ${JSON.stringify(line)} (${visibleWidth(line)})`
			);
		}
	};

	let state = createInitialState(params);
	const initial = render(state, width, viewport);
	assertWithinWidth(initial);
	assert.ok(initial.some((line) => line.endsWith("┃")));

	for (let index = 0; index < 11; index++) {
		state = moveOption(state, 1);
	}

	const scrolled = render(state, width, viewport);
	assertWithinWidth(scrolled);
	assert.ok(scrolled.join("\n").includes("▶"));
	viewport.followFocus = false;
	viewport.scrollTop = viewport.maxTop;
	const end = render(state, width, viewport);
	assertWithinWidth(end);
	assert.ok(end.some((line) => line.includes(" settings")));
	assert.ok(end.some((line) => COUNT_ABOVE_IN_REGION.test(line)));
});

test("a wrapped focused option remains fully visible", () => {
	const questions = [
		{
			id: "q",
			prompt: "Choose",
			options: Array.from({ length: 12 }, (_, index) => ({
				value: String(index),
				label: `Option ${index + 1}`,
				description: `Description ${index + 1}: ${"detail ".repeat(12)}`,
			})),
		},
	];

	let state = createInitialState({ questions });

	for (let index = 0; index < 8; index++) {
		state = moveOption(state, 1);
	}

	const lines = render(state, 45, viewportFor(36));
	assert.equal(lines.length, 18);
	const text = lines.join("\n");
	const start = text.indexOf("▶ 9. Option 9");
	const next = text.indexOf("10. Option 10");
	const block = text.slice(start, next < 0 ? undefined : next);
	assert.ok(block.includes("Description 9"));
	assert.equal(block.match(/detail/g)?.length, 12);
	// Every hint shows, wrapped over the pinned hint rows.
	assert.ok(lines.slice(-5).join("\n").includes("Enter confirm"));
	assert.ok(lines.slice(-5).join("\n").includes("? settings"));
	assert.ok(lines.at(-1)?.includes("─"));
});

test("review stays within its 18-row form while its selected action stays visible", () => {
	const lines = render(reviewState(12), 80, viewportFor(36));
	assert.equal(lines.length, 18);
	assert.ok(lines.join("\n").includes(" 1 Submit "));
	assert.match(lines.at(-2) ?? "", COUNT_BELOW);
	assert.ok(lines.slice(-4).join("\n").includes("settings"));
});

// Replaces the separately windowed review pane: answers and actions scroll as one column.
for (const width of [80, 45]) {
	test(`review answers are reachable by scrolling at ${width} columns; a key brings the focused action back`, () => {
		const state = reviewState(12);
		const viewport = viewportFor(36);
		const first = render(state, width, viewport);
		assert.ok(first.join("\n").includes("Q1"));
		viewport.scrollTop = 100;
		viewport.followFocus = false;
		const later = render(state, width, viewport);
		assert.equal(later.length, 18);
		assert.ok(later.some((line) => line.includes(" Q12")));
		assert.match(later.at(-2) ?? "", COUNT_ABOVE);
		assert.ok(later.slice(-5).join("\n").includes("settings"));
		viewport.followFocus = true;
		assert.ok(render(state, width, viewport).join("\n").includes(" 1 Submit "));
	});
}

test("page and preview bindings can be remapped, without changing dismiss", () => {
	const state = createInitialState(params);
	assert.deepEqual(getInputCommand(state, DEFAULT_ASK_CONFIG, "\x1b[1;2B"), {
		kind: "page",
		delta: 1,
	});
	assert.deepEqual(getInputCommand(state, DEFAULT_ASK_CONFIG, "\x1b[6~"), {
		kind: "page",
		delta: 1,
	});

	const config = {
		...DEFAULT_ASK_CONFIG,
		keymaps: {
			...DEFAULT_ASK_CONFIG.keymaps,
			main: { ...DEFAULT_ASK_CONFIG.keymaps.main, pageDown: ["ctrl+j"] },
		},
	};

	assert.deepEqual(getInputCommand(state, config, "\n"), {
		kind: "page",
		delta: 1,
	});
	assert.deepEqual(getInputCommand(state, config, "]"), {
		kind: "previewScroll",
		delta: 1,
	});
	assert.deepEqual(getInputCommand(state, config, "\u0003"), {
		kind: "dismiss",
	});
});

// Replaces page keys moving focus by rows: they scroll a page, and focus moves into it.
test("flow page key scrolls a page, focus lands in the new page, and pi move aliases work without pi cancel", async () => {
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig({
		...DEFAULT_ASK_CONFIG,
		keymaps: {
			...DEFAULT_ASK_CONFIG.keymaps,
			// Not ctrl+j: legacy terminals send it as \n, which pi-tui also matches as Enter,
			// so it conflicts with main.confirm and the config falls back to the defaults.
			main: { ...DEFAULT_ASK_CONFIG.keymaps.main, pageDown: ["ctrl+n"] },
		},
	});

	const { component, flow } = await openFlow(
		params,
		{},
		{
			matches(data: string, action: string) {
				return (
					(data === "j" && action === "tui.select.down") ||
					(data === "k" && action === "tui.select.confirm") ||
					(data === "z" && action === "tui.select.cancel")
				);
			},
		}
	);

	component.render(80);
	component.handleInput("j");
	assert.ok(component.render(80).join("\n").includes("▶ 2. Option 2"));
	component.handleInput("z");
	assert.ok(component.render(80).join("\n").includes("▶ 2. Option 2"));
	component.handleInput("\x0e");
	const page = component.render(80);
	const text = page.join("\n");
	assert.ok(!text.includes("2. Option 2"));
	const focused = page.findIndex((line) => line.includes("▶"));
	const firstOption = page.findIndex((line) => OPTION_ROW.test(line));
	assert.ok(focused >= 0);
	assert.equal(focused, firstOption);
	// At 80x10 the wrapped hints unpin, so the scrollbar is the cue in view.
	assert.ok(page.some((line) => line.endsWith("┃")));
	component.handleInput("k");
	assert.ok(component.render(80).join("\n").includes(" 1 Submit "));
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	const result = await flow;
	assert.equal(result.cancelled, true);
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
});

// Replaces the bounded preview window: DESIGN.md Preview (round 4, A) renders it at full height in the scroll region.
test("long preview renders at full height and its end is reached by scrolling the form", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q",
				type: "preview",
				prompt: "Preview?",
				options: [
					{
						value: "a",
						label: "A",
						preview: Array.from(
							{ length: 30 },
							(_, index) => `line ${index + 1}`
						).join("\n"),
					},
				],
			},
		],
	});

	const whole = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 80,
		editor,
	}).join("\n");

	// The stacked preview has no border, so a line can end at the row's end.
	for (let line = 1; line <= 30; line++) {
		assert.ok(`${whole}\n`.includes(`line ${line}\n`));
	}

	assert.ok(!whole.includes("above"));
	const viewport = viewportFor(36);
	const short = render(state, 80, viewport);
	assert.equal(short.length, 18);
	assert.ok(short.join("\n").includes("▶ 1. A"));
	assert.ok(!short.join("\n").includes("line 30 "));
	viewport.followFocus = false;
	viewport.scrollTop = viewport.maxTop;
	const end = render(state, 80, viewport);
	assert.ok(end.join("\n").includes("line 30 "));
	assert.ok(end.slice(-4).join("\n").includes("settings"));
});

// Replaces paging the separate review pane: page keys scroll the whole review column.
test("review page key scrolls to the last answers; a key brings Submit back", async () => {
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	const questions = Array.from({ length: 12 }, (_, index) => ({
		id: `q${index + 1}`,
		prompt: `Question ${index + 1}`,
		options: [{ value: "yes", label: "Yes" }],
	}));

	const { component, flow } = await openFlow({ title: "Demo", questions }, {});
	useHalfHeight(component, 80);

	for (let index = 0; index < questions.length; index++) {
		component.handleInput("\t");
	}

	assert.ok(component.render(80).join("\n").includes(" 1 Submit "));

	for (let index = 0; index < 20; index++) {
		component.handleInput("\x1b[6~");
	}

	let lines = component.render(80);
	assert.equal(lines.length, getFormRowBudget(18));
	assert.ok(lines.some((line) => line.includes(" Q12")));
	// The unpinned hint rows end the region; the count sits on their last row.
	assert.ok(lines.some((line) => SETTINGS_COUNT_IN_REGION.test(line)));

	// ↑ scrolls back by half the region while Submit starts above the view.
	for (let index = 0; index < 20; index++) {
		if (component.render(80).join("\n").includes(" 1 Submit ")) {
			break;
		}

		component.handleInput("\x1b[A");
	}

	lines = component.render(80);
	assert.ok(lines.join("\n").includes(" 1 Submit "));
	component.handleInput("\u0003");
	assert.equal((await flow).cancelled, true);
});

// Replaces preview-box scrolling: DESIGN.md Preview says [ ] scroll the scroll region by half its height.
test("preview keys scroll the form's region by half its height without changing the focused option", async () => {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	const questions = [
		{
			id: "q",
			type: "preview" as const,
			prompt: "Preview?",
			options: [
				{
					value: "a",
					label: "A",
					preview: Array.from(
						{ length: 30 },
						(_, index) => `line ${index + 1}`
					).join("\n"),
				},
				// A second option, so a scroll that moved focus would change the answer.
				{ value: "b", label: "B", preview: "other" },
			],
		},
	];

	let component:
		| { render(width: number): string[]; handleInput(data: string): void }
		| undefined;

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional)
		// here; its factory returns the ask controller component, and the fake tui, theme
		// and keybindings it receives carry every member this flow calls.
		{
			cwd: process.cwd(),
			mode: "tui",
			ui: {
				custom(factory: (...args: unknown[]) => NonNullable<typeof component>) {
					return new Promise((resolve) => {
						component = factory(
							{
								// 48 available rows give a 24-row form (half the rows).
								terminal: { rows: 48, columns: 80 },
								requestRender() {
									/* Fake terminal has no paint loop. */
								},
							},
							theme,
							{},
							resolve
						);
					});
				},
			},
		} as never,
		{ questions },
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);
	useHalfHeight(component, 80);

	const lineNumbers = (frame: string[]) =>
		frame.flatMap((line) => {
			const match = PREVIEW_LINE_NUMBER.exec(line);

			return match ? [Number(match[1])] : [];
		});

	const first = component.render(80);
	assert.equal(first.length, 24);
	const top = lineNumbers(first)[0] ?? 0;
	component.handleInput("]");
	const next = component.render(80);
	// The 24-row form pins 5 rows (rule, tabs, prompt, hint row, rule): a 19-row region, a 9-row step.
	const region = 24 - 5;
	const step = Math.floor(region / 2);
	assert.ok(lineNumbers(next).includes((lineNumbers(first).at(-1) ?? 0) + 1));
	assert.ok(!lineNumbers(next).includes(top));
	assert.match(next.at(-2) ?? "", ANY_COUNT);
	component.handleInput("[");
	assert.deepEqual(lineNumbers(component.render(80)), lineNumbers(first));

	for (let index = 0; index < 100; index++) {
		component.handleInput("]");
	}

	const end = component.render(80);
	assert.ok(lineNumbers(end).includes(30));
	component.handleInput("[");
	const back = component.render(80);
	assert.equal((lineNumbers(end)[0] ?? 0) - (lineNumbers(back)[0] ?? 0), step);
	// Focus never moved: Enter still picks A, and the review submits it.
	component.handleInput("\r");
	component.render(80);
	component.handleInput("\r");
	const result = await flow;
	assert.equal(result.cancelled, false);
	assert.deepEqual(result.answers.q?.values, ["a"]);
});

test("review with wrapped shortcut hint keeps all actions and the pinned hint inside a short form", () => {
	const state = reviewState(12, 45);
	const viewport = viewportFor(18);
	const hint = "Press 1, 2, or 3 twice to confirm a review action.";
	// Pinned rows past half the form move the notice to the end of the region;
	// the frame where the press-again prompt first appears scrolls to it (layout F13).
	const lines = render(state, 45, viewport, { reviewShortcutHint: hint });
	assert.equal(lines.length, getFormRowBudget(18));
	assert(lines.some((line) => line.includes("action.")));
	assert(lines.at(-1)?.includes("─"));
	// The actions stay inside the form: the top of the region shows them.
	viewport.scrollTop = 0;
	viewport.followFocus = false;
	const top = render(state, 45, viewport, { reviewShortcutHint: hint });
	assert.equal(top.length, getFormRowBudget(18));
	assert(top.some((line) => line.includes(" 3 Cancel ")));
});

test("ask render takes at most half of the rows left by pi's footer, status, and widgets", async () => {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	const { getAskConfigStore } = await import("../src/config/store.ts");
	const { Container } = await import("@earendil-works/pi-tui");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	let component:
		| {
				render(width: number): string[];
				handleInput(data: string): void;
				invalidate(): void;
		  }
		| undefined;

	const editorContainer = new Container();
	const hostRows = [1, 1, 1, 1];

	const tui = {
		terminal: { rows: 45, columns: 160 },
		children: [
			{ render: () => [] },
			...hostRows.slice(0, 3).map((_, index) => ({
				render: () =>
					Array.from({ length: hostRows[index] ?? 0 }, () => "host"),
			})),
			editorContainer,
			{ render: () => Array.from({ length: hostRows[3] ?? 0 }, () => "host") },
		],
		requestRender() {
			// The fake renders only when the test requests it.
		},
	};

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional)
		// here; its factory returns the ask controller component, and the fake tui, theme
		// and keybindings it receives carry every member this flow calls.
		{
			cwd: process.cwd(),
			mode: "tui",
			ui: {
				custom(factory: (...args: unknown[]) => NonNullable<typeof component>) {
					return new Promise((resolve) => {
						component = factory(tui, theme, {}, resolve);

						if (component) {
							editorContainer.addChild(component);
						}
					});
				},
			},
		} as never,
		{
			title: "Demo",
			questions: [
				{
					id: "q",
					prompt: `Choose a plan: ${"detail ".repeat(24)}`,
					type: "preview",
					options: [
						{
							value: "a",
							label: "Option A",
							preview: Array.from(
								{ length: 40 },
								(_, i) => `line ${i + 1}`
							).join("\n"),
						},
						{ value: "b", label: "Option B", preview: "Short B" },
						{ value: "c", label: "Option C", preview: "Short C" },
					],
				},
				{
					id: "q2",
					prompt: "Second question",
					options: [{ value: "a", label: "A" }],
				},
				{
					id: "q3",
					prompt: "Third question",
					options: [{ value: "a", label: "A" }],
				},
			],
		},
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);
	useHalfHeight(component, 160);
	const dock = () => hostRows.reduce((sum, count) => sum + count, 0);

	for (const [rows, width] of [
		[70, 160],
		[45, 160],
		[35, 160],
		[25, 160],
		[45, 80],
	] as const) {
		tui.terminal.rows = rows;
		const lines = component.render(width);
		assert(
			lines.length <= getFormRowBudget(rows - dock()),
			`${width}x${rows} must leave the transcript its half`
		);
		assert(lines.at(-1)?.startsWith("─"));

		// Hints are pinned while the pinned rows leave half the form to the
		// region; otherwise they are the region's last lines, reached by scrolling.
		if (!lines.slice(-4).join("\n").includes("settings")) {
			for (let index = 0; index < 60; index++) {
				component.handleInput("]");
			}

			assert(component.render(width).join("\n").includes("settings"));

			for (let index = 0; index < 60; index++) {
				component.handleInput("[");
			}
		}
	}

	// The preview's last line stays reachable with its own scroll key.
	tui.terminal.rows = 70;

	for (let index = 0; index < 60; index++) {
		component.handleInput("]");
	}

	assert(component.render(160).some((line) => line.includes("line 40")));
	// A widget can change size while the ask stays open.
	hostRows[0] = 2;
	tui.terminal.rows = 45;
	const resized = component.render(160);
	assert.equal(resized.length, getFormRowBudget(45 - dock()));
	component.handleInput("\u0003");
	await flow;
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
});

// Replaces the fullscreen page-hint rows: Shift+↓ scrolls the form in fullscreen.
test("in fullscreen, Shift+Down scrolls the form while PageUp/PageDown stay with pi", async () => {
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	const { component, flow } = await openFlow(
		params,
		{ mode: "fullscreen" },
		{ matches: () => false, getKeys: () => [] }
	);

	useHalfHeight(component, 80);
	assert.ok(component.render(80).join("\n").includes("1. Option 1"));
	component.handleInput("\x1b[1;2B");
	const scrolled = component.render(80).join("\n");
	assert.ok(!scrolled.includes("1. Option 1"));
	component.handleInput("\u0003");
	await flow;
});

// Replaces reading pi's transcript keys for page hints: the minimize key must stay clear of them.
test("default minimize key collides with no pi-tui default key, fullscreen transcript keys included", () => {
	const minimize = getKeyVariants(
		DEFAULT_ASK_CONFIG.keymaps.global.minimize[0] ?? ""
	);

	const definitions: KeybindingDefinitions = TUI_KEYBINDINGS;

	for (const action of FULLSCREEN_TRANSCRIPT_ACTIONS) {
		assert.ok(definitions[action], `pi-tui defines ${action}`);
	}

	for (const [action, { defaultKeys }] of Object.entries(definitions)) {
		const keys = Array.isArray(defaultKeys) ? defaultKeys : [defaultKeys];

		for (const key of keys) {
			assert.ok(!minimize.includes(key.toLowerCase()), `${action} uses ${key}`);
		}
	}
});

// Replaces the singular indicator noun: the count is the number of hidden lines.
test("scroll count shows lines below at the top and the same lines above at the bottom", () => {
	const state = createInitialState(params);
	const viewport = viewportFor(28);
	viewport.followFocus = false;
	const top = render(state, 80, viewport);
	const below = Number(COUNT_BELOW.exec(top.at(-2) ?? "")?.[1]);
	viewport.scrollTop = 1000;
	const bottom = render(state, 80, viewport);
	const above = Number(COUNT_ABOVE.exec(bottom.at(-2) ?? "")?.[1]);
	assert.ok(below > 0);
	assert.equal(above, below);
});

// Requirement: a prompt too tall to pin is read first: a new ask and a new tab open at the top.
test("a scrolling prompt shows first when the ask opens and when a tab opens", async () => {
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
	const longPrompt = `Start of prompt. ${"Context words that wrap. ".repeat(12)}`;

	const question = (id: string) => ({
		id,
		prompt: longPrompt,
		options: params.questions[0]?.options ?? [],
	});

	const { component, flow } = await openFlow(
		{ title: "Demo", questions: [question("a"), question("b")] },
		{}
	);

	assert.ok(component.render(40).join("\n").includes("Start of prompt."));
	// ↓ scrolls while option 1 ends below the view, then moves focus.
	let presses = 0;

	while (
		!component.render(40).join("\n").includes("▶ 2. Option 2") &&
		presses < 20
	) {
		component.handleInput("\x1b[B");
		presses++;
	}

	assert.ok(presses > 1);
	assert.ok(component.render(40).join("\n").includes("▶ 2. Option 2"));
	component.handleInput("\t");
	assert.ok(component.render(40).join("\n").includes("Start of prompt."));
	component.handleInput("\u0003");
	await flow;
});
