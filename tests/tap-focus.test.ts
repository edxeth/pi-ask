import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { AskParams, AskResult } from "../src/types.ts";
import { execResult, useHalfHeight } from "./pi-host-fakes.ts";

// DESIGN.md "Tap to focus" (preview scroll round 2): in fullscreen mode a
// left press and release on an option focuses it as the arrows do, a tab
// opens, and a review action is focused; nothing is selected or run.

const DOWN = "\u001b[B";
const TAB = "\t";

// Default config: the frames must not depend on the user's pi-ask settings.
const agentDir = mkdtempSync(join(tmpdir(), "pi-ask-tap-focus-"));

process.env.PI_CODING_AGENT_DIR = agentDir;

test.after(() => rmSync(agentDir, { force: true, recursive: true }));

const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
};

interface FlowComponent {
	handleInput(data: string): void;
	handleMouse(event: Partial<TuiMouseEvent>): { handled: true } | undefined;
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

async function openFlow(params: AskParams, columns: number, rows: number) {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	let component: FlowComponent | undefined;
	let settled: AskResult | undefined;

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
	).then((result) => {
		settled = result;

		return result;
	});

	for (let tick = 0; tick < 200 && !component; tick++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	assert.ok(component);
	component.render(columns);

	return {
		component,
		flow,
		get settled() {
			return settled;
		},
		async close() {
			if (!settled) {
				component?.handleInput("\u0003");
				component?.handleInput("\u0003");
			}

			await flow;
		},
	};
}

/** A left press and release on one cell, as pi reports a tap in fullscreen mode. */
function tap(component: FlowComponent, x: number, y: number) {
	const left = { button: "left" as const, x, y };
	const press = component.handleMouse({ ...left, type: "press" });
	const release = component.handleMouse({ ...left, type: "release" });

	return { press, release };
}

interface Cell {
	x: number;
	y: number;
}

/** Row and cell of `text` in a rendered frame. */
function find(frame: string[], text: string): Cell {
	const y = frame.findIndex((line) => line.includes(text));

	assert.ok(y >= 0, `${text} missing:\n${frame.join("\n")}`);

	return { x: frame[y]?.indexOf(text) ?? -1, y };
}

const has = (frame: string[], text: string) =>
	frame.some((line) => line.includes(text));

const described: AskParams = {
	questions: [
		{
			id: "db",
			label: "Database",
			prompt: "Which database?",
			options: [
				{
					value: "pg",
					label: "Postgres",
					description: "Relational, with replicas.",
				},
				{
					value: "sqlite",
					label: "SQLite",
					description: "One file on the app server, no network hop.",
				},
				{ value: "mongo", label: "MongoDB", description: "Documents." },
			],
		},
		{
			id: "region",
			label: "Region",
			prompt: "Which region hosts it?",
			options: [
				{ value: "eu", label: "Frankfurt" },
				{ value: "us", label: "Virginia" },
			],
		},
	],
};

test("a tap on an option's description row focuses that option and does not select it", async () => {
	const flow = await openFlow(described, 80, 40);
	const before = flow.component.render(80);
	const { x, y } = find(before, "no network hop");

	assert.deepEqual(tap(flow.component, x, y).release, { handled: true });

	const after = flow.component.render(80);
	assert.ok(has(after, "▶ 2. SQLite"), after.join("\n"));
	// Nothing is answered: the tab keeps its open marker.
	assert.ok(has(after, "○ Database"), after.join("\n"));
	assert.equal(flow.settled, undefined);

	await flow.close();
});

test("a tap on a tab opens it; a tap on → and ← steps as Tab and Shift+Tab do", async () => {
	const flow = await openFlow(described, 80, 40);
	const frame = flow.component.render(80);
	const region = find(frame, "Region");

	tap(flow.component, region.x, region.y);
	let after = flow.component.render(80);
	assert.ok(has(after, "Which region hosts it?"), after.join("\n"));

	const next = find(after, "→");
	tap(flow.component, next.x, next.y);
	after = flow.component.render(80);
	assert.ok(has(after, "Submit"), after.join("\n"));

	const previous = find(after, "←");
	tap(flow.component, previous.x, previous.y);
	after = flow.component.render(80);
	assert.ok(has(after, "Which region hosts it?"), after.join("\n"));

	await flow.close();
});

test("a tap on a review action focuses it and does not run it", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput(TAB);
	flow.component.handleInput(TAB);
	const frame = flow.component.render(80);
	const cancel = find(frame, "3 Cancel");

	tap(flow.component, cancel.x + 2, cancel.y);
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(flow.settled, undefined, "the tap ran the action");

	// Enter runs the focused action: Cancel, not Submit.
	flow.component.handleInput("\r");
	const result = await flow.flow;
	assert.equal(result.cancelled, true);
});

