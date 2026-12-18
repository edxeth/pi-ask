import assert from "node:assert/strict";
import test from "node:test";
import { type Editor, type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { createInitialState } from "../src/state/create.ts";
import { getRenderableOptions } from "../src/state/selectors.ts";
import {
	applyNumberShortcut,
	enterOptionNoteMode,
	enterQuestionNoteMode,
	saveNote,
} from "../src/state/transitions.ts";
import { renderQuestionScreen } from "../src/ui/render-question.ts";
import type { Theme } from "../src/ui/render-types.ts";
import { SkillReferenceEditor } from "../src/ui/skill-reference-editor.ts";

function mockTheme(onColor?: (color: string, text: string) => void) {
	// SAFETY: renderQuestionScreen reads only fg, bg and bold of its theme.
	return {
		fg(color: string, text: string) {
			onColor?.(color, text);

			return onColor ? text : `<${color}>${text}</${color}>`;
		},
		bg(color: string, text: string) {
			return onColor ? text : `{${color}}${text}{/${color}}`;
		},
		bold(text: string) {
			return text;
		},
	} as Theme;
}

function mockEditor(text = "", renderedLines?: string[]): Editor {
	// SAFETY: renderQuestionScreen reads only getText and render of the editor.
	return {
		getText() {
			return text;
		},
		render() {
			return renderedLines ?? [];
		},
	} as never;
}

test("custom option stays labeled before selection", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor(),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	assert(lines.some((line) => line.includes("Type your own")));
	assert(!lines.some((line) => line.includes("Type your answer...")));
});

test("standard options show recommendation metadata without changing answers", () => {
	let state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				options: [
					{
						value: "a",
						label: "Option A",
						description: "Best fit for the stated constraints",
						recommended: true,
					},
					{ value: "b", label: "Option B" },
				],
			},
		],
	});

	const lines: string[] = [];
	const calls: Array<{ color: string; text: string }> = [];
	renderQuestionScreen({
		editor: mockEditor(),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme((color, text) => calls.push({ color, text })),
		width: 80,
	});

	// Upstream v1.2.0 subtitle: warning marker, then the muted description.
	const labelIndex = lines.indexOf(" ▶ 1. Option A");
	assert.notEqual(labelIndex, -1);
	assert.equal(
		lines[labelIndex + 1],
		"      (recommended) | Best fit for the stated constraints"
	);
	assert(
		calls.some(
			(call) => call.color === "warning" && call.text === "(recommended)"
		)
	);
	assert(
		calls.some(
			(call) =>
				call.color === "muted" &&
				call.text === " | Best fit for the stated constraints"
		)
	);
	assert.equal(state.answers.q1, undefined);

	state = applyNumberShortcut(state, 1);
	assert.equal(state.answers.q1.selected[0]?.label, "Option A");
});

