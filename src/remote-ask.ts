import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type {
	AskQuestion,
	AskResult,
	AskSelectedOption,
	AskState,
	AskStateAnswer,
} from "./types.ts";

export const PI_ASK_STARTED_EVENT = "pi-ask:started";
export const PI_ASK_COMPLETED_EVENT = "pi-ask:completed";
export const PI_ASK_SUBMIT_EVENT = "pi-ask:submit";
export const PI_ASK_SUBMIT_RESULT_EVENT = "pi-ask:submit-result";

export type RemoteAskSource =
	| "tool"
	| "answer"
	| "answer:again"
	| "ask:replay"
	| "ask:resume";

export interface RemoteAskAnswer {
	customText?: string;
	note?: string;
	optionNotes?: Record<string, string>;
	values?: string[];
}

/**
 * A submitted response. `answers` should be a `Record<string, RemoteAskAnswer>` and `mode`
 * "submit" or "elaborate"; a bridge can send anything, so applyRemoteAskResponse checks both.
 */
export type RemoteAskResponse =
	| {
			answers: unknown;
			kind: "answer";
			mode?: unknown;
	  }
	| { kind: "cancel" };

export interface RemoteAskStartedEvent {
	/** The ask's explanation, shown before the questions; absent when the ask has none. */
	context?: string;
	createdAt: number;
	flowId: string;
	questions: AskQuestion[];
	source: RemoteAskSource;
	title?: string;
	toolCallId?: string;
	version: 1;
}

export interface RemoteAskCompletedEvent {
	completedAt: number;
	flowId: string;
	result: AskResult;
	source: RemoteAskSource;
	toolCallId?: string;
	version: 1;
}

interface RemoteAskSubmitEvent {
	flowId: string;
	requestId: string;
	response: RemoteAskResponse;
	version: 1;
}

type RemoteAskSubmitError =
	| "flow_not_found"
	| "invalid_answer"
	| "invalid_request";

export type RemoteAskSubmitResultEvent = {
	flowId: string;
	requestId: string;
	version: 1;
} & (
	| { ok: true }
	| { error: RemoteAskSubmitError; message: string; ok: false }
);

interface RemoteAskFlowOptions {
	source: RemoteAskSource;
	toolCallId?: string;
}

interface RemoteAskFlowInput extends RemoteAskFlowOptions {
	context?: string;
	onAbort?: () => void;
	onSubmit: (response: RemoteAskResponse) => RemoteAskSubmitResolution;
	questions: AskQuestion[];
	title?: string;
}

interface ActiveRemoteAskFlow extends RemoteAskFlowInput {
	flowId: string;
}

export type RemoteAskSubmitResolution =
	| { ok: true }
	| { error: RemoteAskSubmitError; message: string; ok: false };

export interface RemoteAskFlowHandle {
	complete: (result: AskResult) => void;
	dispose: () => void;
	flowId: string;
}

export interface RemoteAskRuntime {
	disposeAll: () => void;
	startFlow: (flow: RemoteAskFlowInput) => RemoteAskFlowHandle;
}

type EventBus = ExtensionAPI["events"];

export function createRemoteAskRuntime(events: EventBus): RemoteAskRuntime {
	const activeFlows = new Map<string, ActiveRemoteAskFlow>();

	const unsubscribeSubmit = events.on(PI_ASK_SUBMIT_EVENT, (data) => {
		handleSubmitEvent(
			events,
			activeFlows,
			Value.Check(ReceivedSubmitSchema, data)
				? parseSubmitEvent(data)
				: NON_OBJECT_SUBMIT
		);
	});

	return {
		disposeAll() {
			for (const flow of [...activeFlows.values()]) {
				flow.onAbort?.();
			}

			activeFlows.clear();
			unsubscribeSubmit();
		},
		startFlow(flow) {
			return startRemoteAskFlow(events, activeFlows, flow);
		},
	};
}

function handleSubmitEvent(
	events: EventBus,
	activeFlows: Map<string, ActiveRemoteAskFlow>,
	request: ParsedSubmit
): void {
	if (!request.ok) {
		emitSubmitResult(events, {
			version: 1,
			requestId: request.requestId,
			flowId: request.flowId,
			ok: false,
			error: "invalid_request",
			message: request.message,
		});

		return;
	}

	const event = request.event;
	const flow = activeFlows.get(event.flowId);

	if (!flow) {
		emitSubmitResult(events, failedSubmit(event));

		return;
	}

	emitSubmitResult(events, {
		version: 1,
		requestId: event.requestId,
		flowId: event.flowId,
		...flow.onSubmit(event.response),
	});
}

