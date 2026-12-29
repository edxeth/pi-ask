import {
	type ExtensionAPI,
	type ExtensionContext,
	getSelectListTheme,
	VERSION,
} from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Container,
	type Editor,
	matchesKey,
	parseKey,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { openAskGate } from "../blocked-status-gate.ts";
import type { AskConfig } from "../config/schema.ts";
import { getAskConfigStore } from "../config/store.ts";
import {
	createQuestionWaitingNotification,
	notifyQuestionWaiting,
} from "../notifications.ts";
import {
	applyRemoteAskResponse,
	type RemoteAskFlowHandle,
	type RemoteAskResponse,
	type RemoteAskRuntime,
	type RemoteAskSource,
	type RemoteAskSubmitResolution,
} from "../remote-ask.ts";
import type { SkillCommands } from "../skill-references.ts";
import { createInitialState } from "../state/create.ts";
import {
	getEditorDraft,
	saveEditorDraft,
	submitEditorDraft,
	syncStateToSelection,
} from "../state/editor.ts";
import { getArrowScrollTop, getPageTop } from "../state/form-layout.ts";
import { cycleCurrentQuestionType } from "../state/question-type.ts";
import { toAskResult } from "../state/result.ts";
import {
	getCurrentOption,
	getCurrentQuestion,
	isSubmitTab,
} from "../state/selectors.ts";
import {
	applyNumberShortcut,
	cancelFlow,
	confirmCurrentSelection,
	dismissFlow,
	enterOptionNoteMode,
	enterQuestionNoteMode,
	focusOption,
	moveOption,
	moveTab,
	openTab,
	toggleCurrentMultiOption,
} from "../state/transitions.ts";
import { isEditingView } from "../state/view.ts";
import type { AskParams, AskResult, AskState } from "../types.ts";
import { maybeAutoSubmitState } from "./auto-submit.ts";
import { createAskAutocompleteProvider } from "./autocomplete.ts";
import {
	loadNativeClipboard,
	type PasteClipboard,
	pasteFromClipboard,
} from "./clipboard-paste.ts";
import {
	DIRTY_DISMISS_NOTICE,
	shouldConfirmDirtyDismiss,
	shouldDiscardAfterConfirmation,
} from "./dismiss-guard.ts";
import { releaseEditorSlotMinimum } from "./editor-slot.ts";
import type { AskInputCommand } from "./input.ts";
import { getInputCommand, getMinimizedInputCommand } from "./input.ts";
import { type AskViewport, renderAskScreen } from "./render.ts";
import { PREVIEW_PAN_STEP } from "./render-helpers.ts";
import { renderMinimizedBar } from "./render-minimized.ts";
import type { TapAction } from "./render-types.ts";
import {
	getReviewShortcutHint,
	resolveReviewShortcutDoublePress,
} from "./review-shortcuts.ts";
import { showAskSettings } from "./show-settings.ts";
import { SkillReferenceEditor } from "./skill-reference-editor.ts";
import { createUnboundedEditorTui } from "./unbounded-editor-tui.ts";

type CustomCallback = Parameters<ExtensionContext["ui"]["custom"]>[0];

type CustomCallbackArgs = Parameters<CustomCallback>;

type Tui = CustomCallbackArgs[0];

type Theme = CustomCallbackArgs[1];

type Keybindings = CustomCallbackArgs[2];

type Done = (result: AskResult) => void;

/** The part of pi's keybindings the form uses; test hosts may pass keybindings without it. */
const KeybindingMatcherSchema = Type.Object({
	matches: Type.Function([Type.String(), Type.String()], Type.Boolean()),
});

// A reload replaces this module, but only exiting pi should reset the height.
const HEIGHT_KEY = Symbol.for("pi-ask.maximized");

// SAFETY: Only pi-ask writes this symbol, and it stores a boolean.
const runtime = globalThis as { [HEIGHT_KEY]?: boolean };

// Before pi 1.4 a second inline dialog displaced the ask permanently (pi#11166).
const SINGLE_DIALOG_PI = /^(?:0\.|1\.[0-3]\.)/u;

const FocusHostSchema = Type.Object({
	getFocusedComponent: Type.Function([], Type.Unknown()),
});

const ShortcutEditorSchema = Type.Object({
	onExtensionShortcut: Type.Function([Type.String()], Type.Boolean()),
});

// Capture the editor before pi replaces it with our component. Never send
// input to the editor itself: it would edit the hidden prompt.
function extensionShortcutHandler(tui: Tui) {
	const editor =
		!SINGLE_DIALOG_PI.test(VERSION) && Value.Check(FocusHostSchema, tui)
			? tui.getFocusedComponent()
			: undefined;

	// During startup recovery pi may install its handler after the form opens.
	return (data: string) =>
		Value.Check(ShortcutEditorSchema, editor) &&
		editor.onExtensionShortcut(data);
}

interface AskFlowOptions {
	allowFreeform?: boolean;
	exec: ExtensionAPI["exec"];
	getCommands?: () => SkillCommands;
	loadClipboard?: () => Promise<PasteClipboard | undefined>;
	onAnswerChange?: (state: AskState) => void;
	presentSingleAsMulti?: boolean;
	remote?: {
		runtime: RemoteAskRuntime;
		source: RemoteAskSource;
		toolCallId?: string;
	};
	shutdownSignal?: AbortSignal;
	signal?: AbortSignal;
}

type AskFlowParams = AskParams &
	Pick<ExtensionContext, "cwd"> & {
		config: AskConfig;
		configNotice?: string;
		ctx: ExtensionContext;
		flowOptions: AskFlowOptions;
	};

