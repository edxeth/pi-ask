import { matchesKey } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type { AskConfig, AskConfigKeymaps } from "../config/schema.ts";

const DIGIT_SHORTCUT_PATTERN = /^[1-9]$/;
const LETTER_PATTERN = /^[a-z]$/;
const DIGIT_PATTERN = /^[0-9]$/;
const SYMBOL_PATTERN = /^[`\-=[\]\\;'.,/!@#$%^&*()_+|~{}:<>?]$/;
const FUNCTION_KEY_PATTERN = /^f([1-9]|1[0-2])$/;
const MODIFIER_ORDER = ["ctrl", "shift", "alt", "super"] as const;

const KNOWN_SPECIAL_KEYS = new Set<string>([
	"esc",
	"enter",
	"tab",
	"space",
	"backspace",
	"delete",
	"insert",
	"clear",
	"home",
	"end",
	"pageUp",
	"pageDown",
	"up",
	"down",
	"left",
	"right",
	"f1",
	"f2",
	"f3",
	"f4",
	"f5",
	"f6",
	"f7",
	"f8",
	"f9",
	"f10",
	"f11",
	"f12",
]);

const RESERVED_BINDINGS = new Set([
	"1",
	"2",
	"3",
	"4",
	"5",
	"6",
	"7",
	"8",
	"9",
]);

const CONTEXT_LABELS: Record<AskKeymapContext, string> = {
	global: "Global",
	main: "Main flow",
	editor: "Answer editor",
	noteEditor: "Note editor",
	settingsModal: "Settings modal",
};

type KeyId = Parameters<typeof matchesKey>[1];

type InputKey = KeyId | (string & {});

type ModifierName = (typeof MODIFIER_ORDER)[number];

type AskKeymapContext = keyof AskConfigKeymaps;

type AskKeymapAction<C extends AskKeymapContext = AskKeymapContext> =
	keyof AskConfigKeymaps[C] & string;

type AskKeyBindingKind = "command" | "affordance";

type AskKeyBindingId =
	| `${AskKeymapContext}.${string}`
	| "numberShortcut"
	| "fileReference";

export interface AskKeyBinding {
	contexts: readonly string[];
	description: string;
	id: AskKeyBindingId;
	keys: readonly InputKey[];
	kind: AskKeyBindingKind;
	label: string;
}

export type FooterKeymapContext =
	| "default"
	| "multi"
	| "submit"
	| "input"
	| "note";

export const DEFAULT_ASK_KEYMAPS: AskConfigKeymaps = {
	global: {
		dismiss: ["ctrl+c"],
		settings: ["?"],
		// Terminals that drop Shift report Alt+? as Alt+/ (\x1b[47;3u), so both are defaults;
		// Shift+Alt+? (kitty CSI 47:63;4u) matches alt+? too. The herdr phone app's
		// key-bar Alt is lost on symbol keys, so there a tap on [-] minimizes.
		minimize: ["alt+?", "alt+/"],
		maximize: ["alt+m"],
	},
	main: {
		confirm: ["enter"],
		cancel: ["esc"],
		changeQuestionType: ["t"],
		pageUp: ["shift+up", "pageUp"],
		pageDown: ["shift+down", "pageDown"],
		previewUp: ["["],
		previewDown: ["]"],
		previewLeft: ["<"],
		previewRight: [">"],
		toggle: ["space"],
		nextTab: ["tab", "right"],
		previousTab: ["shift+tab", "left"],
		nextOption: ["down"],
		previousOption: ["up"],
		optionNote: ["n"],
		questionNote: ["shift+n"],
	},
	editor: {
		submit: ["enter"],
		close: ["esc"],
		nextTabWhenEmpty: ["tab", "right"],
		previousTabWhenEmpty: ["shift+tab", "left"],
		nextOptionWhenEmpty: ["down"],
		previousOptionWhenEmpty: ["up"],
	},
	noteEditor: {
		save: ["enter"],
		close: ["esc"],
		nextTabWhenEmpty: ["tab", "right"],
		previousTabWhenEmpty: ["shift+tab", "left"],
		nextOptionWhenEmpty: ["down"],
		previousOptionWhenEmpty: ["up"],
	},
	settingsModal: {
		close: ["esc", "ctrl+c", "?"],
		nextOption: ["down"],
		previousOption: ["up"],
		toggle: ["enter", "space"],
	},
};

// SAFETY: DEFAULT_ASK_KEYMAPS is an AskConfigKeymaps literal, so its own keys are exactly the
// keymap contexts, in the order the config file lists them.
const ASK_KEYMAP_CONTEXTS = Object.keys(
	DEFAULT_ASK_KEYMAPS
) as AskKeymapContext[];

/** Configured keymaps before validation: a context or action may be missing. */
export type ConfiguredKeymaps = {
	readonly [C in AskKeymapContext]?: ConfiguredContextKeymaps;
};

type ConfiguredContextKeymaps = {
	readonly [action: string]: ConfiguredKeyBinding | undefined;
};

type ConfiguredKeyBinding = string | readonly string[];

// `!!value && typeof value === "object"`: an array passes too.
const ObjectValueSchema = Type.Union([
	Type.Object({}),
	Type.Array(Type.Unknown()),
]);

const StringSchema = Type.String();

const BindingListSchema = Type.Array(Type.Unknown());

const LegacyFlatKeymapsSchema = Type.Object({
	cancel: Type.Optional(Type.Unknown()),
	confirm: Type.Optional(Type.Unknown()),
	dismiss: Type.Optional(Type.Unknown()),
	optionNote: Type.Optional(Type.Unknown()),
	questionNote: Type.Optional(Type.Unknown()),
	toggle: Type.Optional(Type.Unknown()),
});

/** The flat keymaps of config versions 1 to 3; each action is checked when it is mapped. */
type LegacyFlatKeymaps = Static<typeof LegacyFlatKeymapsSchema>;

const LEGACY_FLAT_ACTIONS = [
	"cancel",
	"confirm",
	"dismiss",
	"optionNote",
	"questionNote",
	"toggle",
] as const satisfies readonly (keyof LegacyFlatKeymaps)[];

const DESCRIPTIONS: Record<AskKeymapContext, Record<string, string>> = {
	global: {
		dismiss: "Dismiss the active ask surface",
		settings: "Open ask settings",
		minimize: "Minimize or restore the ask form",
		maximize: "Toggle the ask form between half and full height",
	},
	main: {
		confirm: "Confirm selection, continue, or submit",
		cancel: "Cancel flow",
		changeQuestionType: "Change current question type",
		pageUp: "Move one page up",
		pageDown: "Move one page down",
		previewUp: "Scroll preview up",
		previewDown: "Scroll preview down",
		previewLeft: "Pan preview drawings left",
		previewRight: "Pan preview drawings right",
		toggle: "Toggle selected option",
		nextTab: "Switch to next tab",
		previousTab: "Switch to previous tab",
		nextOption: "Move to next option/action",
		previousOption: "Move to previous option/action",
		optionNote: "Edit selected option note",
		questionNote: "Edit question note",
	},
	editor: {
		submit: "Submit custom answer",
		close: "Close editor and preserve draft",
		nextTabWhenEmpty: "Switch to next tab when editor is empty",
		previousTabWhenEmpty: "Switch to previous tab when editor is empty",
		nextOptionWhenEmpty: "Move to next option when editor is empty",
		previousOptionWhenEmpty: "Move to previous option when editor is empty",
	},
	noteEditor: {
		save: "Save note",
		close: "Close note editor",
		nextTabWhenEmpty: "Switch to next tab when editor is empty",
		previousTabWhenEmpty: "Switch to previous tab when editor is empty",
		nextOptionWhenEmpty: "Move to next option when editor is empty",
		previousOptionWhenEmpty: "Move to previous option when editor is empty",
	},
	settingsModal: {
		close: "Close settings",
		nextOption: "Move to next setting",
		previousOption: "Move to previous setting",
		toggle: "Toggle selected setting",
	},
};

const footerHint = (
	binding: AskKeyBinding,
	action: string,
	label = binding.label
) => `${label} ${action}`;

export function formatKeybindingLabel(key: string): string {
	if (key === "up") {
		return "↑";
	}

	if (key === "down") {
		return "↓";
	}

	if (key === "left") {
		return "←";
	}

	if (key === "right") {
		return "→";
	}

	return key
		.split("+")
		.map((part) => {
			if (part.length <= 1) {
				return part.toUpperCase();
			}

			if (part === "pageUp" || part === "pageDown") {
				return part;
			}

			return part.charAt(0).toUpperCase() + part.slice(1);
		})
		.join("+");
}

function formatBindingLabel(keys: readonly string[]): string {
	return keys.map(formatKeybindingLabel).join(" / ");
}

export function matchesBinding(data: string, binding: AskKeyBinding): boolean {
	return binding.keys.some((key) => {
		if (key.length === 1) {
			return data === key;
		}

		return getKeyVariants(key).some((variant) =>
			// SAFETY: matchesKey parses any string id at runtime and matches no key for an id
			// it does not know; KeyId only narrows the argument for autocomplete.
			matchesKey(data, variant as KeyId)
		);
	});
}

// US-layout base keys of shifted symbols. Terminals report Alt+? as Alt+?
// (legacy) or as Alt+Shift+/ (kitty), so a binding matches both forms.
const SHIFTED_SYMBOL_BASE = new Map<string, string>([
	["?", "/"],
	["!", "1"],
	["@", "2"],
	["#", "3"],
	["$", "4"],
	["%", "5"],
	["^", "6"],
	["&", "7"],
	["*", "8"],
	["(", "9"],
	[")", "0"],
	["_", "-"],
	["{", "["],
	["}", "]"],
	["|", "\\"],
	[":", ";"],
	['"', "'"],
	["<", ","],
	[">", "."],
	["~", "`"],
]);

