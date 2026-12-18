import {
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { UI_DIMENSIONS, UI_TEXT } from "../constants/ui.ts";
import { WIDE_GRAPHEME_CELLS } from "../state/form-layout.ts";
import { getAnswer } from "../state/selectors.ts";
import {
	fitIndent,
	getEditorRenderWidth,
	getPreviewRightWidth,
	measurePreviewLeftWidth,
	mergeColumns,
	pushSavedNote,
	pushWrappedText,
	renderEditorBlock,
	renderPreviewPaneContent,
	renderStackedPreviewContent,
} from "./render-helpers.ts";
import type {
	QuestionRenderContext,
	SideBySideBlock,
	Theme,
} from "./render-types.ts";
import {
	buildQuestionScreenModel,
	type OptionDetailModel,
	type OptionRowModel,
} from "./view-models/question.ts";

// Option details (description, recommended line, notes, editors) start under the option label.
const OPTION_SUBTITLE_INDENT = "      ";

export function renderQuestionScreen(context: QuestionRenderContext) {
	const { lines, question, theme, width } = context;
	const model = buildQuestionScreenModel(context);

	pushWrappedText(lines, question.prompt, width, theme, "text", " ", " ");

	if (question.type === "multi") {
		const answer = getAnswer(context.state, question.id);

		const selectedCount =
			(answer?.selected.length ?? 0) +
			(answer?.customSelected && answer.customText?.trim() ? 1 : 0);

		const optionCount = context.options.filter(
			(option) => !option.isCustomOption
		).length;

		pushWrappedText(
			lines,
			`Pick any · ${selectedCount} of ${optionCount} selected`,
			width,
			theme,
			"muted",
			" ",
			" "
		);
	}

	renderQuestionNote(lines, model.questionNote, context);

	if (model.mode === "preview") {
		renderPreviewQuestion(context, model);

		return;
	}

	for (const row of model.rows) {
		const start = lines.length;
		renderStandardOption(lines, row, context);
		context.onOptionRow?.(row.index, start, lines.length);
	}
}

function renderQuestionNote(
	lines: string[],
	questionNote: ReturnType<typeof buildQuestionScreenModel>["questionNote"],
	context: QuestionRenderContext
) {
	lines.push("");

	if (!questionNote) {
		return;
	}

	if (questionNote.kind === "editor") {
		renderEditorWithIndent({
			lines,
			editor: context.editor,
			width: context.width,
			theme: context.theme,
			indent: " ",
			placeholder: questionNote.placeholder,
		});
		lines.push("");

		return;
	}

	pushSavedNote({
		lines,
		note: questionNote.text,
		width: context.width,
		theme: context.theme,
		indent: " ",
	});
	lines.push("");
}

function renderStandardOption(
	lines: string[],
	row: OptionRowModel,
	context: QuestionRenderContext
) {
	if (row.isCustom && row.detail?.kind === "editor") {
		renderInteractiveCustomOption(lines, row, context);

		return;
	}

	pushWrappedText(
		lines,
		formatOptionLabel(row),
		context.width,
		context.theme,
		row.color,
		row.pointer,
		" ".repeat(visibleWidth(row.pointer))
	);
	renderOptionSubtitle(
		lines,
		row.description,
		row.recommended,
		context.width,
		context.theme
	);
	renderOptionDetail(lines, row.detail, context, {
		suppressLeadingGap: !!row.description,
	});
}

function renderPreviewQuestion(
	context: QuestionRenderContext,
	model: ReturnType<typeof buildQuestionScreenModel>
) {
	if (model.mode !== "preview") {
		return;
	}

	const { lines, width, theme } = context;
	// Safety guard only: both layouts wrap every row to the width.
	const add = (text = "") => lines.push(truncateToWidth(text, width));
	const introRows = lines.length;

	const onOptionRow =
		context.onOptionRow &&
		((index: number, start: number, end: number, labelEnd?: number) =>
			context.onOptionRow?.(
				index,
				introRows + start,
				introRows + end,
				labelEnd === undefined ? undefined : introRows + labelEnd
			));

	if (model.previewLayout === "custom") {
		renderPreviewOptionList(model.rows, theme, width, onOptionRow).forEach(add);
	} else if (model.previewLayout === "wide") {
		const start = lines.length;

		const block = renderWidePreviewLayout(
			add,
			model.rows,
			theme,
			width,
			model.selectedOption,
			onOptionRow
		);

		context.onPreviewBlock?.({ layout: "wide", start, ...block });
	} else {
		context.onPreviewBlock?.({ layout: "stacked" });
		renderStackedPreviewLayout(
			add,
			model.rows,
			context,
			model.selectedOption,
			onOptionRow
		);
	}

	renderOptionDetail(lines, model.selectedOptionDetail, context);

	if (
		model.previewLayout !== "custom" ||
		model.selectedOptionDetail?.kind === "editor"
	) {
		context.onPreviewEnd?.(lines.length);
	}
}

function renderWidePreviewLayout(
	add: (text?: string) => void,
	rows: OptionRowModel[],
	theme: Theme,
	width: number,
	selectedOption: ReturnType<typeof buildQuestionScreenModel>["selectedOption"],
	onOptionRow?: QuestionRenderContext["onOptionRow"]
): Omit<SideBySideBlock, "start"> {
	const leftWidth = measurePreviewLeftWidth(rows, width);
	const rightWidth = getPreviewRightWidth(leftWidth, width);
	const optionStarts: number[] = [];
	const focused = { start: 0, end: 0 };

	// The box heading shows the focused description, so the list shows labels only.
	const leftPane = renderPreviewOptionList(
		rows,
		theme,
		leftWidth,
		(index, start, end, labelEnd = end) => {
			optionStarts.push(start);

			// The column window must hold the label's rows only, not its `(recommended)` row.
			if (rows.find((row) => row.index === index)?.selected) {
				Object.assign(focused, { start, end: labelEnd });
			}

			// A tap acts on every row of the option.
			onOptionRow?.(index, start, end);
		},
		false
	);

	const rightPane = renderPreviewPaneContent(selectedOption, theme, rightWidth);

	for (const line of mergeColumns(leftPane, rightPane, leftWidth, width)) {
		add(line);
	}

	return {
		focused,
		left: leftPane,
		leftWidth,
		optionStarts,
		right: rightPane,
		width,
	};
}

function renderStackedPreviewLayout(
	add: (text?: string) => void,
	rows: OptionRowModel[],
	context: QuestionRenderContext,
	selectedOption: ReturnType<typeof buildQuestionScreenModel>["selectedOption"],
	onOptionRow?: QuestionRenderContext["onOptionRow"]
) {
	const { theme, width } = context;
	const leftPane = renderPreviewOptionList(rows, theme, width, onOptionRow);
	leftPane.forEach(add);
	add("");
	// No border when stacked: the content starts at column 1, like the option rows.
	// Narrow rows give the margins back to the preview text.
	const margin = width - 1 >= WIDE_GRAPHEME_CELLS ? " " : "";
	const rightMargin = width > 8 ? UI_DIMENSIONS.contentRightMargin : 0;

	const preview = renderStackedPreviewContent(
		selectedOption,
		theme,
		width - margin.length - rightMargin,
		context.previewPanOffset ?? 0
	);

	for (const line of preview.lines) {
		add(line ? `${margin}${line}` : "");
	}

	if (preview.pan) {
		context.onPreviewPan?.(preview.pan);
	}
}

function renderPreviewOptionList(
	rows: OptionRowModel[],
	theme: Theme,
	width: number,
	onOptionRow?: QuestionRenderContext["onOptionRow"],
	showDescriptions = true
): string[] {
	const lines: string[] = [];

	for (const row of rows) {
		const start = lines.length;
		pushWrappedText(
			lines,
			formatOptionLabel(row),
			width,
			theme,
			row.color,
			row.pointer,
			" ".repeat(visibleWidth(row.pointer))
		);
		const labelEnd = lines.length;
		renderOptionSubtitle(
			lines,
			showDescriptions ? row.description : undefined,
			row.recommended,
			width,
			theme
		);
		onOptionRow?.(row.index, start, lines.length, labelEnd);
	}

	return lines;
}

function renderOptionDetail(
	lines: string[],
	detail: OptionDetailModel | undefined,
	context: QuestionRenderContext,
	options: { indent?: string; suppressLeadingGap?: boolean } = {}
) {
	if (!detail) {
		return;
	}

	const indent = fitIndent(
		options.indent ?? OPTION_SUBTITLE_INDENT,
		context.width
	);

	if (detail.withGap && !options.suppressLeadingGap) {
		lines.push("");
	}

	if (detail.kind === "editor") {
		renderEditorWithIndent({
			lines,
			editor: context.editor,
			width: context.width,
			theme: context.theme,
			indent,
			placeholder: detail.placeholder,
		});

		return;
	}

	if (detail.kind === "saved-note") {
		pushSavedNote({
			lines,
			note: detail.text,
			width: context.width,
			theme: context.theme,
			indent,
		});

		return;
	}

	pushWrappedText(
		lines,
		detail.text,
		context.width,
		context.theme,
		"muted",
		indent,
		indent
	);
}

function renderEditorWithIndent(args: {
	lines: string[];
	editor: QuestionRenderContext["editor"];
	width: number;
	theme: Theme;
	indent: string;
	placeholder: string;
}) {
	const { lines, editor, width, theme, indent, placeholder } = args;
	const fitted = fitIndent(indent, width);
	const room = width - visibleWidth(fitted);

	// Narrow rows give the right margin back to the text.
	const availableWidth = Math.max(
		1,
		room - (room > 8 ? UI_DIMENSIONS.contentRightMargin : 0)
	);

	renderEditorBlock({
		lines,
		// Wrap at the text width inside the background bar, or lines get "...".
		editorLines: editor.render(getEditorRenderWidth(availableWidth)),
		width,
		theme,
		indent: fitted,
		availableWidth,
		placeholder,
		isEmpty: editor.getText().length === 0,
	});
}

function formatOptionLabel(row: OptionRowModel): string {
	return row.isFreeformOnly
		? row.label
		: `${row.index + 1}. ${row.prefix}${row.label}`;
}

function renderInteractiveCustomOption(
	lines: string[],
	row: OptionRowModel,
	context: QuestionRenderContext
) {
	const indent = row.isFreeformOnly ? " " : row.pointer;
	pushWrappedText(
		lines,
		formatOptionLabel(row),
		context.width,
		context.theme,
		row.color,
		indent,
		" ".repeat(visibleWidth(indent))
	);
	renderOptionDetail(lines, row.detail, context, {
		indent: row.isFreeformOnly ? " " : undefined,
	});
}

function renderOptionSubtitle(
	lines: string[],
	description: string | undefined,
	recommended: boolean,
	width: number,
	theme: Theme
) {
	if (!recommended) {
		if (description) {
			pushWrappedText(
				lines,
				description,
				width,
				theme,
				"muted",
				OPTION_SUBTITLE_INDENT,
				OPTION_SUBTITLE_INDENT
			);
		}

		return;
	}

	const text =
		theme.fg("warning", UI_TEXT.recommendedMarker) +
		(description ? theme.fg("muted", ` | ${description}`) : "");

	const indent = fitIndent(OPTION_SUBTITLE_INDENT, width);

	for (const line of wrapTextWithAnsi(
		text,
		Math.max(1, width - visibleWidth(indent))
	)) {
		// Safety guard only: the line is wrapped to the width above.
		lines.push(truncateToWidth(`${indent}${line}`, width));
	}
}
