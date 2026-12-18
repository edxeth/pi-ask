import assert from "node:assert/strict";
import test from "node:test";
import type {
	EntryRenderer,
	ExtensionAPI,
	Theme,
	ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	renderAskToolCall,
	renderAskToolResult,
} from "../src/ask-tool-helpers.ts";
import { registerAskEntryRenderers } from "../src/entry-renderers.ts";
import { transcriptRows } from "../src/result.ts";
import { transcriptLines } from "../src/transcript-layout.ts";
import type { AskResult } from "../src/types.ts";

// Strips SGR escape codes, so rendered rows compare as plain text.
// oxlint-disable-next-line no-control-regex -- ANSI escapes start with ESC.
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const WHITESPACE_RE = /\s+/g;

/**
 * A theme that colours with real SGR codes, so widths are measured as pi measures them.
 * SAFETY: the transcript rows, the call and result parts and the entry renderers draw through
 * fg(), bold() and bg() only.
 */
const ansiTheme = {
	fg: (_token: string, text: string) => `\x1b[36m${text}\x1b[39m`,
	bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
	bg: (_token: string, text: string) => `\x1b[44m${text}\x1b[49m`,
} as Theme;

// SAFETY: renderAskToolResult ignores its options.
const resultOptions = { expanded: false } as ToolRenderResultOptions;

const plain = (line: string) => line.replace(ANSI_RE, "");

const squeeze = (text: string) => text.replace(WHITESPACE_RE, "");

interface QuestionFixture {
	answer?: string;
	label: string;
	note?: string;
	optionNote?: string;
	presentedAsMulti?: boolean;
	typed?: boolean;
}

/** A submitted result with one question per fixture. */
function answersResult(questions: QuestionFixture[]): AskResult {
	const result: AskResult = {
		cancelled: false,
		mode: "submit",
		questions: [],
		answers: {},
	};

	for (const [index, fixture] of questions.entries()) {
		const id = `q${index}`;
		const value = `v${index}`;

		const summary: AskResult["questions"][number] = {
			id,
			label: fixture.label,
			prompt: "Q?",
			type: "single",
		};

		if (fixture.presentedAsMulti) {
			summary.presentedType = "multi";
		}

		result.questions.push(summary);

		if (fixture.answer === undefined && fixture.note === undefined) {
			continue;
		}

		const answer: AskResult["answers"][string] = {
			values: fixture.answer ? [value] : [],
			labels: fixture.answer ? [fixture.answer] : [],
			indices: fixture.answer && !fixture.typed ? [1] : [],
			note: fixture.note,
		};

		if (fixture.typed) {
			answer.customText = fixture.answer;
		}

		if (fixture.optionNote) {
			answer.optionNotes = { [value]: fixture.optionNote };
		}

		result.answers[id] = answer;
	}

	return result;
}

const LONG_WORD =
	"Supercalifragilisticexpialidociousantidisestablishmentarianism";

/** One transcript fixture: the result and the source fields its rows must show in full. */
interface Fixture {
	fields: string[];
	name: string;
	result: AskResult;
	/** Holds a two-cell grapheme, which pi-tui cannot fit in a 1-cell row. */
	wide?: boolean;
}

const elaborateQuestion = {
	id: "framework",
	label: "Framework choice",
	prompt: "Pick a framework",
	type: "single" as const,
	options: [{ value: "react", label: "React" }],
};

