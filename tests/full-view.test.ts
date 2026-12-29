import assert from "node:assert/strict";
import test from "node:test";
import {
	type Editor,
	type KeybindingsManager,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import { createInitialState } from "../src/state/create.ts";
import {
	getArrowScrollTop,
	getFormRowBudget,
	getPageTop,
} from "../src/state/form-layout.ts";
import { enterInputMode, moveOption } from "../src/state/transitions.ts";
import { wrapText } from "../src/text.ts";
import type {
	AskOption,
	AskParams,
	AskQuestionInput,
	AskState,
} from "../src/types.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import { execResult, useHalfHeight } from "./pi-host-fakes.ts";

const RULE_ROW = /^─+$/;
const COUNT_BELOW = /↓ \d+$/;
const SETTINGS_COUNT_ABOVE = /settings\s+↑ \d+ [│┃]$/m;
const WHITESPACE = /\s+/;
const WORD_ID = /p(\d+)k/g;

// DESIGN.md owner rule: everything is shown in full; what does not fit scrolls.

// SAFETY: the render paths under test call only fg, bg and bold on the theme.
const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
} as never;

/** The editor members renderAskScreen reads. */
type RenderedEditor = Pick<Editor, "getText" | "render">;

const editor: RenderedEditor = { getText: () => "", render: () => [] };

/** Measured phone sizes and the desktop pane (DESIGN.md), as [columns, available rows]. */
const SIZES = [
	["46x33", 46, 31],
	["46x18", 46, 16],
	["98x10", 98, 8],
	["69x10", 69, 8],
	["109x28", 109, 26],
] as const;

function viewportFor(rows: number): AskViewport {
	return {
		rows,
		formRows: 0,
		maxTop: 0,
		optionStarts: [],
		regionRows: 0,
		scrollTop: 0,
		followFocus: true,
	};
}

function draw(
	state: AskState,
	width: number,
	viewport: AskViewport,
	ed: RenderedEditor = editor
) {
	return renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width,
		// SAFETY: renderAskScreen reads only getText and render from the editor.
		editor: ed as Editor,
		viewport,
	});
}

/** Every frame the scroll region reaches, top to end, one region apart, at a preview pan offset. */
function framesReached(
	state: AskState,
	width: number,
	rows: number,
	ed?: RenderedEditor,
	pan = 0
): string[][] {
	const viewport = viewportFor(rows);
	viewport.followFocus = false;
	viewport.previewPan = {
		key: `${state.activeTabIndex}:${state.activeOptionIndex}`,
		maxOffset: 0,
		offset: pan,
	};
	const frames = [draw(state, width, viewport, ed)];

	// Page down as the page keys do: under a sticky label a page is shorter by the label's rows.
	while (viewport.scrollTop < viewport.maxTop) {
		const next = getPageTop({
			direction: 1,
			maxTop: viewport.maxTop,
			regionRows: viewport.regionRows,
			sticky: viewport.stickyLabel,
			top: viewport.scrollTop,
		});

		assert.ok(next > viewport.scrollTop, "a page down moves the view");
		viewport.scrollTop = next;
		frames.push(draw(state, width, viewport, ed));
	}

	return frames;
}

const longPrompt = (words: number) =>
	Array.from({ length: words }, (_, i) => `p${i}k`).join(" ");

test("forms under 10 rows drop the top and bottom rules; 10-row forms keep them", () => {
	const state = createInitialState({
		title: "Demo",
		questions: [
			{
				id: "q",
				prompt: longPrompt(80),
				options: [{ value: "a", label: "A" }],
			},
		],
	});

	for (const [name, width, rows] of SIZES) {
		const lines = draw(state, width, viewportFor(rows));
		const ruled = (line: string | undefined) => RULE_ROW.test(line ?? "");

		if (rows < 10) {
			assert.equal(lines.length, rows, name);
			assert.ok(!ruled(lines[0]), `${name} top`);
			assert.ok(!ruled(lines.at(-1)), `${name} bottom`);
		} else {
			assert.ok(ruled(lines[0]), `${name} top`);
			assert.ok(ruled(lines.at(-1)), `${name} bottom`);
		}
	}
});