interface AskFlowController {
	component?: Component;
	config: AskConfig;
	configNotice?: string;
	ctx: ExtensionContext;
	dismissNotice?: string;
	done: Done;
	editor: Editor;
	extensionShortcut: (data: string) => boolean;
	finished: boolean;
	flowOptions: AskFlowOptions;
	/** Pi's keybindings; absent when the host's keybindings cannot match keys. */
	keybindings: Keybindings | undefined;
	minimized: boolean;
	/** Left press seen on a click target; a press/release pair acts like a click. */
	mousePress?: ClickTarget;
	mouseReleaseActed?: boolean;
	pendingQuestionTypeChangeQuestionId?: string;
	pendingReviewShortcutActionIndex?: number;
	remoteFlow?: RemoteAskFlowHandle;
	removeAbortListeners: () => void;
	/** Set while minimized and the bar's dock slot minimum is lowered; puts it back. */
	restoreEditorSlot?: () => void;
	settingsOpen: boolean;
	state: AskState;
	suppressAutoInputForSelection: boolean;
	theme: Theme;
	tui: Tui;
	unsubscribeConfig: () => void;
	viewport: AskViewport;
}

export async function runAskFlow(
	ctx: ExtensionContext,
	params: AskParams,
	options: AskFlowOptions
): Promise<AskResult> {
	const store = getAskConfigStore();
	const { config, notice } = await store.ensureLoaded();

	const flowOptions = {
		...options,
		presentSingleAsMulti:
			options.presentSingleAsMulti ?? config.behaviour.presentSingleAsMulti,
	};

	if (flowOptions.signal?.aborted || flowOptions.shutdownSignal?.aborted) {
		return abortedResult(createInitialState(params, flowOptions));
	}

	if (ctx.mode !== "tui") {
		return {
			...toAskResult(createInitialState(params, flowOptions)),
			cancelled: true,
			cancelReason: "ui_unavailable",
		};
	}

	const closeAskGate = openAskGate();

	try {
		return await ctx.ui.custom<AskResult>(
			(...args) =>
				createAskFlowController(args, {
					...params,
					config,
					configNotice: notice?.text,
					cwd: ctx.cwd,
					ctx,
					flowOptions,
				}),
			blockedOptions(params)
		);
	} finally {
		closeAskGate();
	}
}

type CustomOptions = Parameters<ExtensionContext["ui"]["custom"]>[1];

/**
 * Asks pi to report itself blocked on a question (OSC 7501) while the form waits, so terminals such as Herdr show
 * that it needs the user. pi before 1.5 neither types nor reads `blocked`, so the type adds it.
 */
type BlockedCustomOptions = NonNullable<CustomOptions> & {
	blocked: { kind: "question"; message: string };
};

function blockedOptions(params: AskParams): BlockedCustomOptions {
	const [first] = params.questions;

	const message =
		params.questions.length === 1 && first
			? first.prompt
			: `${params.questions.length} questions`;

	return { blocked: { kind: "question", message } };
}

function createAskFlowController(
	[tui, theme, keybindings, done]: [
		Tui,
		Theme,
		Keybindings,
		(result: AskResult) => void,
	],
	params: AskFlowParams
) {
	const controller: AskFlowController = {
		config: params.config,
		configNotice: params.configNotice,
		ctx: params.ctx,
		flowOptions: params.flowOptions,
		dismissNotice: undefined,
		done,
		editor: createEditor(
			tui,
			theme,
			params.cwd,
			params.flowOptions.getCommands?.() ?? []
		),
		extensionShortcut: extensionShortcutHandler(tui),
		settingsOpen: false,
		finished: false,
		minimized: false,
		keybindings: Value.Check(KeybindingMatcherSchema, keybindings)
			? keybindings
			: undefined,
		viewport: createAskViewport(tui.terminal?.rows ?? 24),
		removeAbortListeners: () => {
			// Replaced after the controller attaches abort listeners.
		},
		state: createInitialState(params, params.flowOptions),
		suppressAutoInputForSelection: false,
		pendingQuestionTypeChangeQuestionId: undefined,
		pendingReviewShortcutActionIndex: undefined,
		theme,
		tui,
		unsubscribeConfig: () => {
			// replaced immediately after controller creation
		},
	};

	controller.unsubscribeConfig = getAskConfigStore().subscribe((config) => {
		controller.config = config;
		controller.configNotice = undefined;
		controller.state = maybeAutoSubmitState(
			controller.state,
			controller.config
		);
		refresh(controller);
		maybeFinish(controller);
	});

	controller.editor.onSubmit = (value) => submitEditor(controller, value);
	controller.remoteFlow = startRemoteFlow(controller, params);
	const onAbort = () => finish(controller, abortedResult(controller.state));
	params.flowOptions.signal?.addEventListener("abort", onAbort, { once: true });
	params.flowOptions.shutdownSignal?.addEventListener("abort", onAbort, {
		once: true,
	});
	controller.removeAbortListeners = () => {
		params.flowOptions.signal?.removeEventListener("abort", onAbort);
		params.flowOptions.shutdownSignal?.removeEventListener("abort", onAbort);
	};

	if (
		params.flowOptions.signal?.aborted ||
		params.flowOptions.shutdownSignal?.aborted
	) {
		onAbort();
	}

	syncSelection(controller);

	if (!controller.finished) {
		notifyCurrentQuestion(controller).catch(() => {
			// Notification failures are best-effort and must not affect the ask flow.
		});
	}

	const component = createAskComponent(controller);
	controller.component = component;

	return component;
}