// Owner, phone recheck (2026-12-18): while an option's editor is open, a tap
// on another option leaves the editor the way ↑/↓ leave it and focuses that
// option; taps on the editor's own rows do nothing. Replaces "a tap does
// nothing while an editor is open".

const UP = "\u001b[A";
const ESC = "\u001b";

/** Opens the "Type your own" editor of the Database question, as ↓ onto it does. */
function openCustomEditor(component: FlowComponent, text: string) {
	for (let press = 0; press < 3; press++) {
		component.handleInput(DOWN);
	}

	for (const char of text) {
		component.handleInput(char);
	}
}

test("a tap on another option leaves an empty custom-answer editor as ↑ does and selects nothing", async () => {
	const flow = await openFlow(described, 80, 40);
	openCustomEditor(flow.component, "");
	const editing = flow.component.render(80);
	const option = find(editing, "Postgres");

	assert.deepEqual(tap(flow.component, option.x, option.y).release, {
		handled: true,
	});
	const after = flow.component.render(80);

	// The key path: ↑ leaves the empty editor, then ↑ walks to Postgres.
	const keys = await openFlow(described, 80, 40);
	openCustomEditor(keys.component, "");

	for (let press = 0; press < 3; press++) {
		keys.component.handleInput(UP);
	}

	assert.deepEqual(after, keys.component.render(80));
	assert.ok(has(after, "▶ 1. Postgres"), after.join("\n"));
	// Nothing is answered: the tab keeps its open marker.
	assert.ok(has(after, "○ Database"), after.join("\n"));
	assert.equal(flow.settled, undefined);

	await flow.close();
	await keys.close();
});

test("a tap on another option leaves a custom-answer editor with text and keeps the draft as leaving by key does", async () => {
	const flow = await openFlow(described, 80, 40);
	openCustomEditor(flow.component, "Kept draft");
	const editing = flow.component.render(80);
	const option = find(editing, "no network hop");

	assert.deepEqual(tap(flow.component, option.x, option.y).release, {
		handled: true,
	});
	const after = flow.component.render(80);

	// The key path: esc leaves the editor and keeps the draft (with text, ↑
	// moves the cursor), then ↑ walks to SQLite.
	const keys = await openFlow(described, 80, 40);
	openCustomEditor(keys.component, "Kept draft");
	keys.component.handleInput(ESC);
	keys.component.handleInput(UP);
	keys.component.handleInput(UP);

	assert.deepEqual(after, keys.component.render(80));
	assert.ok(has(after, "▶ 2. SQLite"), after.join("\n"));
	assert.ok(has(after, "Kept draft"), after.join("\n"));
	assert.equal(flow.settled, undefined);

	// The draft is still the custom answer: Tab to review shows it, not SQLite.
	flow.component.handleInput(TAB);
	flow.component.handleInput(TAB);
	const review = flow.component.render(80);
	assert.ok(has(review, "Kept draft"), review.join("\n"));
	assert.ok(!has(review, "SQLite"), review.join("\n"));

	await flow.close();
	await keys.close();
});

