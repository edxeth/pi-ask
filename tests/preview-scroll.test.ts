import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { getPageTop, windowScrollRegion } from "../src/state/form-layout.ts";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { createInitialState } from "../src/state/create.ts";
import type { AskParams, AskResult } from "../src/types.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import { execResult, useHalfHeight } from "./pi-host-fakes.ts";

// DESIGN.md "Option column beside a preview" and "Sticky label above a
// stacked preview" (preview scroll round 1): beside the options the list
// stays in view while the preview scrolls; below them the focused label sticks.
// Round 2: every row of a wrapped label sticks, unless the label takes more
// than a third of the region; then nothing sticks.

const DOWN = "\u001b[B";
const PAGE_DOWN = "\u001b[1;2B";
const LABEL_ONE = "▶ 1. Primary plus two replicas";
const LABEL_TWO = "▶ 2. Primary with a dedicated";
const LABEL_TWO_END = "reporting replica";
const MAX_PRESSES = 60;
const COUNT_ABOVE = /↑ \d+/;

// The wrapped label's second row in the option column, not in the box heading.
const WRAPPED_LABEL_END = /^ {3}that wraps /;

const PreviewQuestionSchema = Type.Object({
	options: Type.Array(
		Type.Object({ label: Type.String(), preview: Type.String() })
	),
	prompt: Type.String(),
	type: Type.Literal("preview"),
});

const FixtureSchema = Type.Object({
	questions: Type.Array(Type.Unknown()),
	title: Type.String(),
});

// Default config: the frames must not depend on the user's pi-ask settings.
const agentDir = mkdtempSync(join(tmpdir(), "pi-ask-preview-scroll-"));

process.env.PI_CODING_AGENT_DIR = agentDir;

test.after(() => rmSync(agentDir, { force: true, recursive: true }));

/** The Topology question of long-ask.json, the fixture's only preview question. */
function readTopology() {
	const parsed: unknown = JSON.parse(
		readFileSync(new URL("./fixtures/long-ask.json", import.meta.url), "utf8")
	);

	assert.ok(Value.Check(FixtureSchema, parsed), "long-ask.json has questions");

	const question = parsed.questions.find((entry) =>
		Value.Check(PreviewQuestionSchema, entry)
	);

	assert.ok(Value.Check(PreviewQuestionSchema, question), "a preview question");

	return { question, title: parsed.title };
}

const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
};

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

interface FakeTui {
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

type FlowFactory = (
	tui: FakeTui,
	fakeTheme: typeof theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => FlowComponent;

/** The Topology question alone, at `columns` and `rows` available rows. */
function openTopology(columns: number, rows: number) {
	const { question, title } = readTopology();

	return openFlow(
		{
			title,
			questions: [
				{
					...question,
					id: "topology",
					// The fixture omits values; the flow needs them.
					options: question.options.map((option) => ({
						...option,
						value: option.label,
					})),
				},
			],
		},
		columns,
		rows
	);
}

/** An ask form for `params`, at `columns` and `rows` available rows. */
async function openFlow(params: AskParams, columns: number, rows: number) {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	let component: FlowComponent | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			notify() {
				// Not used by this flow.
			},
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					const tui: FakeTui = {
						terminal: { rows, columns },
						requestRender() {
							// The test renders on demand.
						},
					};

					component ??= factory(tui, theme, {}, resolve);
				});
			},
		},
	};

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom; the form reads
		// only terminal and requestRender of the TUI and fg, bg and bold of the
		// theme; its factory returns the ask component.
		ctx as never,
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	for (let tick = 0; tick < 200 && !component; tick++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	assert.ok(component);
	// The arrow edge rule measures the last render, as in the TUI.
	component.render(columns);

	const close = async () => {
		component?.handleInput("\u0003");
		component?.handleInput("\u0003");
		await flow;
	};

	return { close, component };
}

/** Frames of plain ↓ presses until focus moves past option `focused` (1-based). */
function walkDown(
	component: FlowComponent,
	width: number,
	focused: number
): string[][] {
	const frames: string[][] = [];

	for (let press = 0; press < MAX_PRESSES; press++) {
		component.handleInput(DOWN);
		const frame = component.render(width);

		if (frame.some((line) => line.includes(`▶ ${focused + 1}. `))) {
			break;
		}

		frames.push(frame);
	}

	return frames;
}

const has = (frame: string[], text: string) =>
	frame.some((line) => line.includes(text));