function createAskComponent(controller: AskFlowController) {
	return {
		get focused() {
			return controller.editor.focused;
		},
		set focused(value: boolean) {
			controller.editor.focused = value;
		},
		render: (width: number) => renderController(controller, width),
		invalidate() {
			controller.editor.invalidate();
		},
		handleInput(data: string) {
			handleControllerInput(controller, data);
		},
		handleMouse(event: TuiMouseEvent) {
			return handleMouse(controller, event);
		},
		dispose() {
			restoreEditorSlot(controller);
			controller.removeAbortListeners();
			controller.remoteFlow?.dispose();
			controller.unsubscribeConfig();
		},
	};
}

function createAskViewport(rows: number): AskViewport {
	return {
		// A new ask opens at the top, so a scrolling prompt is read first.
		followFocus: false,
		formRows: 0,
		maximized: runtime[HEIGHT_KEY] ?? true,
		maxTop: 0,
		optionStarts: [],
		regionRows: 0,
		rows,
		scrollTop: 0,
	};
}

// pi-tui's fullscreen viewport consumes these actions before a non-overlay
// component sees the key (TuiAltScreen.handleViewportInput). Search
// navigation keys apply only while search is open, so they are not listed.
export const FULLSCREEN_TRANSCRIPT_ACTIONS = [
	"tui.altScreen.search",
	"tui.altScreen.pageUp",
	"tui.altScreen.pageDown",
	"tui.altScreen.halfPageUp",
	"tui.altScreen.halfPageDown",
	"tui.altScreen.lineUp",
	"tui.altScreen.lineDown",
	"tui.altScreen.previousPrompt",
	"tui.altScreen.nextPrompt",
	"tui.altScreen.top",
	"tui.altScreen.bottom",
] as const;

function renderController(
	controller: AskFlowController,
	width: number
): string[] {
	controller.viewport.rows = availableAskRows(controller, width);

	if (controller.minimized) {
		return renderMinimizedBar({
			state: controller.state,
			theme: controller.theme,
			width,
		});
	}

	return renderAskScreen({
		viewport: controller.viewport,
		config: controller.config,
		editor: controller.editor,
		footerNotice: getFooterNotice(controller),
		noticeNeedsSight: !!controller.dismissNotice,
		reviewShortcutHint: getActiveReviewShortcutHint(controller),
		state: controller.state,
		theme: controller.theme,
		width,
	});
}

function availableAskRows(
	controller: AskFlowController,
	width: number
): number {
	const terminalRows = controller.tui.terminal?.rows ?? 24;
	// Pi mounts the ask in its editor container. In fullscreen the dock also
	// contains status, widgets, and footer; all consume rows outside this form.
	const siblings = controller.tui.children;
	const component = controller.component;

	if (!component) {
		return terminalRows;
	}

	const editorIndex = siblings?.findIndex(
		(child) => child instanceof Container && child.children.includes(component)
	);

	if (editorIndex === undefined || editorIndex < 1) {
		return terminalRows;
	}

	const dockRows = siblings
		.slice(1)
		.reduce(
			(sum, child, index) =>
				sum + (index + 1 === editorIndex ? 0 : child.render(width).length),
			0
		);

	return Math.max(1, terminalRows - dockRows);
}

function handleMouse(
	controller: AskFlowController,
	event: TuiMouseEvent
): { handled: true } | undefined {
	if (controller.finished) {
		return;
	}

	if (event.type === "wheel") {
		// A wheel over the minimized bar is left to pi, which scrolls the transcript.
		return controller.minimized ? undefined : handleWheel(controller, event);
	}

	if (event.button !== "left") {
		return;
	}

	const target = getClickTarget(controller, event);

	if (event.type === "press") {
		controller.mousePress = target;
		controller.mouseReleaseActed = false;

		return target ? { handled: true } : undefined;
	}

	if (event.type === "release") {
		return handleRelease(controller, target);
	}

	if (event.type === "click") {
		return handleClick(controller, target);
	}

	return;
}

/** A press and release on the same target act as a click. */
function handleRelease(
	controller: AskFlowController,
	target: ClickTarget | undefined
): { handled: true } | undefined {
	const pressed = controller.mousePress;
	controller.mousePress = undefined;

	if (!(pressed && pressed === target)) {
		return;
	}

	controller.mouseReleaseActed = true;
	actOnClick(controller, target);

	return { handled: true };
}

function handleClick(
	controller: AskFlowController,
	target: ClickTarget | undefined
): { handled: true } | undefined {
	// pi sends a click after the release of the same gesture.
	if (controller.mouseReleaseActed) {
		controller.mouseReleaseActed = false;

		return { handled: true };
	}

	if (!target) {
		return;
	}

	actOnClick(controller, target);

	return { handled: true };
}

type ClickTarget = "maximize" | "minimize" | "restore" | TapAction;

function actOnClick(controller: AskFlowController, target: ClickTarget) {
	if (target === "maximize") {
		toggleMaximized(controller);

		return;
	}

	if (target === "minimize" || target === "restore") {
		toggleMinimized(controller);

		return;
	}

	actOnTap(controller, target);
}

/**
 * A tap does what its key does: an option tap moves focus as the arrows do
 * (it never selects), a tab tap opens the tab as Tab does, and `←`/`→` step
 * as Shift+Tab and Tab do. In an open editor a tap that moves focus or opens
 * a tab leaves the editor as ↑/↓ and Tab leave it: the draft is saved as Esc
 * saves it and nothing is selected.
 */
