import assert from "node:assert/strict";
import { type Editor, type TUI, visibleWidth } from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../../src/config/defaults.ts";
import { createInitialState } from "../../src/state/create.ts";
import { getFormRowBudget } from "../../src/state/form-layout.ts";
import { enterInputMode, moveOption } from "../../src/state/transitions.ts";
import type { AskState } from "../../src/types.ts";
import { type AskViewport, renderAskScreen } from "../../src/ui/render.ts";
import type { Theme } from "../../src/ui/render-types.ts";
import { SkillReferenceEditor } from "../../src/ui/skill-reference-editor.ts";

/*
 * Deterministic sweep in place of a property test (no property-testing
 * library is approved): widths 2-60 (see WIDTHS), form heights 1-20, every scroll
 * offset. Invariants: no line wider than the terminal, no frame over its row
 * budget, and every token of the fixture shown in some frame (the cut
 * header title excepted). Tokens are
 * distinct two-cell CJK graphemes, so a token is never a prefix of another
 * and is never split across rows.
 */

// SAFETY: the form reads only fg, bg and bold of its theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as Theme;

// SAFETY: renderAskScreen reads only getText and render of the editor.
const emptyEditor: Editor = { getText: () => "", render: () => [] } as never;

const identity = (text: string): string => text;
const ESC = "\u001b";

let nextToken = 0x4e_00;

/** `count` fresh tokens, each a distinct CJK grapheme. */
function tokens(count: number): string[] {
	return Array.from({ length: count }, () => String.fromCodePoint(nextToken++));
}

const ascii = (count: number, word: string) =>
	Array.from({ length: count }, (_, index) => `${word}${index}`).join(" ");

interface Fixture {
	editor?: SkillReferenceEditor;
	footerNotice?: string;
	name: string;
	state: AskState;
	tokens: string[];
}

export function fixtures(): Fixture[] {
	const title = tokens(4);
	const prompt = tokens(4);
	const labels = tokens(3);
	const descriptions = tokens(3);
	const notice = tokens(3);

	const longTitle: Fixture = {
		name: "long title, wide prompt and options, notice",
		state: createInitialState({
			title: `${title.join(" ")} ${ascii(2, "title")}`,
			questions: [
				{
					id: "q",
					label: "Q",
					prompt: `${ascii(2, "p")} ${prompt.join("")} ${ascii(2, "q")}`,
					options: labels.map((label, index) => ({
						value: `v${index}`,
						label: `${label} ${ascii(2, "o")}`,
						description: `${descriptions[index]} ${ascii(2, "d")}`,
					})),
				},
				{
					id: "q2",
					label: "Second",
					prompt: "P",
					options: [{ value: "x", label: "X" }],
				},
			],
		}),
		footerNotice: `${ascii(3, "n")} ${notice.join(" ")}`,
		// The title is header text, cut to one row by design, so its tokens need not all show.
		tokens: [...prompt, ...labels, ...descriptions, ...notice],
	};

	const previewTokens = tokens(6);

	const ansiPreview = previewTokens
		.map((token, index) => `${ESC}[3${(index % 6) + 1}m${token}x${ESC}[0m`)
		.join(" ");

	const previewLabel = tokens(2);

	const preview: Fixture = {
		name: "ANSI preview text",
		state: createInitialState({
			questions: [
				{
					id: "q",
					prompt: "Pick",
					type: "preview",
					options: [
						{
							value: "a",
							label: previewLabel[0] ?? "",
							preview: `${ansiPreview}\n${ESC}[1m${ascii(4, "line")}${ESC}[0m`,
						},
						{ value: "b", label: previewLabel[1] ?? "", preview: "b" },
					],
				},
			],
		}),
		tokens: [...previewTokens, previewLabel[0] ?? ""],
	};

	const typed = tokens(6);

	const tui = {
		requestRender() {
			/* no paint loop */
		},
		terminal: { rows: 10_000 },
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

	editor.focused = true;
	editor.setText(`${ascii(3, "typed")} ${typed.join(" ")} ${ascii(3, "x")}`);

	let typing = createInitialState({
		questions: [
			{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	typing = enterInputMode(moveOption(typing, 1), "q");

	const answer: Fixture = {
		editor,
		footerNotice: "Draft",
		name: "long typed answer",
		state: typing,
		tokens: typed,
	};

	return [longTitle, preview, answer];
}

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

/** Every width where layouts change most (2-12), then a spread up to 60. */
const WIDTHS = [
	...Array.from({ length: 11 }, (_, index) => index + 2),
	14,
	16,
	19,
	23,
	28,
	34,
	41,
	50,
	60,
];

export function sweep(fixture: Fixture) {
	for (const width of WIDTHS) {
		for (let formRows = 1; formRows <= 20; formRows++) {
			// Forms over 10 rows take half the available rows.
			sweepOneSize(fixture, width, formRows <= 10 ? formRows : formRows * 2);
		}
	}
}

/** Every scroll offset of one terminal size. */
function sweepOneSize(fixture: Fixture, width: number, rows: number) {
	const viewport = viewportFor(rows);

	const args = {
		config: DEFAULT_ASK_CONFIG,
		editor: fixture.editor ?? emptyEditor,
		footerNotice: fixture.footerNotice,
		state: fixture.state,
		theme,
		viewport,
		width,
	};

	const seen = new Set<string>();
	const at = `${fixture.name}: width ${width}, rows ${rows}`;
	checkFrame(renderAskScreen(args), `${at}, first render`, width, rows);
	collectTokens(renderAskScreen(args), fixture.tokens, seen);

	for (let top = 0; top <= viewport.maxTop; top++) {
		viewport.scrollTop = top;
		viewport.followFocus = false;
		const frame = renderAskScreen(args);
		checkFrame(frame, `${at}, top ${top}`, width, rows);
		collectTokens(frame, fixture.tokens, seen);
	}

	const missing = fixture.tokens.filter((token) => !seen.has(token));
	assert.deepEqual(missing, [], at);
}

function checkFrame(frame: string[], at: string, width: number, rows: number) {
	assert.ok(
		frame.length <= getFormRowBudget(rows),
		`${at}: ${frame.length} rows`
	);

	for (const line of frame) {
		assert.ok(visibleWidth(line) <= width, `${at}: ${JSON.stringify(line)}`);
	}
}

function collectTokens(frame: string[], tokens: string[], seen: Set<string>) {
	const text = frame.join("\n");

	for (const token of tokens) {
		if (text.includes(token)) {
			seen.add(token);
		}
	}
}
