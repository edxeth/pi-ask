import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { AskConfig } from "../config/schema.ts";
import {
	type FooterKeymapContext,
	getFooterHints,
	type PreviewHintFlags,
} from "../constants/keymaps.ts";
import {
	getScrollBodyWidth,
	WIDE_GRAPHEME_CELLS,
} from "../state/form-layout.ts";
import {
	getCurrentQuestion,
	isQuestionAnswered,
	isSubmitTab,
} from "../state/selectors.ts";
import { wrapText } from "../text.ts";
import type { AskState } from "../types.ts";
import type { Theme } from "./render-types.ts";

export function renderFrameHeader(args: {
	lines: string[];
	state: AskState;
	theme: Theme;
	width: number;
}) {
	const { lines, state, theme, width } = args;
	// Safety guard only: the title and tab rows are wrapped to the width.
	const add = (text = "") => lines.push(truncateToWidth(text, width));

	add(theme.fg("border", "─".repeat(Math.max(1, width))));
	if (state.title) {
		for (const line of wrapText(state.title, Math.max(1, width - 1))) {
			add(` ${theme.fg("accent", theme.bold(line))}`);
		}
		add();
	}
	for (const line of renderTabs(state, theme, width).lines) {
		add(line);
	}
	add();
}

export const MINIMIZE_BUTTON = "[-]";
/** Full-height toggle left of `[-]`: `[^]` grows the form, `[v]` returns it to half height. */
export const MAXIMIZE_BUTTON = "[^]";
export const UNMAXIMIZE_BUTTON = "[v]";

/** Cell ranges of the header buttons in the rows a pinned header returns: `start`/`end` is `[-]`. */
export interface MinimizeButtonRegion {
	end: number;
	/** The full-height toggle, when the row has room for it. */
	maximize?: { end: number; start: number };
	start: number;
	y: number;
}

/** The header's button group: both buttons, or `[-]` alone (a bare `-` under 3 cells) where both do not fit. */
function getButtonLabel(maximized: boolean, room: number): string {
	const both = `${maximized ? UNMAXIMIZE_BUTTON : MAXIMIZE_BUTTON} ${MINIMIZE_BUTTON}`;
	if (room >= visibleWidth(both)) {
		return both;
	}
	return room >= visibleWidth(MINIMIZE_BUTTON) ? MINIMIZE_BUTTON : "-";
}

/**
 * Pinned top of the interactive form: rule, title (minimize button at the
 * right end), tab row (position `n/N` when tabs are hidden). Spacer rows only
 * when the whole form fits.
 */
export function renderPinnedHeader(args: {
	/** The form uses every available row; the toggle shows `[v]`. */
	maximized?: boolean;
	/** Forms under 10 rows drop the top rule. */
	rules?: boolean;
	spacers: boolean;
	state: AskState;
	theme: Theme;
	width: number;
}): {
	button: MinimizeButtonRegion;
	lines: string[];
	/** Title rows after the first, then tab rows after the first: they may scroll. */
	movable: string[];
	/** The rule, the row with the minimize button and the first tab row. */
	pinned: string[];
} {
	const { spacers, state, theme, width } = args;
	const lines =
		args.rules === false
			? []
			: [theme.fg("border", "─".repeat(Math.max(1, width)))];
	const ownRow = hasOwnButtonRow(state, width);
	const label = getButtonLabel(
		!!args.maximized,
		ownRow ? width : Number.POSITIVE_INFINITY
	);
	const labelWidth = visibleWidth(label);
	const buttonX = Math.max(0, width - labelWidth);
	const minimizeWidth = Math.min(labelWidth, visibleWidth(MINIMIZE_BUTTON));
	const button: MinimizeButtonRegion = {
		y: lines.length,
		start: buttonX + labelWidth - minimizeWidth,
		end: buttonX + labelWidth,
		...(labelWidth > visibleWidth(MINIMIZE_BUTTON)
			? {
					maximize: {
						start: buttonX,
						end: buttonX + visibleWidth(MAXIMIZE_BUTTON),
					},
				}
			: {}),
	};
	const pinned = [...lines];
	const movable: string[] = [];
	if (ownRow) {
		const row = `${" ".repeat(buttonX)}${theme.fg("dim", label)}`;
		lines.push(row);
		pinned.push(row);
	}
	const title = renderHeaderTitle(state.title, theme, width, ownRow, label);
	lines.push(...title.pinned, ...title.movable);
	pinned.push(...title.pinned);
	movable.push(...title.movable);
	if (state.title && spacers) {
		lines.push("");
	}
	if (!(state.title || ownRow)) {
		button.y = lines.length;
	}
	const [firstTab = "", ...restTabs] = renderTabRow(
		state,
		theme,
		width,
		state.title || ownRow ? undefined : label
	);
	lines.push(firstTab, ...restTabs);
	pinned.push(firstTab);
	movable.push(...restTabs);
	if (spacers) {
		lines.push("");
	}
	return { button, lines, movable, pinned };
}