/** A modified shifted symbol also matches its Shift+base and Shift+symbol forms. */
export function getKeyVariants(key: string): string[] {
	const parts = key.split("+");
	const base = parts.at(-1) ?? "";
	const modifiers = parts.slice(0, -1);
	const unshifted = SHIFTED_SYMBOL_BASE.get(base);

	if (!unshifted || modifiers.length === 0 || modifiers.includes("shift")) {
		return [key];
	}

	const shifted = MODIFIER_ORDER.filter(
		(modifier) => modifier === "shift" || modifiers.includes(modifier)
	);

	return [key, [...shifted, unshifted].join("+"), [...shifted, base].join("+")];
}

export function matchesDigitShortcut(data: string): number | null {
	return DIGIT_SHORTCUT_PATTERN.test(data) ? Number(data) : null;
}

function getAskKeyBindings(config: AskConfig): Record<string, AskKeyBinding> {
	const entries: [string, AskKeyBinding][] = [];

	for (const context of ASK_KEYMAP_CONTEXTS) {
		const actions: Readonly<Record<string, readonly string[]>> =
			config.keymaps[context];

		for (const [action, keys] of Object.entries(actions)) {
			const id: AskKeyBindingId = `${context}.${action}`;
			entries.push([
				id,
				{
					contexts: [CONTEXT_LABELS[context]],
					description: DESCRIPTIONS[context][action] ?? action,
					id,
					keys,
					kind: "command",
					label: formatBindingLabel(keys),
				},
			]);
		}
	}

	entries.push([
		"numberShortcut",
		{
			contexts: ["Main flow", "Submit tab"],
			description: "Quick-select option or submit action",
			id: "numberShortcut",
			keys: ["1..9"],
			kind: "command",
			label: "1..9",
		},
	]);
	entries.push([
		"fileReference",
		{
			contexts: ["Editors"],
			description: "Reference files while typing answers or notes",
			id: "fileReference",
			keys: ["@"],
			kind: "affordance",
			label: "@",
		},
	]);

	return Object.fromEntries(entries);
}