// The option column's rows at 109 columns: labels only, wrapped to the column.
const COLUMN_ROWS = [
	"1. Primary plus two replicas",
	"(recommended)",
	"2. Primary with a dedicated",
	"reporting replica",
	"3. Citus with sharded invoices",
	"4. Type your own",
];

test("side by side at 109x24: every option label row stays in view at each ↓ through preview 1", async () => {
	const { close, component } = await openTopology(109, 24);
	const frames = walkDown(component, 109, 1);

	// The preview scrolled: its last prose line was reached.
	assert.ok(
		frames.some((frame) => has(frame, "replicas follow automatically"))
	);

	for (const frame of frames) {
		for (const row of COLUMN_ROWS) {
			assert.ok(has(frame, row), `${row} missing:\n${frame.join("\n")}`);
		}
	}

	await close();
});

test("side by side at 109x24: when focus moves to option 2, preview 2 shows from its box top and heading", async () => {
	const { close, component } = await openTopology(109, 24);
	walkDown(component, 109, 1);
	const frame = component.render(109);

	assert.ok(has(frame, "▶ 2. Primary with a dedicated"), frame.join("\n"));
	assert.ok(has(frame, "┌──"), `box top missing:\n${frame.join("\n")}`);
	assert.ok(
		has(frame, "│ Primary with a dedicated reporting replica"),
		`heading missing:\n${frame.join("\n")}`
	);

	await close();
});

test("side by side at 98x6: a list taller than the visible block rows keeps the focused label in view", async () => {
	const { close, component } = await openTopology(98, 6);
	walkDown(component, 98, 1);
	const frames = [component.render(98), ...walkDown(component, 98, 2)];

	// The list does not fit: some frame shows a window of it.
	assert.ok(frames.some((frame) => !has(frame, "4. Type your own")));
	assert.ok(frames.some((frame) => has(frame, "can lag by a few seconds")));

	for (const frame of frames) {
		assert.ok(has(frame, "▶ 2. Primary with a dedicated"), frame.join("\n"));
		assert.ok(has(frame, "reporting replica  "), frame.join("\n"));
	}

	await close();
});

test("side by side at 109x24: a page key scrolls the preview and keeps focus beside the options", async () => {
	const { close, component } = await openTopology(109, 24);
	component.handleInput(DOWN);
	const before = component.render(109);
	component.handleInput(PAGE_DOWN);
	const after = component.render(109);

	assert.notDeepEqual(after, before);
	assert.ok(has(after, LABEL_ONE), after.join("\n"));
	assert.ok(has(after, "2. Primary with a dedicated"), after.join("\n"));

	await close();
});

test("stacked at 46x29: the focused label sticks on the region's top row while the preview scrolls, and is shown once", async () => {
	// Start at the top of a fresh half-height ask, not at the toggle's scroll anchor.
	const previous = await openTopology(46, 29);
	useHalfHeight(previous.component, 46);
	await previous.close();

	const { close, component } = await openTopology(46, 29);
	const frames = walkDown(component, 46, 1);
	let stuck = 0;
	let inPlace = 0;

	for (const frame of frames) {
		const tabRow = frame.findIndex((line) => line.includes("○ Topology"));
		const regionTop = frame[tabRow + 1] ?? "";
		const labels = frame.filter((line) => line.includes(LABEL_ONE)).length;

		assert.equal(labels, 1, frame.join("\n"));

		if (regionTop.includes(LABEL_ONE)) {
			// In place, the label's next row is its description; stuck, it is not.
			const next = frame[tabRow + 2] ?? "";

			stuck += next.includes("(recommended)") ? 0 : 1;
		} else {
			inPlace++;
		}
	}

	assert.ok(stuck > 0, "the label never stuck");
	assert.ok(inPlace > 0, "the label was never in place below the region top");
	assert.ok(
		frames.some((frame) => has(frame, "replicas follow automatically"))
	);

	await close();
});