test("selected custom option keeps its label and renders editor below", () => {
	let state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	state = applyNumberShortcut(state, 2);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("", ["┌────┐", "", "└────┘"]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	assert(lines.some((line) => line.includes("Type your own")));
	assert(lines.some((line) => line.includes("Type your answer")));
});

test("open question note renders one blank row below the prompt", () => {
	const state = enterQuestionNoteMode(
		createInitialState({
			questions: [
				{
					id: "q1",
					prompt: "Pick any extra things to include.",
					options: [{ value: "a", label: "A" }],
				},
			],
		}),
		"q1"
	);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("", ["┌────┐", "", "└────┘"]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	const promptIndex = lines.findIndex((line) =>
		line.includes("Pick any extra things to include.")
	);

	const inputIndex = lines.findIndex((line) => line.includes("Add a note"));

	assert.notEqual(promptIndex, -1);
	assert.equal(inputIndex, promptIndex + 2);
	assert.equal(lines[promptIndex + 1], "");
	assert(!lines.some((line) => line.includes("Note:")));
});

test("open option note renders flush below the option", () => {
	const state = enterOptionNoteMode(
		createInitialState({
			questions: [
				{
					id: "q1",
					prompt: "Pick one",
					options: [{ value: "a", label: "Option A" }],
				},
			],
		}),
		"q1",
		"a"
	);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("", ["┌────┐", "", "└────┘"]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	const optionIndex = lines.findIndex((line) => line.includes("Option A"));
	const inputIndex = lines.findIndex((line) => line.includes("Add a note"));

	assert.notEqual(optionIndex, -1);
	assert.equal(inputIndex, optionIndex + 1);
});

test("selected multiline custom option renders full editor block", () => {
	let state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	state = applyNumberShortcut(state, 2);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("first line\nsecond line", [
			"┌────┐",
			"first line",
			"second line",
			"└────┘",
		]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	assert(lines.some((line) => line.includes("Type your own")));
	assert(lines.some((line) => line.includes("first line")));
	assert(lines.some((line) => line.includes("second line")));
	assert(!lines.some((line) => line.includes("first line second line")));
});

test("freeform-only question renders label without numbering or pointer and separates input", () => {
	const state = createInitialState(
		{
			questions: [
				{
					id: "q1",
					prompt: "Type one",
					options: [
						{ value: "freeform", label: "Type answer", freeform: true },
					],
				},
			],
		},
		{ allowFreeform: true }
	);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("", ["┌────┐", "", "└────┘"]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state: { ...state, view: { kind: "input", questionId: "q1" } },
		theme: mockTheme(),
		width: 80,
	});

	const labelIndex = lines.findIndex((line) =>
		line.includes("Type your answer:")
	);

	const inputIndex = lines.findIndex(
		(line) =>
			line.includes("Type your answer") && !line.includes("Type your answer:")
	);

	assert.notEqual(labelIndex, -1);
	assert.equal(inputIndex, labelIndex + 2);
	assert(lines[labelIndex]?.startsWith(" "));
	assert(lines[inputIndex]?.startsWith(" "));
	assert(!lines[inputIndex]?.startsWith("     "));
	assert(!lines.some((line) => line.includes("1. Type your answer:")));
	assert(!lines.some((line) => line.includes("❯")));
});

test("preview questions show custom and recommended options", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				type: "preview",
				options: [
					{
						value: "a",
						label: "A",
						preview: "Preview A",
						recommended: true,
					},
				],
			},
		],
	});

	const lines: string[] = [];
	const calls: Array<{ color: string; text: string }> = [];
	renderQuestionScreen({
		editor: mockEditor(),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme((color, text) => calls.push({ color, text })),
		width: 80,
	});

	assert(lines.some((line) => line.includes("Type your own")));
	assert(lines.some((line) => line.trim() === "(recommended)"));
	assert(
		calls.some(
			(call) => call.color === "warning" && call.text === "(recommended)"
		)
	);
	assert(
		!calls.some((call) => call.color === "muted" && call.text.startsWith(" |"))
	);
	assert.equal(state.answers.q1, undefined);
});

test("preview custom option reuses the normal inline editor", () => {
	let state = createInitialState({
		questions: [
			{
				id: "q1",
				prompt: "Pick one",
				type: "preview",
				options: [{ value: "a", label: "A", preview: "Preview A" }],
			},
		],
	});

	state = applyNumberShortcut(state, 2);

	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor("", ["┌────┐", "", "└────┘"]),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(),
		width: 80,
	});

	assert(lines.some((line) => line.includes("Type your own")));
	assert(lines.some((line) => line.includes("Type your answer")));
	const optionIndex = lines.findIndex((line) => line.includes("Type your own"));

	const inputIndex = lines.findIndex((line) =>
		line.includes("Type your answer")
	);

	assert.equal(inputIndex, optionIndex + 1);
	assert(!lines.some((line) => line.includes("Preview A")));
});

function plainQuestionLines(
	state: ReturnType<typeof createInitialState>,
	width: number
): string[] {
	const lines: string[] = [];
	renderQuestionScreen({
		editor: mockEditor(),
		lines,
		options: getRenderableOptions(state.questions[0]),
		question: state.questions[0],
		state,
		theme: mockTheme(() => undefined),
		width,
	});

	return lines;
}

