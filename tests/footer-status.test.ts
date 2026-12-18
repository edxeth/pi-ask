import assert from "node:assert/strict";
import test from "node:test";
import type {
	ExtensionContext,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { registerAskTool } from "../src/ask-tool.ts";
import { installBlockedStatusGate } from "../src/blocked-status-gate.ts";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import type { AskParams, AskResult } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import { execResult } from "./pi-host-fakes.ts";

// The built-in defaults, never the user's config file in the agent directory.
getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

const HAS_UI = "hasUI";
const RECOVERY_FAILED_RE = /recovery screen failed/;

const params: AskParams = {
	context: "Both answers change the plan.",
	questions: [
		{ id: "a", prompt: "First?", options: [{ value: "yes", label: "Yes" }] },
		{ id: "b", prompt: "Second?", options: [{ value: "no", label: "No" }] },
	],
};

/** The registered ask tool: every response carries AskResult details. */
type AskTool = ToolDefinition<TSchema, AskResult>;

type CustomOptions = Parameters<ExtensionContext["ui"]["custom"]>[1];

interface FlowComponent {
	handleInput(data: string): void;
}

type IndicatorEvent =
	| { kind: "status"; key: string; text: string | undefined }
	| { kind: "title"; text: string };

function setup(mode: "tui" | "rpc") {
	const events: IndicatorEvent[] = [];
	const dialogs: Array<(answer: string | undefined) => void> = [];
	const customOptions: CustomOptions[] = [];

	let input: (key: string) => void = () => {
		throw new Error("Ask did not open");
	};

	const ui = {
		setStatus(key: string, text: string | undefined) {
			events.push({ kind: "status", key, text });
		},
		setTitle(text: string) {
			events.push({ kind: "title", text });
		},
		setWorkingVisible() {
			// Working visibility does not affect the footer status.
		},
		custom(
			factory: (...args: unknown[]) => FlowComponent,
			options?: CustomOptions
		) {
			customOptions.push(options);

			return new Promise((resolve) => {
				const component = factory(
					{
						requestRender() {
							// Rendering does not affect the footer status.
						},
					},
					{
						fg: (_color: string, text: string) => text,
						bg: (_color: string, text: string) => text,
					},
					{},
					resolve
				);

				input = (key) => component.handleInput(key);
			});
		},
		select(_title: string, _options: string[]) {
			return new Promise<string | undefined>((resolve) =>
				dialogs.push(resolve)
			);
		},
		input() {
			throw new Error("Unexpected input dialog");
		},
	};

	let tool: AskTool | undefined;
	registerAskTool(
		// SAFETY: registerAskTool reads only registerTool. Without a sessionManager the tool
		// calls only appendEntry and getCommands; exec and events stay optional.
		{
			registerTool(value: AskTool) {
				tool = value;
			},
			appendEntry() {
				// Stored payloads do not affect the footer status.
			},
			getCommands() {
				return [];
			},
		} as never
	);
	// SAFETY: on the tui and rpc paths the ask tool reads only mode, hasUI, cwd and the
	// ui members this fake defines; sessionManager is read optionally.
	const ctx = { mode, [HAS_UI]: true, cwd: process.cwd(), ui } as never;
	const abort = new AbortController();

	return {
		events,
		dialogs,
		customOptions,
		abort,
		ctx,
		ui,
		get input() {
			return input;
		},
		start() {
			assert.ok(tool, "registerAskTool registers the ask tool");

			return tool.execute(
				"waiting",
				params,
				abort.signal,
				() => {
					// Tool updates do not affect the footer status.
				},
				ctx
			);
		},
	};
}

async function waitForOpen(flow: ReturnType<typeof setup>) {
	const deadline = Date.now() + 1500;
	const opened = () => flow.customOptions.length + flow.dialogs.length > 0;

	while (!opened() && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	assert(opened(), "expected ask to open");
}

// The footer status and the terminal title stay pi's: the tab row and the minimized bar show the position.
function expectNoIndicator(events: IndicatorEvent[]) {
	assert.deepEqual(events, []);
}

for (const mode of ["tui", "rpc"] as const) {
	// Requirement (preview scroll round 2): no `pi-ask` footer status while an ask is open, through tab changes and submit.
	test(`${mode} sets no footer status from open through tab changes to submit`, async () => {
		const flow = setup(mode);
		const pending = flow.start();
		await waitForOpen(flow);
		expectNoIndicator(flow.events);

		if (mode === "tui") {
			flow.input("\t");
			flow.input("\t");
			flow.input("\r");
		} else {
			flow.dialogs.shift()?.("1. Yes");
			await new Promise((resolve) => setImmediate(resolve));
			flow.dialogs.shift()?.("1. No");
			await new Promise((resolve) => setImmediate(resolve));
			flow.dialogs.shift()?.("Submit");
		}

		await pending;
		expectNoIndicator(flow.events);
	});
}

// Pi reports a blocked custom component to the terminal (OSC 7501) only when asked, so Herdr can show it waiting.
test("tui asks pi to report blocked on a question while the form waits", async () => {
	const flow = setup("tui");
	const pending = flow.start();
	await waitForOpen(flow);
	assert.deepEqual(flow.customOptions, [
		{ blocked: { kind: "question", message: "2 questions" } },
	]);
	flow.input("\u001b");
	await pending;
});

// pi reports every extension dialog blocked; the gate lets only the open ask form through, so Herdr's "needs you" means ask_user.
test("tui lets blocked reports reach the terminal only while the form waits", async () => {
	const written: string[] = [];

	const terminal = {
		setProgramStatus(status: { state: string }) {
			written.push(status.state);
		},
	};

	installBlockedStatusGate(terminal);
	const flow = setup("tui");
	const pending = flow.start();
	await waitForOpen(flow);
	terminal.setProgramStatus({ state: "blocked" });
	flow.input("\u001b");
	await pending;
	terminal.setProgramStatus({ state: "idle" });
	terminal.setProgramStatus({ state: "blocked" });
	assert.deepEqual(written, ["blocked", "idle"]);
});

test("recovered TUI flow sets no footer status and rethrows when opening its screen throws", async () => {
	const flow = setup("tui");
	flow.ui.custom = () => {
		throw new Error("recovery screen failed");
	};

	await assert.rejects(
		runAskFlow(flow.ctx, params, {
			exec: async () => execResult({ code: 0, killed: false }),
		}),
		RECOVERY_FAILED_RE
	);
	expectNoIndicator(flow.events);
});
