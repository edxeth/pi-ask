/**
 * Pure layout rules of the ask form: the height budget, the pinned prompt,
 * the scroll-region window, the scroll cue and the minimized bar.
 */

/** The form never shrinks below this many rows, unless fewer rows exist. */
const MIN_FORM_ROWS = 10;

/**
 * Rows the form may take: at most half of the available rows, at least
 * {@link MIN_FORM_ROWS}. Maximized, every available row but one: pi's
 * fullscreen transcript keeps a 1-row minimum (chat-viewport.js), and pi
 * would take a missing row from its status line or from the form.
 */
export function getFormRowBudget(
	availableRows: number,
	maximized = false
): number {
	const rows = Math.max(1, Math.floor(availableRows));

	if (rows <= MIN_FORM_ROWS) {
		return rows;
	}

	if (maximized) {
		return rows - 1;
	}

	return Math.max(MIN_FORM_ROWS, Math.floor(rows / 2));
}

/**
 * Width that scroll-region content is laid out to: the form's 1-space left
 * margin and its text, then one blank column before the scrollbar column.
 * Under 4 columns the blank column goes, and the body keeps at least two
 * cells, so a two-cell grapheme fits; a row that needs the scrollbar's column
 * takes it.
 */
export function getScrollBodyWidth(width: number): number {
	const floor = Math.min(Math.max(1, width), WIDE_GRAPHEME_CELLS);

	return Math.max(floor, width - (width >= 4 ? 2 : 1));
}

/** Cells of the widest grapheme a terminal draws: text areas keep at least this many when the row has them. */
export const WIDE_GRAPHEME_CELLS = 2;

/** A form with fewer than {@link MIN_FORM_ROWS} rows drops its top and bottom rules. */
export function hasFrameRules(formRows: number): boolean {
	return formRows >= MIN_FORM_ROWS;
}

/**
 * Pinned rows leave at least half of the form to the scroll region; past that
 * the key-hint rows scroll as the last lines of the region.
 */
export function areHintsPinned(pinnedRows: number, formRows: number): boolean {
	return (formRows - pinnedRows) * 2 >= formRows;
}

interface ArrowScrollInput {
	direction: 1 | -1;
	/** Focused block in scroll-region content rows. */
	focus?: RowRange;
	isFirst: boolean;
	isLast: boolean;
	maxTop: number;
	regionRows: number;
	/** A stacked preview's option block: its label rows stick while they scroll above the view. */
	sticky?: StickyLabel;
	top: number;
}

/**
 * Arrow keys at the edges of the view: the new scroll top when the arrow
 * scrolls by half the region, or undefined when it moves focus instead.
 * ↓ scrolls while the focused block ends below the view (never past its end),
 * or while the last item has hidden lines below it; ↑ scrolls while the
 * focused block starts above the view (never past its start), or while the
 * first item has hidden lines above it.
 */
export function getArrowScrollTop(input: ArrowScrollInput): number | undefined {
	const { focus, maxTop, regionRows, top } = input;

	if (maxTop <= 0 || !focus) {
		return;
	}

	const step = Math.max(1, Math.floor(regionRows / 2));

	// Under a sticky label one content row fewer shows (see windowBelowStickyRow).
	const shownEnd = (at: number) =>
		at + regionRows - (showsStickyLabel(at, regionRows, input.sticky) ? 1 : 0);

	if (input.direction > 0) {
		if (focus.end > shownEnd(top)) {
			const fit = focus.end - regionRows;
			const blockTop = shownEnd(fit) < focus.end ? fit + 1 : fit;

			return clamp(Math.min(top + step, blockTop), top + 1, maxTop);
		}

		return input.isLast && top < maxTop
			? Math.min(top + step, maxTop)
			: undefined;
	}

	if (focus.start < top) {
		return clamp(Math.max(top - step, focus.start), 0, top - 1);
	}

	return input.isFirst && top > 0 ? Math.max(0, top - step) : undefined;
}

interface OptionColumnInput {
	/** Rows of the side-by-side block. */
	blockRows: number;
	/** The focused option's label rows, in list rows. */
	focused: RowRange;
	/** Rows of the option list. */
	listRows: number;
	/** First list row of each option. */
	optionStarts: number[];
	/** Block rows in view. */
	visible: RowRange;
}

/**
 * The block row where the option list's first row is drawn, so the list
 * stays beside a preview that scrolls. The list sits at the top of the
 * block's visible rows, never above the block's first row or below its last.
 * When it is taller than those rows it shows from the first option start that
 * keeps every row of the focused label in view; when even the focused label
 * does not fit, the list scrolls with the region.
 */
export function getOptionColumnTop(input: OptionColumnInput): number {
	const { focused, listRows, visible } = input;
	const shown = visible.end - visible.start;

	if (listRows <= shown) {
		return clamp(visible.start, 0, Math.max(0, input.blockRows - listRows));
	}

	if (focused.end - focused.start > shown) {
		return 0;
	}

	const first =
		input.optionStarts.find(
			(start) => start >= focused.end - shown && start <= focused.start
		) ?? focused.start;

	return visible.start - first;
}

