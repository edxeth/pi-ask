import type { TUI } from "@earendil-works/pi-tui";

/** The part of pi's TUI that pi-tui's Editor uses. */
interface EditorHost {
	readonly terminal: { readonly rows: number };
	requestRender(force?: boolean): void;
}

/**
 * pi's TUI as an editor sees it, except that its terminal reports unlimited
 * rows.
 *
 * pi-tui's Editor caps its height at 30% of `tui.terminal.rows` and scrolls
 * inside. The ask form shows every editor line inline and scrolls itself, so
 * its editors get this host. Render requests go to pi's TUI.
 */
export function createUnboundedEditorTui(tui: TUI): TUI {
	const host: EditorHost = {
		terminal: { rows: Number.MAX_SAFE_INTEGER },
		requestRender: (force) => tui.requestRender(force),
	};

	// SAFETY: pi-tui's Editor reads only `tui.terminal.rows` and calls only
	// `tui.requestRender()` (components/editor.js in pi-tui 0.99.0 and 1.10.0),
	// and the host provides both. Naming each TUI member instead would break
	// whenever pi-tui adds one, as 1.10.0 did.
	return host as TUI;
}
