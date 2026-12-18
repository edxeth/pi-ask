import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER,
	type EditorTheme,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import { createInitialState } from "../src/state/create.ts";
import { windowScrollRegion } from "../src/state/form-layout.ts";
import type { AskParams } from "../src/types.ts";
import { createAskAutocompleteProvider } from "../src/ui/autocomplete.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import {
	renderEditorBlock,
	wrapPreviewLine,
} from "../src/ui/render-helpers.ts";
import { SkillReferenceEditor } from "../src/ui/skill-reference-editor.ts";
import { execResult } from "./pi-host-fakes.ts";

// SAFETY: the render paths under test call only fg, bg and bold on the theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as never;

// SAFETY: renderAskScreen reads only getText and render from the editor.
const emptyEditor = { getText: () => "", render: () => [] } as never;

/** The skill API request fields this fake provider reads. */
const SkillRequestSchema = Type.Object({
	operation: Type.String(),
	reply: Type.Function([Type.Unknown()], Type.Void()),
});

const ESC = "\u001b";
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
const APC = new RegExp(`${ESC}_[^\\u0007]*\\u0007`, "g");
const plain = (line: string) => line.replace(SGR, "").replace(APC, "");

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

/** Every frame of the form over all its scroll positions. */
function allFrames(
	state: ReturnType<typeof createInitialState>,
	width: number,
	rows: number
): string[][] {
	const viewport = viewportFor(rows);

	const args = {
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width,
		editor: emptyEditor,
		viewport,
	};

	const frames = [renderAskScreen(args)];

	for (let top = 0; top <= viewport.maxTop; top++) {
		viewport.scrollTop = top;
		viewport.followFocus = false;
		frames.push(renderAskScreen(args));
	}

	return frames;
}

async function startFlow(params: AskParams, rows: number, columns: number) {
	getAskConfigStore().setConfig({
		...DEFAULT_ASK_CONFIG,
		notifications: { ...DEFAULT_ASK_CONFIG.notifications, enabled: false },
	});

	let component:
		| {
				render(width: number): string[];
				handleInput(data: string): void;
				focused?: boolean;
		  }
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
		} as never,
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);
	component.focused = true;
	component.render(columns);

	return { component, flow };
}

async function close(
	component: { handleInput(data: string): void },
	flow: Promise<unknown>
) {
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
}

// F2: with one region row the sticky label cannot sit beside the cursor, so the region shows the cursor line.
test("a one-row region shows an editor's cursor line instead of its sticky label", () => {
	const view = windowScrollRegion({
		contentRows: 12,
		followFocus: true,
		focus: { start: 2, end: 10 },
		regionRows: 1,
		sticky: { start: 2, end: 10, cursorRow: 7 },
		top: 0,
	});

	assert.deepEqual(view.rows, [7]);
});

// F2: ordinary and preview custom-answer editors follow the cursor on 1- and 2-row forms.
test("custom-answer editors on 1- and 2-row forms show the typed tail and cursor", async () => {
	const questions: AskParams["questions"][] = [
		[{ id: "q", prompt: "Pick", options: [{ value: "a", label: "A" }] }],
		[
			{
				id: "q",
				prompt: "Pick",
				type: "preview",
				options: [
					{ value: "a", label: "A", preview: "alpha\nbeta\ngamma" },
					{ value: "b", label: "B", preview: "delta" },
				],
			},
		],
	];

	for (const set of questions) {
		for (const rows of [1, 2]) {
			const { component, flow } = await startFlow({ questions: set }, rows, 46);
			const custom = String(set[0]?.options.length + 1);
			component.handleInput(custom);
			component.render(46);

			for (const char of `${"0123456789".repeat(12)}ENDMARK`) {
				component.handleInput(char);
			}

			const frame = component.render(46);
			const text = frame.join("\n");
			assert.ok(
				text.includes(CURSOR_MARKER),
				`${set[0]?.type ?? "single"} rows ${rows}: ${JSON.stringify(frame)}`
			);
			assert.ok(text.includes("ENDMARK"), `rows ${rows}`);
			await close(component, flow);
		}
	}
});

