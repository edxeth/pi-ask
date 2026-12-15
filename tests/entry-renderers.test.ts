import assert from "node:assert/strict";
import test from "node:test";
import type { EntryRenderer } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import askExtension from "../src/index.ts";

const TAG_RE = /<\/?muted>/g;
const MUTED_LINE_RE = /^<muted>.*<\/muted>$/;

function renderers() {
	const registered = new Map<string, EntryRenderer>();
	askExtension({
		on() {
			// Lifecycle handlers are outside this transcript seam.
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
		registerEntryRenderer(type: string, renderer: EntryRenderer) {
			registered.set(type, renderer);
		},
		events: {
			on() {
				// Remote events are outside this transcript seam.
			},
			emit() {
				// No remote events are emitted during registration.
			},
		},
	} as never);
	return registered;
}

function renderedLine(renderer: EntryRenderer, data: unknown, width = 80) {
	const component = renderer(
		{ type: "custom", customType: "unused", data } as never,
		{ expanded: false },
		{
			fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
		} as never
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
