import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import type {
	AskOption,
	AskParams,
	AskQuestion,
	AskQuestionInput,
	AskValidationIssue,
} from "../types.ts";

interface IssueCollector {
	add: (path: string, message: string) => void;
	issues: AskValidationIssue[];
}

interface ValidationOptions {
	allowFreeform?: boolean;
	presentSingleAsMulti?: boolean;
}

export function normalizeQuestions(
	params: AskParams,
	options: ValidationOptions = {}
): AskQuestion[] {
	const issues = collectValidationIssues(params, options);

	if (issues.length > 0) {
		throw new Error(issues[0]?.message ?? "Invalid ask_user payload");
	}

	return params.questions.map((question, index) =>
		normalizeQuestion(question, index, options)
	);
}

export function collectValidationIssues(
	params: AskParams,
	options: ValidationOptions = {}
): AskValidationIssue[] {
	const collector = createIssueCollector();
	validateQuestions(params.questions, collector, options);

	return collector.issues;
}

/**
 * prepareAskParams for an `ask_user` call. pi converts a number or boolean to the schema's
 * string type before validation, but the call renderer reads the raw argument, so a converted
 * `context` would open a form with no explanation. Dropping it makes validation report it missing.
 */
export function prepareAskToolArguments<Input>(
	input: Input
): Input | Omit<Input, "context"> | PreparedAskArguments {
	if (
		!Value.Check(ArgumentsWithContextSchema, input) ||
		input.context === undefined ||
		Value.Check(StringSchema, input.context)
	) {
		return prepareAskParams(input);
	}

	const rest = { ...input };
	delete rest.context;

	return prepareAskParams(rest);
}

/**
 * Fills what a call may leave out before schema validation: an option label from its value,
 * an option value from its label, and the preview type when every option has preview text.
 * Any other input comes back unchanged.
 */
export function prepareAskParams<Input>(
	input: Input
): Input | PreparedAskArguments {
	if (!Value.Check(ArgumentsWithQuestionsSchema, input)) {
		return input;
	}

	return {
		...input,
		questions: input.questions.map(prepareQuestion),
	};
}

const StringSchema = Type.String();

// Each Type.Object check below accepts a non-null object that is not an array, as the
// record check before it did; the other fields stay unchecked until schema validation.
const ArgumentsWithContextSchema = Type.Object({
	context: Type.Optional(Type.Unknown()),
});

const ArgumentsWithQuestionsSchema = Type.Object({
	questions: Type.Array(Type.Unknown()),
});

/** Arguments with a questions array; validation checks the rest. */
type PreparedAskArguments = Static<typeof ArgumentsWithQuestionsSchema>;

const QuestionWithOptionsSchema = Type.Object({
	options: Type.Array(Type.Unknown()),
	type: Type.Optional(Type.Unknown()),
});

const OptionFieldsSchema = Type.Object({
	label: Type.Optional(Type.Unknown()),
	preview: Type.Optional(Type.Unknown()),
	value: Type.Optional(Type.Unknown()),
});

const OptionWithStringValueSchema = Type.Object({ value: Type.String() });

function prepareQuestion<Question>(question: Question) {
	if (!Value.Check(QuestionWithOptionsSchema, question)) {
		return question;
	}

	const options = question.options.map(prepareOption);

	const used = new Set(
		options.flatMap((option) =>
			Value.Check(OptionWithStringValueSchema, option)
				? [option.value.trim()]
				: []
		)
	);

	const prepared = { ...question };

	// Only a preview question shows option previews. A call that gives every option
	// preview text but omits the type means a preview question.
	if (question.type === undefined && everyOptionHasPreview(options)) {
		prepared.type = "preview";
	}

	prepared.options = options.map((option) => fillOptionValue(option, used));

	return prepared;
}

