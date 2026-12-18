import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import type { AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { execResult } from "./pi-host-fakes.ts";

const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => `[${value}]`,
	bold: (value: string) => value,
};

interface WheelEvent {
	type: "wheel" | "click";
	wheelDelta?: number;
	x: number;
	y: number;
}

interface Component {
	handleInput(data: string): void;
	handleMouse(event: WheelEvent): { handled: true } | undefined;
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
) => Component;

async function openFlow(
	questions: Array<{
		id: string;
		prompt: string;
		type?: "preview";
		options: Array<{ value: string; label: string; preview?: string }>;
	}>,
	rows = 18
) {
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
	let component: Component | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					component = factory(
						{
							terminal: { rows, columns: 100 },
							requestRender() {
								// The fake renders only when the test requests it.
							},
						},
						theme,
						{},
						resolve
					);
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
		{ title: "Demo", questions },
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow };
}

function wheel(component: Component, x: number, y: number, delta: number) {
	return component.handleMouse({ type: "wheel", x, y, wheelDelta: delta });
}

const Q1_ROW = / Q1\s*[│┃]?$/;

const options = Array.from({ length: 16 }, (_, index) => ({
	value: String(index + 1),
	label: `Option ${index + 1}`,
}));

test("wheel over any form row scrolls the region without moving selection; next key follows focus", async () => {
	const { component, flow } = await openFlow([
		{ id: "q", prompt: "Choose", options },
	]);

	const initial = component.render(100);
	const row = initial.findIndex((line) => line.includes("▶ 1. Option 1"));
	assert.ok(row > 0);
	assert.deepEqual(wheel(component, 2, row, 3), { handled: true });
	const scrolled = component.render(100).join("\n");
	assert.ok(scrolled.includes("Option 4"));
	assert.ok(!scrolled.includes("▶ 1. Option 1"));
	// DESIGN.md: the wheel over any row of the form, pinned rows included, scrolls it.
	assert.deepEqual(wheel(component, 2, 0, 1), { handled: true });
	assert.ok(component.render(100).join("\n").includes("Option 5"));
	// Rows below the form belong to pi.
	assert.equal(wheel(component, 2, initial.length, 1), undefined);
	assert.deepEqual(wheel(component, 2, row, -100), { handled: true });
	assert.equal(wheel(component, 2, row, -1), undefined);
	component.handleInput("\x1b[B");
	assert.ok(component.render(100).join("\n").includes("▶ 2. Option 2"));
	component.handleInput("\u0003");
	await flow;
});

// Replaces the preview's own wheel window: DESIGN.md Preview has no inner scroll, so the wheel scrolls the form's region.
test("wheel over a preview scrolls the form region to the preview's end; an exhausted region passes through", async () => {
	const { component, flow } = await openFlow(
		[
			{
				id: "q",
				prompt: "Preview?",
				type: "preview",
				options: [
					{
						value: "a",
						label: "A",
						preview: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join(
							"\n"
						),
					},
					...options.map((option) => ({ ...option, preview: option.label })),
				],
			},
		],
		24
	);

	const initial = component.render(100);
	const previewRow = initial.findIndex((line) => line.includes("line 1"));
	assert.ok(previewRow > 0);
	assert.deepEqual(wheel(component, 65, previewRow, 2), { handled: true });
	let lines = component.render(100).join("\n");
	assert.ok(lines.includes("line 3"));

	for (let i = 0; i < 40; i++) {
		wheel(component, 65, previewRow, 2);
	}

	assert.equal(wheel(component, 65, previewRow, 2), undefined);
	lines = component.render(100).join("\n");
	assert.ok(lines.includes("line 30"));
	component.handleInput("\u0003");
	await flow;
});

test("wheel over a stacked preview scrolls the form region; a form that fits passes the wheel through", async () => {
	const preview = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join(
		"\n"
	);

	const tall = await openFlow(
		[
			{
				id: "q",
				prompt: "Preview?",
				type: "preview",
				options: [{ value: "a", label: "A", preview }],
			},
		],
		40
	);

	const initial = tall.component.render(70);
	const previewRow = initial.findIndex((line) => line.includes("line 1"));
	assert.ok(previewRow > 0);
	assert.deepEqual(wheel(tall.component, 2, previewRow, 1), { handled: true });

	for (let i = 0; i < 40; i++) {
		wheel(tall.component, 2, previewRow, 1);
	}

	assert.ok(tall.component.render(70).join("\n").includes("line 30"));
	tall.component.handleInput("\u0003");
	await tall.flow;

	const fits = await openFlow(
		[
			{
				id: "q",
				prompt: "Preview?",
				type: "preview",
				options: [{ value: "a", label: "A", preview: "short" }],
			},
		],
		60
	);

	const row = fits.component
		.render(70)
		.findIndex((line) => line.includes("short"));

	assert.equal(wheel(fits.component, 2, row, 1), undefined);
	fits.component.handleInput("\u0003");
	await fits.flow;
});

test("review wheel scrolls answers and actions as one column; a key brings the focused action back; no overflow passes through", async () => {
	const questions = Array.from({ length: 12 }, (_, index) => ({
		id: `q${index + 1}`,
		prompt: `Question ${index + 1}`,
		options: [{ value: "yes", label: "Yes" }],
	}));

	const { component, flow } = await openFlow(questions);

	for (let tab = 0; tab < questions.length; tab++) {
		component.handleInput("\t");
	}

	const initial = component.render(100);
	// Scrolled rows end in the scrollbar column.
	const row = initial.findIndex((line) => Q1_ROW.test(line));
	assert.ok(row > 0);
	assert.deepEqual(wheel(component, 5, row, 3), { handled: true });
	const scrolled = component.render(100).join("\n");
	assert.ok(scrolled.includes("Q4"));
	// DESIGN.md: submit actions scroll with the review answers.
	assert.ok(!scrolled.includes("[ 1 Submit ]"));
	assert.equal(wheel(component, 5, initial.length, 1), undefined);

	for (let i = 0; i < 30; i++) {
		wheel(component, 5, row, 2);
	}

	assert.equal(wheel(component, 5, row, 1), undefined);
	assert.ok(component.render(100).join("\n").includes("Q12"));
	component.handleInput("\x1b[B");
	assert.ok(component.render(100).join("\n").includes("[ 2 Elaborate ]"));
	component.handleInput("\u0003");
	await flow;
	// 40 available rows: the one-question review fits without scrolling.
	const short = await openFlow(questions.slice(0, 1), 40);
	short.component.handleInput("\t");
	short.component.render(100);
	assert.equal(wheel(short.component, 5, 7, 1), undefined);
	short.component.handleInput("\u0003");
	await short.flow;
});
