import { CURSOR_MARKER, visibleWidth } from "@earendil-works/pi-tui";
import type { AskConfig } from "../config/schema.ts";
import type { PreviewHintFlags } from "../constants/keymaps.ts";
import {
	getFormRowBudget,
	getOptionColumnTop,
	getScrollBodyWidth,
	getScrollCount,
	getScrollThumb,
	hasFrameRules,
	isPromptPinned,
	type RowRange,
	type ScrollWindow,
	type StickyLabel,
	windowScrollRegion,
} from "../state/form-layout.ts";
import {
	getCurrentQuestion,
	getRenderableOptions,
	isSubmitTab,
} from "../state/selectors.ts";
import { isEditingView } from "../state/view.ts";
import type { AskState } from "../types.ts";

import {
	type MinimizeButtonRegion,
	renderFrameFooter,
	renderFrameHeader,
	renderHintRows,
	renderPinnedFooter,
	renderPinnedHeader,
	wrapNotice,
} from "./render-frame.ts";
import { mergeColumns, type PreviewPanState } from "./render-helpers.ts";
import { renderQuestionScreen } from "./render-question.ts";
import { renderSubmitScreen } from "./render-submit.ts";
import type {
	PreviewBlock,
	QuestionRenderContext,
	SideBySideBlock,
	TapTarget,
	Theme,
} from "./render-types.ts";

export interface AskViewport {
	/**
	 * Set by a height toggle: the body line the view keeps at its top while
	 * the reader does not move. A clamp at full height does not change it, so
	 * toggling back returns to it; the next key, scroll or tab change drops it.
	 */
	anchorBodyTop?: number;
	/** Body line at the top of the scroll region in the last scrolling render. */
	bodyTop?: number;
	/** Content row of an open editor's cursor in the last render, or -1. */
	cursorRow?: number;
	/** Focused block in scroll-region content rows. */
	focus?: RowRange;
	followFocus?: boolean;
	/** Rows of the rendered form. */
	formRows: number;
	/** The form may use every available row instead of half of them. */
	maximized?: boolean;
	/** Largest scroll offset of the scroll region; 0 when everything fits. */
	maxTop: number;
	minimizeButton?: MinimizeButtonRegion;
	/** Rows of the form that the wheel scrolls (component-local). */
	mouseForm?: { end: number };
	/** Option or action starts in scroll-region content rows. */
	optionStarts: number[];
	/**
	 * Shared offset of the focused preview's drawing lines. `key` names the
	 * focused tab and option; the offset resets when focus moves.
	 */
	previewPan?: PreviewPanState & { key: string };
	/** Rows of the scroll region. */
	regionRows: number;
	/** The option list stays in view beside a preview, so page keys keep focus. */
	sideBySide?: boolean;
	/** A stacked preview's option block, whose label rows stick while they scroll above the view. */
	stickyLabel?: StickyLabel;
	/** Cells of the last render that a tap acts on, in component rows: options, actions, tabs. */
	taps?: TapTarget[];
	/**
	 * The confirmation notice the view last brought into sight, so it is
	 * scrolled to only in the frame where it first appears.
	 */
	revealedNotice?: string;
	/** Available rows: terminal rows minus pi's other dock rows. */
	rows: number;
	scrollTop: number;
}

type RenderArgs = Parameters<typeof renderAskScreen>[0];

/** Body rows of an option or a review action; `cells` when actions share a row. */
interface BodyTap extends RowRange {
	cells?: RowRange;
	index: number;
}

interface RenderedBody {
	focus: RowRange;
	introRows: number;
	/** Label rows of the focused option, without its description. */
	labelRows: number;
	lines: string[];
	taps: BodyTap[];
	/** Set while the focused preview's drawing lines pan. */
	pan?: PreviewPanState;
	/** The focused preview's layout; unset while an editor is open. */
	previewBlock?: PreviewBlock;
	/**
	 * The side-by-side block as drawn, also while an editor is open: a tap
	 * on a row beside it acts only on the option column's cells.
	 */
	sideBySideBlock?: SideBySideBlock;
	starts: number[];
}