test("arrow edge step: half the region, at least one line, never past the focused block", () => {
	const base = { isFirst: false, isLast: false, maxTop: 100 };
	// ↓ through a tall block: half of 10 rows.
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: 1,
			focus: { start: 0, end: 40 },
			regionRows: 10,
			top: 0,
		}),
		5
	);
	// Never past the block's end.
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: 1,
			focus: { start: 0, end: 12 },
			regionRows: 10,
			top: 0,
		}),
		2
	);
	// At least one line in a one-row region.
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: 1,
			focus: { start: 0, end: 5 },
			regionRows: 1,
			top: 0,
		}),
		1
	);
	// The block fits the view: the arrow moves focus.
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: 1,
			focus: { start: 3, end: 6 },
			regionRows: 10,
			top: 0,
		}),
		undefined
	);
	// ↑ while the block starts above the view, never past its start.
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: -1,
			focus: { start: 18, end: 40 },
			regionRows: 10,
			top: 20,
		}),
		18
	);
	// ↑ on the first item with hidden lines above it.
	assert.equal(
		getArrowScrollTop({
			...base,
			isFirst: true,
			direction: -1,
			focus: { start: 30, end: 31 },
			regionRows: 10,
			top: 25,
		}),
		20
	);
	assert.equal(
		getArrowScrollTop({
			...base,
			direction: -1,
			focus: { start: 30, end: 31 },
			regionRows: 10,
			top: 25,
		}),
		undefined
	);
	// ↓ on the last item with hidden lines below it.
	assert.equal(
		getArrowScrollTop({
			...base,
			isLast: true,
			direction: 1,
			focus: { start: 30, end: 31 },
			regionRows: 10,
			top: 25,
		}),
		30
	);
	// Nothing overflows: arrows always move focus.
	assert.equal(
		getArrowScrollTop({
			...base,
			maxTop: 0,
			direction: 1,
			focus: { start: 0, end: 40 },
			regionRows: 10,
			top: 0,
		}),
		undefined
	);
});

/** The TUI fields a test sets on top of the fake terminal. */
interface FakeTuiExtra {
	terminal?: { rows: number; columns: number; kittyProtocolActive: boolean };
}

type FakeKeybindings = Partial<Pick<KeybindingsManager, "matches" | "getKeys">>;

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

async function openFlow(
	flowParams: AskParams,
	tuiExtra: FakeTuiExtra,
	keybindings: FakeKeybindings = {}
) {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	// The built-in defaults, never the user's config file in the agent directory.
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
	let component: FlowComponent | undefined;

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom (ui.setStatus is optional)
		// here; its factory returns the ask controller component, and the fake tui, theme
		// and keybindings it receives carry every member this flow calls.
		{
			cwd: process.cwd(),
			mode: "tui",
			ui: {
				custom(factory: (...args: unknown[]) => FlowComponent) {
					return new Promise((resolve) => {
						component = factory(
							{
								terminal: { rows: 18, columns: 80 },
								requestRender() {
									// The fake does not schedule terminal paints.
								},
								...tuiExtra,
							},
							theme,
							keybindings,
							resolve
						);
					});
				},
			},
		} as never,
		flowParams,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow };
}

const DOWN = "\x1b[B";
const UP = "\x1b[A";

test("↑ from option 1 scrolls back to a scrolling prompt's first line at 46x33 and 46x18", async () => {
	for (const rows of [33, 18]) {
		const { component, flow } = await openFlow(
			{
				questions: [
					{
						id: "q",
						prompt: `Start ${longPrompt(120)}`,
						options: [
							{ value: "a", label: "A" },
							{ value: "b", label: "B" },
						],
					},
				],
			},
			{ terminal: { rows, columns: 46, kittyProtocolActive: false } }
		);

		useHalfHeight(component, 46);

		// Move to option 1's view: ↓ scrolls until option 1 shows.
		for (
			let i = 0;
			i < 40 && !component.render(46).join("\n").includes("▶ 1. A");
			i++
		) {
			component.handleInput(DOWN);
		}

		assert.ok(!component.render(46).join("\n").includes("Start p0k"));
		let presses = 0;

		while (
			!component.render(46).join("\n").includes("Start p0k") &&
			presses < 40
		) {
			component.handleInput(UP);
			presses++;
		}

		assert.ok(
			component.render(46).join("\n").includes("Start p0k"),
			`46x${rows}`
		);
		assert.ok(
			component.render(46).join("\n").includes("▶ 1. A") || presses > 0
		);
		component.handleInput("\u0003");
		await flow;
	}
});

