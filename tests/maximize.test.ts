import assert from "node:assert/strict";
import test from "node:test";
import {
	type Component,
	Container,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import type { AskParams, AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { execResult, useHalfHeight } from "./pi-host-fakes.ts";

const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
};

const ALT_M = "\x1bm";

interface FlowComponent extends Component {
	handleInput(data: string): void;
	handleMouse(event: Partial<TuiMouseEvent>): { handled: true } | undefined;
}

interface FakeTui {
	children: Component[] | undefined;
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

/** Opens a flow; `dock` stands in for pi's other dock rows (status, footer) around the editor slot. */
async function openFlow(
	params: AskParams,
	terminal: { columns: number; rows: number },
	dock?: { below: Component[]; above: Component[] }
) {
	getAskConfigStore().setConfig({
		...DEFAULT_ASK_CONFIG,
		notifications: { ...DEFAULT_ASK_CONFIG.notifications, enabled: false },
	});
	const editorSlot = new Container();
	let component: FlowComponent | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			notify() {
				// Not used by these flows.
			},
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					const tui: FakeTui = {
						children: dock
							? [new Container(), ...dock.above, editorSlot, ...dock.below]
							: undefined,
						terminal,
						requestRender() {
							// The test renders on demand.
						},
					};

					component = factory(tui, theme, {}, resolve);
					editorSlot.addChild(component);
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
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow };
}

function options(count: number) {
	return Array.from({ length: count }, (_, index) => ({
		label: `option ${index}`,
		value: String(index),
	}));
}

const firstOption = (lines: readonly string[]) =>
	lines.find((line) => line.includes("option "))?.trim();

/** A dock component of fixed rows. */
const fixedRows = (...lines: string[]) => ({
	render: () => lines,
	invalidate() {
		// Nothing cached.
	},
});

// Requirement: at full height the form leaves pi's fullscreen transcript its
// 1-row minimum, so pi never takes a row from its status line or the form.
test("full height leaves one transcript row beside pi's status and footer", async () => {
	const status = fixedRows("PI STATUS");
	const footer = fixedRows("FOOTER 1", "FOOTER 2");

	const { component, flow } = await openFlow(
		{
			title: "Demo",
			questions: [{ id: "q", prompt: "Pick", options: options(50) }],
		},
		{ columns: 80, rows: 28 },
		{ above: [status], below: [footer] }
	);

	assert.equal(component.render(80).length, 28 - 1 - 2 - 1);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: toggling height keeps the same content at the top of the view,
// although a different set of title and prompt rows is pinned.
test("full height keeps the top line of the view when the pinned rows change", async () => {
	const { component, flow } = await openFlow(
		{
			title: `Long title: ${"testing ".repeat(20)}`,
			questions: [
				{
					id: "q",
					label: "Q",
					prompt: `A long prompt ${"lorem ipsum ".repeat(15)}`,
					options: options(60),
				},
			],
		},
		{ columns: 50, rows: 28 }
	);

	useHalfHeight(component, 50);
	component.render(50);
	component.handleMouse({ type: "wheel", wheelDelta: 20, x: 4, y: 5 });
	const half = component.render(50);
	component.handleInput(ALT_M);
	assert.equal(firstOption(component.render(50)), firstOption(half));
	component.handleInput(ALT_M);
	assert.equal(firstOption(component.render(50)), firstOption(half));
	component.handleInput("\u0003");
	await flow;
});

// Requirement: a full-height form that fits returns to the same half-height view.
test("half height comes back to the same view after a full-height form that fits", async () => {
	const { component, flow } = await openFlow(
		{
			title: "Demo",
			questions: [
				{ id: "q", label: "Q", prompt: "Pick", options: options(14) },
			],
		},
		{ columns: 80, rows: 28 }
	);

	useHalfHeight(component, 80);
	component.render(80);
	component.handleMouse({ type: "wheel", wheelDelta: 8, x: 4, y: 5 });
	const before = component.render(80);
	component.handleInput(ALT_M);
	component.render(80);
	component.handleInput(ALT_M);
	assert.deepEqual(component.render(80), before);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: a full-height clamp does not move the return position; with no
// other input, half height comes back to the same view (here, the list's end).
test("half height comes back to the list's end after a clamped full-height view", async () => {
	const { component, flow } = await openFlow(
		{
			title: "Demo",
			questions: [
				{ id: "q", label: "Q", prompt: "Pick", options: options(25) },
			],
		},
		{ columns: 80, rows: 28 }
	);

	useHalfHeight(component, 80);
	component.render(80);
	component.handleMouse({ type: "wheel", wheelDelta: 100, x: 4, y: 5 });
	const before = component.render(80);
	component.handleInput(ALT_M);
	component.render(80);
	component.handleInput(ALT_M);
	assert.deepEqual(component.render(80), before);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: another question tab opens at its top, also after a height
// toggle; the previous tab's position does not carry over.
test("a height toggle after a tab change opens the new tab at its top", async () => {
	const named = (prefix: string) =>
		options(14).map((option) => ({
			...option,
			label: `${prefix} ${option.label}`,
		}));

	const { component, flow } = await openFlow(
		{
			title: "Demo",
			questions: [
				{ id: "q1", label: "Q1", prompt: "First?", options: named("first") },
				{ id: "q2", label: "Q2", prompt: "Second?", options: named("second") },
			],
		},
		{ columns: 80, rows: 28 }
	);

	useHalfHeight(component, 80);
	component.render(80);
	component.handleMouse({ type: "wheel", wheelDelta: 8, x: 4, y: 5 });
	component.render(80);
	component.handleInput(ALT_M);
	component.render(80);
	component.handleInput("\t");
	component.render(80);
	component.handleInput(ALT_M);
	assert.ok(
		component.render(80).some((line) => line.includes("second option 0"))
	);
	component.handleInput("\u0003");
	await flow;
});
