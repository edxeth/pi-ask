import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import {
	pushWrappedText,
	renderBox,
	renderEditorBlock,
	renderFooterText,
} from "../src/ui/render-helpers.ts";
import type { Theme } from "../src/ui/render-types.ts";

const ABC_PATTERN = /abc/;
const BORDER_PATTERN = /┌|└/;
const TYPE_YOUR_PATTERN = /Type your/;
const SELECTED_BG_PATTERN = /\{selectedBg\}/;

function mockTheme() {
	// SAFETY: renderEditorBlock reads only fg and bg of its theme.
	return {
		fg(color: string, text: string) {
			return `<${color}>${text}</${color}>`;
		},
		bg(color: string, text: string) {
			return `{${color}}${text}{/${color}}`;
		},
	} as Theme;
}

test("renderEditorBlock strips editor borders", () => {
	const lines: string[] = [];
	renderEditorBlock({
		lines,
		editorLines: ["┌──┐", "abc", "└──┘"],
		width: 40,
		theme: mockTheme(),
		indent: "   ",
		availableWidth: 40,
	});

	assert.equal(lines.length, 1);
	assert.match(lines[0], ABC_PATTERN);
	assert.match(lines[0], SELECTED_BG_PATTERN);
	assert.doesNotMatch(lines[0], BORDER_PATTERN);
});

test("renderEditorBlock shows a muted placeholder when empty", () => {
	const lines: string[] = [];
	renderEditorBlock({
		lines,
		editorLines: ["┌──┐", "  ", "└──┘"],
		width: 40,
		theme: mockTheme(),
		indent: "   ",
		availableWidth: 40,
		placeholder: "Type your",
		isEmpty: true,
	});

	assert.equal(lines.length, 1);
	assert.match(lines[0], TYPE_YOUR_PATTERN);
	assert.match(lines[0], SELECTED_BG_PATTERN);
	assert.doesNotMatch(lines[0], BORDER_PATTERN);
});

test("renderEditorBlock reapplies background after editor reset sequences", () => {
	const lines: string[] = [];
	renderEditorBlock({
		lines,
		editorLines: ["┌──┐", "abc\x1b[7m \x1b[0m", "└──┘"],
		width: 40,
		theme: mockTheme(),
		indent: "   ",
		availableWidth: 40,
	});

	assert.equal(lines.length, 1);
	assert.match(lines[0], SELECTED_BG_PATTERN);
	assert(lines[0].includes("\x1b[0m{selectedBg}"));
});

test("editing footers do not advertise tab navigation", () => {
	assert.equal(
		renderFooterText(DEFAULT_ASK_CONFIG, "input"),
		" Enter submit · Esc close · ? settings"
	);
	assert.equal(
		renderFooterText(DEFAULT_ASK_CONFIG, "note"),
		" Enter save · Esc close · ? settings"
	);
});

test("editing footers use configured key labels", () => {
	const config = {
		...DEFAULT_ASK_CONFIG,
		keymaps: {
			...DEFAULT_ASK_CONFIG.keymaps,
			noteEditor: {
				...DEFAULT_ASK_CONFIG.keymaps.noteEditor,
				save: ["ctrl+k"],
				close: ["q"],
			},
		},
	};

	assert.equal(
		renderFooterText(config, "note"),
		" Ctrl+K save · Q close · ? settings"
	);
});

test("preview box uses pi's border token on all four edges", () => {
	const calls: [string, string][] = [];

	// SAFETY: renderBox reads only fg of its theme.
	const theme = {
		fg(color: string, text: string) {
			calls.push([color, text]);

			return text;
		},
	} as Theme;

	const lines = renderBox([{ text: "Preview", color: "text" }], 20, theme);
	assert.equal(lines.length, 3);
	assert.deepEqual(
		calls.flatMap(([color, text]) => (color === "border" ? [text] : [])),
		["┌──────────────────┐", "└──────────────────┘", "│", "│"]
	);
	assert.ok(
		calls.some(([color, text]) => color === "text" && text === "Preview")
	);
});

test("wrapped text with a wider continuation prefix keeps every word", () => {
	// SAFETY: pushWrappedText reads only fg of its theme.
	const plain = { fg: (_: string, text: string) => text } as Theme;

	const text =
		"A long custom answer that runs past the edge so that each visual line wraps";

	for (const width of [30, 41, 57]) {
		const lines: string[] = [];
		pushWrappedText(lines, text, width, plain, "text", "   ", "     ");
		assert(!lines.some((line) => line.includes("...")));
		assert.equal(lines.join(" ").replace(/\s+/g, " ").trim(), text);
	}
});