test("↓ scrolls through a tall option block by half the region before focus moves on", async () => {
	const description = longPrompt(150);

	const { component, flow } = await openFlow(
		{
			questions: [
				{
					id: "q",
					prompt: "Pick",
					options: [
						{ value: "a", label: "A", description },
						{ value: "b", label: "B" },
					],
				},
			],
		},
		{ terminal: { rows: 18, columns: 46, kittyProtocolActive: false } }
	);

	const words = (frame: string[]) =>
		frame.flatMap((line) =>
			[...line.matchAll(WORD_ID)].map((m) => Number(m[1]))
		);

	let frame = component.render(46);
	assert.ok(frame.join("\n").includes("▶ 1. A"));
	const seen = new Set(words(frame));
	let steps = 0;

	while (!frame.join("\n").includes("▶ 2. B") && steps < 60) {
		const before = frame;
		component.handleInput(DOWN);
		frame = component.render(46);

		if (!frame.join("\n").includes("▶ 2. B")) {
			// Focus stays on A while it scrolls; the region moves by half its rows.
			assert.ok(
				frame.join("\n").includes("▶ 1. A") ||
					!frame.join("\n").includes("2. B")
			);
			const shift = (words(frame)[0] ?? 0) - (words(before)[0] ?? 0);
			assert.ok(shift > 0, "the view moved down");
		}

		for (const word of words(frame)) {
			seen.add(word);
		}

		steps++;
	}

	assert.ok(steps > 1);

	// Every word of the tall description was shown before focus moved on.
	for (let i = 0; i < 150; i++) {
		assert.ok(seen.has(i), `p${i}k`);
	}

	component.handleInput("\u0003");
	await flow;
});

test("hints wrap, every hint shows, and they unpin into the region past the pinned-rows limit", () => {
	const state = createInitialState({
		title: "Demo",
		questions: Array.from({ length: 3 }, (_, i) => ({
			id: `q${i}`,
			prompt: "Pick one",
			options: Array.from({ length: 8 }, (_, j) => ({
				value: `${j}`,
				label: `Option ${j}`,
			})),
		})),
	});

	const hints = [
		"↑↓ move",
		"1-9 pick",
		"Tab question",
		"Enter confirm",
		"N/Shift+N note",
		"T type",
		"Esc dismiss",
		"? settings",
	];

	// 109x28: a 13-row form; the hints pin at the bottom above the rule.
	const desk = draw(state, 109, viewportFor(26));
	assert.equal(desk.length, 13);
	const pinned = desk.slice(-3, -1).join("\n");

	for (const hint of hints) {
		assert.ok(pinned.includes(hint), hint);
	}

	assert.match(desk.at(-2) ?? "", COUNT_BELOW);
	// 69x10: an 8-row form; the wrapped hints would leave less than half to the
	// region, so they scroll as the region's last lines.
	const viewport = viewportFor(8);
	const top = draw(state, 69, viewport);
	assert.equal(top.length, 8);
	assert.ok(!top.join("\n").includes("? settings"));
	assert.ok(viewport.regionRows * 2 >= 8);
	viewport.followFocus = false;
	viewport.scrollTop = viewport.maxTop;
	const end = draw(state, 69, viewport).join("\n");

	for (const hint of hints) {
		assert.ok(end.includes(hint), hint);
	}

	assert.match(end, SETTINGS_COUNT_ABOVE);
});

test("a single tab label wider than the row wraps and is never cut", () => {
	const label = longPrompt(12);

	const state = createInitialState({
		questions: [
			{ id: "q", label, prompt: "Pick", options: [{ value: "a", label: "A" }] },
		],
	});

	const lines = draw(state, 46, viewportFor(31));
	const text = lines.join(" ");

	for (const word of label.split(" ")) {
		assert.ok(text.includes(word), word);
	}

	for (const line of lines) {
		assert.ok(visibleWidth(line) <= 46);
	}
});

/** Seeded generator (Park–Miller), so a failure replays. */
function rng(seed: number) {
	let a = seed % 2_147_483_647;

	return () => {
		a = (a * 48_271) % 2_147_483_647;

		return a / 2_147_483_647;
	};
}

/** Fake pi editor: a rule, the text wrapped to the width, a rule. */
function typedEditor(text: string) {
	return {
		getText: () => text,
		render: (width: number) => [
			"─".repeat(width),
			...wrapText(text, width),
			"─".repeat(width),
		],
	};
}

/**
 * Frames at every pan offset the pan keys reach: 0, then steps of 8 up to the
 * clamp the first render reports.
 */