export function renderAskScreen(args: {
	config: AskConfig;
	footerNotice?: string;
	/**
	 * The footer notice asks for a second key press (dirty-dismiss warning,
	 * question-type change): the view shows it in the frame where it appears.
	 */
	noticeNeedsSight?: boolean;
	reviewShortcutHint?: string;
	state: AskState;
	theme: Theme;
	width: number;
	editor: QuestionRenderContext["editor"];
	viewport?: AskViewport;
}): string[] {
	if (!args.viewport) {
		return renderStaticScreen(args);
	}

	return renderInteractiveScreen(args, args.viewport);
}

/** The whole form without a height limit. */
function renderStaticScreen(args: RenderArgs): string[] {
	const { config, footerNotice, state, theme, width } = args;
	const header: string[] = [];
	renderFrameHeader({ lines: header, state, theme, width });
	const body = renderBody(args, width);
	const footer: string[] = [];
	renderFrameFooter({
		config,
		footerNotice,
		lines: footer,
		preview: { pan: !!body.pan, scroll: false },
		state,
		theme,
		width,
	});

	return [...header, ...body.lines, ...footer];
}

/**
 * The form within its height budget. When everything fits it keeps its spacer
 * rows; otherwise the title, tabs, a short prompt and the key-hint rows stay
 * pinned and the rest scrolls in one region with a scrollbar column. Nothing
 * is cut: every line is reached by scrolling.
 */
function renderInteractiveScreen(
	args: RenderArgs,
	viewport: AskViewport
): string[] {
	const budget = getFormRowBudget(viewport.rows, viewport.maximized);
	const rules = hasFrameRules(budget);

	// A review shortcut prompt answers a key press, so it stays pinned in view.
	const notice =
		[args.footerNotice, isSubmitTab(args.state) ? args.reviewShortcutHint : ""]
			.filter(Boolean)
			.join(" ") || undefined;

	const frameArgs = { ...args, footerNotice: notice, reviewShortcutHint: "" };
	// The body is built once; the scrollbar gap is kept while everything fits, so text never reflows.
	const body = renderBody(frameArgs, getScrollBodyWidth(args.width));

	// A notice that asks for a second key press is brought into view once, when it appears.
	const confirmation =
		args.noticeNeedsSight ||
		(isSubmitTab(args.state) && !!args.reviewShortcutHint)
			? notice
			: undefined;

	const reveal = !!confirmation && viewport.revealedNotice !== confirmation;

	const lines =
		renderWholeForm(frameArgs, viewport, body, budget, rules) ??
		renderScrollingForm(frameArgs, viewport, body, budget, rules, reveal);

	viewport.revealedNotice = confirmation;

	return lines;
}

function renderWholeForm(
	args: RenderArgs,
	viewport: AskViewport,
	body: RenderedBody,
	budget: number,
	rules: boolean
): string[] | undefined {
	const header = renderPinnedHeader({
		...args,
		maximized: viewport.maximized,
		rules,
		spacers: true,
	});

	const footer = renderPinnedFooter({
		...args,
		preview: { pan: !!body.pan, scroll: false },
		rules,
		scrollCount: "",
		spacers: true,
	});

	if (header.lines.length + body.lines.length + footer.length > budget) {
		return;
	}

	const lines = [...header.lines, ...body.lines, ...footer];
	// `bodyTop` and a held anchor stay, so a height toggle back to a scrolling form returns to them.
	Object.assign(viewport, {
		cursorRow: findCursorRow(body.lines),
		focus: body.focus,
		formRows: lines.length,
		maxTop: 0,
		minimizeButton: header.button,
		mouseForm: { end: lines.length },
		optionStarts: body.starts,
		previewPan: getPanRecord(args.state, body),
		regionRows: body.lines.length,
		scrollTop: 0,
		sideBySide: false,
		stickyLabel: undefined,
		taps: [
			...getTabTaps(header, header.tabs.y),
			...getOptionTaps(body, {
				bodyRows: body.lines.map((_, row) => row),
				listTop: 0,
				width: args.width,
				y: header.lines.length,
			}),
		],
	});

	return lines;
}