function actOnTap(controller: AskFlowController, action: TapAction) {
	const next = getTappedState(controller.state, action);

	// A tap on the focused option (an open editor's own rows) or the open tab
	// (a sticky label row) keeps the view.
	if (next === controller.state) {
		return;
	}

	controller.viewport.anchorBodyTop = undefined;
	controller.viewport.followFocus = true;
	clearReviewShortcutPending(controller);
	clearQuestionTypeChangePending(controller);

	if (isEditingView(controller.state)) {
		commitSavedEditorNavigation(controller, (state) =>
			getTappedState(state, action)
		);

		return;
	}

	commitState(controller, next);
}

function getTappedState(state: AskState, action: TapAction): AskState {
	const [kind, value = ""] = action.split(":");

	if (kind === "option") {
		return focusOption(state, Number(value));
	}

	if (value === "prev" || value === "next") {
		return moveTab(state, value === "prev" ? -1 : 1);
	}

	return openTab(state, Number(value));
}

function getClickTarget(
	controller: AskFlowController,
	event: TuiMouseEvent
): ClickTarget | undefined {
	if (controller.minimized) {
		return "restore";
	}

	const button = controller.viewport.minimizeButton;

	if (!button || event.y !== button.y) {
		return getTapTarget(controller, event);
	}

	if (isWithin(event.x, button)) {
		return "minimize";
	}

	if (button.maximize && isWithin(event.x, button.maximize)) {
		return "maximize";
	}

	// An untitled form's tab row holds the buttons too.
	return getTapTarget(controller, event);
}

/**
 * Taps act only in the main view: not while a confirmation notice or the
 * settings view is open. An informational notice does not block them.
 */
function getTapTarget(
	controller: AskFlowController,
	event: TuiMouseEvent
): TapAction | undefined {
	if (controller.settingsOpen || isAwaitingConfirmation(controller)) {
		return;
	}

	return controller.viewport.taps?.find(
		(tap) => tap.y === event.y && isWithin(event.x, tap)
	)?.action;
}

/**
 * A notice waits for a second key press: the dirty-dismiss warning, the review
 * double-press prompt or the destructive type-change confirmation.
 */
function isAwaitingConfirmation(controller: AskFlowController): boolean {
	return (
		isDirtyDismissPending(controller) ||
		controller.pendingReviewShortcutActionIndex !== undefined ||
		controller.pendingQuestionTypeChangeQuestionId !== undefined
	);
}

function isWithin(x: number, range: { end: number; start: number }): boolean {
	return x >= range.start && x < range.end;
}

/** Full height keeps the same body line at the top of the view, although the pinned rows change. */
function toggleMaximized(controller: AskFlowController) {
	const { viewport } = controller;
	viewport.maximized = !viewport.maximized;
	runtime[HEIGHT_KEY] = viewport.maximized;
	viewport.anchorBodyTop = viewport.anchorBodyTop ?? viewport.bodyTop;
	refresh(controller);
}

function toggleMinimized(controller: AskFlowController) {
	setMinimized(controller, !controller.minimized);
}

/** The minimized bar also lowers pi's 3-row editor slot minimum, so no blank rows stay under it. */
function setMinimized(controller: AskFlowController, minimized: boolean) {
	controller.minimized = minimized;

	if (minimized && controller.component && !controller.restoreEditorSlot) {
		controller.restoreEditorSlot = releaseEditorSlotMinimum(
			controller.tui,
			controller.component
		);
	}

	if (!minimized) {
		restoreEditorSlot(controller);
	}

	refresh(controller);
}

function restoreEditorSlot(controller: AskFlowController) {
	controller.restoreEditorSlot?.();
	controller.restoreEditorSlot = undefined;
}

function handleWheel(
	controller: AskFlowController,
	event: TuiMouseEvent
): { handled: true } | undefined {
	if (!event.wheelDelta) {
		return;
	}

	const target = getWheelTarget(controller, event);

	if (!target) {
		return;
	}

	const next = Math.max(
		0,
		Math.min(target.maxTop, target.top + event.wheelDelta)
	);

	if (next === target.top) {
		return;
	}

	target.set(next);
	controller.viewport.anchorBodyTop = undefined;
	controller.viewport.followFocus = false;
	refresh(controller);

	return { handled: true };
}

function getWheelTarget(
	controller: AskFlowController,
	event: TuiMouseEvent
):
	| {
			top: number;
			maxTop: number;
			set: (top: number) => void;
	  }
	| undefined {
	const { mouseForm, maxTop } = controller.viewport;

	if (mouseForm && event.y >= 0 && event.y < mouseForm.end && maxTop > 0) {
		return {
			top: controller.viewport.scrollTop,
			maxTop,
			set: (top) => {
				controller.viewport.scrollTop = top;
			},
		};
	}

	return;
}

// Only offer shortcut chords and function keys, never draft text or pastes.
const EXTENSION_KEY = /^(?:shift\+)?(?:ctrl\+|alt\+|super\+|f\d+$)/u;

function tryExtensionShortcut(controller: AskFlowController, data: string) {
	const { extensionShortcut, config } = controller;

	if (!EXTENSION_KEY.test(parseKey(data) ?? "")) {
		return false;
	}

	// Replay belongs to the main editor. Don't nest another ask.
	const { replay } = config.shortcuts;

	return !(replay && matchesKey(data, replay)) && extensionShortcut(data);
}