// F3: the real editor's bottom border is dropped; every autocomplete row stays, even one labelled like a rule.
test("autocomplete rows survive and the editor's bottom border is removed structurally", async () => {
	const events: Pick<ExtensionAPI["events"], "emit"> = {
		emit(_, message) {
			assert.ok(Value.Check(SkillRequestSchema, message));
			const { reply } = message;

			if (message.operation === "probe") {
				reply({
					version: 1,
					operation: "probe",
					available: true,
					versions: [1],
				});
			}

			if (message.operation === "suggest") {
				reply({
					version: 1,
					operation: "suggest",
					items: [
						{ value: "skill:a", label: "alpha" },
						{ value: "skill:b", label: "────" },
					],
				});
			}
		},
	};

	const id = (value: string) => value;

	const editorTheme: EditorTheme = {
		borderColor: id,
		selectList: {
			description: id,
			noMatch: id,
			scrollInfo: id,
			selectedPrefix: id,
			selectedText: id,
		},
	};

	const editor = new SkillReferenceEditor(
		// SAFETY: pi-tui's Editor reads only requestRender and terminal.rows from its TUI.
		{
			requestRender() {
				/* no paint loop */
			},
			terminal: { rows: 30 },
		} as never,
		editorTheme
	);

	editor.focused = true;
	editor.setAutocompleteProvider(
		createAskAutocompleteProvider(process.cwd(), [], events)
	);

	for (const char of "────") {
		editor.handleInput(char);
	}

	editor.handleInput("\n");
	editor.handleInput("/");
	await new Promise((resolve) => setTimeout(resolve, 40));
	const rendered = editor.render(20);
	{
		const lines: string[] = [];
		renderEditorBlock({
			lines,
			editorLines: rendered,
			width: 24,
			theme,
			indent: "",
			availableWidth: 22,
		});
		const rows = lines.map((line) => plain(line).trim());
		// The typed rule, the cursor line, then both suggestions.
		assert.equal(rows.length, 4, JSON.stringify(rows));
		assert.ok(rows[0]?.endsWith("────"), JSON.stringify(rows));
		assert.ok(rows[2]?.includes("alpha"), JSON.stringify(rows));
		assert.equal(rows[3], "────", JSON.stringify(rows));
		assert.ok(!rows.some((row) => row.includes("─".repeat(10))));
	}
});

// F4: a two-cell grapheme is never dropped at widths of 2 or more.
test("a wide grapheme in prompts, options and previews shows at widths 2 to 6", () => {
	const state = createInitialState({
		questions: [
			{
				id: "q",
				label: "Q",
				prompt: "漢",
				type: "preview",
				options: [
					{ value: "a", label: "字", preview: "語" },
					{ value: "b", label: "B", preview: "x" },
				],
			},
		],
	});

	for (let width = 2; width <= 6; width++) {
		const frames = allFrames(state, width, 18);
		const text = frames.flat().join("\n");

		for (const glyph of ["漢", "字", "語"]) {
			assert.ok(text.includes(glyph), `${glyph} missing at width ${width}`);
		}

		for (const line of frames.flat()) {
			assert.ok(visibleWidth(line) <= width, `${line} at width ${width}`);
		}
	}
});

// F4: typed wide text in an editor is never dropped at narrow widths.
test("wide typed text shows in the custom-answer editor at widths 2 to 6", async () => {
	for (let width = 2; width <= 6; width++) {
		const { component, flow } = await startFlow(
			{
				questions: [
					{ id: "q", prompt: "P", options: [{ value: "a", label: "A" }] },
				],
			},
			18,
			width
		);

		component.handleInput("2");
		component.render(width);
		component.handleInput("漢");
		const frame = component.render(width);
		assert.ok(frame.join("\n").includes("漢"), `width ${width}`);

		for (const line of frame) {
			assert.ok(visibleWidth(line) <= width, `${line} at width ${width}`);
		}

		await close(component, flow);
	}
});