export function getAskContextBindings<C extends AskKeymapContext>(
	config: AskConfig,
	context: C
): Record<AskKeymapAction<C>, AskKeyBinding> {
	const bindings = getAskKeyBindings(config);

	const actions: Readonly<Record<string, readonly string[]>> =
		config.keymaps[context];

	// SAFETY: the keys are the actions of config.keymaps[context], and getAskKeyBindings has
	// a binding under `${context}.${action}` for each of them.
	return Object.fromEntries(
		Object.keys(actions).map((action) => [
			action,
			bindings[`${context}.${action}`],
		])
	) as Record<AskKeymapAction<C>, AskKeyBinding>;
}

export function getGlobalBindings(
	config: AskConfig
): Record<AskKeymapAction<"global">, AskKeyBinding> {
	return getAskContextBindings(config, "global");
}

/** A footer hint; every hint is shown, wrapped over as many rows as it needs. */
interface FooterHint {
	text: string;
}

/** Preview hints that show only while they act: scroll while the form overflows, pan while a preview pans. */
export interface PreviewHintFlags {
	pan: boolean;
	scroll: boolean;
}

export function getFooterHints(
	config: AskConfig,
	context: FooterKeymapContext,
	preview: PreviewHintFlags = { pan: false, scroll: false }
): readonly FooterHint[] {
	const global = getGlobalBindings(config);
	const main = getAskContextBindings(config, "main");
	const editor = getAskContextBindings(config, "editor");
	const noteEditor = getAskContextBindings(config, "noteEditor");
	const noteNavigationLabel = `${main.optionNote.label}/${main.questionNote.label}`;
	const moveLabel = `${main.previousOption.label}${main.nextOption.label}`;

	const questionHint = footerHint(
		main.nextTab,
		"question",
		formatKeybindingLabel(config.keymaps.main.nextTab[0] ?? "tab")
	);

	const previewHints: FooterHint[] = [];

	if (preview.scroll) {
		previewHints.push(...pairHint(main.previewUp, main.previewDown, "scroll"));
	}

	if (preview.pan) {
		previewHints.push(...pairHint(main.previewLeft, main.previewRight, "pan"));
	}

	const move = { text: `${moveLabel} move` };
	const tab = { text: questionHint };
	const type = { text: footerHint(main.changeQuestionType, "type") };
	const settings = { text: footerHint(global.settings, "settings") };

	const hintsByContext: Record<FooterKeymapContext, readonly FooterHint[]> = {
		input: [
			{ text: footerHint(editor.submit, "submit") },
			{ text: footerHint(editor.close, "close") },
			settings,
		],
		note: [
			{ text: footerHint(noteEditor.save, "save") },
			{ text: footerHint(noteEditor.close, "close") },
			settings,
		],
		submit: [
			{ text: `${moveLabel} action` },
			{ text: footerHint(main.confirm, "confirm") },
			{ text: "1-3 pick" },
			{
				text: footerHint(
					main.previousTab,
					"back",
					formatKeybindingLabel(
						config.keymaps.main.previousTab[0] ?? "shift+tab"
					)
				),
			},
			{ text: footerHint(main.cancel, "cancel") },
			settings,
		],
		multi: [
			move,
			...previewHints,
			{
				text: `${main.toggle.label}/1-9 toggle`,
			},
			tab,
			{ text: footerHint(main.confirm, "continue") },
			{ text: footerHint(main.optionNote, "note", noteNavigationLabel) },
			type,
			{ text: footerHint(main.cancel, "dismiss") },
			settings,
		],
		default: [
			move,
			...previewHints,
			{ text: "1-9 pick" },
			tab,
			{ text: footerHint(main.confirm, "confirm") },
			{ text: footerHint(main.optionNote, "note", noteNavigationLabel) },
			type,
			{ text: footerHint(main.cancel, "dismiss") },
			settings,
		],
	};

	return hintsByContext[context];
}

