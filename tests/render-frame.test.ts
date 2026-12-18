import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { createInitialState } from "../src/state/create.ts";
import {
	applyNumberShortcut,
	enterInputMode,
	enterQuestionNoteMode,
} from "../src/state/transitions.ts";
import type { Editor } from "@earendil-works/pi-tui";
import type { AskQuestionInput } from "../src/types.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import type { Theme } from "../src/ui/render-types.ts";

function mockEditor(): Editor {
	// SAFETY: renderAskScreen reads only getText and render of the editor.
	return {
		getText() {
			return "";
		},
		render() {
			return [];
		},
	} as never;
}

function plainTheme() {
	// SAFETY: renderAskScreen reads only fg, bg and bold of its theme.
	return {
		fg(_color: string, text: string) {
			return text;
		},
		bg(_color: string, text: string) {
			return text;
		},
		bold(text: string) {
			return text;
		},
	} as Theme;
}

test("wide header keeps all tabs and framing arrows on the tab row", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q2",
				label: "Two",
				prompt: "Two",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 120,
		editor: mockEditor(),
	});

	assert.equal(lines[3], " ←  ○ One   ○ Two   ☰ Review  →");
});

test("narrow tab strip keeps active middle tab visible", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q2",
				label: "Two",
				prompt: "Two",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q3",
				label: "Three",
				prompt: "Three",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q4",
				label: "Four",
				prompt: "Four",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q5",
				label: "Five",
				prompt: "Five",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	state.activeTabIndex = 2;

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 28,
		editor: mockEditor(),
	});

	assert.equal(lines[3], " ←  ○ Three   ○ Four  →");
});

test("narrow tab strip keeps submit tab visible when active", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q2",
				label: "Two",
				prompt: "Two",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q3",
				label: "Three",
				prompt: "Three",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	state.activeTabIndex = state.questions.length;
	state.view = { kind: "submit" };

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 24,
		editor: mockEditor(),
	});

	assert.equal(lines[3], " ←  ☰ Review  →");
});

test("tab strip avoids truncation at narrow boundary widths", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q2",
				label: "Two",
				prompt: "Two",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q3",
				label: "Three",
				prompt: "Three",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q4",
				label: "Four",
				prompt: "Four",
				options: [{ value: "a", label: "A" }],
			},
			{
				id: "q5",
				label: "Five",
				prompt: "Five",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	state.activeTabIndex = 2;

	const expectedByWidth = new Map([
		[28, " ←  ○ Three   ○ Four  →"],
		[29, " ←  ○ Three   ○ Four  →"],
		[30, " ←  ○ Three   ○ Four  →"],
		[31, " ←  ○ Two   ○ Three   ○ Four  →"],
		[32, " ←  ○ Two   ○ Three   ○ Four  →"],
	]);

	for (const [width, expected] of expectedByWidth) {
		const lines = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state,
			theme: plainTheme(),
			width,
			editor: mockEditor(),
		});

		assert.equal(lines[3], expected);
	}
});

test("answered tabs show the filled marker and success color; review stays success", () => {
	let state = createInitialState({
		title: "Demo",
		questions: ["One", "Two"].map((label) => ({
			id: label,
			label,
			prompt: label,
			options: [{ value: "a", label: "A" }],
		})),
	});

	state = applyNumberShortcut(state, 1);

	// SAFETY: renderAskScreen reads only fg, bg and bold of its theme.
	const theme = {
		fg(color: string, text: string) {
			return `<${color}>${text}</>`;
		},
		bg(color: string, text: string) {
			return `[${color}:${text}]`;
		},
		bold(text: string) {
			return text;
		},
	} as Theme;

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 200,
		editor: mockEditor(),
	});

	assert.equal(
		lines[3],
		" <dim>← </><success> ● One </> [selectedBg:<text> ○ Two </>] <success> ☰ Review </><dim> →</>"
	);
});

