/** Adapt upstream's TUI-only tool to RPC for the in-process behavior bridge. */
import { pathToFileURL } from "node:url";
import type {
	ExtensionAPI,
	ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";

type CustomFactoryArgs = Parameters<
	Parameters<ExtensionUIContext["custom"]>[0]
>;

// SAFETY: nothing renders upstream's form in RPC mode; the bridge answers its started event.
// Upstream 1.2.0's flow (src/ui/controller.ts) calls only tui.requestRender before that answer.
const HEADLESS_TUI = {
	requestRender() {
		return;
	},
} as CustomFactoryArgs[0];

// SAFETY: as above; upstream reads the theme and keybindings only while drawing its form.
const HEADLESS_THEME = {} as CustomFactoryArgs[1];

// SAFETY: as above; upstream reads the theme and keybindings only while drawing its form.
const HEADLESS_KEYBINDINGS = {} as CustomFactoryArgs[2];

/** ctx.ui.custom without a terminal: the factory builds its form, and nothing draws it. */
const headlessCustom: ExtensionUIContext["custom"] = (factory) =>
	new Promise((resolve) => {
		// No terminal rendering occurs. The bridge answers the started event.
		factory(HEADLESS_TUI, HEADLESS_THEME, HEADLESS_KEYBINDINGS, resolve);
	});

// Pi extension entry points require a default export.
// oxlint-disable-next-line import/no-default-export -- Pi loads the default export from -e.
export default async function upstreamRpc(pi: ExtensionAPI): Promise<void> {
	const entry = process.env.PI_ASK_BEHAVIOR_UPSTREAM_ENTRY;

	if (!entry) {
		throw new Error("PI_ASK_BEHAVIOR_UPSTREAM_ENTRY is required");
	}

	const { default: upstream } = await import(pathToFileURL(entry).href);

	// pi's extension API is a plain object of closures, so a copy keeps every other member.
	const wrapped: ExtensionAPI = {
		...pi,
		registerTool: (tool) => {
			pi.registerTool({
				...tool,
				execute: (id, params, signal, onUpdate, ctx) => {
					if (ctx.mode !== "rpc") {
						return tool.execute(id, params, signal, onUpdate, ctx);
					}

					return tool.execute(id, params, signal, onUpdate, {
						...ctx,
						mode: "tui",
						ui: { ...ctx.ui, custom: headlessCustom },
					});
				},
			});
		},
	};

	await upstream(wrapped);
}