/** A hint for a key pair; an unbound action (an upgrade can leave one) adds no label. */
function pairHint(
	first: AskKeyBinding,
	second: AskKeyBinding,
	action: string
): FooterHint[] {
	const labels = [first.label, second.label].filter(Boolean);

	return labels.length > 0 ? [{ text: `${labels.join(" ")} ${action}` }] : [];
}

export function renderFooterKeymaps(
	config: AskConfig,
	context: FooterKeymapContext
): string {
	return ` ${getFooterHints(config, context)
		.map((hint) => hint.text)
		.join(" · ")}`;
}

export function renderSettingsFooterKeymaps(config: AskConfig): string {
	const bindings = getAskContextBindings(config, "settingsModal");

	return `${bindings.toggle.label} to change · ${bindings.close.label} to close`;
}

type NormalizedKeymapsResult =
	| { ok: true; keymaps: AskConfigKeymaps; notices: string[] }
	| { ok: false; error: string };

interface NormalizeKeymapsOptions {
	/** Every action the keymaps leave out is a default, as in a legacy flat file. */
	fillUnsetActions?: boolean;
}

/**
 * Validates configured keymaps. An action the user's config did not set (one
 * added after the file's version, or any action of a legacy flat file) gets
 * each default key that no binding active at the same time uses; a default
 * key left out is named in `notices` and the action may stay unbound.
 */
export function normalizeConfiguredKeymaps(
	keymaps: ConfiguredKeymaps | undefined,
	options: NormalizeKeymapsOptions = {}
): NormalizedKeymapsResult {
	const flat = isLegacyFlatKeymaps(keymaps)
		? normalizeLegacyFlatKeymaps(keymaps)
		: undefined;

	const fillUnset = options.fillUnsetActions === true || flat !== undefined;
	const candidate = flat ?? keymaps;

	if (!candidate) {
		return {
			ok: true,
			keymaps: cloneKeymaps(DEFAULT_ASK_KEYMAPS),
			notices: [],
		};
	}

	if (!Value.Check(ObjectValueSchema, candidate)) {
		return { ok: false, error: "Keymaps must be an object." };
	}

	const contexts = normalizeKeymapContexts(candidate, fillUnset);

	if (!contexts.ok) {
		return contexts;
	}

	const { normalized, pending } = contexts;

	const conflict = findKeymapConflict(normalized);

	if (conflict) {
		return { ok: false, error: conflict };
	}

	const notices = pending.flatMap(({ context, action }) =>
		bindFreeDefaultKeys(normalized, context, action)
	);

	return { ok: true, keymaps: normalized, notices };
}

interface PendingKeymapAction {
	action: string;
	context: AskKeymapContext;
}