/** Under this width a titled form gives the title its whole row (the title would get under half beside the button). */
const NARROW_TITLE_WIDTH = 18;
/** Under this width the minimize button leaves an untitled form's tab row. */
const NARROW_TAB_ROW_WIDTH = 22;

/** A narrow form gives the button a row of its own, so the title and tabs keep the width. */
function hasOwnButtonRow(state: AskState, width: number): boolean {
	return (
		width < NARROW_TITLE_WIDTH || (!state.title && width < NARROW_TAB_ROW_WIDTH)
	);
}

/** Text wrapped with the form's 1-space left margin, dropped on a 1-column row. */
function wrapMargined(text: string, width: number): string[] {
	// The margin goes when it would leave less than a two-cell grapheme.
	const margin = width - 1 >= WIDE_GRAPHEME_CELLS ? " " : "";
	return wrapText(text, Math.max(1, width - margin.length)).map(
		(line) => `${margin}${line}`
	);
}

/**
 * Title rows: beside the button the first stays pinned; under a button row of
 * its own every title row may scroll.
 */
function renderHeaderTitle(
	title: string | undefined,
	theme: Theme,
	width: number,
	ownRow: boolean,
	label: string
): { movable: string[]; pinned: string[] } {
	if (!title) {
		return { movable: [], pinned: [] };
	}
	if (ownRow) {
		return {
			movable: renderScrollingTitleRows(title, theme, width),
			pinned: [],
		};
	}
	const [first = "", ...rest] = renderTitleRows(title, theme, width, label);
	return { movable: rest, pinned: [first] };
}

/** Title rows under a button row of its own: each may scroll, so each wraps to the scroll region's width. */
function renderScrollingTitleRows(
	title: string,
	theme: Theme,
	width: number
): string[] {
	return wrapMargined(title, getScrollBodyWidth(width)).map((line) =>
		line.replace(line.trim(), theme.fg("accent", theme.bold(line.trim())))
	);
}

/** Wrapped title; the header buttons sit at the right end of its first row. */
function renderTitleRows(
	title: string,
	theme: Theme,
	width: number,
	label: string
): string[] {
	const buttonX = Math.max(0, width - visibleWidth(label));
	const titleWidth = Math.max(1, buttonX - 2);
	return wrapText(title, titleWidth).map((line, index) => {
		const text = ` ${theme.fg("accent", theme.bold(line))}`;
		return index === 0
			? fitLine(`${padTo(text, buttonX)}${theme.fg("dim", label)}`, width)
			: fitLine(text, width);
	});
}

