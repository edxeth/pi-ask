import assert from "node:assert/strict";
import test from "node:test";
import { VERSION } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Container,
	type TuiMouseEvent,
	VStack,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import type { AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { execResult } from "./pi-host-fakes.ts";

const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
};

const ALT_QUESTION = "\x1b?";
const BUTTON = "[-]";

interface FlowComponent extends Component {
	handleInput(data: string): void;
	handleMouse(event: Partial<TuiMouseEvent>): { handled: true } | undefined;
}

interface Overlay {
	handleInput(data: string): void;
}

interface MainEditor {
	onExtensionShortcut?: (data: string) => boolean;
}

interface FakeTui {
	getFocusedComponent(): MainEditor;
	layoutRoot: VStack | undefined;
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

/**
 * The `ctx.ui.custom` factory as these tests call it: TUI and theme fakes, no
 * keybindings. The first call returns the ask component, later ones an overlay.
 */
type FlowFactory = (
	tui: FakeTui,
	fakeTheme: typeof theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => FlowComponent | Overlay;

const options = Array.from({ length: 16 }, (_, index) => ({
	value: String(index + 1),
	label: `Option ${index + 1}`,
}));

const questions = [
	{ id: "q1", prompt: "First?", options: options.slice(0, 2) },
	{ id: "q2", prompt: "Second?", options },
];

/** pi's fullscreen layout: the ask mounts in an editor slot of the dock. */
interface PiLayout {
	editorSlot: Container;
	layoutRoot: VStack;
}

async function openFlow(layout?: PiLayout, mainEditor: MainEditor = {}) {
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
	let component: FlowComponent | undefined;
	const overlays: Overlay[] = [];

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
						getFocusedComponent: () => mainEditor,
						layoutRoot: layout?.layoutRoot,
						terminal: { rows: 18, columns: 80 },
						requestRender() {
							// The test renders on demand.
						},
					};

					const created = factory(tui, theme, {}, resolve);

					if (component) {
						overlays.push(created);
					} else {
						assert.ok(
							"handleMouse" in created,
							"the first factory call returns the ask component"
						);
						component = created;
						layout?.editorSlot.addChild(component);
					}
				});
			},
		},
	};

	const flow = runAskFlow(
		// SAFETY: runAskFlow and the settings it opens read only cwd, mode, ui.custom and
		// ui.notify (ui.setStatus is optional). The form reads only terminal, layoutRoot
		// and requestRender of the TUI and fg, bg and bold of the theme, and schema-checks
		// the keybindings and layoutRoot.
		ctx as never,
		{ title: "Demo", questions },
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow, overlays };
}

function click(component: FlowComponent, x: number, y: number) {
	return component.handleMouse({ type: "click", button: "left", x, y });
}

function buttonCell(lines: readonly string[]) {
	const y = lines.findIndex((line) => line.includes(BUTTON));
	assert.ok(y >= 0);

	return { x: (lines[y] ?? "").indexOf(BUTTON) + 2, y };
}