function normalizeKeymapContexts(
	candidate: ConfiguredKeymaps,
	fillUnset: boolean
):
	| { ok: true; normalized: AskConfigKeymaps; pending: PendingKeymapAction[] }
	| { ok: false; error: string } {
	const normalized: Partial<
		Record<AskKeymapContext, Record<string, string[]>>
	> = {};

	const pending: PendingKeymapAction[] = [];
	const unsetContext: ConfiguredContextKeymaps = {};

	for (const context of ASK_KEYMAP_CONTEXTS) {
		const rawContext =
			candidate[context] ?? (fillUnset ? unsetContext : undefined);

		if (!Value.Check(ObjectValueSchema, rawContext)) {
			return { ok: false, error: `Missing keymap context ${context}.` };
		}

		const contextResult = normalizeContextKeymaps(
			context,
			rawContext,
			fillUnset
		);

		if (!contextResult.ok) {
			return contextResult;
		}

		normalized[context] = contextResult.keymaps;
		pending.push(
			...contextResult.unbound.map((action) => ({ action, context }))
		);
	}

	return {
		ok: true,
		// SAFETY: the loop set every keymap context, each to a record with every action of
		// that context's defaults (normalizeContextKeymaps walks the default actions).
		normalized: normalized as AskConfigKeymaps,
		pending,
	};
}

/** Configured keymaps for the config file: an unbound added action is left out, so a later load can bind its default. */
export function toConfiguredKeymapsFile(
	keymaps: AskConfigKeymaps
): Record<AskKeymapContext, Record<string, string[]>> {
	const cloned = cloneKeymaps(keymaps);

	return {
		global: withoutUnboundOptionalActions("global", cloned.global),
		main: withoutUnboundOptionalActions("main", cloned.main),
		editor: withoutUnboundOptionalActions("editor", cloned.editor),
		noteEditor: withoutUnboundOptionalActions("noteEditor", cloned.noteEditor),
		settingsModal: withoutUnboundOptionalActions(
			"settingsModal",
			cloned.settingsModal
		),
	};
}

function withoutUnboundOptionalActions(
	context: AskKeymapContext,
	actions: Readonly<Record<string, string[]>>
): Record<string, string[]> {
	return Object.fromEntries(
		Object.entries(actions).filter(
			([action, keys]) =>
				keys.length > 0 || !isOptionalKeymapAction(context, action)
		)
	);
}

function normalizeContextKeymaps(
	context: AskKeymapContext,
	rawContext: ConfiguredContextKeymaps,
	fillUnset: boolean
):
	| { ok: true; keymaps: Record<string, string[]>; unbound: string[] }
	| { ok: false; error: string } {
	const defaults: Readonly<Record<string, readonly string[]>> =
		DEFAULT_ASK_KEYMAPS[context];

	const normalized: Record<string, string[]> = {};
	const unbound: string[] = [];

	for (const action of Object.keys(defaults)) {
		const rawValue = rawContext[action];

		const unset =
			rawValue === undefined ||
			(Array.isArray(rawValue) && rawValue.length === 0);

		if (unset && (fillUnset || isOptionalKeymapAction(context, action))) {
			normalized[action] = [];
			unbound.push(action);
			continue;
		}

		if (rawValue === undefined) {
			return { ok: false, error: `Missing keymap for ${context}.${action}.` };
		}

		const parsed = normalizeBindingList(rawValue);

		if (!parsed.ok) {
			return {
				ok: false,
				error: `Invalid keymap for ${context}.${action}: ${parsed.error}`,
			};
		}

		normalized[action] = parsed.keys;
	}

	const reservedError = validateReservedBindings(context, normalized);

	return reservedError
		? { ok: false, error: reservedError }
		: { ok: true, keymaps: normalized, unbound };
}

// Actions added after a config file version. Absent or empty, they get each
// default key that is still free.
function isOptionalKeymapAction(
	context: AskKeymapContext,
	action: string
): boolean {
	if (context === "main") {
		return [
			"changeQuestionType",
			"pageUp",
			"pageDown",
			"previewUp",
			"previewDown",
			"previewLeft",
			"previewRight",
		].includes(action);
	}

	return (
		context === "global" && (action === "minimize" || action === "maximize")
	);
}

// The checks also cover a value that did not come through the config schema.
function normalizeBindingList(
	rawValue: ConfiguredKeyBinding
): { ok: true; keys: string[] } | { ok: false; error: string } {
	const rawKeys = Value.Check(StringSchema, rawValue) ? [rawValue] : rawValue;

	if (!Value.Check(BindingListSchema, rawKeys)) {
		return { ok: false, error: "binding must be a string or array of strings" };
	}

	if (rawKeys.length === 0) {
		return { ok: false, error: "empty binding list" };
	}

	const keys: string[] = [];

	for (const rawKey of rawKeys) {
		if (!Value.Check(StringSchema, rawKey)) {
			return { ok: false, error: "binding list must contain only strings" };
		}

		const parsed = normalizeKeyId(rawKey);

		if (!parsed.ok) {
			return parsed;
		}

		if (!keys.includes(parsed.keyId)) {
			keys.push(parsed.keyId);
		}
	}

	return { ok: true, keys };
}