/** Tabs, then `n/N` when not every tab fits, then the header buttons when there is no title. */
function renderTabRow(
	state: AskState,
	theme: Theme,
	width: number,
	buttonLabel: string | undefined
): string[] {
	const trailing: string[] = [];
	if (buttonLabel) {
		trailing.push(theme.fg("dim", buttonLabel));
	}
	const trailingWidth = () =>
		trailing.reduce((sum, part) => sum + visibleWidth(part) + 1, 0);
	let tabs = renderTabs(state, theme, Math.max(1, width - trailingWidth()));
	const below: string[] = [];
	if (!tabs.complete) {
		const position = `${Math.min(state.activeTabIndex, state.questions.length) + 1}/${state.questions.length + 1}`;
		if (
			width - trailingWidth() - visibleWidth(position) - 1 >=
			MIN_TAB_TEXT_WIDTH
		) {
			trailing.unshift(theme.fg("dim", position));
			tabs = renderTabs(state, theme, Math.max(1, width - trailingWidth()));
		} else {
			// Too narrow to share the row: the position gets rows of its own.
			below.push(
				...wrapMargined(position, getScrollBodyWidth(width)).map((line) =>
					theme.fg("dim", line)
				)
			);
		}
	}
	const tail = trailing.join(" ");
	const [first = "", ...rest] = tabs.lines;
	return [
		fitLine(
			`${padTo(first, Math.max(0, width - visibleWidth(tail)))}${tail}`,
			width
		),
		...rest.map((line) => fitLine(line, width)),
		...below,
	];
}

/** The active tab alone; rows after the first may scroll, so they wrap to the scroll region's width. */
function renderNarrowTab(
	text: string,
	width: number,
	paint: (line: string) => string
): string[] {
	return wrapMargined(text, getScrollBodyWidth(width)).map(paint);
}

/** Narrowest room for tab text beside its arrows; below it the active tab wraps alone. */
const MIN_TAB_TEXT_WIDTH = 4;

/**
 * Key-hint rows: every hint, wrapped hint by hint to as many rows as needed,
 * with the scroll count right-aligned on the last row. The row layout leaves
 * `reserve` cells for the count, so a changing count never moves a hint.
 */
export function renderHintRows(args: {
	config: AskConfig;
	preview?: PreviewHintFlags;
	reserve?: string;
	scrollCount: string;
	state: AskState;
	theme: Theme;
	width: number;
}): string[] {
	const { config, scrollCount, state, theme, width } = args;
	const hints = config.behaviour.showFooterHints
		? getFooterHints(config, getFooterContext(state), args.preview).map(
				(hint) => hint.text
			)
		: [];
	const rows = wrapHints(hints, width);
	const countWidth = Math.max(
		visibleWidth(scrollCount),
		visibleWidth(args.reserve ?? "")
	);
	// A count wider than the row is left out; the scrollbar still shows the position.
	const reserveWidth = countWidth <= width ? countWidth : 0;
	if (reserveWidth === 0) {
		return rows.map((row) => fitLine(theme.fg("dim", row), width));
	}
	const last = rows.at(-1);
	if (last === undefined || visibleWidth(last) + 1 + reserveWidth > width) {
		rows.push("");
	}
	const lastIndex = rows.length - 1;
	return rows.map((row, index) => {
		const text =
			index === lastIndex
				? `${padTo(row, Math.max(0, width - visibleWidth(scrollCount)))}${scrollCount}`
				: row;
		return fitLine(theme.fg("dim", text), width);
	});
}

/** Joins hints with ` · ` and starts a new row where the next hint does not fit; a hint wider than the row wraps. */
function wrapHints(hints: readonly string[], width: number): string[] {
	const rows: string[] = [];
	const margin = width >= 2 ? " " : "";
	let current = "";
	for (const hint of hints) {
		const next = current ? `${current} · ${hint}` : `${margin}${hint}`;
		if (visibleWidth(next) <= width) {
			current = next;
			continue;
		}
		if (current) {
			rows.push(current);
		}
		const single = `${margin}${hint}`;
		if (visibleWidth(single) <= width) {
			current = single;
			continue;
		}
		const wrapped = wrapMargined(hint, width);
		current = wrapped.pop() ?? "";
		rows.push(...wrapped);
	}
	if (current) {
		rows.push(current);
	}
	return rows;
}

/**
 * Pinned bottom of the interactive form: notices, the key-hint rows when they
 * are pinned, then the rule (dropped on forms under 10 rows).
 */