test("only the active tab gets a filled background", () => {
	const state = createInitialState({
		title: "Demo",
		questions: ["One", "Two"].map((label) => ({
			id: label,
			label,
			prompt: label,
			options: [{ value: "a", label: "A" }],
		})),
	});

	// SAFETY: renderAskScreen reads only fg, bg and bold of its theme.
	const theme = {
		fg(_color: string, text: string) {
			return text;
		},
		bold(text: string) {
			return text;
		},
		bg(_color: string, text: string) {
			return `{${text}}`;
		},
	} as Theme;

	const question = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 80,
		editor: mockEditor(),
	});

	assert.equal(question[3], " ← { ○ One }  ○ Two   ☰ Review  →");
	state.activeTabIndex = 2;
	state.view = { kind: "submit" };

	const review = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 80,
		editor: mockEditor(),
	});

	assert.equal(review[3], " ←  ○ One   ○ Two  { ☰ Review } →");
	assert.equal(review.join("\n").includes("of 2 answered"), false);
});

// DESIGN.md Key hints (round 4, A): every hint shows, wrapped; none is dropped.
test("narrow footers wrap every hint instead of dropping any", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				label: "Features",
				prompt: "Pick features",
				type: "multi",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 26,
		editor: mockEditor(),
	});

	assert.deepEqual(lines.slice(-7, -1), [
		" ↑↓ move",
		" Space/1-9 toggle",
		" Tab question",
		" Enter continue",
		" N/Shift+N note · T type",
		" Esc dismiss · ? settings",
	]);
});

test("very narrow footers keep every hint, one or two per row", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 22,
		editor: mockEditor(),
	});

	assert.deepEqual(lines.slice(-7, -1), [
		" ↑↓ move · 1-9 pick",
		" Tab question",
		" Enter confirm",
		" N/Shift+N note",
		" T type · Esc dismiss",
		" ? settings",
	]);
});

test("footer hints can be hidden without affecting frame rendering", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				label: "One",
				prompt: "One",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const config = {
		...DEFAULT_ASK_CONFIG,
		behaviour: {
			...DEFAULT_ASK_CONFIG.behaviour,
			showFooterHints: false,
		},
	};

	const lines = renderAskScreen({
		config,
		state,
		theme: plainTheme(),
		width: 22,
		editor: mockEditor(),
	});

	assert.equal(lines.at(-1), "──────────────────────");
	assert.equal(lines.join("\n").includes("? settings"), false);
	assert.equal(lines.join("\n").includes("Enter confirm"), false);
});

// Border tokens are part of the pi-native chrome contract.
test("frame rules use pi's border token without recoloring the title", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	const calls: [string, string][] = [];

	// SAFETY: renderAskScreen reads only fg, bg and bold of its theme.
	const theme = {
		fg(color: string, text: string) {
			calls.push([color, text]);

			return text;
		},
		bg(_color: string, text: string) {
			return text;
		},
		bold(text: string) {
			return text;
		},
	} as Theme;

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 40,
		editor: mockEditor(),
	});

	assert.equal(lines[0], "─".repeat(40));
	assert.equal(lines.at(-1), "─".repeat(40));
	assert.equal(calls.filter(([, text]) => text === "─".repeat(40)).length, 2);
	assert.ok(
		calls
			.filter(([, text]) => text === "─".repeat(40))
			.every(([color]) => color === "border")
	);
	assert.ok(
		calls.some(([color, text]) => color === "accent" && text.includes("Demo"))
	);
});

function footerLine(
	state: ReturnType<typeof createInitialState>,
	width: number
) {
	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width,
		editor: mockEditor(),
	});

	// The footer sits between the blank separator and the closing rule.
	const rule = lines.length - 1;
	const blank = lines.lastIndexOf("", rule);

	return lines.slice(blank + 1, rule);
}