function handleMinimizedInput(controller: AskFlowController, data: string) {
	const command = getMinimizedInputCommand(controller.config, data);

	if (command === "ignore") {
		tryExtensionShortcut(controller, data);

		return;
	}

	if (command === "restore") {
		toggleMinimized(controller);

		return;
	}

	if (command === "dismiss") {
		handleExitFlow(controller, dismissFlow(controller.state));

		// A dirty ask asks for confirmation: restore the form to show it.
		if (!controller.finished && controller.dismissNotice) {
			setMinimized(controller, false);
		}
	}
}

function resolveInputCommand(
	controller: AskFlowController,
	data: string
): AskInputCommand {
	let command = getInputCommand(
		controller.state,
		controller.config,
		data,
		isEditingView(controller.state) ? controller.editor.getText() : ""
	);

	// Ask bindings win over pi aliases. In particular, Ctrl+C must dismiss, not cancel.
	if (command.kind === "ignore" && controller.keybindings) {
		for (const [binding, alias] of [
			["tui.select.up", { kind: "moveOption", delta: -1 }],
			["tui.select.down", { kind: "moveOption", delta: 1 }],
			["tui.select.confirm", { kind: "confirm" }],
		] as const) {
			if (controller.keybindings.matches(data, binding)) {
				command = alias;
				break;
			}
		}
	}

	return command;
}

function handleControllerInput(controller: AskFlowController, data: string) {
	if (controller.minimized) {
		handleMinimizedInput(controller, data);

		return;
	}

	controller.editor.disableSubmit = !isNativeEditorSubmitEnabled(controller);
	const command = resolveInputCommand(controller, data);

	if (
		(command.kind === "ignore" ||
			(command.kind === "delegateToEditor" &&
				!isPasteImageKey(controller, data) &&
				!matchesKey(data, "enter"))) &&
		tryExtensionShortcut(controller, data)
	) {
		return;
	}

	if (command.kind !== "maximize" && command.kind !== "minimize") {
		// Any other key may move the view: the next height toggle anchors on the new view.
		controller.viewport.anchorBodyTop = undefined;
	}

	// Arrows at the edges of the view scroll instead of moving focus.
	if (
		command.kind === "moveOption" &&
		!isEditingView(controller.state) &&
		scrollAtArrowEdge(controller, command.delta)
	) {
		return;
	}

	if (handleEditorArrowEdge(controller, command, data)) {
		return;
	}

	// Page and preview keys scroll on from the current view and minimize keeps
	// the view; every other key follows focus.
	if (
		command.kind !== "page" &&
		command.kind !== "previewScroll" &&
		command.kind !== "previewPan" &&
		command.kind !== "minimize" &&
		command.kind !== "maximize"
	) {
		controller.viewport.followFocus = true;
	}

	if (command.kind === "minimize") {
		toggleMinimized(controller);

		return;
	}

	if (command.kind === "maximize") {
		toggleMaximized(controller);

		return;
	}

	if (isEditingView(controller.state)) {
		handleEditingCommand(controller, command, data);

		return;
	}

	handleNavigationCommand(controller, command);
}

function isNativeEditorSubmitEnabled(controller: AskFlowController): boolean {
	if (controller.state.view.kind === "input") {
		return controller.config.keymaps.editor.submit.includes("enter");
	}

	if (controller.state.view.kind === "note") {
		return controller.config.keymaps.noteEditor.save.includes("enter");
	}

	return true;
}

function handleEditingCommand(
	controller: AskFlowController,
	command: AskInputCommand,
	data: string
) {
	if (command.kind === "dismiss") {
		handleExitFlow(controller, dismissFlow(controller.state));

		return;
	}

	if (command.kind === "showSettings") {
		showSettingsModal(controller);

		return;
	}

	if (command.kind === "editMoveTab") {
		commitSavedEditorNavigation(controller, (state) =>
			moveTab(state, command.delta)
		);

		return;
	}

	if (command.kind === "editMoveOption") {
		commitSavedEditorNavigation(controller, (state) =>
			moveOption(state, command.delta)
		);

		return;
	}

	if (command.kind === "editClose") {
		closeEditor(controller);

		return;
	}

	if (command.kind === "editSubmit") {
		submitEditor(controller, controller.editor.getText());

		return;
	}

	if (command.kind === "delegateToEditor") {
		if (isPasteImageKey(controller, data)) {
			pasteIntoEditor(controller);

			return;
		}

		controller.editor.handleInput(data);
		refresh(controller);
	}
}

// pi binds Ctrl+V (Alt+V on Windows) as app.clipboard.pasteImage only in its
// own main editor. The ask editor receives the raw key, so handle it here with
// the user's pi keybinding.
function isPasteImageKey(controller: AskFlowController, data: string) {
	return (
		controller.keybindings?.matches(data, "app.clipboard.pasteImage") ?? false
	);
}

function pasteIntoEditor(controller: AskFlowController) {
	const loadClipboard =
		controller.flowOptions.loadClipboard ?? loadNativeClipboard;

	// The clipboard read is async; skip the insert if the editor closed meanwhile.
	const target = {
		insertTextAtCursor(text: string) {
			if (controller.finished || !isEditingView(controller.state)) {
				return;
			}

			controller.editor.insertTextAtCursor(text);
			refresh(controller);
		},
	};

	loadClipboard()
		.then((clipboard) => pasteFromClipboard(target, clipboard))
		.catch(() => {
			// A missing or broken clipboard helper leaves the editor unchanged.
		});
}