function everyOptionHasPreview(options: readonly unknown[]): boolean {
	return (
		options.length > 0 &&
		options.every(
			(option) =>
				Value.Check(OptionFieldsSchema, option) &&
				Value.Check(StringSchema, option.preview) &&
				option.preview.trim() !== ""
		)
	);
}

function fillOptionValue<Option>(option: Option, used: Set<string>) {
	if (
		!Value.Check(OptionFieldsSchema, option) ||
		option.value !== undefined ||
		!Value.Check(StringSchema, option.label) ||
		!option.label.trim()
	) {
		return option;
	}

	const base =
		option.label
			.normalize("NFKD")
			// Drop the combining marks NFKD splits off, so "Résumé" becomes "resume".
			.replace(/\p{M}/gu, "")
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-|-$/g, "") || "option";

	let value = base;

	for (let suffix = 2; used.has(value); suffix++) {
		value = `${base}-${suffix}`;
	}

	used.add(value);

	return { ...option, value };
}

function prepareOption<Option>(option: Option) {
	if (!Value.Check(OptionFieldsSchema, option)) {
		return option;
	}

	if (
		option.label !== undefined &&
		!(Value.Check(StringSchema, option.label) && !option.label.trim())
	) {
		return option;
	}

	if (!Value.Check(StringSchema, option.value)) {
		return option;
	}

	const words = option.value.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();

	if (!words) {
		return option;
	}

	return {
		...option,
		label: words.charAt(0).toUpperCase() + words.slice(1),
	};
}

function normalizeQuestion(
	question: AskQuestionInput,
	index: number,
	options: ValidationOptions = {}
): AskQuestion {
	const requestedType = normalizeQuestionType(question.type);

	const presentedType =
		options.presentSingleAsMulti && requestedType === "single"
			? "multi"
			: requestedType;

	const summary: Pick<
		AskQuestion,
		"id" | "label" | "prompt" | "type" | "requestedType" | "presentedType"
	> = {
		id: question.id.trim(),
		label: question.label?.trim() || `Q${index + 1}`,
		prompt: question.prompt.trim(),
		type: presentedType,
	};

	if (presentedType !== requestedType) {
		summary.requestedType = requestedType;
		summary.presentedType = presentedType;
	}

	return {
		...summary,
		required: question.required ?? false,
		options: question.options.map(normalizeOption),
	};
}

function normalizeOption(option: AskOption): AskOption {
	const normalized: AskOption = {
		value: option.value.trim(),
		label: option.label.trim(),
		description: option.description?.trim() || undefined,
		preview: option.preview?.trim() || undefined,
	};

	if (option.recommended !== undefined) {
		normalized.recommended = option.recommended;
	}

	if (option.freeform) {
		normalized.freeform = true;
	}

	return normalized;
}

function validateQuestions(
	questions: AskParams["questions"],
	collector: IssueCollector,
	options: ValidationOptions
) {
	if (questions.length === 0) {
		collector.add("questions", "At least one question is required");

		return;
	}

	const questionIds = new Set<string>();

	for (const [questionIndex, question] of questions.entries()) {
		validateQuestion(question, questionIndex, questionIds, collector, options);
	}
}

function validateQuestion(
	question: AskQuestionInput,
	questionIndex: number,
	questionIds: Set<string>,
	collector: IssueCollector,
	options: ValidationOptions
) {
	const questionNumber = questionIndex + 1;
	const questionPath = `questions[${questionIndex}]`;
	const questionId = question.id?.trim();
	const questionType = normalizeQuestionType(question.type);

	validateQuestionType(
		question.type,
		questionNumber,
		collector,
		`${questionPath}.type`
	);
	assertRequired(
		questionId,
		collector,
		`${questionPath}.id`,
		`Question ${questionNumber}: id is required`
	);
	assertUnique(
		questionIds,
		questionId,
		collector,
		`${questionPath}.id`,
		`Question ${questionNumber}: duplicate question id "${questionId}"`
	);
	assertRequired(
		question.prompt?.trim(),
		collector,
		`${questionPath}.prompt`,
		`Question ${questionNumber}: prompt is required`
	);
	assertHasItems(
		question.options,
		collector,
		`${questionPath}.options`,
		`Question ${questionNumber}: at least one option is required`
	);

	validateFreeformOptions(
		question.options,
		questionNumber,
		collector,
		`${questionPath}.options`,
		options
	);

	const optionValues = new Set<string>();

	for (const [optionIndex, option] of question.options.entries()) {
		validateOption(
			option,
			optionIndex,
			optionValues,
			questionNumber,
			questionType,
			collector,
			`${questionPath}.options[${optionIndex}]`
		);
	}
}

