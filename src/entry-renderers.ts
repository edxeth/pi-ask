import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { ASK_PAYLOAD_ENTRY_TYPE } from "./ask-payload-store.ts";
import { ASK_PENDING_DISMISSED_ENTRY_TYPE } from "./pending-ask.ts";
import { hangingRows } from "./transcript-layout.ts";

/** A tool row's padding in pi's default setting; entry renderers get no outputPad. */
const MARKER_INDENT = 1;

// Neutral wording: pi-ask writes the entry after a recovered ask is dismissed and after it is
// answered, and the entry does not record which (owner, 2026-12-18). No /ask:replay hint: replay
// reopens the newest saved ask on the branch, which need not be this one (owner, after review,
// 2026-12-18).
function closedMarker(theme: Theme) {
	const text = theme.fg("muted", "Closed");

	return {
		// Shown in full: the marker wraps at the transcript width.
		render: (width: number) =>
			hangingRows(text, width, MARKER_INDENT, " ".repeat(MARKER_INDENT)),
		invalidate() {
			// The marker has no cached state to invalidate.
		},
	};
}

export function registerAskEntryRenderers(pi: ExtensionAPI): void {
	// DESIGN.md Transcript rows, `ask saved` marker: no row and no blank row. The entry, its
	// /tree label, /ask:replay and restart recovery do not depend on a visible row.
	pi.registerEntryRenderer(ASK_PAYLOAD_ENTRY_TYPE, () => undefined);
	pi.registerEntryRenderer(
		ASK_PENDING_DISMISSED_ENTRY_TYPE,
		(_entry, _options, theme) => closedMarker(theme)
	);
}
