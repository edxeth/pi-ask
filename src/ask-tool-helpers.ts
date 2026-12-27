import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionContext,
	getMarkdownTheme,
	stripFrontmatter,
	type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Container,
	Markdown,
	Spacer,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import {
	ASK_ELABORATION_INSTRUCTION,
	type AskToolParamsSchema,
} from "./prompt-text.ts";
import {
	isAskRowLive,
	noteAskRowRedraw,
	settleAskRow,
} from "./ask-row-liveness.ts";
import { transcriptRows } from "./result.ts";
import {
	type ResolvedSkill,
	resolveSkillReferences,
	type SkillCommands,
} from "./skill-references.ts";
import { createInitialState } from "./state/create.ts";
import { collectValidationIssues } from "./state/normalize.ts";
import { summarizeResult, toAskResult } from "./state/result.ts";
import { hangingRows, transcriptLines } from "./transcript-layout.ts";
import type { AskParams, AskResult, AskValidationIssue } from "./types.ts";

interface ValidateParamsOptions {
	allowFreeform?: boolean;
	presentSingleAsMulti?: boolean;
}

export function validateParams(
	params: AskParams,
	options: ValidateParamsOptions = {}
):
	| { ok: true; state: ReturnType<typeof createInitialState> }
	| { ok: false; issues: AskValidationIssue[] } {
	const issues = collectValidationIssues(params, options);

	if (issues.length > 0) {
		return { ok: false, issues };
	}

	return {
		ok: true,
		state: createInitialState(params, options),
	};
}

const BLANK_CONTEXT_MESSAGE =
	"Context is required: write the explanation that the chat shows above the form";

/**
 * validateParams for an `ask_user` call, which also requires a non-blank `context`: blank
 * text would leave the user without an explanation. Stored payloads and `/answer` forms have none.
 */
export function validateToolParams(
	params: AskParams,
	options: ValidateParamsOptions
): ReturnType<typeof validateParams> {
	const validation = validateParams(params, options);

	const missingContext = params.context?.trim()
		? []
		: [{ path: "context", message: BLANK_CONTEXT_MESSAGE }];

	if (missingContext.length === 0) {
		return validation;
	}

	return {
		ok: false,
		issues: [...missingContext, ...(validation.ok ? [] : validation.issues)],
	};
}

export function invalidPayloadResponse(
	params: AskParams,
	issues: AskValidationIssue[]
) {
	return {
		content: [{ type: "text" as const, text: formatValidationError(issues) }],
		details: errorResultDetails(params, issues),
		isError: true,
	};
}

const ABORTED_ASK_TEXT =
	"The ask_user form was closed because the run was aborted. No answers were collected.";

export function abortedResponse(params: AskParams) {
	return {
		content: [{ type: "text" as const, text: ABORTED_ASK_TEXT }],
		details: {
			...toAskResult(createInitialState(params)),
			cancelled: true,
			cancelReason: "aborted" as const,
		},
	};
}

export function nonInteractiveResponse(
	state: ReturnType<typeof createInitialState>
) {
	return {
		content: [
			{ type: "text" as const, text: formatNonInteractiveMessage(state) },
		],
		details: {
			...toAskResult(state),
			cancelled: true,
			cancelReason: "ui_unavailable" as const,
		},
	};
}

export function successfulResponse(
	result: AskResult,
	commands: SkillCommands = [],
	events?: ExtensionAPI["events"]
) {
	const texts = Object.values(result.answers).flatMap((answer) => [
		answer.customText ?? "",
		answer.note ?? "",
		...Object.values(answer.optionNotes ?? {}),
	]);

	for (const item of result.elaboration?.items ?? []) {
		texts.push(
			item.note,
			item.answer?.customText ?? "",
			item.answer?.note ?? ""
		);
	}

	const resolvedSkills = result.cancelled
		? []
		: resolveSkillReferences(texts, commands);

	const fallbackSkills = deliverSkills(resolvedSkills, events);

	return {
		content: [
			{
				type: "text" as const,
				text:
					summarizeResult(result) +
					(!result.cancelled && result.mode === "elaborate"
						? `\n${ASK_ELABORATION_INSTRUCTION}`
						: "") +
					(fallbackSkills.length ? `\n\n${fallbackSkills.join("\n\n")}` : ""),
			},
		],
		details: resolvedSkills.length ? { ...result, resolvedSkills } : result,
	};
}

