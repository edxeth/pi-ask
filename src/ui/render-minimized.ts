import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	getMinimizedBarPadding,
	layoutMinimizedBar,
} from "../state/form-layout.ts";
import { isQuestionAnswered } from "../state/selectors.ts";
import type { AskState } from "../types.ts";
import type { Theme } from "./render-types.ts";

/** The minimized form: one highlighted row, no rules. */
export function renderMinimizedBar(args: {
	state: AskState;
	theme: Theme;
	width: number;
}): string[] {
	const { state, theme, width } = args;

	const { button, text } = layoutMinimizedBar({
		answered: state.questions.filter((question) =>
			isQuestionAnswered(state, question.id)
		).length,
		cut: (line, room) => truncateToWidth(line, room, "…"),
		measure: visibleWidth,
		questions: state.questions.length,
		title: state.title,
		width,
	});

	const pad = " ".repeat(getMinimizedBarPadding(width));
	const label = text ? ` ${theme.fg("accent", text)}` : "";

	const gap = Math.max(
		0,
		width - 2 * pad.length - visibleWidth(button) - visibleWidth(label)
	);

	return [
		theme.bg(
			"selectedBg",
			`${pad}${theme.fg("text", button)}${label}${" ".repeat(gap)}${pad}`
		),
	];
}
