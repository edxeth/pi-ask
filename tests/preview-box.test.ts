import assert from "node:assert/strict";
import test from "node:test";
import { type Editor, visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { createInitialState } from "../src/state/create.ts";
import { enterQuestionNoteMode } from "../src/state/transitions.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import type { Theme } from "../src/ui/render-types.ts";

const CONTINUATION = /^↪ /;
const WHITESPACE = /\s+/;

// SAFETY: the form reads only fg, bg and bold of its theme.
const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
} as Theme;

// SAFETY: renderAskScreen reads only getText and render of the editor.
const editor: Editor = { getText: () => "", render: () => [] } as never;

const preview = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join(
	"\n"
);

const state = createInitialState({
	questions: [
		{
			id: "q",
			prompt: "Choose",
			type: "preview",
			options: [{ value: "a", label: "First", recommended: true, preview }],
		},
	],
});

function box(lines: string[]): string[] {
	const start = lines.findIndex((line) => line.includes("┌"));
	const end = lines.findIndex((line, i) => i > start && line.includes("└"));
	assert(start >= 0 && end > start);

	return lines.slice(start, end + 1);
}

// DESIGN.md Preview (round 4, A): full height, no box scroll, nothing cut.
/** The rows of a stacked preview, which has no border, without their column-1 indent. */
function stacked(lines: string[]): string[] {
	assert(!lines.some((line) => line.includes("┌")));

	return lines.map((line) => line.slice(1));
}

test("wide and stacked previews show every line at full height, with no inner scroll indicator", () => {
	for (const width of [80, 100]) {
		const lines = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state,
			theme,
			width,
			editor,
		});

		// Side by side: 50 preview lines, the label, a blank row and two rules.
		const pane = width === 100 ? box(lines) : stacked(lines);

		if (width === 100) {
			assert.equal(pane.length, 54);
		}

		for (let line = 1; line <= 50; line++) {
			assert(
				pane.some((row) => `${row} `.includes(`line ${line} `)),
				`line ${line}`
			);
		}

		assert(!lines.some((line) => line.includes("above ·")));
		assert(lines.some((line) => line.includes("▶ 1. First")));
		assert(lines.some((line) => line.includes("(recommended)")));
	}
});

test("preview keeps ASCII mockup spacing exactly, including repeated and trailing spaces", () => {
	const mockup = createInitialState({
		questions: [
			{
				id: "q",
				prompt: "Choose",
				type: "preview",
				options: [
					{
						value: "a",
						label: "Mockup",
						preview: "  +----+  \n  | a  b |\n  +----+  ",
					},
				],
			},
		],
	});

	const wide = box(
		renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state: mockup,
			theme,
			width: 100,
			editor,
		})
	);

	assert(wide.some((line) => line.includes("│   +----+   ")));
	assert(wide.some((line) => line.includes("│   | a  b | ")));

	const narrow = stacked(
		renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state: mockup,
			theme,
			width: 80,
			editor,
		})
	);

	// The ask trims the preview's ends; the inner lines keep every space.
	assert(narrow.includes("  | a  b |"));
	assert(narrow.includes("  +----+"));
});

// DESIGN.md Preview: the scroll region scrolls a tall preview; the option and key hints stay in view.
test("short terminals scroll a full-height preview while keeping the option and key hints visible", () => {
	for (const width of [80, 100]) {
		const viewport: AskViewport = {
			rows: 40,
			scrollTop: 0,
			optionStarts: [],
			regionRows: 0,
			maxTop: 0,
			formRows: 0,
			followFocus: true,
		};

		const lines = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state,
			theme,
			width,
			editor,
			viewport,
		});

		assert.equal(lines.length, 20);
		assert(lines.some((line) => line.includes("▶ 1. First")));
		assert(lines.some((line) => line.includes("(recommended)")));
		assert(lines.slice(-4).join("\n").includes("settings"));
		// Scrolling the region to its end reaches the last preview line.
		Object.assign(viewport, { scrollTop: viewport.maxTop, followFocus: false });

		const end = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state,
			theme,
			width,
			editor,
			viewport,
		});

		assert(end.some((line) => line.includes("line 50 ")));
	}
});

