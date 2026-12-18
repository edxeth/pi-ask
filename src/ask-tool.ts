import type {
	AgentToolUpdateCallback,
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { appendAskPayload } from "./ask-payload-store.ts";
import { holdAskRow, settleAskRow } from "./ask-row-liveness.ts";
import {
	abortedResponse,
	invalidPayloadResponse,
	nonInteractiveResponse,
	renderAskToolCall,
	renderAskToolResult,
	successfulResponse,
	validateToolParams,
} from "./ask-tool-helpers.ts";
import { getAskConfigStore } from "./config/store.ts";
import {
	ASK_TOOL_DESCRIPTION,
	ASK_TOOL_PROMPT_GUIDELINES,
	ASK_TOOL_PROMPT_SNIPPET,
	AskToolParamsSchema,
} from "./prompt-text.ts";
import type { RemoteAskRuntime } from "./remote-ask.ts";
import { runRpcAskFlow } from "./rpc-ask.ts";
import { prepareAskToolArguments } from "./state/normalize.ts";
import { summarizeResult, toAskResult } from "./state/result.ts";
import type { AskParams, AskState } from "./types.ts";
import { runAskFlow } from "./ui/controller.ts";

export function registerAskTool(
	pi: ExtensionAPI,
	remoteAsk?: RemoteAskRuntime,
	shutdownSignal?: AbortSignal
) {
	pi.registerTool({
		executionMode: "sequential",
		// Codemode scripts must not open an interactive prompt the model cannot see.
		exposure: "model-only",
		name: "ask_user",
		label: "Ask User",
		description: ASK_TOOL_DESCRIPTION,
		promptSnippet: ASK_TOOL_PROMPT_SNIPPET,
		promptGuidelines: [...ASK_TOOL_PROMPT_GUIDELINES],
		parameters: AskToolParamsSchema,
		// SAFETY: pi validates the prepared arguments against `parameters` before execute runs;
		// prepareAskToolArguments only reshapes raw arguments and returns unknown.
		prepareArguments: (args) => prepareAskToolArguments(args) as AskParams,
		execute: (toolCallId, params, signal, onUpdate, ctx) =>
			executeAskTool(
				pi,
				toolCallId,
				// SAFETY: pi checked params against AskToolParamsSchema, which requires `questions`;
				// its static type loses `required` because the schema is assembled by spreading.
				params as AskParams,
				signal,
				onUpdate,
				ctx,
				remoteAsk,
				shutdownSignal
			),
		// The call row shows `context` as a message above the tool row, outside pi's tool box.
		renderShell: "self",
		renderCall: renderAskToolCall,
		renderResult: renderAskToolResult,
	});
}

async function executeAskTool(
	pi: Pick<
		ExtensionAPI,
		"appendEntry" | "setLabel" | "exec" | "getCommands" | "events"
	>,
	toolCallId: string,
	params: AskParams,
	signal: AbortSignal | undefined,
	onUpdate: AgentToolUpdateCallback | undefined,
	ctx: ExtensionContext,
	remoteAsk?: RemoteAskRuntime,
	shutdownSignal?: AbortSignal
) {
	// The transcript row stays live until its final result renders (settleAskRow), so it never
	// flashes the look of a closed form before that result arrives. Other modes draw no rows.
	if (ctx.mode === "tui") {
		holdAskRow(toolCallId);
	} else {
		settleAskRow(toolCallId);
	}

	if (signal?.aborted || shutdownSignal?.aborted) {
		return abortedResponse(params);
	}

	const config = await getAskConfigStore().getConfig();

	const validation = validateToolParams(params, {
		presentSingleAsMulti: config.behaviour.presentSingleAsMulti,
	});

	if (!validation.ok) {
		return invalidPayloadResponse(params, validation.issues);
	}

	appendAskPayload(pi, ctx, {
		params,
		source: "tool",
		sourceEntryId: toolCallId,
	});

	if (ctx.mode !== "tui" && !(ctx.mode === "rpc" && ctx.hasUI)) {
		return nonInteractiveResponse(validation.state);
	}

	ctx.ui.setWorkingVisible(false);
	let acceptingUpdates = true;
	let lastAnswers = JSON.stringify(validation.state.answers);

	const reportAnswerChange = (state: AskState) => {
		if (!(acceptingUpdates && onUpdate)) {
			return;
		}

		const result = toAskResult(state);
		const answers = JSON.stringify(result.answers);

		if (answers === lastAnswers) {
			return;
		}

		lastAnswers = answers;
		onUpdate({
			content: [{ type: "text", text: summarizeResult(result) }],
			details: result,
		});
	};

	// DESIGN.md Transcript rows, Form open: the box lists every question as `waiting` from the
	// start. RPC clients receive tool updates, so only the TUI gets this first report.
	if (ctx.mode === "tui" && onUpdate) {
		const result = toAskResult(validation.state);
		onUpdate({
			content: [{ type: "text", text: summarizeResult(result) }],
			details: result,
		});
	}

	try {
		const result =
			ctx.mode === "rpc"
				? await runRpcAskFlow(ctx, params, {
						presentSingleAsMulti: config.behaviour.presentSingleAsMulti,
						remote: remoteAsk,
						signal,
						shutdownSignal,
						toolCallId,
						onAnswerChange: reportAnswerChange,
					})
				: await runAskFlow(ctx, params, {
						shutdownSignal,
						onAnswerChange: reportAnswerChange,
						exec: pi.exec,
						getCommands: () => pi.getCommands(),
						signal,
						remote: remoteAsk
							? { runtime: remoteAsk, source: "tool", toolCallId }
							: undefined,
					});

		return result.cancelReason === "aborted"
			? abortedResponse(params)
			: successfulResponse(result, pi.getCommands(), pi.events);
	} finally {
		acceptingUpdates = false;
		ctx.ui.setWorkingVisible(true);
	}
}