test("a tap on another option leaves an option's note editor and keeps the note as leaving by key does", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput("n");

	for (const char of "Cold standby") {
		flow.component.handleInput(char);
	}

	const editing = flow.component.render(80);
	const option = find(editing, "MongoDB");
	assert.deepEqual(tap(flow.component, option.x, option.y).release, {
		handled: true,
	});
	const after = flow.component.render(80);

	const keys = await openFlow(described, 80, 40);
	keys.component.handleInput("n");

	for (const char of "Cold standby") {
		keys.component.handleInput(char);
	}

	keys.component.handleInput(ESC);
	keys.component.handleInput(DOWN);
	keys.component.handleInput(DOWN);

	assert.deepEqual(after, keys.component.render(80));
	assert.ok(has(after, "▶ 3. MongoDB"), after.join("\n"));
	assert.ok(has(after, "Cold standby"), after.join("\n"));
	assert.ok(has(after, "○ Database"), after.join("\n"));

	await flow.close();
	await keys.close();
});

// The question note belongs to no option; the same path covers it.
test("a tap on an option leaves the question-note editor and keeps the note as leaving by key does", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput("N");

	for (const char of "Read replicas later") {
		flow.component.handleInput(char);
	}

	const editing = flow.component.render(80);
	const option = find(editing, "SQLite");
	assert.deepEqual(tap(flow.component, option.x, option.y).release, {
		handled: true,
	});
	const after = flow.component.render(80);

	const keys = await openFlow(described, 80, 40);
	keys.component.handleInput("N");

	for (const char of "Read replicas later") {
		keys.component.handleInput(char);
	}

	keys.component.handleInput(ESC);
	keys.component.handleInput(DOWN);

	assert.deepEqual(after, keys.component.render(80));
	assert.ok(has(after, "▶ 2. SQLite"), after.join("\n"));
	assert.ok(has(after, "Read replicas later"), after.join("\n"));

	await flow.close();
	await keys.close();
});

test("a tap on the open editor's own rows does nothing", async () => {
	const flow = await openFlow(described, 80, 40);
	openCustomEditor(flow.component, "Own rows");
	const before = flow.component.render(80);
	const label = find(before, "Type your own");
	const editorRow = find(before, "Own rows");

	tap(flow.component, label.x, label.y);
	tap(flow.component, editorRow.x, editorRow.y);
	assert.deepEqual(flow.component.render(80), before);

	// The editor still has the text and takes keys.
	flow.component.handleInput("!");
	assert.ok(has(flow.component.render(80), "Own rows!"));

	await flow.close();
});

// Owner (tabs-act, 2026-12-18): in an open editor a tab tap, or a tap on the
// tab bar's ←/→, saves the draft as Esc does and opens that tab as Tab does.

const SHIFT_TAB = "\u001b[Z";

/** Taps `text` in a flow with the Database editor open, and plays `keys` in a second flow from the same editor. */
async function tapAgainstKeys(text: string, keys: string[]) {
	const flow = await openFlow(described, 80, 40);
	openCustomEditor(flow.component, "Kept draft");
	const target = find(flow.component.render(80), text);

	assert.deepEqual(tap(flow.component, target.x, target.y).release, {
		handled: true,
	});

	const byKeys = await openFlow(described, 80, 40);
	openCustomEditor(byKeys.component, "Kept draft");

	for (const key of keys) {
		byKeys.component.handleInput(key);
	}

	return { byKeys, flow };
}

test("a tab tap in an editor with text keeps the draft and matches Esc then Tab", async () => {
	const { byKeys, flow } = await tapAgainstKeys("Region", [ESC, TAB]);
	const after = flow.component.render(80);

	assert.deepEqual(after, byKeys.component.render(80));
	assert.ok(has(after, "Which region hosts it?"), after.join("\n"));

	// The draft is still the Database answer and no listed option is selected.
	flow.component.handleInput(TAB);
	const review = flow.component.render(80);
	assert.ok(has(review, "Kept draft"), review.join("\n"));
	assert.ok(!has(review, "Postgres"), review.join("\n"));

	await flow.close();
	await byKeys.close();
});

