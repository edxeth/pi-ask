import { visibleWidth } from "@earendil-works/pi-tui";
import type { AskConfig } from "../config/schema.ts";
import { formatKeybindingLabel } from "../constants/keymaps.ts";
import {
	getMinimizedBarPadding,
	layoutMinimizedBar,
} from "../state/form-layout.ts";
import { isQuestionAnswered } from "../state/selectors.ts";
import type { AskState } from "../types.ts";
import type { Theme } from "./render-types.ts";

/** The minimized form: one highlighted row, no rules. */
export function renderMinimizedBar(args: {
	config: AskConfig;
	state: AskState;
	theme: Theme;
	width: number;
}): string[] {
	const { config, state, theme, width } = args;
	const key = config.keymaps.global.minimize[0];
	const lines = layoutMinimizedBar({
		answered: state.questions.filter((question) =>
			isQuestionAnswered(state, question.id)
		).length,
		keyLabel: key ? formatKeybindingLabel(key) : "",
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