const fixtures: Fixture[] = [
	{
		name: "answers in columns with notes, a typed answer and the presentation note",
		result: answersResult([
			{
				label: "Goal",
				answer: "Speed",
				note: "Watch error rates closely",
				optionNote: "fastest rollout path",
			},
			{ label: "Tone", answer: "Plain words please", typed: true },
			{ label: "Scope", presentedAsMulti: true },
		]),
		fields: [
			"Goal",
			"Speed",
			"Watch error rates closely",
			"fastest rollout path",
			"Tone",
			"Plain words please",
			"Scope",
			"Some questions were shown as multi-select by your setting.",
		],
	},
	{
		name: "answers stacked under a long label",
		result: answersResult([
			{
				label: "Which rollout strategy should the release follow",
				answer: "Canary first, then everyone",
				note: "Watch errors",
			},
			{ label: "Push" },
		]),
		fields: [
			"Which rollout strategy should the release follow",
			"Canary first, then everyone",
			"Watch errors",
			"Push",
		],
	},
	{
		name: "a multi-line label",
		result: answersResult([
			{ label: "Goal\nSecond line\tof it", answer: "OK" },
			{ label: "Tone", answer: "Calm" },
		]),
		fields: ["Goal Second line of it", "OK", "Tone", "Calm"],
	},
	{
		name: "a long unbroken word",
		result: answersResult([{ label: "Name", answer: LONG_WORD }]),
		fields: ["Name", LONG_WORD],
	},
	{
		name: "CJK text",
		wide: true,
		result: answersResult([
			{ label: "日本語の質問", answer: "東京都で会議を開きます", note: "注記" },
		]),
		fields: ["日本語の質問", "東京都で会議を開きます", "注記"],
	},
	{
		name: "elaborate with items",
		result: {
			...answersResult([{ label: "Framework choice" }]),
			mode: "elaborate",
			elaboration: {
				instruction: "",
				nextAction: "clarify",
				items: [
					{
						target: { kind: "question" },
						question: elaborateQuestion,
						answered: false,
						note: "Need SSR support",
					},
					{
						target: { kind: "option", optionValue: "react" },
						question: elaborateQuestion,
						option: { value: "react", label: "React" },
						selected: false,
						answered: false,
						note: "Legacy codebase\nwith two lines",
					},
				],
			},
		},
		fields: [
			"More detail requested",
			"Framework choice",
			"Need SSR support",
			"React",
			"Legacy codebase with two lines",
		],
	},
	{
		name: "elaborate without items",
		result: {
			...answersResult([{ label: "Rollout\nplan", answer: "Canary" }]),
			mode: "elaborate",
			elaboration: { instruction: "", nextAction: "clarify", items: [] },
		},
		fields: ["More detail requested", "Rollout plan", "after Canary"],
	},
	{
		name: "an invalid payload",
		result: {
			...answersResult([]),
			cancelled: true,
			cancelReason: "invalid_input",
			error: {
				kind: "invalid_input",
				issues: [
					{ path: "context", message: "Context is required" },
					{ path: "questions/0/options/1/label", message: "Expected string" },
				],
			},
		},
		fields: [
			"Invalid ask",
			"context",
			"Context is required",
			"questions/0/options/1/label",
			"Expected string",
		],
	},
	...(
		[
			["user", "Cancelled"],
			["aborted", "Stopped, the run was aborted"],
			["ui_unavailable", "Not asked, pi was not in interactive mode"],
		] as const
	).map(([cancelReason, status]): Fixture => ({
		name: `the ${cancelReason} ending`,
		result: {
			...answersResult([{ label: "Scope", answer: "Docs" }]),
			cancelled: true,
			cancelReason,
		},
		fields: [status],
	})),
];

const LONG_TITLE =
	"A rather long release planning title that has to wrap on narrow terminals";

/** The rows pi draws for every fixture and part at `width`, each with the fields it must show. */
function renderedParts(
	width: number
): Array<{ fields: string[]; name: string; rows: readonly string[] }> {
	const parts = fixtures
		.filter((fixture) => width >= 2 || !fixture.wide)
		.flatMap((fixture) => [
			...[true, false].map((formOpen) => ({
				name: `${fixture.name}, form ${formOpen ? "open" : "closed"}`,
				fields: fixture.fields,
				rows: transcriptLines(
					transcriptRows(fixture.result),
					ansiTheme,
					width,
					formOpen
				),
			})),
			{
				name: `${fixture.name}, result part`,
				fields: fixture.fields,
				rows: renderAskToolResult(
					{
						content: [{ type: "text", text: "ignored" }],
						details: fixture.result,
					},
					resultOptions,
					ansiTheme,
					{ isPartial: false, isError: false }
				).render(width),
			},
		]);

	return [
		...parts,
		{
			name: "the header with a long title",
			fields: ["Ask", LONG_TITLE, "2 questions"],
			rows: renderAskToolCall(
				{
					title: LONG_TITLE,
					questions: [
						{ id: "goal", label: "Goal", prompt: "Q?", options: [] },
						{ id: "tone", label: "Tone", prompt: "Q?", options: [] },
					],
				},
				ansiTheme,
				{ isPartial: true, isError: false }
			).render(width),
		},
		{
			name: "pi's schema error text",
			fields: ["Validation failed for tool ask_user"],
			rows: renderAskToolResult(
				{
					content: [
						{ type: "text", text: "Validation failed for tool ask_user" },
					],
				},
				resultOptions,
				ansiTheme,
				{ isPartial: false, isError: true }
			).render(width),
		},
		{
			name: "the Closed marker",
			fields: ["Closed"],
			rows: closedMarkerRows(width),
		},
	];
}

