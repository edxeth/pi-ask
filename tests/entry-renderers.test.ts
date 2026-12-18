import assert from "node:assert/strict";
import test from "node:test";
import type {
	EntryRenderer,
	ExtensionAPI,
	Theme,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import askExtension from "../src/index.ts";

function renderers() {
	const registered = new Map<string, EntryRenderer>();

	const unsubscribe = () => {
		// The stub keeps no subscriptions.
	};

	const pi: Pick<
		ExtensionAPI,
		| "events"
		| "on"
		| "registerCommand"
		| "registerEntryRenderer"
		| "registerShortcut"
		| "registerTool"
	> = {
		on() {
			// Lifecycle handlers are outside this transcript seam.
			return unsubscribe;
		},
		registerTool() {
			// Tool execution is outside this transcript seam.
		},
		registerShortcut() {
			// Main-editor shortcuts are outside this test seam.
		},
		registerCommand() {
			// Command execution is outside this transcript seam.
		},
		registerEntryRenderer<T>(type: string, renderer: EntryRenderer<T>) {
			// SAFETY: pi hands entry renderers unparsed session data; the ask renderers read
			// it through optional chaining, which these tests exercise with partial data.
			registered.set(type, renderer as EntryRenderer);
		},
		events: {
			on() {
				// Remote events are outside this transcript seam.
				return unsubscribe;
			},
			emit() {
				// No remote events are emitted during registration.
			},
		},
	};

	// SAFETY: while registering, askExtension uses only the members picked above.
	askExtension(pi as ExtensionAPI);

	return registered;
}

/** A theme that wraps text in its color name; the markers render through fg() only. */
function taggingTheme(): Theme {
	// SAFETY: the entry renderers color their markers through fg() only.
	return {
		fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
	} as Theme;
}

// pi 1.10 adds keyText and keyHint to the render options; pi 0.99 has only
// expanded. A variable, unlike a literal, is not checked for extra keys.
const collapsedRenderOptions = {
	expanded: false,
	keyText: (_keybinding: string) => "",
	keyHint: (_keybinding: string, description: string) => description,
};

function renderedLine<T>(
	renderer: EntryRenderer<T>,
	data: T,
	width = 80,
	theme = taggingTheme()
) {
	const component = renderer(
		{
			type: "custom",
			customType: "unused",
			data,
			id: "entry-1",
			parentId: null,
			timestamp: "2026-01-01T00:00:00.000Z",
		},
		collapsedRenderOptions,
		theme
	);

	assert.ok(component);

	return component.render(width);
}

// DESIGN.md Transcript rows, `ask saved` marker: the renderer returns nothing, so pi shows no
// row and no blank row for the stored payload.
test("stored asks render no transcript row", () => {
	const renderer = renderers().get("ask:payload");
	assert.ok(renderer);

	for (const data of [
		{ params: { title: "Project setup", questions: [{}, {}] } },
		{ params: { questions: [{}] } },
		{},
	]) {
		assert.equal(
			renderer(
				{
					type: "custom",
					customType: "ask:payload",
					data,
					id: "entry-1",
					parentId: null,
					timestamp: "2026-01-01T00:00:00.000Z",
				},
				collapsedRenderOptions,
				taggingTheme()
			),
			undefined
		);
	}
});

// DESIGN.md Transcript rows, `pending ask dismissed` marker: neutral `Closed` in muted (the entry is
// also written after a recovered ask is answered), indented 1 cell, with no replay hint: replay
// reopens the newest saved ask, not necessarily this one (owner, after review, 2026-12-18).
test("closed pending asks render the neutral closed marker without a replay hint", () => {
	const renderer = renderers().get("ask:pending-dismissed");
	assert.ok(renderer);
	assert.deepEqual(renderedLine(renderer, { toolCallId: "ask-1" }), [
		" <muted>Closed</muted>",
	]);
});

// DESIGN.md Overview: everything shown in full. The marker wraps at a narrow width, indented.
test("the closed marker wraps within a narrow width and keeps its whole text", () => {
	const renderer = renderers().get("ask:pending-dismissed");
	assert.ok(renderer);
	// SAFETY: the marker colours through fg() only.
	const plain = { fg: (_color: string, text: string) => text } as Theme;
	const lines = renderedLine(renderer, { toolCallId: "ask-1" }, 4, plain);

	assert.ok(lines.length > 1, lines.join("|"));
	assert.equal(lines.map((line) => line.trim()).join(""), "Closed");

	for (const line of lines) {
		assert(visibleWidth(line) <= 4, line);
		assert(line.startsWith(" "), line);
	}
});