for (const width of [100, 50]) {
	test(`multi-select count keeps a blank line before the options at width ${width}`, () => {
		const state = createInitialState({
			questions: [
				{
					id: "q1",
					prompt: "Pick features",
					type: "multi",
					options: [
						{ value: "a", label: "Tags" },
						{ value: "b", label: "Search" },
					],
				},
			],
		});

		const lines = plainQuestionLines(state, width);
		assert.deepEqual(lines.slice(0, 4), [
			" Pick features",
			" Pick any · 0 of 2 selected",
			"",
			" ▶ 1. [ ] Tags",
		]);
	});

	test(`saved option note starts in the description column at width ${width}`, () => {
		let state = createInitialState({
			questions: [
				{
					id: "q1",
					prompt: "Pick one",
					options: [
						{
							value: "pg",
							label: "Postgres",
							description: "Stack",
							recommended: true,
						},
						{ value: "sqlite", label: "SQLite" },
					],
				},
			],
		});

		state = enterOptionNoteMode(state, "q1", "pg");
		state = saveNote(state, "Self-host only");
		const lines = plainQuestionLines(state, width);
		const label = lines.indexOf(" ▶ 1. Postgres");
		assert.deepEqual(lines.slice(label + 1, label + 3), [
			"      (recommended) | Stack",
			"      Note: Self-host only",
		]);
	});
}

function realEditor(text: string) {
	const identity = (value: string) => value;

	const tui = {
		requestRender() {
			/* No screen redraw is needed for the test. */
		},
		terminal: { rows: 40 },
	};

	const editor = new SkillReferenceEditor(
		// SAFETY: pi-tui's Editor reads only `terminal.rows` and calls
		// `requestRender` on its TUI, and the fake provides both.
		tui as TUI,
		{
			borderColor: identity,
			selectList: {
				description: identity,
				noMatch: identity,
				scrollInfo: identity,
				selectedPrefix: identity,
				selectedText: identity,
			},
		}
	);

	editor.setText(text);

	return editor;
}

const LONG_TEXT =
	"A long answer that runs well past the right edge so that we can check whether the editor wraps every word without cutting it off.";

const openEditorStates = {
	"option note": () =>
		enterOptionNoteMode(
			createInitialState({
				questions: [
					{
						id: "q1",
						prompt: "Pick one",
						options: [{ value: "a", label: "A" }],
					},
				],
			}),
			"q1",
			"a"
		),
	"custom answer": () =>
		applyNumberShortcut(
			createInitialState({
				questions: [
					{
						id: "q1",
						prompt: "Pick one",
						options: [{ value: "a", label: "A" }],
					},
				],
			}),
			2
		),
	"question note": () =>
		enterQuestionNoteMode(
			createInitialState({
				questions: [
					{
						id: "q1",
						prompt: "Pick one",
						options: [{ value: "a", label: "A" }],
					},
				],
			}),
			"q1"
		),
};

for (const [name, makeState] of Object.entries(openEditorStates)) {
	for (const width of [80, 120, 160]) {
		test(`${name} editor wraps long text inside the right margin at width ${width}`, () => {
			const state = makeState();
			const lines: string[] = [];
			renderQuestionScreen({
				editor: realEditor(LONG_TEXT),
				lines,
				options: getRenderableOptions(state.questions[0]),
				question: state.questions[0],
				state,
				theme: mockTheme(() => undefined),
				width,
			});
			assert(lines.every((line) => visibleWidth(line) < width));
			assert(!lines.some((line) => line.includes("...")));
			const flowed = lines.join(" ").replace(/\s+/g, " ");
			assert(flowed.includes(LONG_TEXT));
		});
	}
}

test("saved question note sits one blank row below the prompt", () => {
	let state = createInitialState({
		questions: [
			{ id: "q1", prompt: "Pick one", options: [{ value: "a", label: "A" }] },
		],
	});

	state = enterQuestionNoteMode(state, "q1");
	state = saveNote(state, "Keep it short");
	const lines = plainQuestionLines(state, 80);
	assert.deepEqual(lines.slice(0, 4), [
		" Pick one",
		"",
		" Note: Keep it short",
		"",
	]);
});
