import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Which `ask_user` calls are live in this pi process: their arguments stream, or their tool
 * runs or their recovered form is open. Only a live call's transcript box gets pi's pending
 * background. pi's render context cannot tell this apart: its HTML exporter and the rows it
 * rebuilds from a session file report partial calls with the same flags as a running one.
 */
const streaming = new Set<string>();
const running = new Set<string>();
const redraws = new Map<string, () => void>();

const ASK_TOOL_NAME = "ask_user";

/** Read when a row renders, so a row drawn before its form opened or closed stays current. */
export function isAskRowLive(toolCallId: string | undefined): boolean {
	return (
		toolCallId !== undefined &&
		(streaming.has(toolCallId) || running.has(toolCallId))
	);
}

/** Keeps the row of `toolCallId` redrawable when its form opens or closes without a result. */
export function noteAskRowRedraw(
	toolCallId: string | undefined,
	redraw: (() => void) | undefined
): void {
	if (toolCallId !== undefined && redraw) {
		redraws.set(toolCallId, redraw);
	}
}

/** The call's tool runs or its form is open; the row stays live until it settles. */
export function holdAskRow(toolCallId: string): void {
	streaming.delete(toolCallId);
	running.add(toolCallId);
	redraws.get(toolCallId)?.();
}

/**
 * The call runs no longer and gets no result now (a closed recovered form): redraw its row once,
 * then forget the redraw, so the registry keeps no closed component.
 */
export function releaseAskRow(toolCallId: string): void {
	streaming.delete(toolCallId);
	running.delete(toolCallId);
	redraws.get(toolCallId)?.();
	redraws.delete(toolCallId);
}

/** The call's final result is in its row: nothing about it is live any more. */
export function settleAskRow(toolCallId: string | undefined): void {
	if (toolCallId === undefined) {
		return;
	}

	streaming.delete(toolCallId);
	running.delete(toolCallId);
	redraws.delete(toolCallId);
}

/**
 * Tracks `ask_user` calls whose arguments stream in this process. Only TUI mode draws rows and
 * settles them through their final result, so other modes track nothing: an id kept there would
 * never settle, and an HTML export would show the finished call as pending. When the session
 * ends, every row it tracked is forgotten.
 */
export function registerAskRowLiveness(pi: Pick<ExtensionAPI, "on">): void {
	pi.on("message_update", (event, ctx) => {
		if (ctx.mode !== "tui") {
			return;
		}

		const update = event.assistantMessageEvent;

		if (update.type !== "toolcall_start" && update.type !== "toolcall_delta") {
			return;
		}

		const block = update.partial.content[update.contentIndex];

		if (block?.type === "toolCall" && block.name === ASK_TOOL_NAME) {
			streaming.add(block.id);
		}
	});
	pi.on("message_end", (event) => {
		const message = event.message;

		// A call that executes moves to `running`; one that never will stops streaming here.
		if (
			message.role !== "assistant" ||
			(message.stopReason !== "aborted" && message.stopReason !== "error")
		) {
			return;
		}

		for (const block of message.content) {
			// A row drawn while its call streamed redraws without the pending tint. The call never
			// runs, so its redraw is not needed again.
			if (block.type === "toolCall" && streaming.delete(block.id)) {
				redraws.get(block.id)?.();
				redraws.delete(block.id);
			}
		}
	});
	// pi drops the session's rows and pi-ask closes its asks: rows rebuilt from the session file
	// or drawn by an export that never got a result would otherwise stay in the registry.
	pi.on("session_shutdown", () => {
		streaming.clear();
		running.clear();
		redraws.clear();
	});
}