function startRemoteAskFlow(
	events: EventBus,
	activeFlows: Map<string, ActiveRemoteAskFlow>,
	flow: RemoteAskFlowInput
): RemoteAskFlowHandle {
	const flowId = createFlowId(flow.toolCallId);
	let completed = false;
	activeFlows.set(flowId, { ...flow, flowId });
	const context = flow.context?.trim();
	queueMicrotask(() => {
		if (completed || !activeFlows.has(flowId)) {
			return;
		}

		const header = {
			version: 1,
			flowId,
			toolCallId: flow.toolCallId,
			source: flow.source,
			title: flow.title,
			questions: cloneQuestions(flow.questions),
		} as const;

		const createdAt = Date.now();

		// `context` stays absent, not undefined, when the ask has none.
		events.emit(
			PI_ASK_STARTED_EVENT,
			context
				? ({ ...header, context, createdAt } satisfies RemoteAskStartedEvent)
				: ({ ...header, createdAt } satisfies RemoteAskStartedEvent)
		);
	});

	return {
		flowId,
		complete(result) {
			if (completed) {
				return;
			}

			completed = true;
			activeFlows.delete(flowId);
			events.emit(PI_ASK_COMPLETED_EVENT, {
				version: 1,
				flowId,
				toolCallId: flow.toolCallId,
				source: flow.source,
				result,
				completedAt: Date.now(),
			} satisfies RemoteAskCompletedEvent);
		},
		dispose() {
			if (completed) {
				return;
			}

			activeFlows.delete(flowId);
		},
	};
}

function cloneQuestions(questions: AskQuestion[]): AskQuestion[] {
	return questions.map((question) => ({
		...question,
		options: question.options.map((option) => ({ ...option })),
	}));
}

function emitSubmitResult(
	events: EventBus,
	result: RemoteAskSubmitResultEvent
): void {
	events.emit(PI_ASK_SUBMIT_RESULT_EVENT, result);
}

function failedSubmit(event: RemoteAskSubmitEvent): RemoteAskSubmitResultEvent {
	return {
		version: 1,
		requestId: event.requestId,
		flowId: event.flowId,
		ok: false,
		error: "flow_not_found",
		message: "Ask flow is not active.",
	};
}

export function applyRemoteAskResponse(
	state: AskState,
	response: RemoteAskResponse
): { state: AskState } & RemoteAskSubmitResolution {
	if (response.kind === "cancel") {
		return {
			ok: true,
			state: { ...state, cancelled: true, completed: true },
		};
	}

	const validation = validateAnswerResponse(state, response);

	if (!validation.ok) {
		return { ...validation, state };
	}

	return {
		ok: true,
		state: {
			...state,
			answers: validation.answers,
			activeTabIndex: state.questions.length,
			activeSubmitActionIndex: validation.mode === "elaborate" ? 1 : 0,
			completed: true,
			mode: validation.mode,
			view: { kind: "submit" },
		},
	};
}

interface InvalidAnswer {
	error: "invalid_answer";
	message: string;
	ok: false;
}

const StringSchema = Type.String();
const OptionalStringSchema = Type.Union([Type.String(), Type.Undefined()]);

const OptionalAnswerValuesSchema = Type.Union([
	Type.Array(Type.String()),
	Type.Undefined(),
]);

/**
 * Any object. TypeBox's record check skips keys its key pattern cannot match,
 * such as keys with a line break, so each note is checked on its own.
 */
const ReceivedOptionNotesSchema = Type.Record(Type.String(), Type.Unknown());

const AnswerModeSchema = Type.Union([
	Type.Literal("submit"),
	Type.Literal("elaborate"),
]);

/** Any object; each answer in it is checked after its question id. */
const ReceivedAnswersSchema = Type.Record(Type.String(), Type.Unknown());

/** One received answer: any object, its fields checked in a fixed order. */
const ReceivedAnswerSchema = Type.Object({
	values: Type.Optional(Type.Unknown()),
	customText: Type.Optional(Type.Unknown()),
	note: Type.Optional(Type.Unknown()),
	optionNotes: Type.Optional(Type.Unknown()),
});

