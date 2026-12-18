import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Value } from "typebox/value";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import { getAskConfigStore } from "../src/config/store.ts";
import {
	applyRemoteAskResponse,
	createRemoteAskRuntime,
	PI_ASK_COMPLETED_EVENT,
	PI_ASK_STARTED_EVENT,
	PI_ASK_SUBMIT_EVENT,
	PI_ASK_SUBMIT_RESULT_EVENT,
	type RemoteAskStartedEvent,
} from "../src/remote-ask.ts";
import { createInitialState } from "../src/state/create.ts";
import type { AskParams } from "../src/types.ts";
import { runAskFlow } from "../src/ui/controller.ts";
import {
	type CustomFactory,
	type FormInput,
	firstRemoteAskEvent,
	formInput,
	inputOnlyTui,
	noKeybindings,
	plainTheme,
	RecordingEventBus,
	StartedFlowSchema,
} from "./pi-host-fakes.ts";

type AskFlowRemote = Parameters<typeof runAskFlow>[2]["remote"];

/** A TUI context whose ui.custom opens the ask form with fakes and hands it to onOpen. */
function formContext(
	onOpen: (form: FormInput) => void = () => {
		// The caller does not drive the form.
	}
): ExtensionContext {
	const ctx = {
		cwd: process.cwd(),
		mode: "tui" as const,
		ui: {
			custom(factory: CustomFactory) {
				return new Promise((resolve) => {
					onOpen(
						formInput(
							factory(inputOnlyTui(), plainTheme(), noKeybindings(), resolve)
						)
					);
				});
			},
		},
	};

	// SAFETY: runAskFlow reads only mode, cwd and ui.custom from the context, and
	// ui.setStatus only when it is present.
	return ctx as ExtensionContext;
}

test("remote bridge uses fork-scoped channels", () => {
	assert.equal(PI_ASK_STARTED_EVENT, "pi-ask:started");
	assert.equal(PI_ASK_COMPLETED_EVENT, "pi-ask:completed");
	assert.equal(PI_ASK_SUBMIT_EVENT, "pi-ask:submit");
	assert.equal(PI_ASK_SUBMIT_RESULT_EVENT, "pi-ask:submit-result");
});

const UNKNOWN_APPROVE_VALUE_RE = /Unknown option value "approve"/;

test("remote answer response validates and serializes explicit option values", () => {
	const state = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [
					{ value: "yes", label: "Yes" },
					{ value: "no", label: "No" },
				],
			},
		],
	});

	const result = applyRemoteAskResponse(state, {
		kind: "answer",
		answers: {
			decision: { values: ["yes"], note: "ship it" },
		},
	});

	assert.equal(result.ok, true);
	assert.equal(result.state.completed, true);
	assert.deepEqual(result.state.answers.decision, {
		selected: [{ value: "yes", label: "Yes", index: 1 }],
		note: "ship it",
		customSelected: undefined,
		customText: undefined,
		optionNotes: undefined,
	});
});

test("remote answer response replaces stale UI answers", () => {
	const state = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [{ value: "yes", label: "Yes" }],
			},
			{
				id: "stale",
				prompt: "Old answer?",
				options: [{ value: "old", label: "Old" }],
			},
		],
	});

	state.answers.stale = {
		selected: [{ value: "old", label: "Old", index: 1 }],
	};

	const result = applyRemoteAskResponse(state, {
		kind: "answer",
		answers: { decision: { values: ["yes"] } },
	});

	assert.equal(result.ok, true);
	assert.deepEqual(Object.keys(result.state.answers), ["decision"]);
});

test("remote answer response rejects guessed or unknown option values", () => {
	const state = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [{ value: "yes", label: "Yes" }],
			},
		],
	});

	const result = applyRemoteAskResponse(state, {
		kind: "answer",
		answers: { decision: { values: ["approve"] } },
	});

	assert.equal(result.ok, false);
	assert.equal(result.error, "invalid_answer");
	assert.match(result.message, UNKNOWN_APPROVE_VALUE_RE);
	assert.equal(result.state.completed, false);
});

