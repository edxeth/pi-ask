import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { AskOptionSchema, AskParamsSchema } from "./schema.ts";

export const ASK_TOOL_PROMPT_SNIPPET =
	"Collect user decisions, missing requirements and approvals in a short form";

export const ASK_TOOL_DESCRIPTION =
	"Interactive clarification tool for decisions that need user input. Ask only for the decisions needed now, collect normalized answers, and continue using those answers explicitly instead of guessing. When the user requests a specific decision, ask that question only; do not add other requirements or confirmation questions. The user reads `context` in the chat, then this form, which shows only the prompts, option labels and descriptions and disappears after Submit.";

export const ASK_TOOL_PROMPT_GUIDELINES = [
	"Use `ask_user` for decisions the user owns (scope, behavior, design preferences), missing information only they can supply, and questions or approvals they or the workflow require. Ask 1-3 concise questions. Choose internal names, architecture and implementation yourself unless the user reserves those decisions.",
	"Put each question and its options only in the `ask_user` form, and mark your recommended option there. Put everything that explains only in `context`, not in message text. Never restate a question or list its options in `context` or message text, even when a skill or prompt gives a text format for questions. The user does not see your thinking, tool output, or files.",
	"If a submitted answer or note asks a question or asks for an explanation, answer it in `context` when you ask again, or in message text when you do not. If the user asks only for an explanation, or asks you not to use the form, do not call `ask_user`. If a choice is still needed, use another structured `ask_user` call, not plain-text choices in chat. When prior answers narrow the branch, bundle the next 2-3 related unresolved decisions into one follow-up when possible; ask one at a time only when the next question materially depends on the previous answer.",
] as const;

export const ASK_ELABORATION_INSTRUCTION =
	"First answer the user's note directly using the question and option context; re-ask only the affected question if a choice is still needed.";

const ASK_RECOMMENDED_DESCRIPTION =
	"Optional. Set true on an option you recommend for a grounded reason; give the reason in `context`.";

const ASK_CONTEXT_DESCRIPTION =
	"Required Markdown that the chat shows as your message just above the form: what you found, why each decision matters, why you recommend an option, hints, and the answer to anything the user asked.";

// The tool schema leaves out `value`: preparation derives it from the label.
const toolOptionSchema = {
	...AskOptionSchema,
	required: ["label"],
	properties: {
		label: Type.String({
			description:
				"Required short visible option label shown in the list; a unique machine identifier is derived from this label.",
		}),
		description: AskOptionSchema.properties.description,
		preview: AskOptionSchema.properties.preview,
		recommended: Type.Optional(
			Type.Boolean({ description: ASK_RECOMMENDED_DESCRIPTION })
		),
	},
};

const toolQuestionSchema = {
	...AskParamsSchema.properties.questions.items,
	properties: {
		...AskParamsSchema.properties.questions.items.properties,
		options: {
			...AskParamsSchema.properties.questions.items.properties.options,
			items: toolOptionSchema,
		},
	},
};

// `context` comes first so models write the explanation before the questions, and the chat
// can show it while the call streams.
export const AskToolParamsSchema = {
	...AskParamsSchema,
	required: ["context", "questions"],
	properties: {
		context: Type.String({ description: ASK_CONTEXT_DESCRIPTION }),
		...AskParamsSchema.properties,
		questions: {
			...AskParamsSchema.properties.questions,
			description: "Questions to ask in the interactive clarification flow",
			items: toolQuestionSchema,
		},
	},
};

const CONFIGURATION_DOC_PATH = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"..",
	"docs",
	"configuration.md"
);

export const PI_ASK_CONFIG_PROMPT = `When the user asks to configure, customize, debug, or explain @fasalzein/pi-ask settings or keymaps, first read ${CONFIGURATION_DOC_PATH} and follow it as the source of truth before editing config files.`;