function validateReservedBindings(
	context: AskKeymapContext,
	bindings: Record<string, readonly string[]>
): string | undefined {
	for (const { action, key } of flattenBindings(bindings)) {
		if (RESERVED_BINDINGS.has(key)) {
			return `Reserved keymap for ${context}.${action}: ${formatKeybindingLabel(key)}.`;
		}
	}

	return;
}

/** One id per key press: a shifted symbol is the same key as Shift plus its US-layout base key. */
function getCanonicalKeyId(key: string): string {
	const parts = key.split("+");
	const base = parts.at(-1) ?? "";
	const unshifted = SHIFTED_SYMBOL_BASE.get(base);

	if (!unshifted) {
		return key;
	}

	const modifiers = parts.slice(0, -1);

	return [
		...MODIFIER_ORDER.filter(
			(modifier) => modifier === "shift" || modifiers.includes(modifier)
		),
		unshifted,
	].join("+");
}

// Key pairs that pi-tui's matchesKey fires for the same input: control
// characters (Ctrl+[ is Esc, Ctrl+I is Tab, Ctrl+M and Ctrl+J are Enter in
// legacy terminals; Ctrl+J is Shift+Enter under kitty) and the Alt+letter
// arrow aliases. tests/keymap-conflicts.test.ts derives them from matchesKey.
const TERMINAL_KEY_ALIASES: readonly (readonly [string, string])[] = [
	["ctrl+[", "esc"],
	["ctrl+i", "tab"],
	["ctrl+m", "enter"],
	["ctrl+j", "enter"],
	["ctrl+j", "shift+enter"],
	["ctrl+alt+m", "alt+enter"],
	["ctrl+h", "backspace"],
	["ctrl+alt+h", "alt+backspace"],
	["ctrl+-", "ctrl+_"],
	["ctrl+alt+-", "ctrl+alt+_"],
	["alt+b", "alt+left"],
	["alt+f", "alt+right"],
	["alt+n", "alt+down"],
	["alt+p", "alt+up"],
];

/** Two normalized keys that dispatch can match for the same key press. */
function keysOverlap(first: string, second: string): boolean {
	if (getCanonicalKeyId(first) === getCanonicalKeyId(second)) {
		return true;
	}

	return TERMINAL_KEY_ALIASES.some(
		([a, b]) => (a === first && b === second) || (a === second && b === first)
	);
}

interface KeymapScope {
	/** Only these actions run in the set; all when absent. */
	actions?: readonly string[];
	context: AskKeymapContext;
}

// Contexts whose bindings are read for the same key press. Global keys run
// before the main flow and both editors; in the settings overlay only its own
// keys and the minimize key run.
const SIMULTANEOUS_SCOPES: readonly (readonly KeymapScope[])[] = [
	[{ context: "global" }, { context: "main" }],
	[{ context: "global" }, { context: "editor" }],
	[{ context: "global" }, { context: "noteEditor" }],
	[{ context: "global", actions: ["minimize"] }, { context: "settingsModal" }],
];

interface BindingRef {
	context: AskKeymapContext;
	id: string;
	key: string;
}

function bindingsInScopes(
	keymaps: AskConfigKeymaps,
	scopes: readonly KeymapScope[]
): BindingRef[] {
	return scopes.flatMap(({ context, actions }) =>
		flattenBindings(keymaps[context])
			.filter(({ action }) => !actions || actions.includes(action))
			.map(({ action, key }) => ({ context, id: `${context}.${action}`, key }))
	);
}

function isInScopes(
	scopes: readonly KeymapScope[],
	context: AskKeymapContext,
	action: string
): boolean {
	return scopes.some(
		(scope) =>
			scope.context === context &&
			(!scope.actions || scope.actions.includes(action))
	);
}

/** Two actions that run for the same key press share no key, in any of its encodings. */
function findKeymapConflict(keymaps: AskConfigKeymaps): string | undefined {
	for (const scopes of SIMULTANEOUS_SCOPES) {
		const bindings = bindingsInScopes(keymaps, scopes);

		for (const [index, second] of bindings.entries()) {
			const first = bindings
				.slice(0, index)
				.find(
					(earlier) =>
						earlier.id !== second.id && keysOverlap(earlier.key, second.key)
				);

			if (first) {
				return formatConflict(first, second);
			}
		}
	}

	return;
}