/**
 * The scroll top one page down or up. A page is the content rows in view, so
 * under a sticky label it is shorter by the label's rows and no line is
 * skipped behind them.
 */
export function getPageTop(input: {
	direction: 1 | -1;
	maxTop: number;
	regionRows: number;
	sticky?: StickyLabel;
	top: number;
}): number {
	const { maxTop, regionRows, sticky, top } = input;
	const sticks = (at: number) => showsStickyLabel(at, regionRows, sticky);
	const labelRows = sticky ? getLabelRows(sticky) : 1;

	if (input.direction > 0) {
		// The next page's first content row is the first row below the view.
		const below = top + regionRows - (sticks(top) ? 1 : 0);
		const underLabel = below - labelRows + 1;

		return clamp(
			sticks(underLabel) || sticks(below) ? underLabel : below,
			0,
			maxTop
		);
	}

	// The previous page ends at the first content row in view.
	const first = sticks(top) ? top + labelRows - 1 : top;
	const up = first - regionRows;

	// A sticky view ends one row earlier, so it starts one row later.
	return clamp(sticks(up) || sticks(up + 1) ? up + 1 : up, 0, maxTop);
}

/** The prompt stays pinned while it takes at most a third of the form. */
export function isPromptPinned(promptRows: number, formRows: number): boolean {
	return promptRows <= Math.floor(formRows / 3);
}

export interface RowRange {
	end: number;
	start: number;
}

/**
 * A stacked preview's option block (label, the options below it and the
 * preview). `labelRows` is the number of rows of its label, without the
 * description (1 when unset).
 */
export interface StickyLabel extends RowRange {
	labelRows?: number;
}

interface ScrollWindowInput {
	contentRows: number;
	/** Focused block: the view follows it unless focus-follow is off. */
	focus?: RowRange;
	followFocus: boolean;
	regionRows: number;
	/**
	 * A focused block whose label sticks. With `cursorRow` (an open editor)
	 * the label's first row sticks while the block is taller than the region
	 * and the view keeps the cursor line in sight. Without it (a stacked
	 * preview) every label row sticks while the block fills the region, its
	 * first label row is above the view and the label takes at most a third of
	 * the region.
	 */
	sticky?: StickyLabel & { cursorRow?: number };
	top: number;
}

export interface ScrollWindow {
	/** Lines above the first shown row, not counting a sticky label. */
	above: number;
	/** Lines below the last shown row. */
	below: number;
	maxTop: number;
	/** Content row indexes in display order. */
	rows: number[];
	top: number;
}

const clamp = (value: number, min: number, max: number) =>
	Math.max(min, Math.min(max, value));

/**
 * Whether a stacked preview's label rows stick at the region's top when the
 * view starts at content row `top`: the label's first row is above the view,
 * the block fills the rows under the sticky rows, and the label takes at most
 * a third of the region's rows (rounded down), so a sticky label is never cut.
 * A one- or two-row region shows none.
 */
function showsStickyLabel(
	top: number,
	regionRows: number,
	block: StickyLabel | undefined
): boolean {
	return (
		!!block &&
		getLabelRows(block) <= Math.floor(regionRows / 3) &&
		top > block.start &&
		block.end >= top + regionRows - 1
	);
}

function getLabelRows(block: StickyLabel): number {
	return Math.max(1, block.labelRows ?? 1);
}

export function windowScrollRegion(input: ScrollWindowInput): ScrollWindow {
	const total = Math.max(0, input.contentRows);
	const regionRows = Math.max(1, input.regionRows);
	const { sticky } = input;
	const cursorRow = sticky?.cursorRow;

	if (
		input.followFocus &&
		sticky &&
		cursorRow !== undefined &&
		sticky.end - sticky.start > regionRows &&
		regionRows >= 2
	) {
		return windowStickyBlock(total, regionRows, input.top, {
			...sticky,
			cursorRow,
		});
	}

	const label = cursorRow === undefined ? sticky : undefined;
	const plainMaxTop = Math.max(0, total - regionRows);

	// A label that sticks at the plain last top hides the last row under it, so
	// the region scrolls one row further, also when the label stops sticking there.
	const maxTop = showsStickyLabel(plainMaxTop, regionRows, label)
		? plainMaxTop + 1
		: plainMaxTop;

	let top = clamp(input.top, 0, maxTop);

	// One region row cannot hold a sticky label beside the cursor: the cursor wins.
	const focus =
		sticky && cursorRow !== undefined && sticky.end - sticky.start > regionRows
			? { start: cursorRow, end: cursorRow + 1 }
			: input.focus;

	if (input.followFocus && focus) {
		if (focus.end - focus.start > regionRows || focus.start < top) {
			top = focus.start;
		} else if (focus.end > top + regionRows) {
			top = focus.end - regionRows;
		}

		top = clamp(top, 0, maxTop);
	}

	if (label && showsStickyLabel(top, regionRows, label)) {
		return windowBelowStickyRow(total, regionRows, top, maxTop, {
			labelRows: getLabelRows(label),
			start: label.start,
		});
	}

	const end = Math.min(total, top + regionRows);

	return {
		above: top,
		below: total - end,
		maxTop,
		rows: range(top, end),
		top,
	};
}