// Contract: a malformed answer is rejected with invalid_answer, never thrown.
test("remote answer response rejects a non-string option note under any key", () => {
	const state = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [{ value: "yes", label: "Yes" }],
			},
		],
	});

	for (const key of ["yes", "line\nbreak", "carriage\rreturn", "\u2028"]) {
		const result = applyRemoteAskResponse(state, {
			kind: "answer",
			answers: { decision: { optionNotes: { [key]: 123 } } },
		});

		assert.equal(result.ok, false, `key ${JSON.stringify(key)}`);
		assert.equal(result.error, "invalid_answer");
		assert.equal(
			result.message,
			'Option notes for question "decision" must be string values.'
		);
	}
});

test("remote cancel completes the flow as cancelled", () => {
	const state = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [{ value: "yes", label: "Yes" }],
			},
		],
	});

	const result = applyRemoteAskResponse(state, { kind: "cancel" });

	assert.equal(result.ok, true);
	assert.equal(result.state.completed, true);
	assert.equal(result.state.cancelled, true);
});

test("started event questions are cloned", async () => {
	const bus = new RecordingEventBus();
	const remoteAsk = createRemoteAskRuntime(bus);

	const questions = createInitialState({
		questions: [
			{
				id: "decision",
				prompt: "Proceed?",
				options: [{ value: "yes", label: "Yes", recommended: true }],
			},
		],
	}).questions;

	remoteAsk.startFlow({
		source: "tool",
		questions,
		onSubmit: () => ({ ok: true }),
	});
	await new Promise((resolve) => setImmediate(resolve));

	const started = firstRemoteAskEvent(bus, PI_ASK_STARTED_EVENT);
	assert(started);

	assert.equal(started.questions[0].options[0].recommended, true);
	started.questions[0].options[0].label = "Mutated";
	started.questions[0].options[0].recommended = false;

	assert.equal(questions[0].options[0].label, "Yes");
	assert.equal(questions[0].options[0].recommended, true);
});

test("remote runtime disposes active flows and submit listener", () => {
	const bus = new RecordingEventBus();
	const remoteAsk = createRemoteAskRuntime(bus);
	let submitCalls = 0;

	const flow = remoteAsk.startFlow({
		source: "tool",
		questions: createInitialState({
			questions: [
				{
					id: "decision",
					prompt: "Proceed?",
					options: [{ value: "yes", label: "Yes" }],
				},
			],
		}).questions,
		onSubmit: () => {
			submitCalls += 1;

			return { ok: true };
		},
	});

	remoteAsk.disposeAll();

	bus.emit(PI_ASK_SUBMIT_EVENT, {
		version: 1,
		requestId: "request-1",
		flowId: flow.flowId,
		response: {
			kind: "answer",
			answers: { decision: { values: ["yes"] } },
		},
	});

	assert.equal(submitCalls, 0);
	assert.equal(
		bus.events.some((event) => event.channel === PI_ASK_SUBMIT_RESULT_EVENT),
		false
	);
});

test(
	"disposing remote flows closes an open command flow",
	{
		timeout: 2000,
	},
	async () => {
		const bus = new RecordingEventBus();
		const remoteAsk = createRemoteAskRuntime(bus);

		let opened: () => void = () => {
			/* wait for the custom UI */
		};

		const opening = new Promise<void>((resolve) => {
			opened = resolve;
		});

		const resultPromise = runAskFlow(
			formContext(() => opened()),
			{
				questions: [
					{
						id: "decision",
						prompt: "Proceed?",
						options: [{ value: "yes", label: "Yes" }],
					},
				],
			},
			{
				exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false }),
				remote: { runtime: remoteAsk, source: "answer" },
			}
		);

		await opening;
		remoteAsk.disposeAll();
		const result = await resultPromise;
		assert.equal(result.cancelReason, "aborted");
		assert.equal(
			bus.events.filter((event) => event.channel === PI_ASK_COMPLETED_EVENT)
				.length,
			1
		);
	}
);

