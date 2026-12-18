import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** The part of an OSC 7501 program status report the gate reads. */
interface ProgramStatusLike {
	state: string;
}

/** The part of pi-tui's terminal the gate wraps. pi-tui before 1.5 has no setProgramStatus. */
interface StatusTerminal {
	// Method syntax: pi-tui's own status type has more fields, and the gate passes
	// each status on unchanged.
	setProgramStatus?(status: ProgramStatusLike): void;
}

interface GateState {
	openAsks: number;
	wrapped: WeakSet<object>;
}

// Kept on globalThis, so the module an extension reload loads shares the count with the wrapper already installed.
const STATE_KEY = Symbol.for("pi-ask.blocked-status-gate");
const WIDGET_KEY = "pi-ask-blocked-status-gate";

function gateState(): GateState {
	// SAFETY: globalThis is an ordinary extensible object, and only this module writes the
	// Symbol.for key, always with a GateState.
	const holder = globalThis as { [STATE_KEY]?: GateState };
	holder[STATE_KEY] ??= { openAsks: 0, wrapped: new WeakSet() };

	return holder[STATE_KEY];
}

/** Let blocked reports through while an ask form is open. Call the returned function once when it closes. */
export function openAskGate(): () => void {
	const state = gateState();
	state.openAsks += 1;
	let open = true;

	return () => {
		if (open) {
			open = false;
			state.openAsks -= 1;
		}
	};
}

/**
 * pi reports itself blocked (OSC 7501) for every extension select, confirm, input and editor dialog, also for
 * dialogs the person opened with a command. Terminals such as Herdr show blocked as "needs you", so only an open
 * ask form may report it. A held blocked report keeps the last status that was not blocked.
 * `terminal` is pi-tui's terminal; pi-tui before 1.5 does not declare setProgramStatus. The
 * `object` part lets a terminal type without that member match the all-optional interface.
 */
export function installBlockedStatusGate(
	terminal: StatusTerminal & object
): void {
	const state = gateState();
	const write = terminal.setProgramStatus?.bind(terminal);

	if (!write || state.wrapped.has(terminal)) {
		return;
	}

	state.wrapped.add(terminal);
	let shown: ProgramStatusLike | undefined;
	let lastUnblocked: ProgramStatusLike = { state: "clear" };

	const show = (status: ProgramStatusLike) => {
		shown = status;
		write(status);
	};

	terminal.setProgramStatus = (status) => {
		if (status.state !== "blocked") {
			lastUnblocked = status;
			show(status);
		} else if (state.openAsks > 0) {
			show(status);
		} else if (shown?.state === "blocked") {
			// The ask form closed while another dialog stays open: withdraw the ask's blocked report.
			show(lastUnblocked);
		}
	};
}

/**
 * Install the gate on pi's terminal before any dialog opens. A widget factory is the one extension hook that gets
 * pi's TUI outside a dialog; the widget is removed at once and never draws.
 */
export function installBlockedStatusGateFromContext(
	ctx: Pick<ExtensionContext, "mode" | "ui">
): void {
	if (ctx.mode !== "tui") {
		return;
	}

	ctx.ui.setWidget(WIDGET_KEY, (tui) => {
		installBlockedStatusGate(tui.terminal);

		return {
			render: () => [],
			invalidate() {
				// Nothing is cached.
			},
		};
	});
	ctx.ui.setWidget(WIDGET_KEY, undefined);
}