function getPanKey(state: AskState): string {
	return `${state.activeTabIndex}:${state.activeOptionIndex}`;
}

function getPanRecord(
	state: AskState,
	body: RenderedBody
): AskViewport["previewPan"] {
	return {
		key: getPanKey(state),
		maxOffset: body.pan?.maxOffset ?? 0,
		offset: body.pan?.offset ?? 0,
	};
}

/** The `[ ] scroll` hint shows on a preview question while the form overflows. */
function isPreviewQuestion(state: AskState): boolean {
	return !isSubmitTab(state) && getCurrentQuestion(state)?.type === "preview";
}

function renderScrollingForm(
	args: RenderArgs,
	viewport: AskViewport,
	body: RenderedBody,
	budget: number,
	rules: boolean,
	revealNotice: boolean
): string[] {
	const { width } = args;

	const header = renderPinnedHeader({
		...args,
		maximized: viewport.maximized,
		rules,
		spacers: false,
	});

	const contentWidth = Math.max(1, width - 1);

	const layout = (scroll: boolean) =>
		layoutScrollingForm(args, {
			body,
			budget,
			contentWidth,
			header,
			preview: { pan: !!body.pan, scroll },
			revealNotice,
			rules,
			viewport,
		});

	// The scroll hint shows only while the form overflows with it.
	const scrollHint = isPreviewQuestion(args.state);
	let result = layout(scrollHint);

	if (scrollHint && result.patch.maxTop === 0) {
		result = layout(false);
	}

	Object.assign(viewport, result.patch, {
		previewPan: getPanRecord(args.state, body),
	});

	return result.lines;
}

interface ScrollingFormLayout {
	lines: string[];
	patch: Partial<AskViewport> & { maxTop: number };
}

function layoutScrollingForm(
	args: RenderArgs,
	parts: {
		body: RenderedBody;
		budget: number;
		contentWidth: number;
		header: ReturnType<typeof renderPinnedHeader>;
		preview: PreviewHintFlags;
		revealNotice: boolean;
		rules: boolean;
		viewport: AskViewport;
	}
): ScrollingFormLayout {
	const { body, budget, contentWidth, preview, rules, viewport } = parts;
	const { theme } = args;
	const regionWidth = getScrollBodyWidth(args.width);
	// The count never needs more cells than the body has lines.
	const reserve = `↓ ${body.lines.length}`;
	const footerArgs = { ...args, preview, reserve, rules, spacers: false };

	const hintRows = (scrollCount: string) =>
		renderHintRows({ ...footerArgs, scrollCount, width: regionWidth });

	const { header, plan } = planHeader(args, {
		...parts,
		hintRows: renderHintRows({ ...footerArgs, scrollCount: reserve }).length,
		regionWidth,
	});

	const split = splitPinnedPrompt(body, plan.prompt);
	const offset = split.contentOffset - plan.lead.length;
	const content = assembleRegion(args, plan, split.content, hintRows(reserve));

	const footerFor = (scrollCount: string) =>
		renderPinnedFooter({
			...footerArgs,
			footerNotice: plan.notices ? args.footerNotice : undefined,
			hints: plan.hints,
			scrollCount: plan.hints ? scrollCount : "",
		});

	const footerRows = footerFor(reserve).length;

	const regionRows = Math.max(
		1,
		budget - plan.headerRows.length - split.pinned.length - footerRows
	);

	const focus = shiftRange(split.focus, plan.lead.length);

	const notice = parts.revealNotice
		? getMovedNoticeRange(args, plan, plan.lead.length + split.content.length)
		: undefined;

	const previewScroll = getPreviewScroll(body, focus);

	const view = windowContent(args.state, viewport, {
		...split,
		content,
		focus,
		notice,
		regionRows,
		stickyLabel: previewScroll.stickyLabel,
		top: getRegionTop(viewport, offset),
	});

	const listTop = placeOptionColumn(content, view.rows, body, offset);

	const scrollCount = getScrollCount(view.above, view.below);

	if (!plan.hints) {
		// Unpinned hints carry the live count on their last row.
		const live = hintRows(scrollCount);
		content.splice(content.length - live.length, live.length, ...live);
	}

	const shownRows = Math.min(regionRows, content.length);

	const region = renderRegion({
		content,
		contentWidth,
		rows: view.rows,
		shownRows,
		theme,
		thumb: getScrollThumb(content.length, shownRows, view.above),
	});

	const footer = footerFor(scrollCount);
	const lines = [...plan.headerRows, ...split.pinned, ...region, ...footer];
	const rowsAbove = plan.headerRows.length + split.pinned.length;

	const patch: ScrollingFormLayout["patch"] = {
		bodyTop: view.top + offset,
		cursorRow: findCursorRow(content),
		focus,
		formRows: lines.length,
		maxTop: view.maxTop,
		minimizeButton: getMinimizeButton(header, plan, view, rowsAbove),
		mouseForm: { end: lines.length },
		optionStarts: body.starts.map((start) => start - offset),
		regionRows: shownRows,
		scrollTop: view.top,
		...previewScroll,
		taps: getScrollingTaps(args.width, body, {
			header,
			listTop,
			offset,
			plan,
			view,
			y: rowsAbove,
		}),
	};

	if (notice) {
		patch.followFocus = false;
	}

	return { lines, patch };
}

