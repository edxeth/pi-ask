import assert from "node:assert/strict";
import test from "node:test";
import { type Editor, visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import { createInitialState } from "../src/state/create.ts";
import { getFormRowBudget } from "../src/state/form-layout.ts";
import { moveTab } from "../src/state/transitions.ts";
import type { AskParams, AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import { wrapPreviewLine } from "../src/ui/render-helpers.ts";
import { renderMinimizedBar } from "../src/ui/render-minimized.ts";
import type { Theme } from "../src/ui/render-types.ts";
import { execResult } from "./pi-host-fakes.ts";

// SAFETY: the form reads only fg, bg and bold of its theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as Theme;

// SAFETY: renderAskScreen reads only getText and render of the editor.
const emptyEditor: Editor = { getText: () => "", render: () => [] } as never;

interface FlowComponent {
	render(width: number): string[];
	handleInput(data: string): void;
	focused?: boolean;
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
) => FlowComponent;

const words = (count: number, word: string) =>
	Array.from({ length: count }, (_, index) => `${word}${index}`).join(" ");

const BAR_GLYPHS = /[│┃]/g;

/** The style reset pi-tui's cut puts around its ellipsis. */
const STYLE_RESET = "\u001b[0m";
const WHITESPACE = /\s+/;

/** Distinct tokens: none is a prefix or substring of another (`t1z` is not inside `t10z`). */
const tokens = (count: number, stem: string) =>
	Array.from({ length: count }, (_, index) => `${stem}${index}z`);

/** The exact words of a set of frames, without the scrollbar. */
const wordSet = (frames: string[][]) =>
	new Set(
		frames
			.flat()
			.join(" ")
			.replace(BAR_GLYPHS, " ")
			.split(WHITESPACE)
			.filter(Boolean)
	);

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

/** Every distinct line the form shows over all its scroll positions. */
function allFrames(
	state: ReturnType<typeof createInitialState>,
	width: number,
	rows: number,
	extra: Partial<Parameters<typeof renderAskScreen>[0]> = {}
) {
	const viewport = viewportFor(rows);

	const args = {
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width,
		editor: emptyEditor,
		viewport,
		...extra,
	};

	const frames = [renderAskScreen(args)];

	// The first render follows focus, so every scroll position is visited after it.
	for (let top = 0; top <= viewport.maxTop; top++) {
		viewport.scrollTop = top;
		viewport.followFocus = false;
		frames.push(renderAskScreen(args));
	}

	return { frames, text: frames.flat().join("\n") };
}

async function startFlow(params: AskParams, rows: number, columns: number) {
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	let component: FlowComponent | undefined;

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

	return { component, flow };
}

const type = (component: { handleInput(data: string): void }, text: string) => {
	for (const char of text) {
		component.handleInput(char);
	}
};

// F1: the form never renders more rows than its budget. The header title is
// the one text that is cut: one row, [-] first, cut from the end, [^] whole.
test("a long title stays within the height budget on one header row cut from the end", () => {
	const title = tokens(90, "t").join(" ");

	const state = createInitialState({
		title,
		questions: [
			{
				id: "q",
				label: "Q",
				prompt: "Pick",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const { frames } = allFrames(state, 46, 18);

	for (const frame of frames) {
		assert.ok(frame.length <= getFormRowBudget(18), `${frame.length} rows`);

		// pi-tui's cut adds style resets around the ellipsis.
		const header = frame
			.map((line) => line.replaceAll(STYLE_RESET, ""))
			.find((line) => line.startsWith("[-] "));

		assert.ok(header, JSON.stringify(frame));
		assert.ok(header.startsWith("[-] t0z t1z"), header);
		assert.ok(header.endsWith("… [^]"), header);
		assert.equal(visibleWidth(header), 46);
		assert.ok(!frame.join(" ").includes("t89z"));
	}
});

test("long notices and wrapped tab labels stay within the budget and render at some scroll offset", () => {
	const label = tokens(30, "label").join(" ");

	const state = createInitialState({
		questions: [
			{ id: "q", label, prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	const notice = tokens(40, "notice").join(" ");
	const { frames } = allFrames(state, 46, 18, { footerNotice: notice });

	for (const frame of frames) {
		assert.ok(frame.length <= getFormRowBudget(18), `${frame.length} rows`);
	}

	const seen = wordSet(frames);

	for (const token of [...tokens(40, "notice"), ...tokens(30, "label")]) {
		assert.ok(seen.has(token), `${token} missing`);
	}
});

test("pinned rows never take more than half the form, also with key hints off", () => {
	const config = {
		...DEFAULT_ASK_CONFIG,
		behaviour: { ...DEFAULT_ASK_CONFIG.behaviour, showFooterHints: false },
	};

	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q",
				prompt: words(16, "p"),
				options: Array.from({ length: 12 }, (_, i) => ({
					value: `${i}`,
					label: `Option ${i}`,
				})),
			},
		],
	});

	const viewport = viewportFor(18);

	const lines = renderAskScreen({
		config,
		state,
		theme,
		width: 46,
		editor: emptyEditor,
		viewport,
	});

	const budget = getFormRowBudget(18);
	assert.ok(lines.length <= budget);
	assert.ok(
		lines.length - viewport.regionRows <= Math.floor(budget / 2),
		`pinned ${lines.length - viewport.regionRows} of ${lines.length}`
	);
});

test("forms of fewer than 4 rows never exceed the available rows", () => {
	const state = createInitialState({
		title: words(10, "t"),
		questions: [
			{
				id: "q",
				prompt: words(10, "p"),
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	for (const rows of [1, 2, 3]) {
		const { frames } = allFrames(state, 30, rows);

		for (const frame of frames) {
			assert.ok(frame.length <= rows, `${frame.length} rows of ${rows}`);
		}

		const seen = wordSet(frames);

		for (let index = 0; index < 10; index++) {
			assert.ok(seen.has(`p${index}`), `p${index} missing at ${rows} rows`);
		}
	}
});

// F2: a preview question's custom-answer editor keeps its cursor in view under its sticky label.
test("a long custom answer on a preview question keeps the cursor and the option label in view", async () => {
	const { component, flow } = await startFlow(
		{
			questions: [
				{
					id: "q",
					type: "preview",
					prompt: "Pick",
					options: [{ value: "a", label: "A", preview: "preview" }],
				},
			],
		},
		18,
		46
	);

	component.render(46);
	component.handleInput("\u001b[B");
	component.render(46);
	type(component, "0123456789".repeat(18));
	type(component, "ENDMARK");
	const frame = component.render(46).join("\n");
	assert.ok(frame.includes("ENDMARK"), frame);
	assert.ok(frame.includes("Type your own"), frame);
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});

// F2: a preview question's option-note editor keeps its cursor in view under its sticky label.
test("a long option note on a preview question keeps the cursor and the option label in view", async () => {
	const { component, flow } = await startFlow(
		{
			questions: [
				{
					id: "q",
					type: "preview",
					prompt: "Pick",
					options: [
						{
							value: "a",
							label: "Alpha option",
							preview: Array.from(
								{ length: 12 },
								(_, i) => `preview ${i}`
							).join("\n"),
						},
						{ value: "b", label: "B", preview: "b" },
					],
				},
			],
		},
		18,
		46
	);

	component.render(46);
	component.handleInput("n");
	component.render(46);
	type(component, "0123456789".repeat(18));
	type(component, "ENDMARK");
	const frame = component.render(46).join("\n");
	assert.ok(frame.includes("ENDMARK"), frame);
	assert.ok(frame.includes("Alpha option"), frame);
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});

// F3: a typed line of box-drawing characters is user text, not the editor's border.
test("a typed line of box-drawing characters stays visible in the editor", async () => {
	const { component, flow } = await startFlow(
		{
			questions: [
				{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
			],
		},
		30,
		46
	);

	component.render(46);
	component.handleInput("\u001b[B");
	component.render(46);
	type(component, "────");
	component.handleInput("\n");
	type(component, "ENDMARK");
	const frame = component.render(46);
	const typed = frame.findIndex((line) => line.trim() === "────");
	assert.ok(typed >= 0, JSON.stringify(frame));
	assert.ok(frame[typed + 1]?.includes("ENDMARK"), JSON.stringify(frame));
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});

// F4: at every width of 2 or more nothing but the header title is cut and no line is wider than the width.
test("narrow widths wrap every text and never truncate", () => {
	const state = createInitialState({
		title: "Title",
		questions: [
			{
				id: "q",
				label: "Q",
				prompt: "Pick",
				options: [
					{ value: "a", label: "Alpha", description: "ABCDEFGHIJK" },
					{
						value: "b",
						label: "Beta",
						description: "LMNOPQRSTUV",
						recommended: true,
					},
				],
			},
		],
	});

	for (const width of [2, 3, 4, 5, 6, 8, 10, 12]) {
		const { frames, text } = allFrames(state, width, 400);

		for (const line of frames.flat()) {
			assert.ok(
				visibleWidth(line) <= width,
				`width ${width}: ${JSON.stringify(line)}`
			);
			// The header row starts with [-] (a bare - under 3 cells); its title may be cut.
			const header = line.startsWith("-") || line.startsWith("[-]");
			assert.ok(
				header || !(line.includes("...") || line.includes("…")),
				`width ${width}: ${JSON.stringify(line)}`
			);
		}

		const compact = text.replace(/[\s│┃]/g, "");

		for (const needle of [
			"ABCDEFGHIJK",
			"LMNOPQRSTUV",
			"Alpha",
			"Beta",
			"Pick",
		]) {
			assert.ok(compact.includes(needle), `width ${width}: ${needle} missing`);
		}
	}
});

// F4: every screen kind and the overflowing layout stay within narrow widths.
test("narrow widths keep review, preview, notices and scrolling forms within the width", () => {
	const questions = [
		{
			id: "q",
			label: "Q",
			prompt: "Pick",
			options: [{ value: "a", label: "Alpha", description: "ABCDEFGHIJK" }],
		},
		{
			id: "p",
			type: "preview" as const,
			label: "P",
			prompt: "Look",
			options: [
				{ value: "x", label: "Xray", preview: "PREVIEWLINE one\n┌──┐ box" },
			],
		},
	];

	const base = createInitialState({ questions });
	const states = [base, moveTab(base, 1), moveTab(moveTab(base, 1), 1)];

	for (const width of [2, 3, 4, 5, 6, 8, 10, 12, 16]) {
		for (const state of states) {
			for (const rows of [400, 20, 3]) {
				const { frames } = allFrames(state, width, rows, {
					footerNotice: "NOTICEWORD fits",
				});

				for (const line of frames.flat()) {
					assert.ok(
						visibleWidth(line) <= width,
						`width ${width} rows ${rows}: ${JSON.stringify(line)}`
					);
					assert.ok(
						!(line.includes("...") || line.includes("…")),
						`width ${width}: ${JSON.stringify(line)}`
					);
				}
			}

			const compact = allFrames(state, width, 400, {
				footerNotice: "NOTICEWORD fits",
			}).text.replace(/[\s│┃]/g, "");

			assert.ok(
				compact.includes("NOTICEWORD"),
				`width ${width}: notice missing`
			);
		}

		const preview = allFrames(states[1], width, 400).text.replace(
			/[\s│┃↪]/g,
			""
		);

		assert.ok(
			preview.includes("PREVIEWLINE"),
			`width ${width}: preview missing`
		);
		assert.ok(
			preview.includes("Xray"),
			`width ${width}: preview label missing`
		);
	}
});

// F5: the minimized bar is one row at every width, never wider than the
// terminal, with the restore button whole at its start.
test("the minimized bar fits every width on one row with [+] first", () => {
	const state = createInitialState({
		questions: [
			{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	for (const width of [2, 3, 4, 5, 6, 8, 10, 12, 24]) {
		const lines = renderMinimizedBar({
			state,
			theme,
			width,
		});

		assert.equal(lines.length, 1, `width ${width}: ${JSON.stringify(lines)}`);
		const line = lines[0] ?? "";
		assert.equal(visibleWidth(line), width, `width ${width}: ${line}`);
		const button = width >= 5 ? "[+]" : "+";
		assert.ok(line.trimStart().startsWith(button), `width ${width}: ${line}`);
	}

	assert.ok(
		renderMinimizedBar({ state, theme, width: 24 })[0]?.includes(
			"[+] 1 question waiting"
		)
	);
});

// F8: submitting a custom answer that moves to the next tab opens it at the top.
test("submitting a custom answer opens the next tab at the top of its prompt", async () => {
	const { component, flow } = await startFlow(
		{
			questions: [
				{ id: "one", prompt: "First?", options: [{ value: "a", label: "A" }] },
				{
					id: "two",
					prompt: `PROMPTSTART ${words(100, "explanation")}`,
					options: [{ value: "b", label: "B" }],
				},
			],
		},
		18,
		46
	);

	component.render(46);
	component.handleInput("\u001b[B");
	component.render(46);
	type(component, "x");
	component.handleInput("\r");
	const frame = component.render(46).join("\n");
	assert.ok(frame.includes("PROMPTSTART"), frame);
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});

// F9: preview wrapping is linear: a 200,000-character line wraps in well under a second.
test("wrapping a very long preview line takes linear time", () => {
	const line = "a".repeat(200_000);
	const start = performance.now();
	const rows = wrapPreviewLine(line, 40);
	const elapsed = performance.now() - start;
	assert.equal(rows.length, 1 + Math.ceil((200_000 - 40) / 38));
	assert.ok(elapsed < 1000, `${Math.round(elapsed)} ms`);
});

// F9: an overflowing interactive render builds the form body once.
test("an overflowing render builds the form body once", () => {
	let calls = 0;

	// SAFETY: renderAskScreen reads only getText and render of the editor.
	const editor: Editor = {
		getText: () => "x",
		render: () => {
			calls++;

			return ["─", "x", "─"];
		},
	} as never;

	const state = createInitialState({
		questions: [
			{
				id: "q",
				prompt: words(60, "p"),
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const inNote = {
		...state,
		view: { kind: "note" as const, questionId: "q" },
	};

	renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state: inNote,
		theme,
		width: 46,
		editor,
		viewport: viewportFor(18),
	});
	assert.equal(calls, 1);
});
