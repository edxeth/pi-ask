import assert from "node:assert/strict";
import test from "node:test";
import {
	type Editor,
	type KeybindingDefinitions,
	TUI_KEYBINDINGS,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import {
	DEFAULT_ASK_KEYMAPS,
	getKeyVariants,
	normalizeConfiguredKeymaps,
} from "../src/constants/keymaps.ts";
import type { AskResult } from "../src/types.ts";
import { createInitialState } from "../src/state/create.ts";
import { enterInputMode, moveOption } from "../src/state/transitions.ts";
import { FULLSCREEN_TRANSCRIPT_ACTIONS } from "../src/ui/controller.ts";
import { getInputCommand } from "../src/ui/input.ts";
import { type AskViewport, renderAskScreen } from "../src/ui/render.ts";
import { isDrawingLine } from "../src/ui/render-helpers.ts";
import type { Theme } from "../src/ui/render-types.ts";
import { execResult } from "./pi-host-fakes.ts";

// DESIGN.md Preview (round 5, verdict C): drawing lines pan with < >, prose wraps.

// SAFETY: the form reads only fg, bg and bold of its theme.
const theme = {
	fg: (_: string, value: string) => value,
	bg: (_: string, value: string) => value,
	bold: (value: string) => value,
} as Theme;

// SAFETY: renderAskScreen reads only getText and render of the editor.
const editor: Editor = { getText: () => "", render: () => [] } as never;

const PREVIEW_RIGHT_ERROR = /main\.previewRight/;
const DUPLICATE_T_ERROR = /Duplicate keymap T/;
const GLOBAL_COLLISION_ERROR = /global\.settings and main\.previewRight/;
const MIDDLE_TEXT = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRST";

/** A 48-column diagram: its middle line has 46 distinct letters between the bars. */
const TOP = `┌${"─".repeat(46)}┐`;
const MIDDLE = `│${MIDDLE_TEXT}│`;
const BOTTOM = `└${"─".repeat(46)}┘`;
const PROSE = Array.from({ length: 20 }, (_, i) => `word${i}`).join(" ");
const DIAGRAM = [TOP, MIDDLE, BOTTOM, PROSE].join("\n");

const params = {
	questions: ["one", "two"].map((id) => ({
		id,
		prompt: "Pick a topology",
		type: "preview" as const,
		options: [
			{ value: "a", label: "Ring", preview: DIAGRAM },
			{ value: "b", label: "Star", preview: DIAGRAM },
		],
	})),
};

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

interface FakeTui {
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

/** The `ctx.ui.custom` factory as these tests call it: a TUI fake, no keybindings. */
type FlowFactory = (
	tui: FakeTui,
	flowTheme: Theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => FlowComponent;

/** A live ask flow at 46 columns and 36 terminal rows (an 18-row form). */
async function openFlow() {
	const { getAskConfigStore } = await import("../src/config/store.ts");
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
	const { runAskFlow } = await import("../src/ui/controller.ts");
	let component: FlowComponent | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					component = factory(
						{
							terminal: { rows: 36, columns: 46 },
							requestRender() {
								// The fake does not schedule terminal paints.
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
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	);

	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(component);

	return { component, flow };
}

const MIDDLE_PROBE = MIDDLE_TEXT.slice(10, 20);

/** The row showing the diagram's middle line; ] scrolls it into view when needed. */
function middleRow(component: FlowComponent): string {
	for (let press = 0; press < 10; press++) {
		const row = component
			.render(46)
			.find((line) => line.includes(MIDDLE_PROBE));

		if (row) {
			return row;
		}

		component.handleInput("]");
	}

	assert.fail("the diagram's middle line is never in view");
}

/** Every row the scroll region reaches, read with ] from the top. */
function rowsReached(component: FlowComponent): string[] {
	const rows: string[] = [];

	for (let press = 0; press < 12; press++) {
		rows.push(...component.render(46));
		component.handleInput("]");
	}

	return rows;
}

test("drawing lines: box-drawing and arrow-only lines are drawings, prose is not", () => {
	assert.equal(isDrawingLine("┌──┐"), true);
	assert.equal(isDrawingLine("client → server"), true);
	assert.equal(isDrawingLine("▲ ▶ ▼ ◀"), true);
	assert.equal(isDrawingLine("Prose with words, -- and | pipes"), false);
});

test("a 48-column diagram at 46 columns pans with > and <: never wrapped or cut, markers in reserved columns, offset clamped", async () => {
	const { component, flow } = await openFlow();
	const start = middleRow(component);

	for (const line of component.render(46)) {
		assert.ok(visibleWidth(line) <= 46, line);
	}

	// Column 0 is the indent, column 1 the left marker, then the view, then the right marker.
	assert.equal(start[1], " ");
	const view = start.indexOf("›") - 2;
	assert.ok(view > 30 && view < 46, `view ${view}`);
	assert.equal(start.slice(2, 2 + view), MIDDLE.slice(0, view));
	assert.ok(!start.includes("T│"), "the line's end is hidden before panning");

	component.handleInput(">");
	const offset = Math.min(8, 48 - view);
	const panned = middleRow(component);
	assert.equal(panned[1], "‹");
	assert.equal(panned.slice(2, 2 + view), MIDDLE.slice(offset, offset + view));
	assert.equal(panned[2 + view], offset + view < 48 ? "›" : " ");

	// Clamped where the widest drawing line's end is in view.
	for (let press = 0; press < 10; press++) {
		component.handleInput(">");
	}

	const end = middleRow(component);
	assert.equal(end.slice(2, 2 + view), MIDDLE.slice(48 - view));
	assert.equal(end[2 + view], " ");
	assert.ok(end.includes("T│"));

	// Clamped at 0.
	for (let press = 0; press < 10; press++) {
		component.handleInput("<");
	}

	assert.equal(middleRow(component), start);

	// No drawing line wraps: the rules show as single rows, never continued with ↪.
	const rows = rowsReached(component);
	assert.ok(rows.some((row) => row.startsWith(`  ${TOP.slice(0, view)}›`)));
	assert.ok(!rows.some((row) => row.includes("↪ ─") || row.includes("↪ │")));
	component.handleInput("\u0003");
	await flow;
});

test("prose in a panning preview still wraps with ↪ and every word is reached", async () => {
	const { component, flow } = await openFlow();
	const rows = rowsReached(component);
	assert.ok(rows.some((row) => row.trimStart().startsWith("↪ word")));
	const seen = rows.join("\n");

	for (let index = 0; index < 20; index++) {
		assert.ok(seen.includes(`word${index}`), `word${index}`);
	}

	component.handleInput("\u0003");
	await flow;
});

test("the pan offset resets when focus moves to another option and to another tab", async () => {
	const { component, flow } = await openFlow();
	assert.equal(middleRow(component)[1], " ");
	component.handleInput(">");
	assert.equal(middleRow(component)[1], "‹");

	// The stacked preview belongs to option 1's block: ↓ scrolls through it
	// (DESIGN.md arrow keys at the edges), then moves focus to option 2.
	for (
		let press = 0;
		press < 40 && !component.render(46).join("\n").includes("▶ 2. Star");
		press++
	) {
		component.handleInput("\x1b[B");
	}

	assert.ok(component.render(46).join("\n").includes("▶ 2. Star"));
	assert.equal(middleRow(component)[1], " ");
	component.handleInput(">");
	assert.equal(middleRow(component)[1], "‹");
	component.handleInput("\t");
	assert.equal(middleRow(component)[1], " ");
	component.handleInput("\u0003");
	await flow;
});

function viewport(rows: number): AskViewport {
	return {
		rows,
		formRows: 0,
		maxTop: 0,
		optionStarts: [],
		regionRows: 0,
		scrollTop: 0,
	};
}

test("key hints: [ ] scroll on an overflowing preview question, < > pan while a preview pans, with the configured labels", () => {
	const state = createInitialState(params);

	const narrow = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state,
		theme,
		width: 46,
		editor,
		viewport: viewport(36),
	}).join("\n");

	assert.ok(narrow.includes("[ ] scroll"));
	assert.ok(narrow.includes("< > pan"));

	// A short preview beside the options: no overflow and no pan, so neither hint.
	const fits = createInitialState({
		questions: [
			{
				id: "q",
				prompt: "Pick",
				type: "preview",
				options: [{ value: "a", label: "A", preview: "┌─┐\n└─┘" }],
			},
		],
	});

	const wide = renderAskScreen({
		config: DEFAULT_ASK_CONFIG,
		state: fits,
		theme,
		width: 120,
		editor,
		viewport: viewport(70),
	}).join("\n");

	assert.ok(!wide.includes("scroll"));
	assert.ok(!wide.includes("pan"));

	const config = structuredClone(DEFAULT_ASK_CONFIG);
	config.keymaps.main.previewLeft = ["{"];
	config.keymaps.main.previewRight = ["}"];

	const remapped = renderAskScreen({
		config,
		state,
		theme,
		width: 46,
		editor,
		viewport: viewport(36),
	}).join("\n");

	assert.ok(remapped.includes("{ } pan"));
});

test("previewLeft and previewRight keymaps: defaulted, validated, and checked for collisions", () => {
	assert.deepEqual(DEFAULT_ASK_KEYMAPS.main.previewLeft, ["<"]);
	assert.deepEqual(DEFAULT_ASK_KEYMAPS.main.previewRight, [">"]);

	const defaults = structuredClone(DEFAULT_ASK_KEYMAPS);

	const migrated = normalizeConfiguredKeymaps({
		...defaults,
		main: { ...defaults.main, previewLeft: undefined, previewRight: undefined },
	});

	assert.ok(migrated.ok);
	assert.deepEqual(migrated.ok && migrated.keymaps.main.previewLeft, ["<"]);
	assert.deepEqual(migrated.ok && migrated.keymaps.main.previewRight, [">"]);

	const invalid = structuredClone(DEFAULT_ASK_KEYMAPS);
	invalid.main.previewRight = ["notakey"];
	const invalidResult = normalizeConfiguredKeymaps(invalid);
	assert.equal(invalidResult.ok, false);
	assert.match(
		invalidResult.ok ? "" : invalidResult.error,
		PREVIEW_RIGHT_ERROR
	);

	const duplicate = structuredClone(DEFAULT_ASK_KEYMAPS);
	duplicate.main.previewLeft = ["t"];
	const duplicateResult = normalizeConfiguredKeymaps(duplicate);
	assert.equal(duplicateResult.ok, false);
	assert.match(
		duplicateResult.ok ? "" : duplicateResult.error,
		DUPLICATE_T_ERROR
	);

	const global = structuredClone(DEFAULT_ASK_KEYMAPS);
	global.global.settings = [">"];
	const globalResult = normalizeConfiguredKeymaps(global);
	assert.equal(globalResult.ok, false);
	assert.match(
		globalResult.ok ? "" : globalResult.error,
		GLOBAL_COLLISION_ERROR
	);
});

// Same check as the minimize key: pi-tui's fullscreen viewport would take a colliding key first.
test("default pan keys collide with no pi-tui default key, fullscreen transcript keys included", () => {
	const pan = [
		...DEFAULT_ASK_KEYMAPS.main.previewLeft,
		...DEFAULT_ASK_KEYMAPS.main.previewRight,
	].flatMap(getKeyVariants);

	const definitions: KeybindingDefinitions = TUI_KEYBINDINGS;

	for (const action of FULLSCREEN_TRANSCRIPT_ACTIONS) {
		assert.ok(definitions[action], `pi-tui defines ${action}`);
	}

	for (const [action, { defaultKeys }] of Object.entries(definitions)) {
		const keys = Array.isArray(defaultKeys) ? defaultKeys : [defaultKeys];

		for (const key of keys) {
			assert.ok(!pan.includes(key.toLowerCase()), `${action} uses ${key}`);
		}
	}
});

test("< and > pan in the main view and are typed into the custom-answer editor", () => {
	const state = createInitialState(params);
	assert.deepEqual(getInputCommand(state, DEFAULT_ASK_CONFIG, ">"), {
		kind: "previewPan",
		delta: 1,
	});
	assert.deepEqual(getInputCommand(state, DEFAULT_ASK_CONFIG, "<"), {
		kind: "previewPan",
		delta: -1,
	});
	const typing = enterInputMode(moveOption(moveOption(state, 1), 1), "one");
	assert.equal(typing.view.kind, "input");

	for (const key of ["<", ">"]) {
		for (const text of ["", "draft"]) {
			assert.deepEqual(getInputCommand(typing, DEFAULT_ASK_CONFIG, key, text), {
				kind: "delegateToEditor",
			});
		}
	}
});
