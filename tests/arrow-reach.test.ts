import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { getArrowScrollTop } from "../src/state/form-layout.ts";
import type { AskResult } from "../src/types.ts";
import { execResult } from "./pi-host-fakes.ts";

// DESIGN.md "Arrow keys at the edges": the phone has no Shift key and no
// wheel, so plain ↑ ↓ and Tab alone reach every line of every tab; drawing
// lines of a preview are reached with ↑ ↓ plus the pan keys < >.

const DOWN = "\u001b[B";
const UP = "\u001b[A";
const TAB = "\t";
const WHITESPACE = /\s+/;
const DRAWING = /[\u2190-\u21FF\u2500-\u259F\u25B2-\u25C0]/;
const SCROLLBAR_END = /[│┃]$/;
const PAN_MARKERS = /[‹›]/g;

// A visible piece of a panned drawing line: at least this long to count.
const MIN_PIECE = 3;

// Presses without a visible change before an edge counts as reached (the
// review's action focus is only a colour, so up to two presses look the same).
const STILL_PRESSES = 4;
const MAX_PRESSES = 200;

/** The fields of long-ask.json the walk reads; options have no `value` until the flow opens. */
const FixtureSchema = Type.Object({
	questions: Type.Array(
		Type.Object({
			options: Type.Array(
				Type.Object({
					description: Type.Optional(Type.String()),
					label: Type.String(),
					preview: Type.Optional(Type.String()),
				})
			),
			prompt: Type.String(),
			type: Type.Union([
				Type.Literal("single"),
				Type.Literal("multi"),
				Type.Literal("preview"),
			]),
		})
	),
	title: Type.String(),
});

// Default config: the walk must not depend on the user's pi-ask settings.
const agentDir = mkdtempSync(join(tmpdir(), "pi-ask-reach-"));

process.env.PI_CODING_AGENT_DIR = agentDir;

test.after(() => rmSync(agentDir, { force: true, recursive: true }));

function readFixture() {
	const parsed: unknown = JSON.parse(
		readFileSync(new URL("./fixtures/long-ask.json", import.meta.url), "utf8")
	);

	assert.ok(
		Value.Check(FixtureSchema, parsed),
		"long-ask.json matches FixtureSchema"
	);

	return parsed;
}

const fixture = readFixture();

const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
};

/**
 * Measured sizes (DESIGN.md) as [name, columns, available rows]: pi keeps its
 * spacer and 3-row footer. 109x28 shows the preview beside the options; the
 * 46-column sizes stack it under a sticky label.
 */
const SIZES = [
	["109x28", 109, 24],
	["46x33", 46, 29],
	["46x18", 46, 14],
	["98x10", 98, 6],
	["69x10", 69, 6],
	// The owner's phone at the current font (preview scroll round 2): wrapped labels stick whole.
	["39x30", 39, 26],
	["39x15", 39, 11],
	["85x9", 85, 5],
	["95x11", 95, 7],
] as const;

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

