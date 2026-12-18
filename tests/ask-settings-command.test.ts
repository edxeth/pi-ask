import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionUIContext,
	Theme,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { registerAskSettingsCommand } from "../src/ask-settings-command.ts";

type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];

type CustomFactory = Parameters<ExtensionUIContext["custom"]>[0];

type CustomOptions = Parameters<ExtensionUIContext["custom"]>[1];

/** Registers the command against a pi stub and returns the registered commands. */
function registeredCommands() {
	const commands = new Map<string, CommandOptions>();

	const pi = {
		registerCommand(name: string, command: CommandOptions) {
			commands.set(name, command);
		},
	};

	// SAFETY: registerAskSettingsCommand calls only registerCommand on pi.
	registerAskSettingsCommand(pi as ExtensionAPI);

	return commands;
}

function plainTheme(): Theme {
	// SAFETY: the settings overlay renders through fg() and bg() only.
	return {
		fg(_color: string, text: string) {
			return text;
		},
		bg(_color: string, text: string) {
			return text;
		},
	} as Theme;
}

test("registers /ask-settings and opens the shared settings overlay", async () => {
	const agentDir = await mkdtemp(join(tmpdir(), "pi-ask-command-"));
	process.env.PI_CODING_AGENT_DIR = agentDir;

	const commands = registeredCommands();

	assert(commands.has("ask-settings"));

	const customCalls: Array<{
		options: CustomOptions;
		lines: readonly string[];
	}> = [];

	const ctx = {
		mode: "tui" as const,
		ui: {
			async custom(callback: CustomFactory, options: CustomOptions) {
				const done = () => {
					// test callback intentionally unused
				};

				const tui = {
					terminal: { rows: 80 },
					requestRender() {
						// test render hook intentionally unused
					},
				};

				// SAFETY: the settings overlay reads only terminal.rows and requestRender() from
				// the TUI, and never uses the keybindings argument.
				const component = await callback(
					tui as TUI,
					plainTheme(),
					undefined as never,
					done
				);

				customCalls.push({ options, lines: component.render(72) });
			},
		},
	};

	// SAFETY: showAskSettings reads only mode, ui.custom and ui.notify from the context.
	await commands
		.get("ask-settings")
		?.handler("", ctx as ExtensionCommandContext);

	assert.equal(customCalls.length, 1);
	assert.deepEqual(customCalls[0]?.options, {
		overlay: true,
		overlayOptions: {
			anchor: "center",
			margin: 1,
			maxHeight: "90%",
			minWidth: 26,
			width: "80%",
		},
	});
	const lines = customCalls[0]?.lines ?? [];
	const text = lines.join("\n");
	// The overlay's title row names the extension.
	assert(lines.some((line) => line.replace(/[\s│┃┌┐└┘─]/g, "") === "pi-ask"));
	assert(text.includes("Edit this config file to customize"));
	assert(text.includes("keymaps"));
	assert(text.includes("notifications"));
	assert(text.includes("extraction settings"));

	delete process.env.PI_CODING_AGENT_DIR;
	await rm(agentDir, { force: true, recursive: true });
});

test("/ask-settings notifies outside TUI instead of opening custom UI", async () => {
	const commands = registeredCommands();

	const notifications: Array<{ message: string; type: string }> = [];
	let customOpened = false;

	const ctx = {
		mode: "rpc" as const,
		ui: {
			async custom(_factory: CustomFactory) {
				customOpened = true;
			},
			notify(message: string, type: string) {
				notifications.push({ message, type });
			},
		},
	};

	// SAFETY: showAskSettings reads only mode, ui.custom and ui.notify from the context.
	await commands
		.get("ask-settings")
		?.handler("", ctx as ExtensionCommandContext);

	assert.equal(customOpened, false);
	assert.deepEqual(notifications, [
		{
			message: "/ask-settings requires interactive TUI mode.",
			type: "error",
		},
	]);
});