type ReceivedAnswer = Static<typeof ReceivedAnswerSchema>;

function validateAnswerResponse(
	state: AskState,
	response: Extract<RemoteAskResponse, { kind: "answer" }>
):
	| {
			answers: Record<string, AskStateAnswer>;
			mode: Static<typeof AnswerModeSchema>;
			ok: true;
	  }
	| InvalidAnswer {
	if (!Value.Check(ReceivedAnswersSchema, response.answers)) {
		return invalidAnswer("Answer response must include an answers object.");
	}

	if (response.mode && !Value.Check(AnswerModeSchema, response.mode)) {
		return invalidAnswer('Answer mode must be "submit" or "elaborate".');
	}

	const answers: Record<string, AskStateAnswer> = {};

	for (const [questionId, answer] of Object.entries(response.answers)) {
		const question = state.questions.find(
			(candidate) => candidate.id === questionId
		);

		if (!question) {
			return invalidAnswer(`Unknown question id "${questionId}".`);
		}

		if (!Value.Check(ReceivedAnswerSchema, answer)) {
			return invalidAnswer(
				`Answer for question "${question.id}" must be an object.`
			);
		}

		const normalized = normalizeRemoteAnswer(question, answer);

		if (!normalized.ok) {
			return normalized;
		}

		answers[questionId] = normalized.answer;
	}

	// A missing or other falsy mode submits.
	const mode = Value.Check(AnswerModeSchema, response.mode)
		? response.mode
		: "submit";

	return { ok: true, answers, mode };
}

function normalizeRemoteAnswer(
	question: AskQuestion,
	answer: ReceivedAnswer
): { answer: AskStateAnswer; ok: true } | InvalidAnswer {
	const parts = parseRemoteAnswerParts(question, answer);

	if (!parts.ok) {
		return parts;
	}

	const selected = normalizeSelectedValues(question, parts.values);

	if (!selected.ok) {
		return selected;
	}

	const optionNotes = normalizeOptionNotes(question, parts.optionNotes);

	if (!optionNotes.ok) {
		return optionNotes;
	}

	const trimmedCustomText = parts.customText?.trim();

	return {
		ok: true,
		answer: {
			selected: selected.selected,
			customSelected: trimmedCustomText ? true : undefined,
			customText: trimmedCustomText ? parts.customText : undefined,
			note: parts.note?.trim() ? parts.note : undefined,
			optionNotes: optionNotes.optionNotes,
		},
	};
}

function parseRemoteAnswerParts(
	question: AskQuestion,
	answer: ReceivedAnswer
):
	| {
			customText?: string | undefined;
			note?: string | undefined;
			ok: true;
			optionNotes?: Record<string, string> | undefined;
			values: string[];
	  }
	| InvalidAnswer {
	if (!Value.Check(OptionalAnswerValuesSchema, answer.values)) {
		return invalidAnswer(
			`Answer values for question "${question.id}" must be strings.`
		);
	}

	const values = answer.values ?? [];

	if (new Set(values).size !== values.length) {
		return invalidAnswer(
			`Answer values for question "${question.id}" must be unique.`
		);
	}

	if (question.type !== "multi" && values.length > 1) {
		return invalidAnswer(
			`Question "${question.id}" accepts only one selected value.`
		);
	}

	if (!Value.Check(OptionalStringSchema, answer.customText)) {
		return invalidAnswer(
			`Custom text for question "${question.id}" must be a string.`
		);
	}

	if (
		answer.customText?.trim() &&
		question.type !== "multi" &&
		values.length > 0
	) {
		return invalidAnswer(
			`Question "${question.id}" cannot combine a selected value and custom text.`
		);
	}

	if (!Value.Check(OptionalStringSchema, answer.note)) {
		return invalidAnswer(
			`Note for question "${question.id}" must be a string.`
		);
	}

	const optionNotesError = invalidAnswer(
		`Option notes for question "${question.id}" must be string values.`
	);

	let optionNotes: Record<string, string> | undefined;

	if (answer.optionNotes !== undefined) {
		if (!Value.Check(ReceivedOptionNotesSchema, answer.optionNotes)) {
			return optionNotesError;
		}

		const checkedNotes: [string, string][] = [];

		for (const [value, note] of Object.entries(answer.optionNotes)) {
			if (!Value.Check(StringSchema, note)) {
				return optionNotesError;
			}

			checkedNotes.push([value, note]);
		}

		// fromEntries defines each key, so a "__proto__" key stays a key.
		optionNotes = Object.fromEntries(checkedNotes);
	}

	return {
		ok: true,
		values,
		customText: answer.customText,
		note: answer.note,
		optionNotes,
	};
}