interface FakeTui {
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

/** The `ctx.ui.custom` factory as these tests call it: TUI and theme fakes, no keybindings. */
type FlowFactory = (
	tui: FakeTui,
	fakeTheme: typeof theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => FlowComponent;

async function openFlow(columns: number, rows: number) {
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
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional).
		// Its form reads only terminal, children and requestRender of the TUI and fg, bg
		// and bold of the theme, and schema-checks the keybindings; its factory returns
		// the ask component, which has handleInput and handleMouse.
		ctx as never,
		{
			...fixture,
			questions: fixture.questions.map((question, index) => ({
				...question,
				id: `q${index}`,
				options: question.options.map((option) => ({
					...option,
					value: option.label,
				})),
			})),
		},
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	// The config loads from disk first; wait until the form mounts.
	for (let tick = 0; tick < 200 && !component; tick++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	assert.ok(component);

	return { component, flow };
}

/**
 * Answers every question with its first option and ends on the review tab.
 * The review is walked first: moving focus on a single question changes its
 * answer.
 */
function answerAll(component: FlowComponent) {
	for (const question of fixture.questions) {
		component.handleInput("1");

		if (question.type === "multi") {
			component.handleInput(TAB);
		}
	}
}

function tokens(text: string): string[] {
	return text.split(WHITESPACE).filter(Boolean);
}

/** Visible text of a frame, without the scrollbar column and pan markers. */
function frameText(lines: string[], width: number, unmark = true): string {
	const text = lines
		.map((line) =>
			visibleWidth(line) === width ? line.replace(SCROLLBAR_END, "") : line
		)
		.join("\n");

	return unmark ? text.replace(PAN_MARKERS, " ") : text;
}

/** Presses one key until the screen stops changing, recording every frame. */
function pressUntilStill(
	component: FlowComponent,
	key: string,
	width: number,
	record: (lines: string[]) => void
) {
	let still = 0;
	let last = component.render(width).join("\n");

	for (let press = 0; press < MAX_PRESSES && still < STILL_PRESSES; press++) {
		component.handleInput(key);
		const lines = component.render(width);
		record(lines);
		panAcross(component, width, record, lines);
		const next = lines.join("\n");
		still = next === last ? still + 1 : 0;
		last = next;
	}
}

/** Pans a preview's drawing lines to their end and back, recording each step. */
function panAcross(
	component: FlowComponent,
	width: number,
	record: (lines: string[]) => void,
	start: string[]
) {
	if (!start.some((line) => line.includes("›"))) {
		return;
	}

	let steps = 0;
	let last = start.join("\n");

	for (; steps < MAX_PRESSES; steps++) {
		component.handleInput(">");
		const lines = component.render(width);
		const next = lines.join("\n");

		if (next === last) {
			break;
		}

		record(lines);
		last = next;
	}

	for (let back = 0; back <= steps; back++) {
		component.handleInput("<");
	}
}

function expectedTokens() {
	const words = new Set<string>(tokens(fixture.title));
	const drawing: string[] = [];

	for (const question of fixture.questions) {
		for (const word of tokens(question.prompt)) {
			words.add(word);
		}

		for (const option of question.options) {
			for (const word of tokens(
				`${option.label} ${option.description ?? ""}`
			)) {
				words.add(word);
			}

			for (const line of (option.preview ?? "").split("\n")) {
				if (DRAWING.test(line)) {
					drawing.push(line.trim());
					continue;
				}

				for (const token of tokens(line)) {
					words.add(token);
				}
			}
		}
	}

	return { drawing, words };
}

/**
 * A drawing line pans instead of wrapping, so it counts as reached when the
 * visible pieces of it cover every character that is not a space.
 */
function isDrawingCovered(line: string, pieces: Set<string>): boolean {
	// Shown whole, for example inside a side-by-side preview's border.
	for (const piece of pieces) {
		if (piece.includes(line)) {
			return true;
		}
	}

	const covered = Array.from(line, (char) => char === " ");
	const chars = Array.from(line);

	for (const piece of pieces) {
		const pieceChars = Array.from(piece);

		for (let at = 0; at + pieceChars.length <= chars.length; at++) {
			if (pieceChars.every((char, index) => chars[at + index] === char)) {
				pieceChars.forEach((_, index) => {
					covered[at + index] = true;
				});
			}
		}
	}

	return covered.every(Boolean);
}

/** Review answers: the label of each question's first option. */
function reviewTokens(): Set<string> {
	return new Set(
		fixture.questions.flatMap((question) =>
			tokens(question.options[0]?.label ?? "")
		)
	);
}

for (const [name, width, rows] of SIZES) {
	test(`plain ↑ ↓ and Tab reach every line of every tab of a long ask at ${name}`, async () => {
		const { component, flow } = await openFlow(width, rows);
		answerAll(component);
		const seen = new Set<string>();
		const pieces = new Set<string>();
		const reviewSeen = new Set<string>();
		const tabs = fixture.questions.length + 1;

		for (let tab = 0; tab < tabs; tab++) {
			if (tab > 0) {
				component.handleInput(TAB);
			}

			const record = (lines: string[]) => {
				for (const line of frameText(lines, width, false).split("\n")) {
					for (const piece of line.split(PAN_MARKERS)) {
						if (piece.trim().length >= MIN_PIECE) {
							pieces.add(piece.trim());
						}
					}
				}

				for (const token of tokens(frameText(lines, width))) {
					seen.add(token);

					// The walk starts on the review tab.
					if (tab === 0) {
						reviewSeen.add(token);
					}
				}
			};

			record(component.render(width));
			pressUntilStill(component, DOWN, width, record);
			pressUntilStill(component, UP, width, record);
		}

		const { drawing, words } = expectedTokens();

		const missing = [
			...[...words].filter((token) => !seen.has(token)),
			...drawing.filter((line) => !isDrawingCovered(line, pieces)),
		];

		assert.deepEqual(missing, [], `${name}: unreachable with ↑ ↓ Tab < >`);

		const missingAnswers = [...reviewTokens()].filter(
			(token) => !reviewSeen.has(token)
		);

		assert.deepEqual(missingAnswers, [], `${name}: review answers unreachable`);
		component.handleInput("\u0003");
		component.handleInput("\u0003");
		await flow;
	});
}

// Round-1 frames: one blank column always separates scroll-region text from
// the scrollbar (1-space margin, text, 1-column gap, bar).
for (const [name, width, rows] of SIZES) {
	test(`scroll-region rows keep a blank column before the scrollbar at ${name}`, async () => {
		const { component, flow } = await openFlow(width, rows);
		let barRows = 0;
		const offenders: string[] = [];

		const record = (lines: string[]) => {
			for (const line of lines) {
				const cells = Array.from(line);

				if (
					visibleWidth(line) !== width ||
					cells.length !== width ||
					!SCROLLBAR_END.test(line)
				) {
					continue;
				}

				barRows++;

				if (cells[width - 2] !== " ") {
					offenders.push(line);
				}
			}
		};

		for (let tab = 0; tab <= fixture.questions.length; tab++) {
			if (tab > 0) {
				component.handleInput(TAB);
			}

			record(component.render(width));
			pressUntilStill(component, DOWN, width, record);
		}

		assert(barRows > 0, `${name}: no scrollbar rows`);
		assert.deepEqual(offenders, [], `${name}: text touches the scrollbar`);
		component.handleInput("\u0003");
		component.handleInput("\u0003");
		await flow;
	});
}

// Review tab in either order: plain ↑ ↓ scroll through the answers on the
// side of the actions where they sit before focus moves.
test("review answers above the actions: ↑ on the first action scrolls up, ↓ scrolls back to it", () => {
	// 40 answer rows, then the action row at 40; a 10-row region shows the actions.
	const action = { start: 40, end: 41 };
	const edge = { focus: action, isLast: false, maxTop: 31, regionRows: 10 };
	assert.equal(
		getArrowScrollTop({ ...edge, direction: -1, isFirst: true, top: 31 }),
		26
	);
	assert.equal(
		getArrowScrollTop({ ...edge, direction: -1, isFirst: true, top: 5 }),
		0
	);
	// ↓ scrolls down by half until the action is back in view.
	assert.equal(
		getArrowScrollTop({ ...edge, direction: 1, isFirst: true, top: 0 }),
		5
	);
	assert.equal(
		getArrowScrollTop({ ...edge, direction: 1, isFirst: true, top: 31 }),
		undefined
	);
});

test("review answers below the actions: ↓ on the last action scrolls down, ↑ scrolls back to it", () => {
	const action = { start: 0, end: 1 };
	const edge = { focus: action, isFirst: false, maxTop: 31, regionRows: 10 };
	assert.equal(
		getArrowScrollTop({ ...edge, direction: 1, isLast: true, top: 0 }),
		5
	);
	assert.equal(
		getArrowScrollTop({ ...edge, direction: 1, isLast: true, top: 31 }),
		undefined
	);
	assert.equal(
		getArrowScrollTop({ ...edge, direction: -1, isLast: true, top: 31 }),
		26
	);
	assert.equal(
		getArrowScrollTop({ ...edge, direction: -1, isLast: true, top: 0 }),
		undefined
	);
});