const SKILL_API_CHANNEL = "pi-better-skills:request";

function deliverSkills(
	skills: ResolvedSkill[],
	events?: ExtensionAPI["events"]
): string[] {
	if (skills.length === 0) {
		return [];
	}

	let available = false;

	const onProbeReply: EventHandler = (reply) => {
		if (Value.Check(ProbeReplySchema, reply) && reply.versions.includes(1)) {
			available = true;
		}
	};

	events?.emit(SKILL_API_CHANNEL, {
		version: 1,
		operation: "probe",
		reply: onProbeReply,
	});
	const delivered = new Set<string>();

	const onDeliverReply: EventHandler = (reply) => {
		if (!Value.Check(DeliverReplySchema, reply)) {
			return;
		}

		for (const outcome of reply.outcomes) {
			if (Value.Check(DeliveredOutcomeSchema, outcome)) {
				delivered.add(outcome.name);
			}
		}
	};

	if (available) {
		events?.emit(SKILL_API_CHANNEL, {
			version: 1,
			operation: "deliver",
			names: skills.map(({ name }) => name),
			reply: onDeliverReply,
		});
	}

	return skills.flatMap(({ name, path }) => {
		if (delivered.has(name)) {
			return [];
		}

		try {
			const body = stripFrontmatter(readFileSync(path, "utf-8")).trim();

			return [
				`<skill name="${name}" location="${path}">\nReferences are relative to ${dirname(path)}.\n\n${body}\n</skill>`,
			];
		} catch {
			// A stale command path must not discard the submitted answers.
			return [];
		}
	});
}

/** The pi event-bus handler type: the skill API calls `reply` with data this extension decodes. */
type EventHandler = Parameters<ExtensionAPI["events"]["on"]>[1];

const ProbeReplySchema = Type.Object({
	version: Type.Literal(1),
	operation: Type.Literal("probe"),
	available: Type.Literal(true),
	versions: Type.Array(Type.Unknown()),
});

const DeliverReplySchema = Type.Object({
	version: Type.Literal(1),
	operation: Type.Literal("deliver"),
	outcomes: Type.Array(Type.Unknown()),
});

const DeliveredOutcomeSchema = Type.Object({
	name: Type.String(),
	status: Type.Union([
		Type.Literal("delivered"),
		Type.Literal("already-resident"),
	]),
});

type ToolTheme = ExtensionContext["ui"]["theme"];

/** The background tokens of pi's tool rows. */
type ToolRowBg = "toolPendingBg" | "toolSuccessBg" | "toolErrorBg";

/** What pi's tool render context says about the row; tests pass only what a case needs. */
interface ToolRowState {
	/** False while pi still streams the call's arguments; pi 0.99 and later pass it. */
	argsComplete?: boolean;
	/** Redraws this tool row. */
	invalidate?: () => void;
	isError: boolean;
	isPartial: boolean;
	/** pi's outputPad setting; hosts from before that setting pass none. */
	outputPad?: number;
	/** State pi shares between the call and the result renders of one row. */
	state?: AskRowState;
	toolCallId?: string;
}

/** What the result render tells the call render of the same row. */
interface AskRowState {
	hasResult?: boolean;
}

// pi pads tool rows by its outputPad setting. Hosts from before that setting pad by one
// column and pass no outputPad.
const LEGACY_OUTPUT_PAD = 1;

function outputPad(state: ToolRowState): number {
	return state.outputPad ?? LEGACY_OUTPUT_PAD;
}