export function renderPinnedFooter(args: {
	config: AskConfig;
	footerNotice?: string;
	hints?: boolean;
	preview?: PreviewHintFlags;
	reserve?: string;
	rules?: boolean;
	scrollCount: string;
	spacers: boolean;
	state: AskState;
	theme: Theme;
	width: number;
}): string[] {
	const { footerNotice, scrollCount, spacers, theme, width } = args;
	const lines: string[] = [];
	const hintRows =
		args.hints === false ? [] : renderHintRows({ ...args, scrollCount });
	const notice = wrapNotice(footerNotice, width);
	if (spacers && (hintRows.length > 0 || notice.length > 0)) {
		lines.push("");
	}
	for (const line of notice) {
		lines.push(fitLine(theme.fg("warning", line), width));
	}
	lines.push(...hintRows);
	if (args.rules !== false) {
		lines.push(theme.fg("border", "─".repeat(Math.max(1, width))));
	}
	return lines;
}

/** A notice keeps the form's 1-space left margin on every wrapped line. */
export function wrapNotice(
	notice: string | undefined,
	width: number
): string[] {
	if (!notice) {
		return [];
	}
	return wrapMargined(notice, width);
}

function padTo(text: string, width: number): string {
	return `${text}${" ".repeat(Math.max(0, width - visibleWidth(text)))}`;
}

// Safety guard only: every caller passes a row already wrapped or laid out to the width.
function fitLine(text: string, width: number): string {
	return truncateToWidth(text, width, "");
}

export function renderFrameFooter(args: {
	config: AskConfig;
	footerNotice?: string;
	lines: string[];
	preview?: PreviewHintFlags;
	state: AskState;
	theme: Theme;
	width: number;
}) {
	const { config, footerNotice, lines, preview, state, theme, width } = args;
	// Safety guard only: every row below is already wrapped to the width.
	const add = (text = "") => lines.push(truncateToWidth(text, width));
	const footer = renderHintRows({
		config,
		preview,
		scrollCount: "",
		state,
		theme,
		width,
	});
	const noticeLines = wrapNotice(footerNotice, width);
	if (noticeLines.length > 0 || footer.length > 0) {
		add();
		for (const line of noticeLines) {
			add(theme.fg("warning", line));
		}
		for (const line of footer) {
			add(line);
		}
	}
	add(theme.fg("border", "─".repeat(Math.max(1, width))));
}

const TAB_PREFIX = " ← ";
const TAB_SUFFIX = " →";
const TAB_SEPARATOR_WIDTH = visibleWidth(" ");

function renderTabs(
	state: AskState,
	theme: Theme,
	width: number
): { complete: boolean; lines: string[] } {
	const paint = (text: string, active: boolean, answered: boolean) =>
		active
			? theme.bg("selectedBg", theme.fg("text", text))
			: theme.fg(answered ? "success" : "muted", text);
	const tabs = state.questions.map((question, index) => {
		const active = state.activeTabIndex === index;
		const answered = isQuestionAnswered(state, question.id);
		const marker = answered ? "●" : "○";
		const text = ` ${marker} ${question.label} `;
		return {
			width: visibleWidth(text),
			text: `${marker} ${question.label}`,
			wrap: (rowWidth: number) =>
				wrapText(`${marker} ${question.label}`, Math.max(1, rowWidth - 2)).map(
					(line) => paint(` ${line} `, active, answered)
				),
			render: paint(text, active, answered),
		};
	});

	const reviewText = " ☰ Review ";
	const reviewTab = {
		width: visibleWidth(reviewText),
		text: reviewText.trim(),
		wrap: (rowWidth: number) =>
			wrapText(reviewText.trim(), Math.max(1, rowWidth - 2)).map((line) =>
				paint(` ${line} `, isSubmitTab(state), true)
			),
		render: paint(reviewText, isSubmitTab(state), true),
	};
	tabs.push(reviewTab);

	const activeIndex = Math.min(state.activeTabIndex, tabs.length - 1);
	const availableTabWidth = Math.max(
		1,
		width - visibleWidth(TAB_PREFIX) - visibleWidth(TAB_SUFFIX)
	);
	const { start, end } = getVisibleTabRange(
		tabs.map((tab) => tab.width),
		activeIndex,
		availableTabWidth
	);
	const leftArrow = theme.fg("dim", TAB_PREFIX.trimStart());
	const rightArrow = theme.fg("dim", TAB_SUFFIX);
	const activeTab = tabs[activeIndex];
	if (activeTab && availableTabWidth < MIN_TAB_TEXT_WIDTH) {
		// Too narrow for the arrows: the active tab wraps alone.
		return {
			complete: tabs.length === 1,
			lines: renderNarrowTab(activeTab.text, width, (line) =>
				paint(line, true, false)
			),
		};
	}
	// A label wider than the row wraps under the arrows; it is never cut.
	if (activeTab && activeTab.width > availableTabWidth) {
		const [first = "", ...rest] = activeTab.wrap(availableTabWidth);
		const indent = " ".repeat(visibleWidth(TAB_PREFIX));
		return {
			complete: tabs.length === 1,
			lines: [
				`${TAB_PREFIX[0]}${leftArrow}${first}${rightArrow}`,
				...rest.map((line) => `${indent}${line}`),
			],
		};
	}
	const visibleTabs = tabs
		.slice(start, end + 1)
		.map((tab) => tab.render)
		.join(" ");
	return {
		complete: start === 0 && end === tabs.length - 1,
		// Safety guard only: the visible tabs were chosen to fit the width.
		lines: [
			truncateToWidth(
				`${TAB_PREFIX[0]}${leftArrow}${visibleTabs}${rightArrow}`,
				width
			),
		],
	};
}