// Requirement: a left click on [-] minimizes; a left click on the bar restores.
test("click on the minimize button minimizes; click on the bar restores", async () => {
	const { component, flow } = await openFlow();
	const expanded = component.render(80);
	const { x, y } = buttonCell(expanded);
	// The title beside the button is not a click target.
	assert.equal(
		click(component, (expanded[y] ?? "").indexOf("Demo"), y),
		undefined
	);
	assert.deepEqual(click(component, x, y), { handled: true });
	const bar = component.render(80);
	assert.equal(bar.length, 1);
	assert.ok(bar[0]?.includes("[+] Demo · 2 questions waiting"));
	assert.deepEqual(click(component, 3, 0), { handled: true });
	assert.deepEqual(component.render(80), expanded);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: a press/release pair acts once, also when pi follows it with a click.
test("a press and release on the button minimize once", async () => {
	const { component, flow } = await openFlow();
	const { x, y } = buttonCell(component.render(80));
	const left = { button: "left" as const, x, y };
	assert.deepEqual(component.handleMouse({ ...left, type: "press" }), {
		handled: true,
	});
	assert.deepEqual(component.handleMouse({ ...left, type: "release" }), {
		handled: true,
	});
	assert.deepEqual(component.handleMouse({ ...left, type: "click" }), {
		handled: true,
	});
	assert.equal(component.render(80).length, 1);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: restore returns to the same tab, focus, scroll position and editor text; Esc does nothing while minimized.
test("minimize key and Enter restore the same tab, focus, scroll and editor text", async () => {
	const { component, flow } = await openFlow();
	component.handleInput("\t");

	for (let index = 0; index < 16; index++) {
		component.handleInput("\x1b[B");
	}

	component.handleInput("a");
	component.handleInput("b");
	component.handleInput("c");
	const before = component.render(80);
	assert.ok(before.join("\n").includes("abc"));
	component.handleInput(ALT_QUESTION);
	assert.equal(component.render(80).length, 1);
	component.handleInput("\x1b");
	component.handleInput("x");
	assert.equal(component.render(80).length, 1);
	component.handleInput("\r");
	assert.deepEqual(component.render(80), before);
	component.handleInput(ALT_QUESTION);
	component.handleInput(ALT_QUESTION);
	assert.deepEqual(component.render(80), before);
	// A wheel position survives minimize and restore too.
	assert.deepEqual(
		component.handleMouse({ type: "wheel", wheelDelta: -3, x: 2, y: 5 }),
		{ handled: true }
	);
	const wheeled = component.render(80);
	assert.notDeepEqual(wheeled, before);
	component.handleInput(ALT_QUESTION);
	component.handleInput("\r");
	assert.deepEqual(component.render(80), wheeled);
	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});

// Requirement: the dirty-ask dismiss confirmation restores the form to show it.
test("dismiss while minimized with a typed answer restores the form for its confirmation", async () => {
	const { component, flow } = await openFlow();
	component.handleInput("\x1b[B");
	component.handleInput("\x1b[B");
	component.handleInput("z");
	component.handleInput(ALT_QUESTION);
	assert.equal(component.render(80).length, 1);
	component.handleInput("\u0003");
	assert.ok(component.render(80).length > 1);
	component.handleInput("\u0003");
	assert.equal((await flow).cancelled, true);
});

// Requirement: the minimize key works from the settings modal.
test("minimize key in the settings modal closes it and minimizes the form", async () => {
	const { component, flow, overlays } = await openFlow();
	component.handleInput("?");
	await new Promise((resolve) => setTimeout(resolve, 20));
	const settings = overlays[0];
	assert.ok(settings);
	settings.handleInput(ALT_QUESTION);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(component.render(80).length, 1);
	component.handleInput("\r");
	assert.ok(component.render(80).length > 1);
	component.handleInput("\u0003");
	await flow;
});

// Requirement: the wheel over the minimized bar is not handled, so pi scrolls the transcript.
test("wheel over the minimized bar is left to pi", async () => {
	const { component, flow } = await openFlow();
	component.handleInput("\t");
	component.render(80);
	assert.deepEqual(
		component.handleMouse({ type: "wheel", wheelDelta: 1, x: 2, y: 5 }),
		{ handled: true }
	);
	component.handleInput(ALT_QUESTION);
	component.render(80);
	assert.equal(
		component.handleMouse({ type: "wheel", wheelDelta: 1, x: 2, y: 0 }),
		undefined
	);
	component.handleInput("\u0003");
	await flow;
});

// Requirement (DESIGN.md minimized bar): the minimized form renders exactly one
// row at the measured widths.
test("the minimized form renders exactly one row at the measured widths", async () => {
	const { component, flow } = await openFlow();
	component.handleInput("\u001b?");

	for (const width of [46, 48, 69, 98, 109]) {
		const lines = component.render(width);
		assert.equal(lines.length, 1, `width ${width}`);
		assert.ok(lines[0]?.includes("waiting"), `width ${width}`);
	}

	component.handleInput("\u0003");
	await flow;
});

// Requirement: in pi's fullscreen dock the minimized bar takes one row with no
// blank editor-slot rows under it; pi's 3-row slot minimum (chat-viewport.js
// minSize: 3) comes back on restore and when the ask ends.
test("the minimized bar leaves no blank editor-slot rows in pi's fullscreen dock", async () => {
	const editorSlot = new Container();
	const dock = new VStack([{ component: editorSlot, shrink: 1, minSize: 3 }]);

	const layoutRoot = new VStack([
		{ component: new Container(), basis: 0, grow: 1, shrink: 1, minSize: 1 },
		{ component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
	]);

	const { component, flow } = await openFlow({ editorSlot, layoutRoot });
	component.handleInput(ALT_QUESTION);
	assert.equal(dock.render(80).length, 1);
	component.handleInput("\r");
	assert.equal(dock.render(80).length, component.render(80).length);
	component.handleInput(ALT_QUESTION);
	assert.equal(dock.render(80).length, 1);
	component.handleInput("\u0003");
	await flow;
	editorSlot.clear();
	assert.equal(dock.render(80).length, 3);
});

const ALT_M = "\x1bm";

test("asks start maximized and remember the last key or header toggle across forms", async () => {
	const { component, flow } = await openFlow();
	component.handleInput("\t");
	const full = component.render(80);
	assert.equal(full.length, 17);
	assert.ok(
		full.some((line) => line.startsWith("[-] Demo") && line.endsWith(" [v]"))
	);
	component.handleInput(ALT_QUESTION);
	assert.equal(component.render(80).length, 1);
	component.handleInput("\r");
	assert.deepEqual(component.render(80), full);
	component.handleInput(ALT_M);
	assert.equal(component.render(80).length, 10);
	component.handleInput("\u0003");
	await flow;

	const next = await openFlow();
	next.component.handleInput("\t");
	const half = next.component.render(80);
	assert.equal(half.length, 10);

	const y = half.findIndex(
		(line) => line.startsWith("[-] Demo") && line.endsWith(" [^]")
	);

	assert.notEqual(y, -1);
	const x = (half[y] ?? "").indexOf("[^]") + 1;
	assert.deepEqual(click(next.component, x, y), { handled: true });
	assert.equal(next.component.render(80).length, 17);
	next.component.handleInput("\u0003");
	await next.flow;

	const last = await openFlow();
	last.component.handleInput("\t");
	assert.equal(last.component.render(80).length, 17);
	last.component.handleInput("\u0003");
	await last.flow;
});

test("extension shortcuts work in the form, editor and bar without taking ask keys or draft text", async () => {
	const shortcuts: string[] = [];

	const editor: MainEditor = {};
	const { component, flow } = await openFlow(undefined, editor);

	// Startup recovery can open a form before pi installs the shortcut handler.
	editor.onExtensionShortcut = (data) => {
		shortcuts.push(data);

		return true;
	};

	component.handleInput("\x1b[114;6u"); // Ctrl+Shift+R belongs to the main editor.
	const shortcut = "\x1bk";
	component.handleInput(shortcut);
	component.handleInput("n");
	component.handleInput("a");
	component.handleInput(shortcut);
	component.handleInput("b");
	assert.ok(component.render(80).join("\n").includes("ab"));
	component.handleInput(ALT_QUESTION);
	assert.equal(component.render(80).length, 1);
	component.handleInput(shortcut);
	component.handleInput("\r");
	assert.ok(component.render(80).join("\n").includes("ab"));

	// The floor cannot restore an ask after a second inline dialog.
	if (VERSION === "0.99.0") {
		assert.deepEqual(shortcuts, []);
	} else {
		assert.deepEqual(shortcuts, [shortcut, shortcut, shortcut]);
	}

	component.handleInput("\u0003");
	component.handleInput("\u0003");
	await flow;
});
