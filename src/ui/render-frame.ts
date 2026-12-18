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
import type { TapAction, Theme } from "./render-types.ts";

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

const MINIMIZE_BUTTON = "[-]";

/** Full-height toggle at the right end of the header row: `[^]` grows the form, `[v]` returns it to half height. */
const MAXIMIZE_BUTTON = "[^]";
const UNMAXIMIZE_BUTTON = "[v]";

/** Cell ranges of the header buttons in the rows a pinned header returns: `start`/`end` is `[-]`. */
export interface MinimizeButtonRegion {
	end: number;
	/** The full-height toggle, when the row has room for it. */
	maximize?: { end: number; start: number };
	start: number;
	y: number;
}

/** The header row's buttons: `[-]` first (a bare `-` under 3 cells), the toggle at the right end when it fits. */
interface HeaderButtons {
	minimize: string;
	toggle?: string;
}

/** `[-]`, a space, one title cell, a space and the toggle. */
const MIN_TOGGLE_ROW_WIDTH = 9;

/** `[-]`, a space and the toggle, on a button row of its own. */
const MIN_TOGGLE_OWN_ROW_WIDTH = 7;

function getHeaderButtons(
	maximized: boolean,
	width: number,
	minToggleWidth: number
): HeaderButtons {
	const minimize =
		width >= visibleWidth(MINIMIZE_BUTTON) ? MINIMIZE_BUTTON : "-";

	if (width < minToggleWidth) {
		return { minimize };
	}

	return { minimize, toggle: maximized ? UNMAXIMIZE_BUTTON : MAXIMIZE_BUTTON };
}

function getButtonRegion(
	buttons: HeaderButtons,
	width: number,
	y: number
): MinimizeButtonRegion {
	const toggleWidth = buttons.toggle ? visibleWidth(buttons.toggle) : 0;

	const region: MinimizeButtonRegion = {
		y,
		start: 0,
		end: visibleWidth(buttons.minimize),
	};

	if (buttons.toggle) {
		region.maximize = { start: width - toggleWidth, end: width };
	}

	return region;
}

interface PinnedHeader {
	button: MinimizeButtonRegion;
	lines: string[];
	/** Tap targets of the first tab row, which is `lines[tabs.y]`. */
	tabs: { targets: TabCells[]; y: number };
	/** Tab rows after the first: they may scroll. */
	movable: string[];
	/** The rule, the row with the minimize button and the first tab row. */
	pinned: string[];
}

/**
 * Pinned top of the interactive form: rule, title row (`[-]` first, the
 * title cut from the end, the full-height toggle at the right end), tab row
 * (position `n/N` when tabs are hidden). Spacer rows only when the whole
 * form fits.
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
}): PinnedHeader {
	const { spacers, state, theme, width } = args;
	const maximized = !!args.maximized;

	const lines =
		args.rules === false
			? []
			: [theme.fg("border", "─".repeat(Math.max(1, width)))];

	let button: MinimizeButtonRegion | undefined;
	let tabButtons: HeaderButtons | undefined;

	if (state.title) {
		const buttons = getHeaderButtons(maximized, width, MIN_TOGGLE_ROW_WIDTH);
		button = getButtonRegion(buttons, width, lines.length);
		lines.push(renderTitleRow(state.title, theme, width, buttons));
	} else if (width < NARROW_TAB_ROW_WIDTH) {
		const buttons = getHeaderButtons(
			maximized,
			width,
			MIN_TOGGLE_OWN_ROW_WIDTH
		);

		button = getButtonRegion(buttons, width, lines.length);
		lines.push(renderButtonRow(theme, width, buttons));
	} else {
		tabButtons = getHeaderButtons(maximized, width, MIN_TOGGLE_OWN_ROW_WIDTH);
	}

	const pinned = [...lines];

	if (state.title && spacers) {
		lines.push("");
	}

	if (!button) {
		button = getButtonRegion(
			tabButtons ?? { minimize: MINIMIZE_BUTTON },
			width,
			lines.length
		);
	}

	const tabRow = renderTabRow(state, theme, width, tabButtons);
	const [firstTab = "", ...restTabs] = tabRow.lines;
	const tabs = { targets: tabRow.targets, y: lines.length };

	lines.push(firstTab, ...restTabs);
	pinned.push(firstTab);

	if (spacers) {
		lines.push("");
	}

	return { button, lines, movable: restTabs, pinned, tabs };
}

/** Under this width the header buttons leave an untitled form's tab row for a row of their own. */
const NARROW_TAB_ROW_WIDTH = 22;

/** `[-] Title…  [^]`: the title takes one row and is cut from the end, so both buttons stay whole. */
function renderTitleRow(
	title: string,
	theme: Theme,
	width: number,
	buttons: HeaderButtons
): string {
	const minimize = theme.fg("dim", buttons.minimize);
	const toggleWidth = buttons.toggle ? visibleWidth(buttons.toggle) + 1 : 0;
	const room = width - visibleWidth(buttons.minimize) - 1 - toggleWidth;
	const oneLine = title.replace(/\s+/g, " ").trim();

	const text =
		room >= 1
			? ` ${theme.fg("accent", theme.bold(truncateToWidth(oneLine, room, "…")))}`
			: "";

	const left = `${minimize}${text}`;

	if (!buttons.toggle) {
		return fitLine(left, width);
	}

	return fitLine(
		`${padTo(left, width - visibleWidth(buttons.toggle))}${theme.fg("dim", buttons.toggle)}`,
		width
	);
}