function footerState(type?: "multi") {
	const question: AskQuestionInput = {
		id: "q1",
		label: "One",
		prompt: "One",
		options: [{ value: "a", label: "A" }],
	};

	if (type) {
		question.type = type;
	}

	return createInitialState({ questions: [question] });
}

test("footer keeps the full hint list when it fits one line", () => {
	assert.deepEqual(footerLine(footerState(), 120), [
		" ↑↓ move · 1-9 pick · Tab question · Enter confirm · N/Shift+N note · T type · Esc dismiss · ? settings",
	]);
});

// DESIGN.md Key hints (round 4, A): a hint that does not fit starts the next row.
test("footer wraps hint by hint and keeps every hint", () => {
	assert.deepEqual(footerLine(footerState(), 100), [
		" ↑↓ move · 1-9 pick · Tab question · Enter confirm · N/Shift+N note · T type · Esc dismiss",
		" ? settings",
	]);
	assert.deepEqual(footerLine(footerState(), 80), [
		" ↑↓ move · 1-9 pick · Tab question · Enter confirm · N/Shift+N note · T type",
		" Esc dismiss · ? settings",
	]);
	assert.deepEqual(footerLine(footerState(), 70), [
		" ↑↓ move · 1-9 pick · Tab question · Enter confirm · N/Shift+N note",
		" T type · Esc dismiss · ? settings",
	]);
});

test("footer rows stay within the width and end with the settings hint in every context", () => {
	const multi = footerState("multi");
	let submit = footerState();
	submit = { ...submit, activeTabIndex: 1, view: { kind: "submit" } };
	const input = enterInputMode(footerState(), "q1");
	const note = enterQuestionNoteMode(footerState(), "q1");

	for (const state of [footerState(), multi, submit, input, note]) {
		for (const width of [100, 80]) {
			const rows = footerLine(state, width);
			assert.ok(rows.length >= 1, `${state.view.kind} at ${width}`);
			assert.ok(rows.every((row) => row.length <= width));
			assert.ok(rows.at(-1)?.includes("settings"));
		}
	}
});

function previewScreen(
	width: number,
	rows: number | undefined,
	preview: string
) {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Choose a plan",
				type: "preview",
				options: [{ value: "a", label: "Plan A", preview }],
			},
		],
	});

	const viewport: AskViewport | undefined =
		rows === undefined
			? undefined
			: {
					// Available rows: the form takes half of them.
					rows: rows * 2,
					formRows: 0,
					maxTop: 0,
					optionStarts: [],
					regionRows: 0,
					scrollTop: 0,
				};

	const draw = () =>
		renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state,
			theme: plainTheme(),
			width,
			editor: mockEditor(),
			viewport,
		});

	const lines = draw();
	// Every frame the scroll region reaches, from its top to its end.
	const frames = [lines];

	if (viewport) {
		viewport.followFocus = false;

		for (let top = 1; top <= viewport.maxTop; top++) {
			viewport.scrollTop = top;
			frames.push(draw());
		}
	}

	return { frames, lines };
}

const SCROLLBAR_COLUMN = / *[│┃]$/;

const hundredLines = Array.from(
	{ length: 100 },
	(_, i) => `line ${i + 1}`
).join("\n");