function formatConflict(first: BindingRef, second: BindingRef): string {
	const scope = first.context === second.context ? "" : "global ";

	const label =
		first.key === second.key
			? formatKeybindingLabel(first.key)
			: `${formatKeybindingLabel(first.key)} / ${formatKeybindingLabel(second.key)} (one key)`;

	return `Duplicate ${scope}keymap ${label} for ${first.id} and ${second.id}.`;
}

/** The action, other than `self`, that runs with `self` and is bound to the same key. */
function findKeyOwner(
	keymaps: AskConfigKeymaps,
	self: { action: string; context: AskKeymapContext },
	key: string
): string | undefined {
	const selfId = `${self.context}.${self.action}`;

	for (const scopes of SIMULTANEOUS_SCOPES) {
		if (!isInScopes(scopes, self.context, self.action)) {
			continue;
		}

		const owner = bindingsInScopes(keymaps, scopes).find(
			(binding) => binding.id !== selfId && keysOverlap(binding.key, key)
		);

		if (owner) {
			return owner.id;
		}
	}

	return;
}

/** Binds each free default key of an added action; returns a notice per key left out. */
function bindFreeDefaultKeys(
	keymaps: AskConfigKeymaps,
	context: AskKeymapContext,
	action: string
): string[] {
	const id = `${context}.${action}`;
	const bound: string[] = [];
	const notices: string[] = [];

	const contextDefaults: Readonly<Record<string, readonly string[]>> =
		DEFAULT_ASK_KEYMAPS[context];

	const defaults = contextDefaults[action] ?? [];

	for (const key of defaults) {
		const owner = findKeyOwner(keymaps, { action, context }, key);

		if (owner) {
			notices.push(
				`Keymap ${id} did not get its default key ${formatKeybindingLabel(key)}, because ${owner} already uses it.`
			);
			continue;
		}

		bound.push(key);
	}

	const contextKeymaps: Record<string, string[]> = keymaps[context];
	contextKeymaps[action] = bound;

	if (bound.length === 0 && notices.length > 0) {
		notices.push(
			`${id} has no key; set one in the config and restart pi or run /reload.`
		);
	}

	return notices;
}

function flattenBindings(
	bindings: Record<string, readonly string[]>
): Array<{ action: string; key: string }> {
	return Object.entries(bindings).flatMap(([action, keys]) =>
		keys.map((key) => ({ action, key }))
	);
}

/** Legacy flat keymaps (config versions 1 to 3): no `main` or `global` context. */
export function isLegacyFlatKeymaps<Keymaps>(
	keymaps: Keymaps
): keymaps is Keymaps & LegacyFlatKeymaps {
	return (
		Value.Check(ObjectValueSchema, keymaps) &&
		!("main" in keymaps || "global" in keymaps)
	);
}

/**
 * Maps legacy flat keymaps to contexts. Only the actions the flat file set are
 * present; the rest stay unset, so normalization gives them only free defaults.
 */
export function normalizeLegacyFlatKeymaps(
	keymaps: LegacyFlatKeymaps
): Record<AskKeymapContext, Record<string, string[]>> {
	const raw: Partial<Record<keyof LegacyFlatKeymaps, string>> = {};

	for (const action of LEGACY_FLAT_ACTIONS) {
		const value = keymaps[action];

		if (Value.Check(StringSchema, value)) {
			raw[action] = value;
		}
	}

	// Keeps only the actions the flat file set to a string.
	const pick = (entries: Record<string, string | undefined>) =>
		Object.fromEntries(
			Object.entries(entries).flatMap(([action, value]) =>
				value === undefined ? [] : [[action, [value]]]
			)
		);

	return {
		global: pick({ dismiss: raw.dismiss }),
		main: pick({
			confirm: raw.confirm,
			cancel: raw.cancel,
			toggle: raw.toggle,
			optionNote: raw.optionNote,
			questionNote: raw.questionNote,
		}),
		editor: pick({ submit: raw.confirm, close: raw.cancel }),
		noteEditor: pick({ save: raw.confirm, close: raw.cancel }),
		settingsModal: {},
	};
}