/**
 * The background of the row's box: the result's state once the result is final, pending while
 * the call is live in this pi process, and none otherwise. pi's HTML exporter and the rows it
 * rebuilds from a session report a partial call the same way, so an export never shows a
 * finished call as running.
 */
function rowBackground(state: ToolRowState): ToolRowBg | undefined {
	if (!state.isPartial) {
		return state.isError ? "toolErrorBg" : "toolSuccessBg";
	}

	return isAskRowLive(state.toolCallId) ? "toolPendingBg" : undefined;
}

/** Which tinted blank rows a part of the box draws: the call's top, the last part's bottom. */
interface BoxEdges {
	bottom: boolean;
	top: boolean;
}

/**
 * Part of the box that pi's default tool shell draws: `outputPad` columns on each side and the
 * row background, decided when the part renders, so the open form's state is current. A part
 * with no background has no box: no blank rows, only the left padding.
 */
class AskBoxPart implements Component {
	private readonly lines: (width: number) => string[];
	private readonly look: () => { bg: ToolRowBg | undefined; edges: BoxEdges };
	private readonly pad: number;
	private readonly theme: ToolTheme;

	constructor(
		theme: ToolTheme,
		pad: number,
		look: () => { bg: ToolRowBg | undefined; edges: BoxEdges },
		lines: (width: number) => string[]
	) {
		this.theme = theme;
		this.pad = pad;
		this.look = look;
		this.lines = lines;
	}

	render(width: number): string[] {
		const { bg, edges } = this.look();
		const pad = Math.max(0, Math.min(this.pad, Math.floor((width - 1) / 2)));
		const inner = Math.max(1, width - pad * 2);
		const margin = " ".repeat(pad);
		const content = this.lines(inner).map((line) => margin + line);

		if (!bg) {
			return content;
		}

		const rows = [
			...(edges.top ? [""] : []),
			...content,
			...(edges.bottom ? [""] : []),
		];

		return rows.map((row) =>
			this.theme.bg(
				bg,
				row + " ".repeat(Math.max(0, width - visibleWidth(row)))
			)
		);
	}

	invalidate(): void {
		// Every render reads the row state again; nothing is cached.
	}
}

// The zone markers pi puts around its own user and assistant messages.
const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07\x1b]133;C\x07";

/**
 * The call's `context` as a message, with a blank row below it. pi's fullscreen keys for the
 * previous and next message stop at rows that start with the zone start marker. pi leaves the
 * markers off an assistant message with a tool call, so without these the keys skip the context.
 */
class AskContextMessage extends Container {
	constructor(context: string, pad: number) {
		super();
		this.addChild(new Markdown(context, pad, 0, getMarkdownTheme()));
		this.addChild(new Spacer(1));
	}

	override render(width: number): string[] {
		// pi may share a container's rows between frames, so they are copied, not changed.
		const rows = super.render(width);
		const last = rows.length - 1;

		return rows.map((row, index) => {
			if (index === 0) {
				return OSC133_ZONE_START + row;
			}

			return index === last ? OSC133_ZONE_END + row : row;
		});
	}
}

/**
 * ask_user draws its own rows (`renderShell: "self"`): the call's `context` renders as a
 * message, then the box with the header row. The box ends below the header until a result
 * continues it.
 */
export function renderAskToolCall(
	params: AskToolCallArgs,
	theme: ToolTheme,
	state: ToolRowState
) {
	const pad = outputPad(state);
	noteAskRowRedraw(state.toolCallId, state.invalidate);

	const header = new AskBoxPart(
		theme,
		pad,
		() => ({
			bg: rowBackground(state),
			edges: { top: true, bottom: !state.state?.hasResult },
		}),
		(width) => hangingRows(askToolCallText(params, theme), width, 2, "")
	);

	// pi renders streamed arguments before it validates them.
	const context = Value.Check(StringSchema, params.context)
		? params.context.trim()
		: "";

	if (!context) {
		return header;
	}

	const rows = new Container();
	rows.addChild(new AskContextMessage(context, pad));
	rows.addChild(header);

	return rows;
}