/**
 * Scroll offset to lay the region out from. Body line = region content row +
 * `offset`; after a height toggle the pinned rows differ, so the anchored body
 * line, not the old offset, decides the top.
 */
function getRegionTop(viewport: AskViewport, offset: number): number {
	return viewport.anchorBodyTop === undefined
		? viewport.scrollTop
		: Math.max(0, viewport.anchorBodyTop - offset);
}

interface HeaderPlan {
	header: ReturnType<typeof renderPinnedHeader>;
	plan: PinnedRowsPlan;
}

/** Pinned rows and the header they come from. */
function planHeader(
	args: RenderArgs,
	parts: {
		body: RenderedBody;
		budget: number;
		header: ReturnType<typeof renderPinnedHeader>;
		hintRows: number;
		regionWidth: number;
		rules: boolean;
	}
): HeaderPlan {
	const { body, budget, rules } = parts;

	const planFor = (header: ReturnType<typeof renderPinnedHeader>) =>
		planPinnedRows({
			budget,
			header,
			hintRows: parts.hintRows,
			noticeRows: wrapNotice(args.footerNotice, args.width).length,
			promptRows:
				body.introRows > 0 ? splitPinnedPrompt(body, true).pinned.length : 0,
			promptPinnable:
				body.introRows > 0 && isPromptPinned(body.introRows, budget),
			rules,
		});

	const plan = planFor(parts.header);

	if (!plan.movedPinned) {
		return { header: parts.header, plan };
	}

	// Pinned rows that scroll sit beside the scrollbar, so a form too short
	// to pin them lays its header out to the region width.
	const header = renderPinnedHeader({
		...args,
		maximized: args.viewport?.maximized,
		rules,
		spacers: false,
		width: parts.regionWidth,
	});

	return { header, plan: planFor(header) };
}

function shiftRange(range: RowRange, by: number): RowRange {
	return { start: range.start + by, end: range.end + by };
}

/** The minimize button's click target: pinned, or in a scrolling header row while that row shows. */
function getMinimizeButton(
	header: ReturnType<typeof renderPinnedHeader>,
	plan: ReturnType<typeof planPinnedRows>,
	view: ScrollWindow,
	rowsAbove: number
): MinimizeButtonRegion | undefined {
	return plan.button
		? header.button
		: getScrolledButton(header.button, view, rowsAbove);
}

/** A button row that scrolls (the region's first row) keeps its click target while it shows. */
function getScrolledButton(
	button: MinimizeButtonRegion,
	view: ScrollWindow,
	rowsAbove: number
): MinimizeButtonRegion | undefined {
	const index = view.rows.indexOf(0);

	return index < 0 ? undefined : { ...button, y: rowsAbove + index };
}