function handleNavigationCommand(
	controller: AskFlowController,
	command: AskInputCommand
) {
	switch (command.kind) {
		case "moveTab":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			commitState(controller, moveTab(controller.state, command.delta));

			return;
		case "page":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			pageSelection(controller, command.delta);

			return;
		case "previewScroll":
			scrollPreview(controller, command.delta);

			return;
		case "previewPan":
			panPreview(controller, command.delta);

			return;
		case "moveOption":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			commitState(controller, moveOption(controller.state, command.delta));

			return;
		case "toggleMulti":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			handleToggleCurrentOption(controller);

			return;
		case "changeQuestionType":
			clearReviewShortcutPending(controller);
			handleChangeQuestionType(controller);

			return;
		case "openQuestionNote":
			clearQuestionTypeChangePending(controller);
			openQuestionNote(controller);

			return;
		case "openOptionNote":
			clearQuestionTypeChangePending(controller);
			openOptionNote(controller);

			return;
		case "confirm":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			commitState(controller, confirmCurrentSelection(controller.state), {
				finish: true,
			});

			return;
		case "cancel":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			handleExitFlow(controller, cancelFlow(controller.state));

			return;
		case "numberShortcut":
			handleNumberShortcut(controller, command.digit);

			return;
		case "dismiss":
			clearReviewShortcutPending(controller);
			clearQuestionTypeChangePending(controller);
			handleExitFlow(controller, dismissFlow(controller.state));

			return;
		case "showSettings":
			showSettingsModal(controller);

			return;
		default:
			return;
	}
}

/**
 * The pan keys move the shared offset of the focused preview's drawing lines
 * by PREVIEW_PAN_STEP columns, clamped so the widest line's end can be reached.
 * They do nothing while no preview pans.
 */
function panPreview(controller: AskFlowController, delta: 1 | -1) {
	const pan = controller.viewport.previewPan;

	if (!pan || pan.maxOffset === 0) {
		return;
	}

	const next = Math.max(
		0,
		Math.min(pan.maxOffset, pan.offset + delta * PREVIEW_PAN_STEP)
	);

	if (next === pan.offset) {
		return;
	}

	pan.offset = next;
	refresh(controller);
}

/** The preview keys scroll the scroll region by half its height. */
function scrollPreview(controller: AskFlowController, delta: 1 | -1) {
	const { maxTop, regionRows, scrollTop } = controller.viewport;
	const step = Math.max(1, Math.floor(regionRows / 2));
	const next = Math.max(0, Math.min(maxTop, scrollTop + delta * step));

	if (next === scrollTop) {
		return;
	}

	controller.viewport.scrollTop = next;
	controller.viewport.followFocus = false;
	refresh(controller);
}

/**
 * ↑/↓ scroll by half the region while the focused block reaches past the
 * view, or while hidden lines lie above the first item or below the last.
 * Measures the view of the last render; returns false when the arrow should
 * move focus.
 */
function scrollAtArrowEdge(
	controller: AskFlowController,
	delta: number
): boolean {
	const { focus, maxTop, optionStarts, regionRows, scrollTop, stickyLabel } =
		controller.viewport;

	const index = isSubmitTab(controller.state)
		? controller.state.activeSubmitActionIndex
		: controller.state.activeOptionIndex;

	const top = getArrowScrollTop({
		direction: delta > 0 ? 1 : -1,
		focus,
		isFirst: index === 0,
		isLast: index === optionStarts.length - 1,
		maxTop,
		regionRows,
		sticky: stickyLabel,
		top: scrollTop,
	});

	if (top === undefined) {
		return false;
	}

	clearReviewShortcutPending(controller);
	clearQuestionTypeChangePending(controller);
	controller.viewport.scrollTop = top;
	controller.viewport.followFocus = false;
	refresh(controller);

	return true;
}

/**
 * Plain ↑/↓ in an open editor move its cursor. When the cursor cannot move
 * further that way (an empty editor, or its first or last row), the arrow
 * edge rule applies, so content past the editor stays reachable.
 */
function handleEditorArrowEdge(
	controller: AskFlowController,
	command: AskInputCommand,
	data: string
): boolean {
	if (!isEditingView(controller.state)) {
		return false;
	}

	const delta = getPlainArrowDelta(data);

	if (delta === undefined) {
		return false;
	}

	if (command.kind === "editMoveOption") {
		return scrollAtArrowEdge(controller, delta);
	}

	if (command.kind !== "delegateToEditor") {
		return false;
	}

	// The cursor's row in the rendered region tells whether the editor moved it.
	const columns = controller.tui.terminal?.columns ?? 80;
	renderController(controller, columns);
	const before = controller.viewport.cursorRow;
	controller.editor.handleInput(data);
	renderController(controller, columns);

	if (controller.viewport.cursorRow !== before) {
		controller.viewport.followFocus = true;
		refresh(controller);

		return true;
	}

	if (!scrollAtArrowEdge(controller, delta)) {
		controller.viewport.followFocus = true;
		refresh(controller);
	}

	return true;
}

function getPlainArrowDelta(data: string): 1 | -1 | undefined {
	if (matchesKey(data, "down")) {
		return 1;
	}

	if (matchesKey(data, "up")) {
		return -1;
	}

	return;
}

function handleNumberShortcut(controller: AskFlowController, digit: number) {
	if (handleReviewShortcutNumber(controller, digit)) {
		return;
	}

	clearReviewShortcutPending(controller);
	clearQuestionTypeChangePending(controller);
	commitState(controller, applyNumberShortcut(controller.state, digit));
}

