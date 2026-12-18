import assert from "node:assert/strict";
import test from "node:test";
import type {
	EntryRenderer,
	ExtensionAPI,
	Theme,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import askExtension from "../src/index.ts";

const TAG_RE = /<\/?muted>/g;
const MUTED_LINE_RE = /^<muted>.*<\/muted>$/;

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

function renderedLine<T>(renderer: EntryRenderer<T>, data: T, width = 80) {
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
		taggingTheme()
	);

	assert.ok(component);

	return component.render(width);
}

test("stored asks render a themed marker with their title or question count", () => {
	const renderer = renderers().get("ask:payload");
	assert.ok(renderer);
	assert.deepEqual(
		renderedLine(renderer, {
			params: { title: "Project setup", questions: [{}, {}] },
		}),
		["<muted>ask saved: Project setup</muted>"]
	);
	assert.deepEqual(
		renderedLine(renderer, { params: { questions: [{}, {}] } }),
		["<muted>ask saved: 2 questions</muted>"]
	);
	assert.deepEqual(renderedLine(renderer, { params: { questions: [{}] } }), [
		"<muted>ask saved: 1 question</muted>",
	]);
	assert.deepEqual(
		renderedLine(renderer, { params: { title: "Project\nsetup" } }),
		["<muted>ask saved: Project setup</muted>"]
	);
});

// DESIGN.md Overview: everything shown in full. A long marker wraps at the width instead of being cut.
test("a stored ask's marker shows its whole title, wrapped within the width", () => {
	const renderer = renderers().get("ask:payload");
	assert.ok(renderer);

	const words = Array.from(
		{ length: 12 },
		(_, index) => `Rollbackstrategy${String.fromCharCode(65 + index)}`
	);

	const lines = renderedLine(
		renderer,
		{ params: { title: words.join(" ") } },
		46
	);

	const plain = lines.map((line) => line.replace(TAG_RE, ""));
	const text = plain.join(" ");

	for (const word of words) {
		assert(text.includes(word), word);
	}

	for (const line of plain) {
		assert(visibleWidth(line) <= 46, line);
	}

	assert(lines.length > 1, "the marker wraps to several lines");

	for (const line of lines) {
		assert.match(line, MUTED_LINE_RE, "every line keeps the muted color");
	}
});

test("dismissed pending asks render a themed one-line marker", () => {
	const renderer = renderers().get("ask:pending-dismissed");
	assert.ok(renderer);
	assert.deepEqual(renderedLine(renderer, { toolCallId: "ask-1" }), [
		"<muted>pending ask dismissed</muted>",
	]);
});