function windowStickyBlock(
	total: number,
	regionRows: number,
	previousTop: number,
	sticky: RowRange & { cursorRow: number }
): ScrollWindow {
	const inner = regionRows - 1;
	const minTop = sticky.start + 1;
	const blockEnd = Math.min(total, sticky.end);
	const maxInnerTop = Math.max(minTop, blockEnd - inner);
	let top = clamp(previousTop, minTop, maxInnerTop);
	const cursor = clamp(sticky.cursorRow, minTop, blockEnd - 1);

	if (cursor < top) {
		top = cursor;
	} else if (cursor >= top + inner) {
		top = cursor - inner + 1;
	}

	top = clamp(top, minTop, maxInnerTop);

	// An editor's sticky label keeps its first row only.
	return windowBelowStickyRow(
		total,
		regionRows,
		top,
		Math.max(0, total - regionRows),
		{ labelRows: 1, start: sticky.start }
	);
}

/**
 * The label rows at the region's top, then the content under them, which
 * ends where one sticky row's would (`top + regionRows - 1`) and starts
 * `labelRows - 1` rows later. At the first sticky top (one row past the
 * label's first row) the rows under the label continue right after it, so no
 * line hides behind the sticky rows, each scroll step moves one line, and
 * `above` (`top - 1`) does not count the label.
 */
function windowBelowStickyRow(
	total: number,
	regionRows: number,
	top: number,
	maxTop: number,
	label: { labelRows: number; start: number }
): ScrollWindow {
	const end = Math.min(total, top + regionRows - 1);
	const labelEnd = label.start + label.labelRows;

	return {
		above: top - 1,
		below: total - end,
		maxTop,
		rows: [
			...range(label.start, labelEnd),
			...range(Math.max(labelEnd, top + label.labelRows - 1), end),
		],
		top,
	};
}

function range(start: number, end: number): number[] {
	return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

/** Thumb position of the one-column scrollbar, in region rows. */
export function getScrollThumb(
	contentRows: number,
	regionRows: number,
	above: number
): RowRange | undefined {
	if (contentRows <= regionRows || regionRows < 1) {
		return;
	}

	const size = clamp(
		Math.round((regionRows * regionRows) / contentRows),
		1,
		regionRows
	);

	const scrollable = Math.max(1, contentRows - regionRows);

	const start = Math.round(
		(clamp(above, 0, scrollable) / scrollable) * (regionRows - size)
	);

	return { start, end: start + size };
}

/** `↓ N` while lines are below, `↑ N` when only lines above remain. */
export function getScrollCount(above: number, below: number): string {
	if (below > 0) {
		return `↓ ${below}`;
	}

	return above > 0 ? `↑ ${above}` : "";
}

interface MinimizedBarInput {
	answered: number;
	/** Cuts text from the end to at most `width` cells, ending in `…`. */
	cut: (text: string, width: number) => string;
	/** Measures terminal cells. */
	measure: (text: string) => number;
	questions: number;
	title?: string;
	width: number;
}

interface MinimizedBarLine {
	/** `[+]` at the start of the bar, a bare `+` under 3 cells. */
	button: string;
	text: string;
}

/** The minimized bar's restore button, the expanded form's `[-]` turned to `[+]`. */
const RESTORE_BUTTON = "[+]";

/**
 * The minimized bar's one row: `[+]` first, then the text. Parts drop in
 * this order as the width shrinks: the title, then the answered count; then
 * the text is cut from the end, so the button stays whole. Bars under 3 cells
 * drop the side padding.
 */
export function layoutMinimizedBar(input: MinimizedBarInput): MinimizedBarLine {
	const waiting = `${input.questions} question${input.questions === 1 ? "" : "s"} waiting`;
	const answered = input.answered > 0 ? `${input.answered} answered` : "";
	const title = input.title?.replace(/\s+/g, " ").trim() ?? "";
	const inner = input.width - 2 * getMinimizedBarPadding(input.width);
	const button = inner >= input.measure(RESTORE_BUTTON) ? RESTORE_BUTTON : "+";
	const room = inner - input.measure(button) - 1;

	const candidates = [
		[title, waiting, answered],
		[waiting, answered],
		[waiting],
	].map((parts) => parts.filter(Boolean).join(" · "));

	const text = candidates.find((candidate) => input.measure(candidate) <= room);

	if (text !== undefined) {
		return { button, text };
	}

	return { button, text: room >= 1 ? input.cut(waiting, room) : "" };
}

/** Side padding of the minimized bar, in cells. */
export function getMinimizedBarPadding(width: number): number {
	return width >= 3 ? 1 : 0;
}