// F14: header rows moved into the region of a 1- or 2-row form fit beside the scrollbar, and a visible button stays clickable.
test("tiny forms lay moved header rows out to the region width and keep the button target", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q",
				label: "Question",
				prompt: "Pick",
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	for (const width of [20, 30, 46]) {
		for (const rows of [1, 2, 3]) {
			const viewport = viewportFor(rows);

			const args = {
				config: DEFAULT_ASK_CONFIG,
				state,
				theme,
				width,
				editor: emptyEditor,
				viewport,
			};

			let buttonShown = false;

			// The first render follows focus; then every offset from the top.
			for (let top = -1; top <= viewport.maxTop; top++) {
				if (top >= 0) {
					viewport.scrollTop = top;
					viewport.followFocus = false;
				}

				const frame = renderAskScreen(args);

				for (const line of frame) {
					assert.ok(
						visibleWidth(line) <= width,
						`${rows} rows, width ${width}: ${JSON.stringify(frame)}`
					);
				}

				const y = frame.findIndex((line) => line.includes("[-]"));

				if (y >= 0) {
					buttonShown = true;
					const start = (frame[y] ?? "").indexOf("[-]");
					const toggle = (frame[y] ?? "").indexOf("[^]");

					const expected: AskViewport["minimizeButton"] = {
						y,
						start,
						end: start + 3,
					};

					if (toggle >= 0) {
						expected.maximize = { start: toggle, end: toggle + 3 };
					}

					assert.deepEqual(viewport.minimizeButton, expected);
				} else {
					assert.equal(viewport.minimizeButton, undefined);
				}
			}

			assert.ok(
				buttonShown,
				`${rows} rows, width ${width}: button never shown`
			);
		}
	}
});

// F16: ANSI sequences are atomic, measured as zero cells, and the active style carries to continuation rows.
test("preview wrapping keeps ANSI sequences whole and carries the style across rows", () => {
	const red = `${ESC}[31m`;
	const reset = `${ESC}[0m`;
	const rows = wrapPreviewLine(`${red}abcdefghijklmnop${reset}`, 4);
	const visible = rows.map((row) => plain(row).replace("↪ ", "")).join("");
	assert.equal(visible, "abcdefghijklmnop");

	for (const row of rows) {
		assert.ok(visibleWidth(row) <= 4, JSON.stringify(row));
		// Every escape starts a whole SGR sequence.
		assert.equal(
			row.split(ESC).length - 1,
			(row.match(SGR) ?? []).length,
			JSON.stringify(row)
		);
		assert.ok(row.includes(red), `style carried: ${JSON.stringify(row)}`);
		assert.ok(row.endsWith(reset), `reset at row end: ${JSON.stringify(row)}`);
	}

	assert.equal(plain(rows[0] ?? ""), "abcd");
});

// F16: OSC and APC strings (links, cursor markers) are single zero-width tokens too.
test("preview wrapping keeps OSC and APC strings whole and zero-width", () => {
	const apc = `${ESC}_pi:c\u0007`;
	const link = `${ESC}]8;;https://x${ESC}\\`;
	assert.deepEqual(wrapPreviewLine(`${apc}abcdefgh`, 5).map(plain), [
		"abcde",
		"↪ fgh",
	]);
	const rows = wrapPreviewLine(`${link}abcdefgh`, 5);
	assert.equal(rows[0], `${link}abcde`);
});

// F16: wrapping stays one pass over the line, with styles every few characters.
// Compares growth, not wall time, so a loaded machine does not fail it: 8x the text
// takes about 8x the time when linear and over 40x when quadratic.
test("ANSI preview wrapping is linear in the line length", () => {
	const chunk = `${ESC}[3${"1"}mab${ESC}[0m cd `;

	const fastest = (repeats: number) => {
		const line = chunk.repeat(repeats);
		let best = Number.POSITIVE_INFINITY;

		for (let run = 0; run < 3; run++) {
			const start = performance.now();
			const rows = wrapPreviewLine(line, 40);
			best = Math.min(best, performance.now() - start);
			assert.ok(rows.length > repeats / 10);
		}

		return best;
	};

	const small = fastest(2500);
	const large = fastest(20_000);
	assert.ok(
		large < small * 24,
		`${Math.round(small)} ms -> ${Math.round(large)} ms`
	);
});
