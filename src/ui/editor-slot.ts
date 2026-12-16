import type { Component } from "@earendil-works/pi-tui";

/**
 * Pi's fullscreen dock gives the editor slot at least 3 rows
 * (`createChatViewport` in pi's chat-viewport.js: `minSize: 3`), so a
 * one-row minimized bar would leave 2 blank rows under it. Pi has no API for
 * this, so these helpers read two internals: the fullscreen TUI's private
 * `layoutRoot` and the stacks' protected `entries`. When the layout does not
 * have that shape (regular TUI mode, another pi version) they do nothing and
 * the bar keeps pi's blank rows.
 */
interface LayoutEntry {
	component: unknown;
	minSize?: number;
}

interface LayoutNode {
	children?: unknown;
	entries?: unknown;
}

/** Lowers the minimum rows of the dock slot that holds `component`; returns the undo, or nothing when no slot is found. */
export function releaseEditorSlotMinimum(
	tui: unknown,
	component: Component
): (() => void) | undefined {
	const entry = findSlotEntry(
		(tui as { layoutRoot?: unknown } | undefined)?.layoutRoot,
		component
	);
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
	node: unknown,
	component: Component
): LayoutEntry | undefined {
	if (!node || typeof node !== "object") {
		return;
	}
	const { children, entries } = node as LayoutNode;
	if (Array.isArray(entries)) {
		const entry = entries.find((candidate: LayoutEntry) =>
			holds(candidate?.component, component)
		);
		if (entry) {
			return entry;
		}
	}
	if (!Array.isArray(children)) {
		return;
	}
	for (const child of children) {
		const found = findSlotEntry(child, component);
		if (found) {
			return found;
		}
	}
	return;
}

function holds(container: unknown, component: Component): boolean {
	const children = (container as LayoutNode | undefined)?.children;
	return Array.isArray(children) && children.includes(component);
}