/** The arguments pi passes to renderCall, possibly partial while the call streams. */
type AskToolCallArgs = Static<typeof AskToolParamsSchema>;

const StringSchema = Type.String();

/**
 * The header of an `ask_user` call: `▸ Ask`, the title and the question count. It does not
 * depend on the result; while no question has streamed yet it is `▸ Ask` alone.
 */
export function askToolCallText(
	params: AskToolCallArgs,
	theme: ToolTheme
): string {
	const header = theme.fg("toolTitle", `▸ ${theme.bold("Ask")}`);
	const count = Array.isArray(params.questions) ? params.questions.length : 0;

	if (count === 0) {
		return header;
	}

	const questions = `${count} question${count === 1 ? "" : "s"}`;

	const title = Value.Check(StringSchema, params.title)
		? params.title.replace(/\s+/g, " ").trim()
		: "";

	return title
		? `${header} ${theme.fg("accent", theme.bold(title))}${theme.fg("dim", ` · ${questions}`)}`
		: `${header} ${theme.fg("muted", questions)}`;
}

interface AskToolResultView {
	content: Array<{ type?: string; text?: string }>;
	details?: AskResult;
}

/** The result rows continue the header's box and close it with its bottom blank row. */
export function renderAskToolResult(
	result: AskToolResultView,
	_options: ToolRenderResultOptions,
	theme: ToolTheme,
	state: ToolRowState
) {
	if (state.state) {
		state.state.hasResult = true;
	}

	if (!state.isPartial) {
		settleAskRow(state.toolCallId);
	}

	return new AskBoxPart(
		theme,
		outputPad(state),
		() => ({
			bg: rowBackground(state),
			edges: { top: false, bottom: true },
		}),
		(width) =>
			askToolResultRows(
				result,
				theme,
				width,
				state.isPartial && isAskRowLive(state.toolCallId)
			)
	);
}

/**
 * The transcript rows of an `ask_user` result within `width`; pi's raw text when schema
 * validation failed. `formOpen`: unanswered questions still wait for the user.
 */
export function askToolResultRows(
	result: AskToolResultView,
	theme: ToolTheme,
	width: number,
	formOpen: boolean
): string[] {
	const details = result.details;

	if (!(details && Array.isArray(details.questions))) {
		const text = result.content[0];

		return hangingRows(
			theme.fg("muted", text?.type === "text" ? (text.text ?? "") : ""),
			width,
			0
		);
	}

	return transcriptLines(transcriptRows(details), theme, width, formOpen);
}

function errorResultDetails(
	params: AskParams,
	issues: AskValidationIssue[]
): AskResult {
	return {
		title: params.title,
		cancelled: true,
		cancelReason: "invalid_input",
		mode: "submit",
		questions: [],
		answers: {},
		error: {
			kind: "invalid_input",
			issues,
		},
	};
}

function formatValidationError(issues: AskValidationIssue[]): string {
	return [
		"Invalid ask_user payload:",
		...issues.map((issue) => `- ${issue.path}: ${issue.message}`),
	].join("\n");
}

function formatNonInteractiveMessage(
	state: ReturnType<typeof createInitialState>
): string {
	const lines = [
		"Needs user input: ask_user requires interactive TUI mode.",
		"Run same tool call in interactive TUI mode, or ask user these questions manually:",
	];

	for (const [index, question] of state.questions.entries()) {
		lines.push(`${index + 1}. ${question.label}: ${question.prompt}`);

		for (const option of question.options) {
			lines.push(`   - ${option.label} [${option.value}]`);
		}

		lines.push("   - Type your own [custom]");
	}

	lines.push(
		"details.questions contains normalized pending questions. details.answers stays empty until user responds."
	);

	return lines.join("\n");
}