function getVisibleTabRange(
	widths: number[],
	activeIndex: number,
	availableWidth: number
): { start: number; end: number } {
	if (widths.length === 0) {
		return { start: 0, end: -1 };
	}

	const totalWidth =
		widths.reduce((sum, width) => sum + width, 0) +
		Math.max(0, widths.length - 1) * TAB_SEPARATOR_WIDTH;
	if (totalWidth <= availableWidth) {
		return { start: 0, end: widths.length - 1 };
	}

	const range = { start: activeIndex, end: activeIndex };
	let usedWidth = widths[activeIndex] ?? 0;
	let preferRight = activeIndex <= widths.length - activeIndex - 1;

	while (true) {
		const expansion = getExpandableTab(
			widths,
			range,
			availableWidth,
			usedWidth,
			preferRight
		);
		if (!expansion) {
			return range;
		}
		usedWidth += TAB_SEPARATOR_WIDTH + expansion.width;
		applyTabGrowth(range, expansion.nextIndex, expansion.direction);
		preferRight = !preferRight;
	}
}

function getExpandableTab(
	widths: number[],
	range: { start: number; end: number },
	availableWidth: number,
	usedWidth: number,
	preferRight: boolean
):
	| { direction: "left" | "right"; nextIndex: number; width: number }
	| undefined {
	for (const direction of getGrowthDirections(preferRight)) {
		const nextIndex = getNextTabIndex(range, direction);
		const nextWidth = widths[nextIndex];
		if (
			nextWidth === undefined ||
			usedWidth + TAB_SEPARATOR_WIDTH + nextWidth > availableWidth
		) {
			continue;
		}
		return { direction, nextIndex, width: nextWidth };
	}
	return;
}

function getGrowthDirections(preferRight: boolean): Array<"left" | "right"> {
	return preferRight ? ["right", "left"] : ["left", "right"];
}

function getNextTabIndex(
	range: { start: number; end: number },
	direction: "left" | "right"
): number {
	return direction === "left" ? range.start - 1 : range.end + 1;
}

function applyTabGrowth(
	range: { start: number; end: number },
	nextIndex: number,
	direction: "left" | "right"
) {
	if (direction === "left") {
		range.start = nextIndex;
		return;
	}
	range.end = nextIndex;
}

function getFooterContext(state: AskState): FooterKeymapContext {
	if (state.view.kind === "input") {
		return "input";
	}
	if (state.view.kind === "note") {
		return "note";
	}
	if (isSubmitTab(state)) {
		return "submit";
	}
	return getCurrentQuestion(state)?.type === "multi" ? "multi" : "default";
}