export function normalizeKeyId(
	rawKey: string
): { ok: true; keyId: string } | { ok: false; error: string } {
	const normalizedInput = rawKey.trim();

	if (!normalizedInput) {
		return { ok: false, error: "empty binding" };
	}

	const parts = normalizedInput
		.toLowerCase()
		.split("+")
		.map((part) => part.trim())
		.filter(Boolean);

	if (parts.length === 0) {
		return { ok: false, error: "empty binding" };
	}

	const basePart = parts.at(-1);

	if (!basePart) {
		return { ok: false, error: "missing key" };
	}

	const modifiers = new Set<ModifierName>();

	for (const part of parts.slice(0, -1)) {
		const modifier = normalizeModifierName(part);

		if (!modifier) {
			return { ok: false, error: `unsupported modifier ${part}` };
		}

		modifiers.add(modifier);
	}

	const baseKey = normalizeBaseKey(basePart);

	if (!baseKey) {
		return { ok: false, error: `unsupported key ${basePart}` };
	}

	const modifierPrefix = MODIFIER_ORDER.filter((modifier) =>
		modifiers.has(modifier)
	);

	return { ok: true, keyId: [...modifierPrefix, baseKey].join("+") };
}

function cloneKeymaps(keymaps: AskConfigKeymaps): AskConfigKeymaps {
	return {
		global: {
			dismiss: [...keymaps.global.dismiss],
			settings: [...keymaps.global.settings],
			minimize: [...keymaps.global.minimize],
			maximize: [...keymaps.global.maximize],
		},
		main: {
			confirm: [...keymaps.main.confirm],
			cancel: [...keymaps.main.cancel],
			changeQuestionType: [...keymaps.main.changeQuestionType],
			pageUp: [...keymaps.main.pageUp],
			pageDown: [...keymaps.main.pageDown],
			previewUp: [...keymaps.main.previewUp],
			previewDown: [...keymaps.main.previewDown],
			previewLeft: [...keymaps.main.previewLeft],
			previewRight: [...keymaps.main.previewRight],
			toggle: [...keymaps.main.toggle],
			nextTab: [...keymaps.main.nextTab],
			previousTab: [...keymaps.main.previousTab],
			nextOption: [...keymaps.main.nextOption],
			previousOption: [...keymaps.main.previousOption],
			optionNote: [...keymaps.main.optionNote],
			questionNote: [...keymaps.main.questionNote],
		},
		editor: {
			submit: [...keymaps.editor.submit],
			close: [...keymaps.editor.close],
			nextTabWhenEmpty: [...keymaps.editor.nextTabWhenEmpty],
			previousTabWhenEmpty: [...keymaps.editor.previousTabWhenEmpty],
			nextOptionWhenEmpty: [...keymaps.editor.nextOptionWhenEmpty],
			previousOptionWhenEmpty: [...keymaps.editor.previousOptionWhenEmpty],
		},
		noteEditor: {
			save: [...keymaps.noteEditor.save],
			close: [...keymaps.noteEditor.close],
			nextTabWhenEmpty: [...keymaps.noteEditor.nextTabWhenEmpty],
			previousTabWhenEmpty: [...keymaps.noteEditor.previousTabWhenEmpty],
			nextOptionWhenEmpty: [...keymaps.noteEditor.nextOptionWhenEmpty],
			previousOptionWhenEmpty: [...keymaps.noteEditor.previousOptionWhenEmpty],
		},
		settingsModal: {
			close: [...keymaps.settingsModal.close],
			nextOption: [...keymaps.settingsModal.nextOption],
			previousOption: [...keymaps.settingsModal.previousOption],
			toggle: [...keymaps.settingsModal.toggle],
		},
	};
}

function normalizeModifierName(part: string): ModifierName | undefined {
	switch (part) {
		case "ctrl":
		case "control":
		case "ctl":
			return "ctrl";
		case "shift":
			return "shift";
		case "alt":
		case "option":
			return "alt";
		case "super":
		case "cmd":
		case "command":
		case "meta":
		case "win":
		case "windows":
			return "super";
		default:
			return;
	}
}

function normalizeBaseKey(part: string): string | undefined {
	const aliased = normalizeBaseKeyAlias(part);

	if (
		LETTER_PATTERN.test(aliased) ||
		DIGIT_PATTERN.test(aliased) ||
		SYMBOL_PATTERN.test(aliased)
	) {
		return aliased;
	}

	if (FUNCTION_KEY_PATTERN.test(aliased)) {
		return aliased;
	}

	if (KNOWN_SPECIAL_KEYS.has(aliased)) {
		return aliased;
	}

	return;
}

function normalizeBaseKeyAlias(part: string): string {
	switch (part) {
		case "escape":
			return "esc";
		case "return":
			return "enter";
		case "spacebar":
			return "space";
		case "del":
			return "delete";
		case "ins":
			return "insert";
		case "pgup":
		case "pageup":
			return "pageUp";
		case "pgdown":
		case "pagedown":
			return "pageDown";
		case "arrowup":
			return "up";
		case "arrowdown":
			return "down";
		case "arrowleft":
			return "left";
		case "arrowright":
			return "right";
		default:
			return part;
	}
}