/** The `ask:pending-dismissed` marker's rows at `width`. */
function closedMarkerRows(width: number): readonly string[] {
	const renderers = new Map<string, EntryRenderer>();

	const pi: Pick<ExtensionAPI, "registerEntryRenderer"> = {
		registerEntryRenderer<T>(type: string, renderer: EntryRenderer<T>) {
			// SAFETY: the ask entry renderers read their data through optional chaining.
			renderers.set(type, renderer as EntryRenderer);
		},
	};

	// SAFETY: registerAskEntryRenderers uses only registerEntryRenderer.
	registerAskEntryRenderers(pi as ExtensionAPI);

	const component = renderers.get("ask:pending-dismissed")?.(
		{
			type: "custom",
			customType: "ask:pending-dismissed",
			data: { toolCallId: "ask-1" },
			id: "entry-1",
			parentId: null,
			timestamp: "2026-01-01T00:00:00.000Z",
		},
		// SAFETY: the closed marker ignores its render options.
		{ expanded: false } as Parameters<EntryRenderer>[1],
		ansiTheme
	);

	assert.ok(component);

	return component.render(width);
}

// DESIGN.md Transcript rows: everything in full, nothing cut. pi writes each row as one terminal
// line and its main screen throws on a row wider than the terminal, so at every width from 1 to
// 120 every row of every kind holds no line break, fits the width, and the rows together show
// every source field. A 2-cell character cannot fit a 1-cell row (pi-tui's limit, accepted by the
// owner on 2026-12-18), so the CJK fixture starts at width 2.
test("every transcript row has no line break, fits every width from 1 to 120 (2-cell characters from 2) and keeps every field", () => {
	for (let width = 1; width <= 120; width++) {
		for (const part of renderedParts(width)) {
			for (const row of part.rows) {
				assert.ok(
					!row.includes("\n"),
					`${part.name} at ${width}: ${JSON.stringify(row)}`
				);
				assert.ok(
					visibleWidth(row) <= width,
					`${part.name} at ${width}: ${JSON.stringify(plain(row))} is ${visibleWidth(row)} cells`
				);
			}

			const shown = squeeze(part.rows.map(plain).join(""));

			for (const field of part.fields) {
				assert.ok(
					shown.includes(squeeze(field)),
					`${part.name} at ${width} lost ${JSON.stringify(field)}: ${shown}`
				);
			}
		}
	}
});

// F3: a label with line breaks shows on one row, its whitespace collapsed, in every caller.
test("a label or issue path with line breaks shows on one row with its whitespace collapsed", () => {
	const plainRows = (result: AskResult) =>
		transcriptLines(transcriptRows(result), ansiTheme, 60, false).map((row) =>
			plain(row).trimEnd()
		);

	assert.deepEqual(
		plainRows(answersResult([{ label: "Goal\nSecond", answer: "OK" }])),
		["● Goal Second  OK"]
	);
	assert.deepEqual(
		plainRows({
			...answersResult([{ label: "Rollout\n\tplan", answer: "Canary" }]),
			mode: "elaborate",
			elaboration: { instruction: "", nextAction: "clarify", items: [] },
		}),
		["More detail requested", "? Rollout plan  after Canary"]
	);
	assert.deepEqual(
		plainRows({
			...answersResult([]),
			cancelled: true,
			error: {
				kind: "invalid_input",
				issues: [{ path: "questions/0\nlabel", message: "Expected string" }],
			},
		}),
		["✗ Invalid ask", "  questions/0 label  Expected string"]
	);
});

// F4: at a 1-cell width the `●`/`✗` marks and their gap do not make a 2-cell row.
test("marked rows fit a 1-cell width", () => {
	const cases: AskResult[] = [
		answersResult([{ label: "Goal", answer: "Speed" }]),
		{ ...answersResult([]), cancelled: true, cancelReason: "user" },
	];

	for (const result of cases) {
		const rows = transcriptLines(transcriptRows(result), ansiTheme, 1, false);

		for (const row of rows) {
			assert.ok(visibleWidth(row) <= 1, JSON.stringify(plain(row)));
		}
	}
});

// F9, DESIGN.md Transcript rows, Answer rows: the presentation note shows when some questions
// were shown as multi-select, answered or not.
test("the presentation note shows for an unanswered question shown as multi-select", () => {
	const result = answersResult([
		{ label: "Goal", answer: "Speed" },
		{ label: "Scope", presentedAsMulti: true },
	]);

	assert.equal(transcriptRows(result).kind, "answers");
	assert.deepEqual(
		transcriptLines(transcriptRows(result), ansiTheme, 80, true).map((row) =>
			plain(row).trimEnd()
		),
		[
			"● Goal   Speed",
			"○ Scope  waiting",
			"Some questions were shown as multi-select by your setting.",
		]
	);
});