/** Page keys scroll the region by a page; focus moves to an option in the new page. */
function pageSelection(controller: AskFlowController, direction: 1 | -1) {
	// Measure the same wrapped rows that are displayed.
	renderController(controller, controller.tui.terminal?.columns ?? 80);

	const { optionStarts, regionRows, maxTop, scrollTop, stickyLabel } =
		controller.viewport;

	if (maxTop === 0) {
		return;
	}

	const nextTop = getPageTop({
		direction,
		maxTop,
		regionRows,
		sticky: stickyLabel,
		top: scrollTop,
	});

	controller.viewport.scrollTop = nextTop;

	const inPage = optionStarts
		.map((start, index) => ({ start, index }))
		.filter(({ start }) => start >= nextTop && start < nextTop + regionRows);

	const target = direction > 0 ? inPage[0] : inPage.at(-1);

	// Beside a preview the option list stays in view, so focus stays too.
	if (
		isSubmitTab(controller.state) ||
		!target ||
		controller.viewport.sideBySide
	) {
		controller.viewport.followFocus = false;
		refresh(controller);

		return;
	}

	const selected = controller.state.activeOptionIndex;
	let state = controller.state;

	for (let step = 0; step < Math.abs(target.index - selected); step++) {
		state = moveOption(state, target.index > selected ? 1 : -1);
	}

	commitState(controller, state);
}

function handleToggleCurrentOption(controller: AskFlowController) {
	const question = getCurrentQuestion(controller.state);

	if (!question) {
		return;
	}

	commitState(controller, toggleCurrentMultiOption(controller.state));
}

function handleChangeQuestionType(controller: AskFlowController) {
	const question = getCurrentQuestion(controller.state);

	if (!question || isSubmitTab(controller.state)) {
		return;
	}

	const confirmed =
		controller.pendingQuestionTypeChangeQuestionId === question.id;

	const result = cycleCurrentQuestionType(controller.state, { confirmed });
	controller.dismissNotice = result.notice;

	if (result.needsConfirmation) {
		controller.pendingQuestionTypeChangeQuestionId = question.id;
		refresh(controller);

		return;
	}

	clearQuestionTypeChangePending(controller);
	commitState(controller, result.state, { finish: true });
}

function openQuestionNote(controller: AskFlowController) {
	const question = getCurrentQuestion(controller.state);

	if (!question || isSubmitTab(controller.state)) {
		return;
	}

	commitState(
		controller,
		enterQuestionNoteMode(controller.state, question.id),
		{
			syncSelection: false,
		}
	);
}

function openOptionNote(controller: AskFlowController) {
	const question = getCurrentQuestion(controller.state);
	const option = getCurrentOption(controller.state);

	if (
		!(question && option) ||
		option.isCustomOption ||
		isSubmitTab(controller.state)
	) {
		return;
	}

	commitState(
		controller,
		enterOptionNoteMode(controller.state, question.id, option.value),
		{ syncSelection: false }
	);
}

function reportAnswerChange(controller: AskFlowController) {
	if (!(controller.finished || controller.state.completed)) {
		controller.flowOptions.onAnswerChange?.(controller.state);
	}
}

function commitState(
	controller: AskFlowController,
	nextState: AskState,
	options: { finish?: boolean; syncSelection?: boolean } = {}
) {
	if (nextState.activeTabIndex !== controller.state.activeTabIndex) {
		clearFooterNotices(controller);
	}

	controller.suppressAutoInputForSelection = false;
	const previousTab = controller.state.activeTabIndex;
	controller.state = nextState;

	if (options.syncSelection !== false) {
		syncSelection(controller);
	}

	reportAnswerChange(controller);
	controller.state = maybeAutoSubmitState(controller.state, controller.config);
	reportTabChange(controller, previousTab);
	hydrateEditor(controller);
	refresh(controller);

	if (options.finish) {
		maybeFinish(controller);
	}
}

function submitEditor(controller: AskFlowController, value: string) {
	controller.suppressAutoInputForSelection = false;
	const nextState = submitEditorDraft(controller.state, value);
	const previousTab = controller.state.activeTabIndex;

	if (nextState.activeTabIndex !== previousTab) {
		clearFooterNotices(controller);
	}

	controller.state = nextState;
	syncSelection(controller);
	reportAnswerChange(controller);
	controller.state = maybeAutoSubmitState(controller.state, controller.config);
	reportTabChange(controller, previousTab);
	hydrateEditor(controller);
	refresh(controller);
	maybeFinish(controller);
}

/** Every tab change opens the new tab at the top, so a scrolling prompt is read first. */
function reportTabChange(controller: AskFlowController, previousTab: number) {
	if (controller.state.activeTabIndex === previousTab) {
		return;
	}

	Object.assign(controller.viewport, {
		anchorBodyTop: undefined,
		bodyTop: undefined,
		followFocus: false,
		scrollTop: 0,
	});
}

/** Leaves the open editor with its draft saved, then navigates: the path of ↑/↓ and Tab in an empty editor, and of an option tap. */
function commitSavedEditorNavigation(
	controller: AskFlowController,
	navigate: (state: AskState) => AskState
) {
	commitState(controller, navigate(saveEditorState(controller)));
}

function closeEditor(controller: AskFlowController) {
	const nextState = saveEditorState(controller);
	controller.suppressAutoInputForSelection = nextState.view.kind !== "input";
	controller.state = nextState;
	reportAnswerChange(controller);
	refresh(controller);
}

function handleExitFlow(controller: AskFlowController, nextState: AskState) {
	if (!shouldRequestDismissConfirmation(controller)) {
		commitState(controller, nextState, { finish: true });

		return;
	}

	if (shouldDiscardAfterConfirmation(isDirtyDismissPending(controller))) {
		commitState(controller, nextState, { finish: true });

		return;
	}

	controller.dismissNotice = DIRTY_DISMISS_NOTICE;
	refresh(controller);
}