/** Region content: moved header rows, the body, moved notices, moved hints. */
function assembleRegion(
	args: RenderArgs,
	plan: ReturnType<typeof planPinnedRows>,
	body: string[],
	hints: string[]
): string[] {
	const notices = plan.notices
		? []
		: wrapNotice(args.footerNotice, getScrollBodyWidth(args.width)).map(
				(line) => args.theme.fg("warning", line)
			);

	return [...plan.lead, ...body, ...notices, ...(plan.hints ? [] : hints)];
}

interface RegionRowMoves {
	/** The minimize button's row is still pinned. */
	button: boolean;
	moved: number;
}

/**
 * Which pinned rows stay pinned. Pinned rows take at most half the form;
 * past that they move into the scroll region in this order: key hints (to
 * its end), the prompt, notices (to its end, before the hints), then title
 * and tab rows after the first (to its start). The row with the minimize
 * button and the first tab row stay pinned, unless the form is too short to
 * keep one region row: then the tab row, and on a 1-row form the button row
 * too, scroll at the start of the region.
 */
/** A form too short for one region row scrolls its first tab row, then its button row. */
function keepOneRegionRow(
	headerRows: string[],
	lead: string[],
	otherRows: number,
	budget: number,
	buttonIndex: number
): RegionRowMoves {
	let button = true;
	let moved = 0;

	while (headerRows.length > 0 && headerRows.length + otherRows >= budget) {
		moved++;

		const movableIndex = headerRows.findIndex(
			(_, index) => index !== buttonIndex
		);

		const index = movableIndex >= 0 && headerRows.length > 1 ? movableIndex : 0;

		if (headerRows.length === 1) {
			button = false;
		}

		const [row] = headerRows.splice(index, 1);
		// The button row moves last, so it is the region's first row.
		lead.unshift(row ?? "");
	}

	return { button, moved };
}

interface PinnedRowsPlan {
	button: boolean;
	headerRows: string[];
	hints: boolean;
	lead: string[];
	/** Pinned header rows moved into the region of a form too short to keep them. */
	movedPinned: boolean;
	notices: boolean;
	prompt: boolean;
}

function planPinnedRows(input: {
	budget: number;
	header: ReturnType<typeof renderPinnedHeader>;
	hintRows: number;
	noticeRows: number;
	promptPinnable: boolean;
	promptRows: number;
	rules: boolean;
}): PinnedRowsPlan {
	const { budget, header } = input;
	const limit = Math.floor(budget / 2);

	const plan = {
		headerRest: true,
		hints: true,
		notices: true,
		prompt: input.promptPinnable,
	};

	const bottomRule = input.rules ? 1 : 0;

	const pinnedCount = () =>
		header.pinned.length +
		(plan.headerRest ? header.movable.length : 0) +
		(plan.prompt ? input.promptRows : 0) +
		(plan.notices ? input.noticeRows : 0) +
		(plan.hints ? input.hintRows : 0) +
		bottomRule;

	for (const key of ["hints", "prompt", "notices", "headerRest"] as const) {
		if (pinnedCount() > limit) {
			plan[key] = false;
		}
	}

	const headerRows = plan.headerRest ? [...header.lines] : [...header.pinned];
	const lead = plan.headerRest ? [] : [...header.movable];

	// A form too short for one region row scrolls its first tab row, then its button row.
	const otherRows =
		pinnedCount() -
		header.pinned.length -
		(plan.headerRest ? header.movable.length : 0);

	const { button, moved } = keepOneRegionRow(
		headerRows,
		lead,
		otherRows,
		budget,
		header.button.y
	);

	return {
		button,
		headerRows,
		hints: plan.hints,
		lead,
		movedPinned: moved > 0,
		notices: plan.notices,
		prompt: plan.prompt,
	};
}

interface SplitBody {
	content: string[];
	/** Body rows before the scroll region's first content row. */
	contentOffset: number;
	focus: RowRange;
	pinned: string[];
	regionRows: number;
}