test("remote submit resolves an active ask flow and emits lifecycle events", async () => {
	getAskConfigStore().setConfig({
		...DEFAULT_ASK_CONFIG,
		notifications: { ...DEFAULT_ASK_CONFIG.notifications, enabled: false },
	});
	const bus = new RecordingEventBus();
	const remoteAsk = createRemoteAskRuntime(bus);
	let component: FormInput | undefined;

	bus.on(PI_ASK_STARTED_EVENT, (data) => {
		assert(Value.Check(StartedFlowSchema, data));
		bus.emit(PI_ASK_SUBMIT_EVENT, {
			version: 1,
			requestId: "request-1",
			flowId: data.flowId,
			response: {
				kind: "answer",
				answers: { decision: { values: ["yes"] } },
			},
		});
	});

	const result = await runAskFlow(
		formContext((form) => {
			component = form;
		}),
		{
			questions: [
				{
					id: "decision",
					prompt: "Proceed?",
					options: [
						{ value: "yes", label: "Yes" },
						{ value: "no", label: "No" },
					],
				},
			],
		},
		{
			exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false }),
			remote: { runtime: remoteAsk, source: "tool", toolCallId: "call-1" },
		}
	);

	assert(component);
	assert.deepEqual(result.answers.decision, {
		values: ["yes"],
		labels: ["Yes"],
		indices: [1],
		customText: undefined,
		note: undefined,
		optionNotes: undefined,
	});

	const started = firstRemoteAskEvent(bus, PI_ASK_STARTED_EVENT);
	assert(started);

	assert.equal(started.flowId, "tool:call-1");
	assert.equal(started.source, "tool");
	assert.equal(started.questions[0]?.id, "decision");

	const submitResult = firstRemoteAskEvent(bus, PI_ASK_SUBMIT_RESULT_EVENT);
	assert(submitResult);

	assert.equal(submitResult.ok, true);

	const completed = firstRemoteAskEvent(bus, PI_ASK_COMPLETED_EVENT);
	assert(completed);

	assert.equal(completed.flowId, "tool:call-1");
	assert.equal(completed.result.cancelled, false);

	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);
});

async function startedEventFor(
	params: AskParams,
	remote: Omit<NonNullable<AskFlowRemote>, "runtime">
): Promise<RemoteAskStartedEvent> {
	const bus = new RecordingEventBus();
	const remoteAsk = createRemoteAskRuntime(bus);
	bus.on(PI_ASK_STARTED_EVENT, (data) => {
		assert(Value.Check(StartedFlowSchema, data));
		bus.emit(PI_ASK_SUBMIT_EVENT, {
			version: 1,
			requestId: "request-1",
			flowId: data.flowId,
			response: { kind: "cancel" },
		});
	});
	await runAskFlow(formContext(), params, {
		exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false }),
		remote: { runtime: remoteAsk, ...remote },
	});

	const started = firstRemoteAskEvent(bus, PI_ASK_STARTED_EVENT);

	assert(started, "expected a started event");

	return started;
}

const decisionQuestions: AskParams["questions"] = [
	{
		id: "decision",
		prompt: "Proceed?",
		options: [{ value: "yes", label: "Yes" }],
	},
];

test("started event carries the tool call context for remote clients", async () => {
	const started = await startedEventFor(
		{
			context: "  Yes keeps the current plan.  ",
			questions: decisionQuestions,
		},
		{ source: "tool", toolCallId: "call-1" }
	);

	assert.equal(started.context, "Yes keeps the current plan.");
});

test("started event omits context when the ask has none", async () => {
	const replayed = await startedEventFor(
		{ questions: decisionQuestions },
		{ source: "ask:replay" }
	);

	const blank = await startedEventFor(
		{ context: "   ", questions: decisionQuestions },
		{ source: "tool", toolCallId: "call-2" }
	);

	assert.equal("context" in replayed, false);
	assert.equal("context" in blank, false);
});