test("a tap on the tab bar's → or ← in an editor with text keeps the draft and matches Esc then Tab or Shift+Tab", async () => {
	const next = await tapAgainstKeys("→", [ESC, TAB]);
	const afterNext = next.flow.component.render(80);

	assert.deepEqual(afterNext, next.byKeys.component.render(80));
	assert.ok(has(afterNext, "Which region hosts it?"), afterNext.join("\n"));
	await next.flow.close();
	await next.byKeys.close();

	// ← from the Database editor: Shift+Tab's step back from the first tab.
	const previous = await tapAgainstKeys("←", [ESC, SHIFT_TAB]);
	const afterPrevious = previous.flow.component.render(80);

	assert.deepEqual(afterPrevious, previous.byKeys.component.render(80));
	assert.ok(!has(afterPrevious, "Enter submit"), afterPrevious.join("\n"));
	assert.ok(has(afterPrevious, "Kept draft"), afterPrevious.join("\n"));
	await previous.flow.close();
	await previous.byKeys.close();
});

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

/** The Topology question of long-ask.json, the fixture's only preview question. */
function readTopology(): AskParams {
	const parsed: unknown = JSON.parse(
		readFileSync(new URL("./fixtures/long-ask.json", import.meta.url), "utf8")
	);

	assert.ok(Value.Check(FixtureSchema, parsed), "long-ask.json has questions");

	const question = parsed.questions.find((entry) =>
		Value.Check(PreviewQuestionSchema, entry)
	);

	assert.ok(Value.Check(PreviewQuestionSchema, question), "a preview question");

	return {
		title: parsed.title,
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
	};
}

test("side by side at 109x24: a tap on the option column focuses the option drawn there after the preview scrolled", async () => {
	const flow = await openFlow(readTopology(), 109, 24);
	useHalfHeight(flow.component, 109);

	for (let press = 0; press < 3; press++) {
		flow.component.handleInput(DOWN);
	}

	const frame = flow.component.render(109);
	assert.ok(has(frame, "▶ 1. Primary plus two replicas"), frame.join("\n"));
	const citus = find(frame, "3. Citus with sharded invoices");

	// The preview beside the list is not a tap target.
	const previewCell = (frame[citus.y]?.length ?? 0) - 10;
	assert.equal(tap(flow.component, previewCell, citus.y).release, undefined);

	assert.deepEqual(tap(flow.component, citus.x, citus.y).release, {
		handled: true,
	});

	const after = flow.component.render(109);
	assert.ok(has(after, "▶ 3. Citus with sharded invoices"), after.join("\n"));

	await flow.close();
});

test("stacked at 46x29: a tap on the sticky label row keeps focus and the view", async () => {
	const flow = await openFlow(readTopology(), 46, 29);
	useHalfHeight(flow.component, 46);
	const label = "▶ 1. Primary plus two replicas";
	let frame = flow.component.render(46);

	// ↓ until the label sticks: on the region's top row, without its description under it.
	for (let press = 0; press < 20; press++) {
		flow.component.handleInput(DOWN);
		frame = flow.component.render(46);
		const at = find(frame, label);

		if (
			!frame[at.y + 1]?.includes("(recommended)") &&
			at.y === find(frame, "○ Topology").y + 1
		) {
			break;
		}
	}

	const sticky = find(frame, label);
	assert.ok(!frame[sticky.y + 1]?.includes("(recommended)"), frame.join("\n"));

	assert.deepEqual(tap(flow.component, sticky.x + 6, sticky.y).release, {
		handled: true,
	});
	assert.deepEqual(flow.component.render(46), frame);

	await flow.close();
});

// Review F2: the column window fits the focused label without its
// `(recommended)` row, but a tap on that row still focuses the option.
test("side by side at 109x24: a tap on an option's (recommended) row in the column focuses that option", async () => {
	const flow = await openFlow(readTopology(), 109, 24);

	for (let press = 0; press < 20; press++) {
		flow.component.handleInput(DOWN);

		if (has(flow.component.render(109), "▶ 2. Primary with a dedicated")) {
			break;
		}
	}

	const frame = flow.component.render(109);
	assert.ok(has(frame, "▶ 2. Primary with a dedicated"), frame.join("\n"));
	const marker = find(frame, "(recommended)");

	assert.deepEqual(tap(flow.component, marker.x, marker.y).release, {
		handled: true,
	});

	const after = flow.component.render(109);
	assert.ok(has(after, "▶ 1. Primary plus two replicas"), after.join("\n"));

	await flow.close();
});