/** Pins the prompt while it takes at most a third of the form. */
function splitPinnedPrompt(
	body: RenderedBody,
	pin: boolean
): Omit<SplitBody, "regionRows"> {
	const offset = pin ? body.introRows : 0;
	// Spacer rows show only when the whole form fits, so a pinned prompt drops its trailing blank.
	let pinnedRows = offset;

	while (pinnedRows > 0 && (body.lines[pinnedRows - 1] ?? "").trim() === "") {
		pinnedRows--;
	}

	return {
		content: body.lines.slice(offset),
		contentOffset: offset,
		focus: { start: body.focus.start - offset, end: body.focus.end - offset },
		pinned: body.lines.slice(0, pinnedRows),
	};
}

/**
 * Region rows of the notice when the pinned-rows limit moved it there. A
 * confirmation notice is shown whole (or its first rows) in the frame where
 * it appears, and the view stays on it until the next key.
 */
function getMovedNoticeRange(
	args: RenderArgs,
	plan: ReturnType<typeof planPinnedRows>,
	start: number
): RowRange | undefined {
	if (plan.notices) {
		return;
	}

	const rows = wrapNotice(args.footerNotice, getScrollBodyWidth(args.width));

	return rows.length > 0 ? { start, end: start + rows.length } : undefined;
}

/** How the region scrolls a preview: a sticky label below the options, a fixed list beside them. */
function getPreviewScroll(
	body: RenderedBody,
	focus: RowRange
): Pick<AskViewport, "sideBySide" | "stickyLabel"> {
	const block = body.previewBlock;
	const { labelRows } = body;

	return {
		sideBySide: block?.layout === "wide",
		stickyLabel:
			block?.layout === "stacked" ? { ...focus, labelRows } : undefined,
	};
}

/** The form row of a header row: pinned, or scrolled into the region while it shows; undefined when out of view. */
function getHeaderRowY(
	line: string | undefined,
	plan: ReturnType<typeof planPinnedRows>,
	view: ScrollWindow,
	rowsAbove: number
): number | undefined {
	if (line === undefined) {
		return;
	}

	const pinned = plan.headerRows.indexOf(line);

	if (pinned >= 0) {
		return pinned;
	}

	const lead = plan.lead.indexOf(line);
	const shown = lead < 0 ? -1 : view.rows.indexOf(lead);

	return shown < 0 ? undefined : rowsAbove + shown;
}

/** Tap targets of a scrolling form: the tab row where it shows, then the rows in the region. */
function getScrollingTaps(
	width: number,
	body: RenderedBody,
	at: {
		header: ReturnType<typeof renderPinnedHeader>;
		listTop: number;
		/** Body row = region content row + `offset`. */
		offset: number;
		plan: ReturnType<typeof planPinnedRows>;
		view: ScrollWindow;
		/** Form row of the region's first row. */
		y: number;
	}
): TapTarget[] {
	const { header, plan, view, y } = at;
	const tabLine = header.lines[header.tabs.y];

	return [
		...getTabTaps(header, getHeaderRowY(tabLine, plan, view, y)),
		...getOptionTaps(body, {
			bodyRows: view.rows.map((row) => row + at.offset),
			listTop: at.listTop,
			width,
			y,
		}),
	];
}

function getTabTaps(
	header: ReturnType<typeof renderPinnedHeader>,
	y: number | undefined
): TapTarget[] {
	return y === undefined
		? []
		: header.tabs.targets.map((target) => ({ ...target, y }));
}

/**
 * Tap targets of the option and action rows as drawn: `bodyRows` holds the
 * body row shown on each form row from `y` on (sticky label rows included).
 * Beside a preview, only the option column's cells act, and the list is
 * drawn from block row `listTop`.
 */
interface OptionRowsShown {
	/** The body row drawn on each form row from `y` on. */
	bodyRows: number[];
	/** Block row where a side-by-side option list starts. */
	listTop: number;
	width: number;
	y: number;
}