function normalizeSelectedValues(
	question: AskQuestion,
	values: string[]
): { ok: true; selected: AskSelectedOption[] } | InvalidAnswer {
	const selected: AskSelectedOption[] = [];

	for (const value of values) {
		const optionIndex = question.options.findIndex(
			(option) => option.value === value
		);

		if (optionIndex < 0) {
			return invalidAnswer(
				`Unknown option value "${value}" for question "${question.id}".`
			);
		}

		const option = question.options[optionIndex];
		selected.push({
			value: option.value,
			label: option.label,
			index: optionIndex + 1,
		});
	}

	return { ok: true, selected };
}

function normalizeOptionNotes(
	question: AskQuestion,
	optionNotes: Record<string, string> | undefined
): { ok: true; optionNotes?: Record<string, string> } | InvalidAnswer {
	const entries = Object.entries(optionNotes ?? {}).filter(([, value]) =>
		value.trim()
	);

	for (const [value] of entries) {
		if (!question.options.some((option) => option.value === value)) {
			return invalidAnswer(
				`Unknown option note value "${value}" for question "${question.id}".`
			);
		}
	}

	return {
		ok: true,
		optionNotes: entries.length > 0 ? Object.fromEntries(entries) : undefined,
	};
}

/** A submit event as received: any object, its fields checked in a fixed order. */
const ReceivedSubmitSchema = Type.Object({
	version: Type.Optional(Type.Unknown()),
	requestId: Type.Optional(Type.Unknown()),
	flowId: Type.Optional(Type.Unknown()),
	response: Type.Optional(Type.Unknown()),
});

/** A submitted response as received: any object, its kind checked first. */
const ReceivedResponseSchema = Type.Object({
	kind: Type.Optional(Type.Unknown()),
	answers: Type.Optional(Type.Unknown()),
	mode: Type.Optional(Type.Unknown()),
});

type ParsedSubmit =
	| { event: RemoteAskSubmitEvent; ok: true }
	| { flowId: string; message: string; ok: false; requestId: string };

const NON_OBJECT_SUBMIT: ParsedSubmit = {
	requestId: "",
	flowId: "",
	ok: false,
	message: "Submit event must be an object.",
};

function parseSubmitEvent(
	data: Static<typeof ReceivedSubmitSchema>
): ParsedSubmit {
	const requestId = Value.Check(StringSchema, data.requestId)
		? data.requestId
		: "";

	const flowId = Value.Check(StringSchema, data.flowId) ? data.flowId : "";

	if (data.version !== 1) {
		return {
			requestId,
			flowId,
			ok: false,
			message: "Submit event version must be 1.",
		};
	}

	if (!requestId) {
		return {
			requestId,
			flowId,
			ok: false,
			message: "Submit event requestId is required.",
		};
	}

	if (!flowId) {
		return {
			requestId,
			flowId,
			ok: false,
			message: "Submit event flowId is required.",
		};
	}

	if (!Value.Check(ReceivedResponseSchema, data.response)) {
		return {
			requestId,
			flowId,
			ok: false,
			message: "Submit response must be an object.",
		};
	}

	const response = parseRemoteResponse(data.response);

	if (!response.ok) {
		return { requestId, flowId, ok: false, message: response.message };
	}

	return {
		ok: true,
		event: {
			version: 1,
			requestId,
			flowId,
			response: response.response,
		},
	};
}

function parseRemoteResponse(
	data: Static<typeof ReceivedResponseSchema>
): { ok: true; response: RemoteAskResponse } | { message: string; ok: false } {
	if (data.kind === "cancel") {
		return { ok: true, response: { kind: "cancel" } };
	}

	if (data.kind === "answer") {
		return {
			ok: true,
			response: { kind: "answer", answers: data.answers, mode: data.mode },
		};
	}

	return {
		ok: false,
		message: 'Submit response kind must be "answer" or "cancel".',
	};
}

function invalidAnswer(message: string): InvalidAnswer {
	return { ok: false, error: "invalid_answer", message };
}

function createFlowId(toolCallId?: string): string {
	if (toolCallId) {
		return `tool:${toolCallId}`;
	}

	return `flow:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}