/**
 * The unsaved-answers warning shows, so the next cancel or dismiss discards.
 * Another notice, such as the one after a question-type change, is not it.
 */
function isDirtyDismissPending(controller: AskFlowController): boolean {
	return controller.dismissNotice === DIRTY_DISMISS_NOTICE;
}

function shouldRequestDismissConfirmation(
	controller: AskFlowController
): boolean {
	return shouldConfirmDirtyDismiss({
		config: controller.config,
		state: controller.state,
		editingText: isEditingView(controller.state)
			? controller.editor.getText()
			: "",
	});
}

function clearFooterNotices(controller: AskFlowController) {
	controller.configNotice = undefined;
	controller.dismissNotice = undefined;
}

function clearReviewShortcutPending(controller: AskFlowController) {
	controller.pendingReviewShortcutActionIndex = undefined;
}

function clearQuestionTypeChangePending(controller: AskFlowController) {
	controller.pendingQuestionTypeChangeQuestionId = undefined;
}

function getActiveReviewShortcutHint(
	controller: AskFlowController
): string | undefined {
	if (!(
		isSubmitTab(controller.state) &&
		controller.config.behaviour.doublePressReviewShortcuts
	)) {
		return;
	}

	return getReviewShortcutHint(controller.pendingReviewShortcutActionIndex);
}

function handleReviewShortcutNumber(
	controller: AskFlowController,
	digit: number
): boolean {
	if (!(
		isSubmitTab(controller.state) &&
		controller.config.behaviour.doublePressReviewShortcuts
	)) {
		return false;
	}

	const resolution = resolveReviewShortcutDoublePress(
		digit,
		controller.pendingReviewShortcutActionIndex
	);

	if (resolution.actionIndex === undefined) {
		return false;
	}

	controller.pendingReviewShortcutActionIndex = resolution.pendingActionIndex;

	const nextState = resolution.confirmed
		? applyNumberShortcut(controller.state, digit)
		: {
				...controller.state,
				activeSubmitActionIndex: resolution.actionIndex,
			};

	commitState(controller, nextState, { finish: resolution.confirmed });

	return true;
}

function getFooterNotice(controller: AskFlowController): string | undefined {
	return controller.dismissNotice ?? controller.configNotice;
}

function showSettingsModal(controller: AskFlowController) {
	if (controller.settingsOpen) {
		return;
	}

	controller.settingsOpen = true;
	showAskSettings(controller.ctx, () => {
		setMinimized(controller, true);
	}).finally(() => {
		controller.settingsOpen = false;
		refresh(controller);
	});
}

function refresh(controller: AskFlowController) {
	controller.tui.requestRender();
}

async function notifyCurrentQuestion(
	controller: AskFlowController
): Promise<void> {
	const question = getCurrentQuestion(controller.state);

	if (!question) {
		return;
	}

	await notifyQuestionWaiting(
		controller.config,
		createQuestionWaitingNotification(question),
		controller.flowOptions.exec,
		controller.flowOptions.signal
	);
}

function abortedResult(state: AskState): AskResult {
	return {
		...toAskResult({ ...state, answers: {}, cancelled: true, completed: true }),
		cancelReason: "aborted",
	};
}

function finish(controller: AskFlowController, result: AskResult) {
	if (controller.finished) {
		return;
	}

	controller.finished = true;
	restoreEditorSlot(controller);
	controller.removeAbortListeners();
	controller.remoteFlow?.complete(result);
	controller.done(result);
}

function maybeFinish(controller: AskFlowController) {
	if (controller.state.completed) {
		finish(controller, toAskResult(controller.state));
	}
}

function startRemoteFlow(
	controller: AskFlowController,
	params: AskFlowParams
): RemoteAskFlowHandle | undefined {
	const remote = params.flowOptions.remote;

	if (!remote) {
		return;
	}

	return remote.runtime.startFlow({
		onAbort: () => finish(controller, abortedResult(controller.state)),
		source: remote.source,
		toolCallId: remote.toolCallId,
		title: controller.state.title,
		context: params.context,
		questions: controller.state.questions,
		onSubmit: (response) => submitRemoteResponse(controller, response),
	});
}

function submitRemoteResponse(
	controller: AskFlowController,
	response: RemoteAskResponse
): RemoteAskSubmitResolution {
	const resolution = applyRemoteAskResponse(controller.state, response);

	if (!resolution.ok) {
		return resolution;
	}

	commitState(controller, resolution.state, { finish: true });

	return { ok: true };
}

function hydrateEditor(controller: AskFlowController) {
	controller.editor.setText(getEditorDraft(controller.state));
}

function syncSelection(controller: AskFlowController) {
	if (controller.suppressAutoInputForSelection) {
		return;
	}

	controller.state = syncStateToSelection(controller.state);
}

function saveEditorState(controller: AskFlowController): AskState {
	const text = controller.editor.getText();
	controller.editor.setText("");

	return saveEditorDraft(controller.state, text);
}

function createEditor(
	tui: Tui,
	theme: Theme,
	cwd: string,
	commands: SkillCommands
) {
	const editor = new SkillReferenceEditor(createUnboundedEditorTui(tui), {
		borderColor: (text) => theme.fg("borderMuted", text),
		selectList: getSelectListTheme(),
	});

	editor.setAutocompleteProvider(createAskAutocompleteProvider(cwd, commands));

	return editor;
}
