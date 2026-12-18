import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AskParams, AskResult } from "../src/types.ts";
import { execResult } from "./pi-host-fakes.ts";

// docs/contract.md "Dirty dismiss": with answers or a draft, the first cancel
// or dismiss shows the unsaved-answers warning and only a second one
// discards. The notice after a question-type change is not that warning.

const ESC = "\u001b";
const CTRL_C = "\u0003";
const WARNING = "Unsaved ask answers or drafts.";
const TYPE_CHANGED = "Question type changed from single to multi.";

// Default config: confirmDismissWhenDirty is on, whatever the user's settings.
const agentDir = mkdtempSync(join(tmpdir(), "pi-ask-dirty-dismiss-"));

process.env.PI_CODING_AGENT_DIR = agentDir;

test.after(() => rmSync(agentDir, { force: true, recursive: true }));

const theme = {
	fg: (_: string, text: string) => text,
	bg: (_: string, text: string) => text,
	bold: (text: string) => text,
};

interface FlowComponent {
	handleInput(data: string): void;
	render(width: number): string[];
}

interface FakeTui {
	terminal: { columns: number; rows: number };
	requestRender(): void;
}

type FlowFactory = (
	tui: FakeTui,
	fakeTheme: typeof theme,
	keybindings: Record<string, never>,
	done: (result: AskResult) => void
) => FlowComponent;

const twoQuestions: AskParams = {
	questions: [
		{
			id: "first",
			prompt: "First?",
			options: [
				{ value: "alpha", label: "Alpha" },
				{ value: "beta", label: "Beta" },
			],
		},
		{
			id: "second",
			prompt: "Second?",
			options: [
				{ value: "gamma", label: "Gamma" },
				{ value: "delta", label: "Delta" },
			],
		},
	],
};

async function openFlow(params: AskParams) {
	const { runAskFlow } = await import("../src/ui/controller.ts");
	let component: FlowComponent | undefined;
	let settled: AskResult | undefined;

	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			notify() {
				// Not used by this flow.
			},
			custom(factory: FlowFactory) {
				return new Promise<AskResult>((resolve) => {
					const tui: FakeTui = {
						terminal: { rows: 30, columns: 80 },
						requestRender() {
							// The test renders on demand.
						},
					};

					component ??= factory(tui, theme, {}, resolve);
				});
			},
		},
	};

	const flow = runAskFlow(
		// SAFETY: runAskFlow reads only cwd, mode and ui.custom; the form reads
		// only terminal and requestRender of the TUI and fg, bg and bold of the
		// theme; its factory returns the ask component.
		ctx as never,
		params,
		{ exec: async () => execResult({ code: 0, killed: false }) }
	).then((result) => {
		settled = result;

		return result;
	});

	for (let tick = 0; tick < 200 && !component; tick++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	assert.ok(component);

	return {
		component,
		flow,
		get settled() {
			return settled;
		},
	};
}

const shows = (component: FlowComponent, text: string) =>
	component.render(80).some((line) => line.includes(text));

for (const [name, key] of [
	["Esc", ESC],
	["Ctrl+C", CTRL_C],
] as const) {
	test(
		`after a question-type change, ${name} on a form with answers warns before it discards`,
		{
			timeout: 10_000,
		},
		async () => {
			const opened = await openFlow(twoQuestions);
			const { component } = opened;

			component.handleInput("1");
			component.handleInput("t");
			assert.ok(shows(component, TYPE_CHANGED), "the type-change notice shows");

			component.handleInput(key);
			await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(
				opened.settled,
				undefined,
				"the first press keeps the ask open"
			);
			assert.ok(shows(component, WARNING), "the unsaved-answers warning shows");

			component.handleInput(key);
			const result = await opened.flow;

			assert.equal(result.cancelled, true);
			assert.equal(result.cancelReason, "user");
		}
	);
}
