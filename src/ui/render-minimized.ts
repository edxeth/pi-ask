import { visibleWidth } from "@earendil-works/pi-tui";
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
	const lines = layoutMinimizedBar({
		answered: state.questions.filter((question) =>
			isQuestionAnswered(state, question.id)
		).length,
		measure: visibleWidth,
		questions: state.questions.length,
		title: state.title,
		width,
	});
	const pad = " ".repeat(getMinimizedBarPadding(width));
	return lines.map(({ left, right }) => {
		const gap = Math.max(
			0,
			width - 2 * pad.length - visibleWidth(left) - visibleWidth(right)
		);
		const text = `${pad}${theme.fg("accent", left)}${" ".repeat(gap)}${theme.fg("text", right)}${pad}`;
		return theme.bg("selectedBg", text);
	});
}