function validateFreeformOptions(
	options: AskOption[],
	questionNumber: number,
	collector: IssueCollector,
	path: string,
	validationOptions: ValidationOptions
) {
	const freeformCount = options.filter((option) => option.freeform).length;

	if (freeformCount === 0) {
		return;
	}

	if (!validationOptions.allowFreeform) {
		collector.add(
			path,
			`Question ${questionNumber}: freeform options are only supported for /answer forms`
		);

		return;
	}

	if (freeformCount > 1 || options.length > 1) {
		collector.add(
			path,
			`Question ${questionNumber}: freeform options must be the only option`
		);
	}
}

function validateOption(
	option: AskOption,
	optionIndex: number,
	optionValues: Set<string>,
	questionNumber: number,
	questionType: AskQuestion["type"],
	collector: IssueCollector,
	optionPath: string
) {
	const optionNumber = optionIndex + 1;
	const prefix = `Question ${questionNumber}, option ${optionNumber}`;

	const optionValue =
		// The tool schema makes the value a string; a caller that skipped it gets an issue.
		Value.Check(StringSchema, option.value) ? option.value.trim() : undefined;

	const optionPreview = option.preview?.trim();

	assertRequired(
		optionValue,
		collector,
		`${optionPath}.value`,
		`${prefix}: value is required`
	);
	assertUnique(
		optionValues,
		optionValue,
		collector,
		`${optionPath}.value`,
		`${prefix}: duplicate option value "${optionValue}"`
	);
	assertRequired(
		option.label?.trim(),
		collector,
		`${optionPath}.label`,
		`${prefix}: label is required`
	);

	if (questionType === "preview") {
		assertRequired(
			optionPreview,
			collector,
			`${optionPath}.preview`,
			`${prefix}: preview questions require preview text for every option; add preview text or use type "single" instead`
		);
	}
}

function normalizeQuestionType(
	value: AskQuestionInput["type"]
): AskQuestion["type"] {
	return value === "multi" || value === "preview" ? value : "single";
}

function validateQuestionType(
	value: AskQuestionInput["type"],
	questionNumber: number,
	collector: IssueCollector,
	path: string
) {
	if (
		value !== undefined &&
		value !== "single" &&
		value !== "multi" &&
		value !== "preview"
	) {
		collector.add(
			path,
			`Question ${questionNumber}: invalid type ${JSON.stringify(value)}; expected "single", "multi", or "preview"`
		);
	}
}

function assertHasItems(
	items: unknown[],
	collector: IssueCollector,
	path: string,
	message: string
) {
	if (items.length === 0) {
		collector.add(path, message);
	}
}

function assertRequired(
	value: string | undefined,
	collector: IssueCollector,
	path: string,
	message: string
) {
	if (!value) {
		collector.add(path, message);
	}
}

function assertUnique(
	seen: Set<string>,
	value: string | undefined,
	collector: IssueCollector,
	path: string,
	message: string
) {
	if (!value) {
		return;
	}

	if (seen.has(value)) {
		collector.add(path, message);

		return;
	}

	seen.add(value);
}

function createIssueCollector(): IssueCollector {
	const issues: AskValidationIssue[] = [];

	return {
		issues,
		add(path, message) {
			issues.push({ path, message });
		},
	};
}