// DESIGN.md Preview: a line wider than the full width wraps; each continuation starts with ↪.
test("a preview line wider than the terminal wraps with ↪ and loses no character", () => {
	const words = Array.from({ length: 30 }, (_, i) => `w${i}`);

	const wide = createInitialState({
		questions: [
			{
				id: "q",
				prompt: "Choose",
				type: "preview",
				options: [
					{
						value: "a",
						label: "First",
						preview: `head\n${words.join(" ")}\nend`,
					},
				],
			},
		],
	});

	for (const width of [46, 100]) {
		const lines = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state: wide,
			theme,
			width,
			editor,
		});

		for (const line of lines) {
			assert(visibleWidth(line) <= width, JSON.stringify(line));
		}

		const inner = stacked(lines).map((row) => row.trimEnd());
		const start = inner.findIndex((row) => row.startsWith("w0 "));
		const end = inner.indexOf("end");
		const wrapped = inner.slice(start, end);
		assert(wrapped.length > 1);
		assert(wrapped.slice(1).every((row) => row.startsWith("↪ ")));
		// Every word arrives whole and in order: breaks fall between words.
		assert.deepEqual(
			wrapped
				.map((row) => row.replace(CONTINUATION, ""))
				.join(" ")
				.split(WHITESPACE)
				.filter(Boolean),
			words
		);
	}
});

test("a long option description shows in full in the preview heading", () => {
	const description = Array.from({ length: 80 }, (_, i) => `d${i}`).join(" ");

	const described = createInitialState({
		questions: [
			{
				id: "q",
				prompt: "Choose",
				type: "preview",
				options: [{ value: "a", label: "First", description, preview }],
			},
		],
	});

	const pane = stacked(
		renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state: described,
			theme,
			width: 80,
			editor,
		})
	).join(" ");

	for (const word of description.split(" ")) {
		assert(`${pane} `.includes(` ${word} `), word);
	}

	assert(pane.includes("line 50 "));
});

test("preview box and note editor bar share one right edge before the last column", () => {
	// SAFETY: renderAskScreen reads only getText and render of the editor.
	const noteEditor: Editor = {
		getText: () => "note",
		render: (width: number) => ["─".repeat(width), "note", "─".repeat(width)],
	} as never;

	for (const width of [184]) {
		const lines = renderAskScreen({
			config: DEFAULT_ASK_CONFIG,
			state: enterQuestionNoteMode(state, "q"),
			theme,
			width,
			editor: noteEditor,
		});

		const bar = lines.find((line) => line.startsWith("  note"));
		const top = box(lines)[0];
		assert(bar && top);
		assert.equal(visibleWidth(bar), width - 1);
		assert.equal(visibleWidth(top), width - 1);
	}

	// DESIGN.md Preview (round 5): a stacked preview drops its border; its lines start at column 1.
	const narrow = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 80,
		editor,
	});

	assert(!narrow.some((line) => line.includes("┌") || line.includes("│")));
	assert(narrow.includes(" line 1"));
});

test("side-by-side preview shows descriptions only in the box heading", () => {
	const described = createInitialState({
		questions: [
			{
				id: "q",
				prompt: "Choose",
				type: "preview",
				options: [
					{
						value: "a",
						label: "First",
						description: "Alpha text",
						preview: "a",
					},
					{
						value: "b",
						label: "Second",
						description: "Beta text",
						preview: "b",
					},
				],
			},
		],
	});

	const lines = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state: described,
		theme,
		width: 120,
		editor,
	});

	const pane = box(lines);
	assert(pane.some((line) => line.includes("│ Alpha text")));
	assert.equal(lines.filter((line) => line.includes("Alpha text")).length, 1);
	assert(!lines.some((line) => line.includes("Beta text")));
	assert(lines.some((line) => line.includes("2. Second")));
});