function framesPanned(state: AskState, width: number, rows: number) {
	const probe = viewportFor(rows);
	draw(state, width, probe);
	const maxOffset = probe.previewPan?.maxOffset ?? 0;
	const offsets = [0];

	while ((offsets.at(-1) ?? 0) < maxOffset) {
		offsets.push(Math.min(maxOffset, (offsets.at(-1) ?? 0) + 8));
	}

	return offsets.flatMap((pan) =>
		framesReached(state, width, rows, undefined, pan)
	);
}

// DESIGN.md Preview (round 5): drawing lines are reached by scrolling and panning, prose by scrolling.
test("property: every word of every prompt, label, description, preview line and typed answer is reached by scrolling at every size; every character of every drawing line by scrolling and panning", () => {
	const random = rng(20_261_215);
	let serial = 0;

	const words = (count: number) =>
		Array.from({ length: count }, () => `w${serial++}z`);

	const int = (min: number, max: number) =>
		min + Math.floor(random() * (max - min + 1));

	for (let ask = 0; ask < 10; ask++) {
		const isPreview = random() < 0.5;

		const options = Array.from({ length: int(1, 6) }, (_, index) => {
			const option: AskOption = {
				value: `o${index}`,
				label: words(int(1, 8)).join(" "),
			};

			if (random() < 0.7) {
				option.description = words(int(0, 40)).join(" ");
			}

			if (isPreview) {
				option.preview = Array.from({ length: int(1, 12) }, () =>
					random() < 0.3
						? `│ ${words(int(1, 20)).join(" ")} ├─▶`
						: words(int(1, random() < 0.3 ? 40 : 6)).join(
								random() < 0.5 ? " " : "  "
							)
				).join("\n");
			}

			return option;
		});

		const prompt = words(int(1, 90)).join(" ");
		const typed = words(int(0, 60)).join(" ");

		const question: AskQuestionInput = { id: "q", prompt, options };

		if (isPreview) {
			question.type = "preview";
		}

		const base = createInitialState({ title: "Ask", questions: [question] });

		for (const [name, width, rows] of SIZES) {
			for (let index = 0; index < options.length; index++) {
				let state = base;

				for (let step = 0; step < index; step++) {
					state = moveOption(state, 1);
				}

				const frames = framesReached(state, width, rows);
				const panned = framesPanned(state, width, rows);

				for (const frame of [...frames, ...panned]) {
					assert.ok(frame.length <= getFormRowBudget(rows), name);

					for (const line of frame) {
						assert.ok(visibleWidth(line) <= width, `${name}: ${line}`);
					}
				}

				const seen = frames.flat().join("\n");
				const option = options[index];
				const previewLines = option?.preview?.split("\n") ?? [];
				const drawings = previewLines.filter((line) => line.startsWith("│"));
				const prose = previewLines.filter((line) => !line.startsWith("│"));
				// Every character of a drawing line: each word with the spaces and
				// bars around it shows unbroken in some frame at some pan offset.
				const seenPanned = panned.flat().join("\n");

				for (const line of drawings) {
					const tokens = line.split(" ");

					for (let token = 1; token < tokens.length; token++) {
						const pair = `${tokens[token - 1]} ${tokens[token]}`;
						assert.ok(
							seenPanned.includes(pair),
							`ask ${ask} ${name} option ${index} drawing: ${pair}`
						);
					}
				}

				const expected = [
					...prompt.split(" "),
					...options.flatMap((o) => o.label.split(" ")),
					...(isPreview
						? [
								...(option?.description?.split(" ") ?? []),
								...prose.join(" ").split(WHITESPACE),
							]
						: options.flatMap((o) => o.description?.split(" ") ?? [])),
				].filter(Boolean);

				for (const word of expected) {
					assert.ok(
						seen.includes(word),
						`ask ${ask} ${name} option ${index}: ${word}`
					);
				}
			}

			if (typed) {
				// The editor opens on "Type your own", the last option.
				let typing = base;

				for (let step = 0; step < options.length; step++) {
					typing = moveOption(typing, 1);
				}

				const frames = framesReached(
					enterInputMode(typing, "q"),
					width,
					rows,
					typedEditor(typed)
				);

				const seen = frames.flat().join("\n");

				for (const word of typed.split(" ")) {
					assert.ok(seen.includes(word), `ask ${ask} ${name} typed: ${word}`);
				}
			}
		}
	}
});
