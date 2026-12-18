import type { Component, TUI } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

/**
 * Pi's fullscreen dock gives the editor slot at least 3 rows
 * (`createChatViewport` in pi's chat-viewport.js: `minSize: 3`), so a
 * one-row minimized bar would leave 2 blank rows under it. Pi has no API for
 * this, so these helpers read two internals: the fullscreen TUI's private
 * `layoutRoot` and the stacks' protected `entries`. When the layout does not
 * have that shape (regular TUI mode, another pi version) they do nothing and
 * the bar keeps pi's blank rows.
 */
const FullscreenTuiSchema = Type.Object({ layoutRoot: Type.Unknown() });

const LayoutNodeSchema = Type.Object({});

const ContainerNodeSchema = Type.Object({
	children: Type.Array(Type.Unknown()),
});

const StackNodeSchema = Type.Object({ entries: Type.Array(Type.Unknown()) });

const SlotEntrySchema = Type.Object({
	component: ContainerNodeSchema,
	minSize: Type.Optional(Type.Unknown()),
});

type LayoutNode = Static<typeof LayoutNodeSchema>;

type SlotEntry = Static<typeof SlotEntrySchema>;

/** Lowers the minimum rows of the dock slot that holds `component`; returns the undo, or nothing when no slot is found. */
export function releaseEditorSlotMinimum(
	tui: TUI,
	component: Component
): (() => void) | undefined {
	if (!(
		Value.Check(FullscreenTuiSchema, tui) &&
		Value.Check(LayoutNodeSchema, tui.layoutRoot)
	)) {
		return;
	}

	const entry = findSlotEntry(tui.layoutRoot, component);

	if (!entry) {
		return;
	}

	const previous = entry.minSize;
	entry.minSize = 0;

	return () => {
		entry.minSize = previous;
	};
}

function findSlotEntry(
	node: LayoutNode,
	component: Component
): SlotEntry | undefined {
	if (Value.Check(StackNodeSchema, node)) {
		const entry = node.entries.find(
			(candidate): candidate is SlotEntry =>
				Value.Check(SlotEntrySchema, candidate) &&
				candidate.component.children.includes(component)
		);

		if (entry) {
			return entry;
		}
	}

	if (!Value.Check(ContainerNodeSchema, node)) {
		return;
	}

	for (const child of node.children) {
		const found = Value.Check(LayoutNodeSchema, child)
			? findSlotEntry(child, component)
			: undefined;

		if (found) {
			return found;
		}
	}

	return;
}