function getOptionTaps(
	body: RenderedBody,
	shown: OptionRowsShown
): TapTarget[] {
	const block = body.sideBySideBlock;
	const blockRows = block ? Math.max(block.left.length, block.right.length) : 0;
	const targets: TapTarget[] = [];

	for (const [index, bodyRow] of shown.bodyRows.entries()) {
		const inBlock =
			!!block && bodyRow >= block.start && bodyRow < block.start + blockRows;

		// Beside a preview, the list row drawn here is `listTop` rows up.
		const row = inBlock ? bodyRow - shown.listTop : bodyRow;

		for (const tap of body.taps) {
			if (row < tap.start || row >= tap.end) {
				continue;
			}

			const cells = tap.cells ?? {
				start: 0,
				end: inBlock && block ? block.leftWidth : shown.width,
			};

			targets.push({
				action: `option:${tap.index}`,
				...cells,
				y: shown.y + index,
			});
		}
	}

	return targets;
}

/**
 * Redraws the side-by-side block's rows in view with the option list at the
 * top of the block's visible rows, so only the preview moves as the region
 * scrolls. Content row = body row - `offset`.
 */
function placeOptionColumn(
	content: string[],
	rows: number[],
	body: RenderedBody,
	offset: number
): number {
	const preview = body.previewBlock;

	if (preview?.layout !== "wide") {
		return 0;
	}

	const block: SideBySideBlock = preview;
	const start = block.start - offset;
	const blockRows = Math.max(block.left.length, block.right.length);
	const shown = rows.filter((row) => row >= start && row < start + blockRows);

	if (shown.length === 0) {
		return 0;
	}

	const visible = {
		start: Math.min(...shown) - start,
		end: Math.max(...shown) + 1 - start,
	};

	const listTop = getOptionColumnTop({
		blockRows,
		focused: block.focused,
		listRows: block.left.length,
		optionStarts: block.optionStarts,
		visible,
	});

	for (let index = visible.start; index < visible.end; index++) {
		const [line = ""] = mergeColumns(
			[block.left[index - listTop] ?? ""],
			[block.right[index] ?? ""],
			block.leftWidth,
			block.width
		);

		content[start + index] = line;
	}

	return listTop;
}

function windowContent(
	state: AskState,
	viewport: AskViewport,
	split: SplitBody & {
		notice?: RowRange;
		stickyLabel?: RowRange;
		top: number;
	}
): ScrollWindow {
	const { top } = split;

	if (split.notice) {
		return windowScrollRegion({
			contentRows: split.content.length,
			focus: split.notice,
			followFocus: true,
			regionRows: split.regionRows,
			top,
		});
	}

	const editing = getEditingFocus(state, split.content, split.focus);

	return windowScrollRegion({
		contentRows: split.content.length,
		focus: editing?.focus ?? split.focus,
		followFocus: viewport.followFocus !== false,
		regionRows: split.regionRows,
		sticky: editing ? editing.sticky : split.stickyLabel,
		top,
	});
}

/** Region rows with the scrollbar column while the content overflows. */
export function renderRegion(args: {
	content: string[];
	contentWidth: number;
	rows: number[];
	shownRows: number;
	theme: Pick<Theme, "fg">;
	thumb?: RowRange;
}): string[] {
	const { content, contentWidth, rows, shownRows, theme, thumb } = args;

	return Array.from({ length: shownRows }, (_, index) => {
		const row = rows[index];
		const line = row === undefined ? "" : (content[row] ?? "");

		if (!thumb) {
			return line;
		}

		if (visibleWidth(line) > contentWidth) {
			// A row that needs the scrollbar's column for a wide grapheme takes it.
			return line;
		}

		const inThumb = index >= thumb.start && index < thumb.end;
		const bar = inThumb ? theme.fg("border", "┃") : theme.fg("dim", "│");

		return `${padTo(line, contentWidth)}${bar}`;
	});
}

/**
 * While an editor has focus, keep its cursor line in view. A custom answer or
 * option note also keeps its option label as a sticky row when the block is
 * taller than the region.
 */
