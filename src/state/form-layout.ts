/**
 * Pure layout rules of the ask form: the height budget, the pinned prompt,
 * the scroll-region window, the scroll cue and the minimized bar.
 */

/** The form never shrinks below this many rows, unless fewer rows exist. */
export const MIN_FORM_ROWS = 10;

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

export interface ArrowScrollInput {
	direction: 1 | -1;
	/** Focused block in scroll-region content rows. */
	focus?: RowRange;
	isFirst: boolean;
	isLast: boolean;
	maxTop: number;
	regionRows: number;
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
	if (input.direction > 0) {
		if (focus.end > top + regionRows) {
			return clamp(
				Math.min(top + step, focus.end - regionRows),
				top + 1,
				maxTop
			);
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

/** The prompt stays pinned while it takes at most a third of the form. */
export function isPromptPinned(promptRows: number, formRows: number): boolean {
	return promptRows <= Math.floor(formRows / 3);
}

export interface RowRange {
	end: number;
	start: number;
}

export interface ScrollWindowInput {
	contentRows: number;
	/** Focused block: the view follows it unless focus-follow is off. */
	focus?: RowRange;
	followFocus: boolean;
	regionRows: number;
	/** An open editor: its label row sticks while the block is taller than the region. */
	sticky?: RowRange & { cursorRow: number };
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

export function windowScrollRegion(input: ScrollWindowInput): ScrollWindow {
	const total = Math.max(0, input.contentRows);
	const regionRows = Math.max(1, input.regionRows);
	const maxTop = Math.max(0, total - regionRows);
	const { sticky } = input;
	if (
		input.followFocus &&
		sticky &&
		sticky.end - sticky.start > regionRows &&
		regionRows >= 2
	) {
		return windowStickyBlock(total, regionRows, input.top, sticky);
	}
	let top = clamp(input.top, 0, maxTop);
	// One region row cannot hold a sticky label beside the cursor: the cursor wins.
	const focus =
		sticky && sticky.end - sticky.start > regionRows
			? { start: sticky.cursorRow, end: sticky.cursorRow + 1 }
			: input.focus;
	if (input.followFocus && focus) {
		if (focus.end - focus.start > regionRows || focus.start < top) {
			top = focus.start;
		} else if (focus.end > top + regionRows) {
			top = focus.end - regionRows;
		}
		top = clamp(top, 0, maxTop);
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
	const end = Math.min(total, top + inner);
	return {
		above: top - 1,
		below: total - end,
		maxTop: Math.max(0, total - regionRows),
		rows: [sticky.start, ...range(top, end)],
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

export interface MinimizedBarInput {
	answered: number;
	/** Measures terminal cells. */
	measure: (text: string) => number;
	questions: number;
	title?: string;
	width: number;
}

export interface MinimizedBarLine {
	left: string;
	right: string;
}

/** The minimized bar's restore button, the expanded form's `[-]` turned to `[+]`. */
export const RESTORE_BUTTON = "[+]";

/**
 * Lines of the minimized bar. Parts drop in this order as the width shrinks:
 * the title, then the answered count; only then the
 * bar wraps word by word; a word wider than the bar breaks across rows, so
 * no row is wider than the terminal. Bars under 3 cells drop the side padding.
 */
export function layoutMinimizedBar(
	input: MinimizedBarInput
): MinimizedBarLine[] {
	const waiting = `${input.questions} question${input.questions === 1 ? "" : "s"} waiting`;
	const answered = input.answered > 0 ? `${input.answered} answered` : "";
	const title = input.title?.trim() ?? "";
	const left = (parts: string[]) => `● ${parts.filter(Boolean).join(" · ")}`;
	const candidates: MinimizedBarLine[] = [
		{ left: left([title, waiting, answered]), right: RESTORE_BUTTON },
		{ left: left([waiting, answered]), right: RESTORE_BUTTON },
		{ left: left([waiting]), right: RESTORE_BUTTON },
	];
	for (const candidate of candidates) {
		// One cell of padding on each side and at least one cell between.
		if (
			input.measure(candidate.left) + input.measure(candidate.right) + 3 <=
			input.width
		) {
			return [candidate];
		}
	}
	const inner = Math.max(
		1,
		input.width - 2 * getMinimizedBarPadding(input.width)
	);
	return [
		...wrapWords(left([waiting]), inner, input.measure).map((line) => ({
			left: line,
			right: "",
		})),
		...wrapWords(RESTORE_BUTTON, inner, input.measure).map((line) => ({
			left: "",
			right: line,
		})),
	];
}

/** Side padding of the minimized bar, in cells. */
export function getMinimizedBarPadding(width: number): number {
	return width >= 3 ? 1 : 0;
}

/** Splits a word wider than `width` into pieces that fit, one grapheme at a time. */
function breakWord(
	word: string,
	width: number,
	measure: (text: string) => number
): string[] {
	if (measure(word) <= width) {
		return [word];
	}
	const pieces: string[] = [];
	let current = "";
	for (const { segment } of GRAPHEMES.segment(word)) {
		if (current && measure(current + segment) > width) {
			pieces.push(current);
			current = "";
		}
		current += segment;
	}
	if (current) {
		pieces.push(current);
	}
	return pieces;
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function wrapWords(
	text: string,
	width: number,
	measure: (text: string) => number
): string[] {
	const lines: string[] = [];
	let current = "";
	const words = text
		.split(" ")
		.flatMap((word) => breakWord(word, width, measure));
	for (const word of words) {
		const next = current ? `${current} ${word}` : word;
		if (current && measure(next) > width) {
			lines.push(current);
			current = word;
		} else {
			current = next;
		}
	}
	if (current) {
		lines.push(current);
	}
	return lines;
}
