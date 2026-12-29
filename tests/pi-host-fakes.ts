// Fakes of pi's host objects shared by the tests.
import assert from "node:assert/strict";
import type {
	EventBus,
	ExecResult,
	ExtensionUIContext,
	KeybindingsManager,
	Theme,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type {
	PI_ASK_COMPLETED_EVENT,
	PI_ASK_STARTED_EVENT,
	PI_ASK_SUBMIT_RESULT_EVENT,
} from "../src/remote-ask.ts";
import {
	type RemoteAskCompletedEvent,
	type RemoteAskStartedEvent,
	type RemoteAskSubmitResultEvent,
} from "../src/remote-ask.ts";

/** Use a half-height viewport for checks that need a short scroll region. */
export function useHalfHeight(
	component: {
		render(width: number): readonly string[];
		handleInput(data: string): void;
	},
	width: number
) {
	if (component.render(width).some((line) => line.endsWith("[v]"))) {
		component.handleInput("\x1bm");
		component.render(width);
	}
}

/** The component factory that pi's ui.custom receives. */
export type CustomFactory = Parameters<ExtensionUIContext["custom"]>[0];

type BusHandler = Parameters<EventBus["on"]>[1];

interface RecordedEvent {
	channel: string;
	data: Parameters<BusHandler>[0];
}

/** An event bus that delivers synchronously and records every emitted event. */
export class RecordingEventBus implements EventBus {
	readonly events: RecordedEvent[] = [];
	private readonly handlers = new Map<string, BusHandler[]>();

	emit(channel: string, data: RecordedEvent["data"]): void {
		this.events.push({ channel, data });

		for (const handler of this.handlers.get(channel) ?? []) {
			handler(data);
		}
	}

	on(channel: string, handler: BusHandler): () => void {
		const handlers = this.handlers.get(channel) ?? [];
		handlers.push(handler);
		this.handlers.set(channel, handlers);

		return () => {
			this.handlers.set(
				channel,
				(this.handlers.get(channel) ?? []).filter(
					(candidate) => candidate !== handler
				)
			);
		};
	}
}

interface RemoteAskEventPayloads {
	[PI_ASK_COMPLETED_EVENT]: RemoteAskCompletedEvent;
	[PI_ASK_STARTED_EVENT]: RemoteAskStartedEvent;
	[PI_ASK_SUBMIT_RESULT_EVENT]: RemoteAskSubmitResultEvent;
}

/** The first recorded payload on a channel that the remote ask runtime emits on. */
export function firstRemoteAskEvent<
	Channel extends keyof RemoteAskEventPayloads,
>(
	bus: RecordingEventBus,
	channel: Channel
): RemoteAskEventPayloads[Channel] | undefined {
	const event = bus.events.find((candidate) => candidate.channel === channel);

	// SAFETY: in these tests only createRemoteAskRuntime emits on these channels, and
	// src/remote-ask.ts emits exactly the payload type mapped to each of them.
	return event?.data as RemoteAskEventPayloads[Channel] | undefined;
}

/** The part of a started event that a remote client needs to answer the flow. */
export const StartedFlowSchema = Type.Object({ flowId: Type.String() });

/** A request that pi-ask sends to a skill provider on `pi-better-skills:request`. */
export const SkillRequestSchema = Type.Object({
	operation: Type.String(),
	names: Type.Optional(Type.Array(Type.String())),
	reply: Type.Function([Type.Unknown()], Type.Void()),
});

/** A TUI for an ask form that takes key input and is never drawn. */
export function inputOnlyTui(): TUI {
	const tui = {
		requestRender() {
			// Nothing is drawn.
		},
	};

	// SAFETY: these tests never render the form, so it reaches the TUI only through
	// requestRender(); it reads the terminal size through optional chaining with defaults.
	return tui as TUI;
}

/** A theme that leaves text uncolored. */
export function plainTheme(): Theme {
	const theme = {
		bg: (_color: string, text: string) => text,
		bold: (text: string) => text,
		fg: (_color: string, text: string) => text,
	};

	// SAFETY: every theme use in src/ is fg(), bg() or bold().
	return theme as Theme;
}

/** Keybindings that match no key; the ask form then uses its own key map. */
export function noKeybindings(): KeybindingsManager {
	// SAFETY: the ask form checks its keybindings for matches() at runtime and works without
	// them (KeybindingMatcherSchema in src/ui/controller.ts).
	return {} as KeybindingsManager;
}

/** The input side of the component that an ask form factory returns. */
export interface FormInput {
	handleInput(data: string): void;
}

/** The opened form as a component that takes key input. */
export function formInput(component: ReturnType<CustomFactory>): FormInput {
	assert(!(component instanceof Promise), "the ask form opens synchronously");
	const { handleInput } = component;
	assert(handleInput, "the ask form takes key input");

	return { handleInput: (data) => handleInput.call(component, data) };
}

/**
 * A finished command for `pi.exec` fakes. pi 1.10 adds `truncated` to
 * ExecResult and pi 0.99 lacks it, so the result is built from a variable,
 * which TypeScript does not check for extra keys.
 */
export function execResult(fields: {
	code: number;
	killed: boolean;
	stdout?: string;
	stderr?: string;
}): ExecResult {
	const result = {
		stdout: fields.stdout ?? "",
		stderr: fields.stderr ?? "",
		code: fields.code,
		killed: fields.killed,
		truncated: false,
	};

	return result;
}