function getEditingFocus(
	state: AskState,
	content: string[],
	focus: RowRange
): { focus: RowRange; sticky?: RowRange & { cursorRow: number } } | undefined {
	if (!isEditingView(state) || isSubmitTab(state)) {
		return;
	}

	const markerRow = content.findIndex((line) => line.includes(CURSOR_MARKER));

	const optionEditor =
		state.view.kind === "input" ||
		(state.view.kind === "note" && state.view.optionValue !== undefined);

	if (!optionEditor) {
		if (markerRow < 0) {
			return;
		}

		return { focus: { start: markerRow, end: markerRow + 1 } };
	}

	const cursorRow =
		markerRow >= focus.start && markerRow < focus.end
			? markerRow
			: focus.end - 1;

	return { focus, sticky: { ...focus, cursorRow } };
}

function renderBody(args: RenderArgs, width: number): RenderedBody {
	const { state } = args;
	const lines: string[] = [];
	const focus = { start: 0, end: 1 };
	const stored = args.viewport?.previewPan;
	const rows = trackRows(state, focus);
	let pan: PreviewPanState | undefined;
	let previewBlock: PreviewBlock | undefined;
	let sideBySideBlock: SideBySideBlock | undefined;

	if (isSubmitTab(state)) {
		renderSubmitScreen(
			lines,
			state,
			args.theme,
			width,
			args.reviewShortcutHint,
			rows.onRow
		);

		return { focus, introRows: 0, lines, ...rows.tracked };
	}

	const question = getCurrentQuestion(state);

	if (question) {
		renderQuestionScreen({
			lines,
			state,
			question,
			options: getRenderableOptions(question),
			theme: args.theme,
			width,
			editor: args.editor,
			onOptionRow: rows.onOptionRow,
			onPreviewPan: (reported) => {
				pan = reported;
			},
			onPreviewBlock: (block) => {
				previewBlock = trackPreviewBlock(state, block, focus);
				sideBySideBlock = block.layout === "wide" ? block : undefined;
			},
			onPreviewEnd: (end) => {
				// The focused block runs from the option label to the end of its
				// preview and any open editor, so the view follows the editor's cursor.
				focus.end = Math.max(focus.end, end);
			},
			// The offset resets when focus moves to another option or tab.
			previewPanOffset: stored?.key === getPanKey(state) ? stored.offset : 0,
		});
	}

	return {
		focus,
		introRows: rows.tracked.starts[0] ?? 0,
		lines,
		pan,
		previewBlock,
		sideBySideBlock,
		...rows.tracked,
	};
}

/**
 * Records the rows of each option or review action: its start, its tap rows,
 * and for the focused one the focused block and its label rows.
 */
function trackRows(state: AskState, focus: RowRange) {
	const active = getActiveIndex(state);
	const starts: number[] = [];
	const taps: BodyTap[] = [];
	const tracked = { labelRows: 1, starts, taps };

	const onRow = (
		index: number,
		start: number,
		end: number,
		cells?: RowRange
	) => {
		starts[index] = start;
		taps.push({ cells, end, index, start });

		if (index === active) {
			Object.assign(focus, { start, end });
		}
	};

	const onOptionRow: QuestionRenderContext["onOptionRow"] = (
		index,
		start,
		end,
		labelEnd
	) => {
		onRow(index, start, end);

		if (index === active && labelEnd !== undefined) {
			tracked.labelRows = labelEnd - start;
		}
	};

	return { onOptionRow, onRow, tracked };
}

/** The focused option, or the focused action on the review tab. */
function getActiveIndex(state: AskState): number {
	return isSubmitTab(state)
		? state.activeSubmitActionIndex
		: state.activeOptionIndex;
}

/**
 * The preview layout the scroll region acts on. Beside the options the
 * focused block starts at the preview box's top row. An open editor keeps the
 * view on its cursor, so its block keeps the merged rows.
 */
function trackPreviewBlock(
	state: AskState,
	block: PreviewBlock,
	focus: RowRange
): PreviewBlock | undefined {
	if (isEditingView(state)) {
		return;
	}

	if (block.layout === "wide") {
		focus.start = block.start;
	}

	return block;
}

function findCursorRow(lines: string[]): number {
	return lines.findIndex((line) => line.includes(CURSOR_MARKER));
}

function padTo(text: string, width: number): string {
	return `${text}${" ".repeat(Math.max(0, width - visibleWidth(text)))}`;
}