const beside: AskParams = {
	questions: [
		{
			id: "p",
			label: "Preview",
			prompt: "Pick",
			type: "preview",
			options: [
				{ label: "Alpha", value: "a", preview: "short preview" },
				{ label: "Beta", value: "b", preview: "short preview" },
			],
		},
	],
};

// Review F3: while an option's editor is open beside a preview, the preview
// box is not an option row; the option column still is.
test("side by side at 100x40 with a note editor open: a tap on the preview box beside an option does nothing; a tap on the option leaves the editor", async () => {
	const flow = await openFlow(beside, 100, 40);
	flow.component.handleInput("n");
	flow.component.handleInput("x");
	const editing = flow.component.render(100);
	const beta = find(editing, "2. Beta");
	const box = editing[beta.y]?.indexOf("│") ?? -1;

	assert.ok(box > beta.x, editing.join("\n"));
	assert.equal(tap(flow.component, box + 4, beta.y).release, undefined);
	assert.deepEqual(flow.component.render(100), editing);

	assert.deepEqual(tap(flow.component, beta.x, beta.y).release, {
		handled: true,
	});

	const after = flow.component.render(100);
	assert.ok(has(after, "▶ 2. Beta"), after.join("\n"));
	assert.ok(!has(after, "Enter save"), after.join("\n"));

	await flow.close();
});

/** Taps on each of `texts` do nothing: no tap is handled and the frame stays. */
function expectTapsIgnored(
	component: FlowComponent,
	width: number,
	texts: string[]
) {
	const frame = component.render(width);

	for (const text of texts) {
		const cell = find(frame, text);

		assert.equal(tap(component, cell.x, cell.y).release, undefined, text);
		assert.deepEqual(component.render(width), frame, text);
	}
}

// DESIGN.md "Tap to focus": while a confirmation notice or the settings view
// is open, taps on options, tabs and review actions do nothing.
test("taps do nothing while the settings view is open", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput("?");
	expectTapsIgnored(flow.component, 80, ["SQLite", "Region"]);
	await flow.close();
});

test("taps do nothing while the dirty-dismiss warning waits for a second dismiss", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput(" ");
	flow.component.handleInput("\u0003");
	assert.equal(flow.settled, undefined, "a dirty ask dismissed at once");
	expectTapsIgnored(flow.component, 80, ["SQLite", "Region", "→"]);
	await flow.close();
});

test("taps do nothing while a review shortcut waits for its second press", async () => {
	const flow = await openFlow(described, 80, 40);
	flow.component.handleInput(TAB);
	flow.component.handleInput(TAB);
	flow.component.handleInput("3");
	assert.equal(flow.settled, undefined, "the first press ran Cancel");
	expectTapsIgnored(flow.component, 80, ["1 Submit", "Database"]);
	await flow.close();
});

const multi: AskParams = {
	questions: [
		{
			id: "q",
			label: "Q",
			prompt: "Pick",
			type: "multi",
			options: [
				{ label: "Alpha", value: "a" },
				{ label: "Beta", value: "b" },
				{ label: "Gamma", value: "c" },
			],
		},
	],
};

test("taps do nothing while a type change to single waits for its confirming second press", async () => {
	const flow = await openFlow(multi, 80, 40);
	flow.component.handleInput("1");
	flow.component.handleInput("2");
	flow.component.handleInput("t");
	const frame = flow.component.render(80);
	assert.ok(has(frame, "clear selected options"), frame.join("\n"));
	expectTapsIgnored(flow.component, 80, ["Gamma", "Review"]);
	await flow.close();
});

// Review F4: a notice that asks for nothing ("Question type changed ...")
// leaves taps working.
test("a tap focuses an option while the informational type-change notice shows", async () => {
	const flow = await openFlow(
		{ questions: [{ ...multi.questions[0], type: "single" }] },
		80,
		40
	);

	flow.component.handleInput("t");
	const frame = flow.component.render(80);
	assert.ok(has(frame, "Question type changed"), frame.join("\n"));
	const beta = find(frame, "Beta");

	assert.deepEqual(tap(flow.component, beta.x, beta.y).release, {
		handled: true,
	});
	assert.ok(has(flow.component.render(80), "▶ 2. [ ] Beta"));

	await flow.close();
});
