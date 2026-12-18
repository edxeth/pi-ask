import { visibleWidth } from "@earendil-works/pi-tui";
import { UI_TEXT } from "../constants/ui.ts";
import { wrapText } from "../text.ts";
import type { AskState } from "../types.ts";
import { pushSavedNote, pushWrappedText } from "./render-helpers.ts";
import type { Theme } from "./render-types.ts";
import {
	buildReviewScreenModel,
	type ReviewQuestionModel,
	type ReviewScreenModel,
} from "./view-models/review.ts";

/** An action's rows; `cells` names its cells when the actions share one bar row. */
type RowCallback = (
	index: number,
	start: number,
	end: number,
	cells?: { end: number; start: number }
) => void;

const ACTION_SEPARATOR = " │ ";
const BLOCK_INDENT = "    ";
const ANSWER_INDENT = "      ";

export function renderSubmitScreen(
	lines: string[],
	state: AskState,
	theme: Theme,
	width: number,
	reviewShortcutHint?: string,
	onActionRow?: RowCallback
) {
	const model = buildReviewScreenModel(state);
	const offset = lines.length;
	const actionBar = renderActionBar(model, theme, width);
	lines.push(...actionBar.lines);

	for (const [index, range] of actionBar.ranges.entries()) {
		onActionRow?.(index, offset + range.start, offset + range.end, range.cells);
	}

	lines.push(
		...renderReviewAnswers(model, theme, width),
		...renderReviewShortcutHint(reviewShortcutHint, theme, width)
	);
}

/** Answers under the action bar, after one blank separator row; the whole form scrolls them. */
function renderReviewAnswers(
	model: ReviewScreenModel,
	theme: Theme,
	width: number
): string[] {
	const answers: string[] = [""];

	for (const [index, question] of model.questions.entries()) {
		renderReviewQuestion(answers, question, index, theme, width);

		if (index < model.questions.length - 1) {
			answers.push("");
		}
	}

	return answers;
}

function renderReviewQuestion(
	lines: string[],
	question: ReviewQuestionModel,
	index: number,
	theme: Theme,
	width: number
) {
	pushWrappedText(
		lines,
		question.label,
		width,
		theme,
		"accent",
		` ${theme.fg("dim", `${index + 1}.`)} `,
		BLOCK_INDENT
	);

	// A note-only question stays unanswered, but Elaborate still shows its note.
	if (question.note) {
		pushSavedNote({
			lines,
			note: question.note,
			width,
			theme,
			indent: BLOCK_INDENT,
		});
	}

	if (question.unanswered) {
		pushWrappedText(
			lines,
			UI_TEXT.unanswered,
			width,
			theme,
			"warning",
			BLOCK_INDENT
		);

		return;
	}

	for (const selection of question.selections ?? []) {
		pushWrappedText(
			lines,
			`→ ${selection.label}`,
			width,
			theme,
			"success",
			BLOCK_INDENT,
			ANSWER_INDENT
		);

		if (selection.note) {
			pushSavedNote({
				lines,
				note: selection.note,
				width,
				theme,
				indent: ANSWER_INDENT,
			});
		}
	}

	if (question.answerText) {
		pushWrappedText(
			lines,
			`→ ${question.answerText}`,
			width,
			theme,
			question.isCustomOnly ? "text" : "success",
			BLOCK_INDENT,
			ANSWER_INDENT
		);
	}

	for (const optionNote of question.extraOptionNotes ?? []) {
		pushSavedNote({
			lines,
			note: optionNote.note,
			width,
			theme,
			indent: ANSWER_INDENT,
			label: optionNote.label,
		});
	}
}

/** Rows of one review action, from `start` up to but not including `end`. */
interface ActionRowRange {
	cells?: { end: number; start: number };
	end: number;
	start: number;
}

interface ActionBar {
	lines: string[];
	ranges: ActionRowRange[];
}

/**
 * All actions on one bar row; too narrow for that, each action starts a row
 * of its own and wraps when its label does not fit. Ranges are per action.
 */
function renderActionBar(
	model: ReviewScreenModel,
	theme: Theme,
	width: number
): ActionBar {
	const paint = (text: string, selected: boolean) =>
		selected
			? theme.bg("selectedBg", theme.fg("accent", text))
			: theme.fg("muted", text);

	const items = model.actions.map(({ label, selected }, index) =>
		paint(` ${index + 1} ${label} `, selected)
	);

	const bar = ` ${items.join(theme.fg("dim", ACTION_SEPARATOR))}`;

	if (visibleWidth(bar) <= width) {
		let cell = 1;

		const ranges = items.map((item) => {
			const cells = { start: cell, end: cell + visibleWidth(item) };
			cell = cells.end + visibleWidth(ACTION_SEPARATOR);

			return { start: 0, end: 1, cells };
		});

		return { lines: [bar], ranges };
	}

	const lines: string[] = [];
	const ranges: ActionRowRange[] = [];

	for (const [index, { label, selected }] of model.actions.entries()) {
		const start = lines.length;
		const single = ` ${items[index]}`;

		if (visibleWidth(single) <= width) {
			lines.push(single);
		} else {
			const margin = width >= 2 ? " " : "";

			for (const row of wrapText(
				`${index + 1} ${label}`,
				Math.max(1, width - margin.length)
			)) {
				lines.push(`${margin}${paint(row, selected)}`);
			}
		}

		ranges.push({ start, end: lines.length });
	}

	return { lines, ranges };
}

function renderReviewShortcutHint(
	hint: string | undefined,
	theme: Theme,
	width: number
): string[] {
	const lines: string[] = [];

	if (hint) {
		lines.push("");
		pushWrappedText(lines, hint, width, theme, "dim", " ", " ");
	}

	return lines;
}