test("sticky label window: one row fewer of content, not counted above, and none in a one-row region", () => {
	const block = { start: 5, end: 40 };

	const view = windowScrollRegion({
		contentRows: 40,
		followFocus: false,
		regionRows: 10,
		sticky: block,
		top: 10,
	});

	assert.deepEqual(view.rows, [5, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
	assert.equal(view.above, 9);
	assert.equal(view.below, 21);
	// The last line is reached under the sticky row.
	assert.equal(view.maxTop, 31);

	// The label in place: no sticky row.
	assert.deepEqual(
		windowScrollRegion({
			contentRows: 40,
			followFocus: false,
			regionRows: 10,
			sticky: block,
			top: 5,
		}).rows,
		[5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
	);

	assert.deepEqual(
		windowScrollRegion({
			contentRows: 40,
			followFocus: false,
			regionRows: 1,
			sticky: block,
			top: 10,
		}).rows,
		[10]
	);
});

test("page keys under a sticky label move by the rows in view, so no line is skipped", () => {
	const sticky = { start: 5, end: 40 };
	const page = { maxTop: 31, regionRows: 10, sticky };

	// Rows 10-18 show under the label; the next page starts at row 19.
	assert.equal(getPageTop({ ...page, direction: 1, top: 10 }), 19);
	// Back up: the page above ends at row 18.
	assert.equal(getPageTop({ ...page, direction: -1, top: 19 }), 10);
	// The label in place shows rows 5-14.
	assert.equal(getPageTop({ ...page, direction: 1, top: 5 }), 15);
});

/** Frames of option 2's walk: its label shows, then the preview scrolls. */
async function walkOptionTwo(width: number, rows: number) {
	const { close, component } = await openTopology(width, rows);
	walkDown(component, width, 1);
	const frames = [component.render(width), ...walkDown(component, width, 2)];
	await close();

	return frames;
}

test("stacked at 39x30: both rows of the wrapped label '2. Primary with a dedicated reporting replica' stick", async () => {
	const frames = await walkOptionTwo(39, 26);
	let stuck = 0;

	for (const frame of frames) {
		const row = frame.findIndex((line) => line.includes(LABEL_TWO));

		assert.ok(row > 0, frame.join("\n"));
		// The label is never cut: its second row follows its first.
		assert.ok(frame[row + 1]?.includes(LABEL_TWO_END), frame.join("\n"));

		// Stuck, the label's description does not follow it.
		stuck += frame[row + 2]?.includes("Moves heavy reports") ? 0 : 1;
	}

	assert.ok(stuck > 0, "the label never stuck");
	assert.ok(frames.some((frame) => has(frame, "logical stream.")));
});

test("stacked at 39x7 (a 5-row region): a label taller than a third of the region does not stick, is never cut, and every preview line is reached", async () => {
	const frames = await walkOptionTwo(39, 7);
	const seen = frames.flat().join("\n");

	for (const frame of frames) {
		const row = frame.findIndex((line) => line.includes(LABEL_TWO));

		if (row >= 0 && row + 1 < frame.length - 1) {
			assert.ok(frame[row + 1]?.includes(LABEL_TWO_END), frame.join("\n"));
		}
	}

	assert.ok(
		frames.some((frame) => !has(frame, LABEL_TWO)),
		"the label stuck"
	);

	for (const text of [
		"Moves heavy reports",
		"Reports get their own indexes",
		"can lag",
		"month-end close",
		"logical stream.",
	]) {
		assert.ok(seen.includes(text), text);
	}
});

test("sticky label window: every label row sticks while the label takes at most a third of the region", () => {
	const window = (labelRows: number, regionRows: number, top = 10) =>
		windowScrollRegion({
			contentRows: 40,
			followFocus: false,
			regionRows,
			sticky: { start: 5, end: 40, labelRows },
			top,
		});

	// Three label rows in a 10-row region: rows 5-7 stick, rows 12-18 under them.
	const view = window(3, 10);
	assert.deepEqual(view.rows, [5, 6, 7, 12, 13, 14, 15, 16, 17, 18]);
	assert.equal(view.above, 9);
	assert.equal(view.below, 21);
	// At the first sticky top the rows under the label follow it: nothing hides.
	assert.deepEqual(window(3, 10, 6).rows, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
	// Four rows are more than a third of 10: nothing sticks.
	assert.deepEqual(
		window(4, 10).rows,
		[10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
	);
	// Under 3 region rows even one label row is more than a third.
	assert.deepEqual(window(1, 2).rows, [10, 11]);
});

test("page keys under a wrapped sticky label skip no line", () => {
	const sticky = { start: 5, end: 40, labelRows: 3 };
	const page = { maxTop: 31, regionRows: 10, sticky };

	// Top 10 shows rows 12-18 under the label; the next page shows from row 19.
	assert.equal(getPageTop({ ...page, direction: 1, top: 10 }), 17);
	// Back up: the page above ends at row 18.
	assert.equal(getPageTop({ ...page, direction: -1, top: 17 }), 10);
	// The label in place shows rows 5-14; the next page shows from row 15.
	assert.equal(getPageTop({ ...page, direction: 1, top: 5 }), 13);
});

// Review F1: the region scrolls one line further at its end whenever the
// label sticks at the plain last top, also when it stops sticking one row later.
test("sticky label window: the last row is reached whether the label sticks at the plain end, stops one row later, or never sticks there", () => {
	const atEnd = (blockEnd: number, top = 99) =>
		windowScrollRegion({
			contentRows: 10,
			followFocus: false,
			regionRows: 3,
			sticky: { start: 2, end: blockEnd, labelRows: 1 },
			top,
		});

	// The block runs to the last row: the label sticks at tops 7 and 8.
	assert.deepEqual(atEnd(10), {
		above: 7,
		below: 0,
		maxTop: 8,
		rows: [2, 8, 9],
		top: 8,
	});

	// One row (a count row) follows the block: the label sticks at 7 and hides
	// row 9; at 8 the block no longer fills the rows under it.
	assert.deepEqual(atEnd(9, 7).rows, [2, 7, 8]);
	assert.equal(atEnd(9, 7).below, 1);
	assert.deepEqual(atEnd(9), {
		above: 8,
		below: 0,
		maxTop: 8,
		rows: [8, 9],
		top: 8,
	});

	// Two rows follow the block: no label sticks at 7, so 7 is the last top.
	assert.deepEqual(atEnd(8), {
		above: 7,
		below: 0,
		maxTop: 7,
		rows: [7, 8, 9],
		top: 7,
	});
});

// Review F1: with footer hints off the count has a row of its own after the
// stacked block; scrolled to the end, that row shows.
test("stacked at 20x5 with footer hints off: the count row after a sticky label's block is reached at the last top", () => {
	const state = createInitialState({
		title: "T",
		questions: [
			{
				id: "q",
				label: "Q",
				type: "preview",
				prompt: "Pick",
				options: [{ label: "Alpha", value: "a", preview: "unique0" }],
			},
		],
	});

	const config = {
		...DEFAULT_ASK_CONFIG,
		behaviour: { ...DEFAULT_ASK_CONFIG.behaviour, showFooterHints: false },
	};

	const viewport: AskViewport = {
		rows: 5,
		formRows: 0,
		followFocus: false,
		maxTop: 0,
		optionStarts: [],
		regionRows: 0,
		scrollTop: 0,
	};

	const render = () =>
		renderAskScreen({
			config,
			// SAFETY: renderAskScreen reads only getText and render from the editor.
			editor: { getText: () => "", render: () => [] } as never,
			state,
			// SAFETY: the render paths under test call only fg, bg and bold.
			theme: theme as never,
			viewport,
			width: 20,
		});

	render();
	assert.ok(viewport.stickyLabel, "a stacked preview's label can stick");
	viewport.scrollTop = viewport.maxTop;
	const frame = render();

	assert.ok(
		frame.some((line) => COUNT_ABOVE.test(line)),
		`count row missing at the last top:\n${frame.join("\n")}`
	);
	assert.ok(has(frame, "unique0"), frame.join("\n"));
});

/** A side-by-side preview question whose first label wraps to two rows in the column. */
function wrappedLabelAsk(recommended: boolean): AskParams {
	return {
		questions: [
			{
				id: "p",
				label: "Preview",
				prompt: "Pick",
				type: "preview",
				options: [
					{
						label: "Alpha long option label that wraps",
						value: "a",
						recommended,
						preview: Array.from(
							{ length: 18 },
							(_, line) => `line${line}`
						).join("\n"),
					},
					{ label: "Beta", value: "b", preview: "beta" },
				],
			},
		],
	};
}

// Review F2: the column window holds the focused label's rows; a
// `(recommended)` row under it does not count toward the fit.
for (const recommended of [true, false]) {
	test(`side by side at 100x3, ${recommended ? "with" : "without"} a (recommended) row: both rows of the focused wrapped label stay in view while its preview scrolls`, async () => {
		const { close, component } = await openFlow(
			wrappedLabelAsk(recommended),
			100,
			3
		);

		const frames = walkDown(component, 100, 1);
		const scrolled = frames.filter((frame) => has(frame, "│ line"));

		assert.ok(
			frames.some((frame) => has(frame, "line17")),
			"the preview's last line was never reached"
		);
		assert.ok(scrolled.length > 0, "the preview never scrolled");

		for (const frame of scrolled) {
			const view = frame.join("\n");

			assert.ok(has(frame, "▶ 1. Alpha long option label"), view);
			assert.ok(
				frame.some((line) => WRAPPED_LABEL_END.test(line)),
				view
			);
		}

		await close();
	});
}
