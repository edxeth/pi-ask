import assert from "node:assert/strict";
import test from "node:test";
import type { TUI } from "@earendil-works/pi-tui";
import { SkillReferenceEditor } from "../src/ui/skill-reference-editor.ts";
import { createUnboundedEditorTui } from "../src/ui/unbounded-editor-tui.ts";

const identity = (text: string): string => text;

interface FakeTui {
	tui: TUI;
	renderRequests: number[];
}

function createFakeTui(rows: number): FakeTui {
	const renderRequests: number[] = [];

	const fake = {
		terminal: { rows, columns: 80 },
		requestRender() {
			renderRequests.push(1);
		},
	};

	// SAFETY: pi-tui's Editor reads only `terminal.rows` and calls
	// `requestRender` on its TUI, and the fake provides both.
	return { tui: fake as TUI, renderRequests };
}

function createEditor(tui: TUI): SkillReferenceEditor {
	return new SkillReferenceEditor(tui, {
		borderColor: identity,
		selectList: {
			description: identity,
			noMatch: identity,
			scrollInfo: identity,
			selectedPrefix: identity,
			selectedText: identity,
		},
	});
}

const twentyLines = Array.from(
	{ length: 20 },
	(_, index) => `line ${String(index + 1).padStart(2, "0")}`
).join("\n");

// Contract: custom-answer and note editors show every line inline.
test("an editor on the unbounded TUI shows every line on a short terminal", () => {
	const { tui } = createFakeTui(24);
	const editor = createEditor(createUnboundedEditorTui(tui));
	editor.setText(twentyLines);

	const rendered = editor.render(40).join("\n");

	assert.match(rendered, /line 01/);
	assert.match(rendered, /line 20/);
});

test("an editor on pi's TUI alone scrolls inside a short terminal", () => {
	const { tui } = createFakeTui(24);
	const editor = createEditor(tui);
	editor.setText(twentyLines);

	const rendered = editor.render(40).join("\n");

	assert.doesNotMatch(rendered, /line 01/);
	assert.match(rendered, /line 20/);
});

test("the unbounded TUI passes render requests on to pi's TUI", () => {
	const { tui, renderRequests } = createFakeTui(24);

	createUnboundedEditorTui(tui).requestRender();

	assert.equal(renderRequests.length, 1);
});