/** A narrow untitled form's own button row: `[-]` at the left, the toggle at the right end. */
function renderButtonRow(
	theme: Theme,
	width: number,
	buttons: HeaderButtons
): string {
	const minimize = theme.fg("dim", buttons.minimize);

	if (!buttons.toggle) {
		return minimize;
	}

	return `${padTo(minimize, width - visibleWidth(buttons.toggle))}${theme.fg("dim", buttons.toggle)}`;
}

/** Text wrapped with the form's 1-space left margin, dropped on a 1-column row. */
function wrapMargined(text: string, width: number): string[] {
	// The margin goes when it would leave less than a two-cell grapheme.
	const margin = width - 1 >= WIDE_GRAPHEME_CELLS ? " " : "";

	return wrapText(text, Math.max(1, width - margin.length)).map(
		(line) => `${margin}${line}`
	);
}

interface TabRowLines {
	lines: string[];
	/** Tap targets of the first row. */
	targets: TabCells[];
}

/** `[-]` first when there is no title, then tabs, then `n/N` when not every tab fits, then the full-height toggle. */
function renderTabRow(
	state: AskState,
	theme: Theme,
	width: number,
	buttons: HeaderButtons | undefined
): TabRowLines {
	const lead = buttons ? buttons.minimize : "";
	const leadWidth = visibleWidth(lead);
	const paintedLead = lead ? theme.fg("dim", lead) : "";
	const trailing: string[] = [];

	if (buttons?.toggle) {
		trailing.push(theme.fg("dim", buttons.toggle));
	}

	const tabWidth = () =>
		Math.max(
			1,
			width -
				leadWidth -
				trailing.reduce((sum, part) => sum + visibleWidth(part) + 1, 0)
		);

	let tabs = renderTabs(state, theme, tabWidth());
	const below: string[] = [];

	if (!tabs.complete) {
		const position = `${Math.min(state.activeTabIndex, state.questions.length) + 1}/${state.questions.length + 1}`;

		if (tabWidth() - visibleWidth(position) - 1 >= MIN_TAB_TEXT_WIDTH) {
			trailing.unshift(theme.fg("dim", position));
			tabs = renderTabs(state, theme, tabWidth());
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
	const indent = " ".repeat(leadWidth);
	const [first = "", ...rest] = tabs.lines;

	const lines = [
		fitLine(
			`${padTo(`${paintedLead}${first}`, Math.max(0, width - visibleWidth(tail)))}${tail}`,
			width
		),
		...rest.map((line) => fitLine(`${indent}${line}`, width)),
		...below,
	];

	const room = Math.max(0, width - visibleWidth(tail));

	const targets = tabs.targets
		.map((target) => ({
			...target,
			start: target.start + leadWidth,
			end: Math.min(room, target.end + leadWidth),
		}))
		.filter((target) => target.start < target.end);

	return { lines, targets };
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

/** Cells of the first tab row that open a tab or step to the previous or next one. */
interface TabCells {
	action: TapAction;
	end: number;
	start: number;
}

interface TabRows {
	/** Every tab shows. */
	complete: boolean;
	lines: string[];
	/** Cells of the first row, from the row's start. */
	targets: TabCells[];
}

/** Cells of the visible tabs `start` to `end`, between the arrows. */
function getTabTargets(
	tabs: Array<{ width: number }>,
	start: number,
	end: number
): TabCells[] {
	const targets: TabCells[] = [];
	let cell = visibleWidth(TAB_PREFIX);

	for (let index = start; index <= end; index++) {
		const tabWidth = tabs[index]?.width ?? 0;
		targets.push({ action: `tab:${index}`, start: cell, end: cell + tabWidth });
		cell += tabWidth + TAB_SEPARATOR_WIDTH;
	}

	return [...targets, ...getArrowTargets(cell - TAB_SEPARATOR_WIDTH)];
}

/** ` ← ` and ` →` around the tabs: each arrow's cells with the space beside it. */
function getArrowTargets(tabsEnd: number): TabCells[] {
	const prefix = visibleWidth(TAB_PREFIX);

	return [
		{ action: "tab:prev", start: 0, end: prefix },
		{
			action: "tab:next",
			start: tabsEnd,
			end: tabsEnd + visibleWidth(TAB_SUFFIX),
		},
	];
}

function renderTabs(state: AskState, theme: Theme, width: number): TabRows {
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
			targets: [],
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
			targets: getArrowTargets(visibleWidth(TAB_PREFIX) + visibleWidth(first)),
		};
	}

	const visibleTabs = tabs
		.slice(start, end + 1)
		.map((tab) => tab.render)
		.join(" ");

	return {
		targets: getTabTargets(tabs, start, end),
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

interface TabRange {
	start: number;
	end: number;
}

/** Indexes of the first and last visible tab. */
function getVisibleTabRange(
	widths: number[],
	activeIndex: number,
	availableWidth: number
): TabRange {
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