// DESIGN.md Preview (round 4, A): full height in the scroll region, no inner scroll.
for (const [layout, width] of [
	["wide", 100],
	["stacked", 50],
] as const) {
	test(`${layout} tall preview shows all 40 lines without scroll hint`, () => {
		const { lines } = previewScreen(
			width,
			70,
			Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n")
		);

		// A stacked preview has no border, so a line can end at the row's end.
		for (let line = 1; line <= 40; line++) {
			assert(lines.some((row) => `${row} `.includes(`line ${line} `)));
		}

		assert(!lines.some((line) => line.includes("above · ↓")));
	});

	test(`${layout} short preview does not pad to the terminal height`, () => {
		const { lines } = previewScreen(width, 70, "one line");
		assert(lines.length < 30);
		assert(lines.some((line) => line.includes("one line")));
	});

	test(`${layout} overflowing preview scrolls with the form and every line is reached`, () => {
		const { frames, lines } = previewScreen(width, 30, hundredLines);
		assert.equal(lines.length, 30);
		assert(lines.some((line) => line.includes("Plan A")));
		assert(lines.some((line) => line.includes("Type your own")));
		const seen = frames.flat().join("\n");

		for (let line = 1; line <= 100; line++) {
			assert(seen.includes(`line ${line} `), `line ${line}`);
		}

		assert(!seen.includes("above · ↓"));
		assert(frames.every((frame) => frame.length === 30));
	});

	test(`${layout} short terminal keeps the option in view and reaches the preview end`, () => {
		const { frames, lines } = previewScreen(width, 15, hundredLines);
		assert.equal(lines.length, 15);
		assert(lines.some((line) => line.includes("1. Plan A")));
		assert(frames.at(-1)?.some((line) => line.includes("line 100 ")));
	});
}

test("a preview without a viewport shows every line", () => {
	const { lines } = previewScreen(
		100,
		undefined,
		Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n")
	);

	for (let line = 1; line <= 40; line++) {
		assert(lines.some((row) => row.includes(`line ${line} `)));
	}

	assert(!lines.some((line) => line.includes("above · ↓")));
});

test("long form titles wrap instead of ending in an ellipsis", () => {
	const title =
		"Stress test: an intentionally long form title that should wrap without cutting off any words";

	const state = createInitialState({
		title,
		questions: [
			{ id: "q1", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme: plainTheme(),
		width: 40,
		editor: mockEditor(),
	});

	assert(!lines.some((line) => line.includes("...")));
	assert.equal(lines.slice(1, 4).join(" ").replace(/\s+/g, " ").trim(), title);
});

// Requirement (DESIGN.md, verifier item 4): the review double-press prompt and
// the dirty-dismiss notice keep the form's 1-space left margin, wrapped lines too.
test("footer notices keep the 1-space left margin on every wrapped line", () => {
	const notice =
		"Unsaved ask answers or drafts. Press Ctrl+C again to discard them and dismiss the ask.";

	const state = createInitialState({
		title: "Demo",
		questions: [
			{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	const viewports: (AskViewport | undefined)[] = [
		undefined,
		{
			rows: 40,
			formRows: 0,
			maxTop: 0,
			optionStarts: [],
			regionRows: 0,
			scrollTop: 0,
		},
		{
			rows: 14,
			formRows: 0,
			maxTop: 0,
			optionStarts: [],
			regionRows: 0,
			scrollTop: 0,
		},
	];

	for (const viewport of viewports) {
		const renderForm = () =>
			renderAskScreen({
				config: DEFAULT_ASK_CONFIG,
				editor: mockEditor(),
				footerNotice: notice,
				state,
				theme: plainTheme(),
				width: 30,
				viewport,
			});

		let lines = renderForm();

		// A notice that would push pinned rows past half the form scrolls at the
		// end of the region (DESIGN.md height budget): scroll to it, drop the scrollbar.
		for (let top = 0; viewport && top <= viewport.maxTop; top++) {
			if (
				lines.some((line) => line.includes("Unsaved")) &&
				lines.some((line) => line.includes("ask."))
			) {
				break;
			}

			viewport.scrollTop = top;
			viewport.followFocus = false;
			lines = renderForm().map((line) => line.replace(SCROLLBAR_COLUMN, ""));
		}

		const first = lines.findIndex((line) => line.includes("Unsaved"));
		const last = lines.findIndex((line) => line.includes("ask."));
		assert.ok(first >= 0 && last > first, "notice wraps");
		const rows = lines.slice(first, last + 1);

		for (const row of rows) {
			assert.ok(
				row.startsWith(" ") && !row.startsWith("  "),
				JSON.stringify(row)
			);
		}

		assert.equal(rows.map((row) => row.trim()).join(" "), notice);
	}
});
