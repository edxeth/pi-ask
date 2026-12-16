import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { AskConfig } from "../config/schema.ts";
import {
	type FooterKeymapContext,
	renderFooterKeymaps,
} from "../constants/keymaps.ts";
import { NO_PREVIEW_TEXT } from "../constants/text.ts";
import { UI_DIMENSIONS, UI_TEXT } from "../constants/ui.ts";
import { clamp } from "../math.ts";
import { WIDE_GRAPHEME_CELLS } from "../state/form-layout.ts";
import { wrapText } from "../text.ts";

type Theme = ExtensionContext["ui"]["theme"];
type ThemeColor =
	| "accent"
	| "muted"
	| "text"
	| "dim"
	| "success"
	| "warning"
	| "syntaxString";

/** Zero-width APC string that the ask editor appends to its bottom border. */
export const EDITOR_BOTTOM_BORDER_MARKER = "\u001b_pi-ask:editor-bottom\u0007";

/**
 * An indent that leaves the text at least half the row; otherwise none, so
 * narrow rows keep their columns for text.
 */
export function fitIndent(indent: string, width: number): string {
	return width - visibleWidth(indent) >= getMinTextRoom(width) ? indent : "";
}

/** Half the row, and never less than a two-cell grapheme where the row has two cells. */
function getMinTextRoom(width: number): number {
	return Math.max(
		Math.ceil(width / 2),
		Math.min(Math.max(1, width), WIDE_GRAPHEME_CELLS)
	);
}

/**
 * Prefixes that leave the text at least half the row. Past that they lose
 * their padding spaces; a prefix still too wide gets rows of its own.
 */
function fitPrefixes(
	lines: string[],
	width: number,
	prefix: string,
	continuationPrefix: string
): { continuationPrefix: string; prefix: string } {
	const room = (first: string, rest: string) =>
		width - Math.max(visibleWidth(first), visibleWidth(rest));
	if (room(prefix, continuationPrefix) >= getMinTextRoom(width)) {
		return { continuationPrefix, prefix };
	}
	const first = prefix.replace(LEADING_SPACES, "").replace(TRAILING_SPACES, "");
	const rest = continuationPrefix.trim() === "" ? "" : continuationPrefix;
	const spaced = first ? `${first} ` : "";
	if (room(spaced, rest) >= getMinTextRoom(width)) {
		return { continuationPrefix: rest, prefix: spaced };
	}
	// A label wider than the row gets its own rows; the text follows unprefixed.
	lines.push(...wrapTextWithAnsi(first, Math.max(1, width)));
	return { continuationPrefix: "", prefix: "" };
}

const LEADING_SPACES = /^ +/;
const TRAILING_SPACES = / +$/;

export function pushWrappedText(
	lines: string[],
	text: string,
	width: number,
	theme: Theme,
	color: ThemeColor,
	rawPrefix = "",
	rawContinuationPrefix = rawPrefix
) {
	const { prefix, continuationPrefix } = fitPrefixes(
		lines,
		width,
		rawPrefix,
		rawContinuationPrefix
	);
	// Wrap for the wider prefix, or continuation lines get cut with "...".
	const availableWidth = Math.max(
		1,
		width - Math.max(visibleWidth(prefix), visibleWidth(continuationPrefix))
	);
	const wrapped = wrapText(text, availableWidth);
	for (let index = 0; index < wrapped.length; index++) {
		const line = wrapped[index];
		const currentPrefix = index === 0 ? prefix : continuationPrefix;
		// Safety guard only: the line is wrapped to the width above.
		lines.push(
			truncateToWidth(`${currentPrefix}${theme.fg(color, line)}`, width)
		);
	}
	if (wrapped.length === 0) {
		lines.push(truncateToWidth(prefix, width));
	}
}

/** Side padding of an editor or input bar: none under 4 columns. */
function getBarPadding(availableWidth: number): number {
	return availableWidth >= 4 ? UI_DIMENSIONS.editorBarPadding : 0;
}

/** Text columns inside an editor or input bar of `availableWidth`. */
export function getEditorTextWidth(availableWidth: number): number {
	return Math.max(1, availableWidth - getBarPadding(availableWidth));
}

/**
 * Width the editor renders its text at. pi's editor keeps one cell for its
 * cursor, so it is never given fewer than a two-cell grapheme and that cell
 * (narrower widths would make it loop on a wide grapheme); at such widths a
 * row ending in the cursor cell loses that cell, never its text.
 */
export function getEditorRenderWidth(availableWidth: number): number {
	return Math.max(getEditorTextWidth(availableWidth), WIDE_GRAPHEME_CELLS + 1);
}

export function renderInputLine(
	line: string,
	availableWidth: number,
	theme: Theme,
	color: ThemeColor = "text"
): string {
	const innerWidth = getEditorTextWidth(availableWidth);
	const side = " ".repeat(getBarPadding(availableWidth) / 2);
	// Safety guard only: callers wrap the text to this inner width.
	const truncated = truncateToWidth(line, innerWidth);
	const padding = " ".repeat(Math.max(0, innerWidth - visibleWidth(truncated)));
	return theme.bg(
		"selectedBg",
		`${side}${theme.fg(color, truncated)}${padding}${side}`
	);
}

export function renderEditorBlock(args: {
	lines: string[];
	editorLines: string[];
	width: number;
	theme: Theme;
	indent: string;
	availableWidth: number;
	placeholder?: string;
	placeholderColor?: ThemeColor;
	contentColor?: ThemeColor;
	isEmpty?: boolean;
}) {
	const {
		lines,
		editorLines,
		width,
		theme,
		indent,
		availableWidth,
		placeholder,
		placeholderColor = "muted",
		isEmpty = false,
	} = args;
	const innerLines = getEditorContentLines(editorLines);

	if (isEmpty && placeholder) {
		// The placeholder wraps inside the bar, so it is never cut.
		for (const line of wrapText(
			placeholder,
			getEditorTextWidth(availableWidth)
		)) {
			lines.push(
				truncateToWidth(
					`${indent}${renderInputLine(line, availableWidth, theme, placeholderColor)}`,
					width
				)
			);
		}
		return;
	}

	for (const editorLine of innerLines) {
		lines.push(
			truncateToWidth(
				`${indent}${renderEditorLine(editorLine, availableWidth, theme)}`,
				width
			)
		);
	}
}

export function renderLabeledEditorBlock(args: {
	lines: string[];
	label: string;
	editorLines: string[];
	width: number;
	theme: Theme;
	indent: string;
	availableWidth: number;
	placeholder?: string;
	placeholderColor?: ThemeColor;
	isEmpty?: boolean;
}) {
	const {
		lines,
		label,
		editorLines,
		width,
		theme,
		indent,
		availableWidth,
		placeholder,
		placeholderColor = "muted",
		isEmpty = false,
	} = args;
	const contentLines = getEditorContentLines(editorLines);
	const labelText = theme.fg("accent", label);
	const contentIndent = `${indent}${" ".repeat(visibleWidth(label) + 1)}`;
	const editorWidth = Math.max(1, availableWidth - visibleWidth(label) - 1);
	const firstLine =
		isEmpty && placeholder
			? renderInputLine(placeholder, editorWidth, theme, placeholderColor)
			: renderEditorLine(contentLines[0] ?? "", editorWidth, theme);

	lines.push(truncateToWidth(`${indent}${labelText} ${firstLine}`, width));

	for (const editorLine of contentLines.slice(1)) {
		lines.push(
			truncateToWidth(
				`${contentIndent}${renderEditorLine(editorLine, availableWidth, theme)}`,
				width
			)
		);
	}
}

function getEditorContentLines(editorLines: string[]): string[] {
	if (editorLines.length <= 2) {
		return editorLines;
	}

	// The editor renders its top border, every text line, its bottom border,
	// then any autocomplete rows. The ask editor marks its bottom border; an
	// unmarked editor has no autocomplete rows, so its last row is the border.
	const contentLines = editorLines.slice(1);
	const marked = contentLines.findIndex((line) =>
		line.includes(EDITOR_BOTTOM_BORDER_MARKER)
	);
	const borderIndex = marked >= 0 ? marked : contentLines.length - 1;
	return contentLines.filter((_, index) => index !== borderIndex);
}

function renderEditorLine(
	line: string,
	availableWidth: number,
	theme: Theme
): string {
	const innerWidth = getEditorTextWidth(availableWidth);
	// The editor wraps its text to this inner width; only its cursor cell can
	// pass it (see getEditorRenderWidth), so the cut adds no ellipsis.
	const truncated = truncateToWidth(line, innerWidth, "");
	const padding = " ".repeat(Math.max(0, innerWidth - visibleWidth(truncated)));
	return renderPersistentBackground(
		`${truncated}${padding}`,
		theme,
		"selectedBg",
		getBarPadding(availableWidth) > 0
	);
}

function renderPersistentBackground(
	text: string,
	theme: Theme,
	background: "selectedBg",
	padded = true
): string {
	const side = padded ? " " : "";
	const marker = "__PI_BG_MARKER__";
	const wrappedMarker = theme.bg(background, marker);
	const markerIndex = wrappedMarker.indexOf(marker);
	if (markerIndex === -1) {
		return theme.bg(background, `${side}${text}${side}`);
	}

	const prefix = wrappedMarker.slice(0, markerIndex);
	const suffix = wrappedMarker.slice(markerIndex + marker.length);
	const ansiReset = "\u001b[0m";
	const reopenedText = text.split(ansiReset).join(`${ansiReset}${prefix}`);
	return `${prefix}${side}${reopenedText}${side}${suffix}`;
}

/** Text columns inside a box of `width`, after borders and inner padding. */
function boxTextWidth(width: number): number {
	return Math.max(1, width - 2 - 2 * UI_DIMENSIONS.boxPadding);
}

export function renderBox(
	content: Array<{
		text: string;
		color: ThemeColor;
		preserveSpacing?: boolean;
	}>,
	width: number,
	theme: Theme
): string[] {
	const textWidth = boxTextWidth(width);
	const ruleWidth = textWidth + 2 * UI_DIMENSIONS.boxPadding;
	const inset = " ".repeat(UI_DIMENSIONS.boxPadding);
	const top = theme.fg("border", `┌${"─".repeat(ruleWidth)}┐`);
	const bottom = theme.fg("border", `└${"─".repeat(ruleWidth)}┘`);
	const lines = [top];
	for (const item of content) {
		for (const rawLine of item.preserveSpacing
			? wrapPreviewLine(item.text, textWidth)
			: wrapText(item.text, textWidth)) {
			const line = theme.fg(item.color, rawLine);
			const padding = " ".repeat(Math.max(0, textWidth - visibleWidth(line)));
			lines.push(
				`${theme.fg("border", "│")}${inset}${line}${padding}${inset}${theme.fg("border", "│")}`
			);
		}
	}
	lines.push(bottom);
	return lines;
}

/** Marks a preview line continued from the row above. */
export const PREVIEW_CONTINUATION = "↪ ";

/**
 * Wraps one preview line to the width, keeping its spaces so ASCII diagrams
 * stay intact. A break falls after the last space that fits, or inside a word
 * wider than the row; each continuation starts with `↪`. Nothing is cut.
 * Escape sequences stay whole and take no cells; a style active at a break
 * ends with a reset and starts again after the continuation mark.
 */
export function wrapPreviewLine(line: string, width: number): string[] {
	const rowWidth = Math.max(1, width);
	if (visibleWidth(line) <= rowWidth) {
		return [line];
	}
	// Under 4 columns the continuation mark would leave too little text.
	const mark = rowWidth >= 4 ? PREVIEW_CONTINUATION : "";
	const continuationRoom = Math.max(1, rowWidth - visibleWidth(mark));
	// One pass over the tokens: each row scans only its own cells.
	const tokens = tokenizePreviewLine(line);
	const widths = tokens.map((token) =>
		token.escape ? 0 : visibleWidth(token.text)
	);
	let remaining = widths.reduce((sum, cells) => sum + cells, 0);
	const rows: string[] = [];
	let style: string[] = [];
	let start = 0;
	let room = rowWidth;
	const pushRow = (cut: number) => {
		const lead = rows.length === 0 ? "" : `${mark}${style.join("")}`;
		const part = tokens.slice(start, cut);
		for (const token of part) {
			style = applySgr(style, token);
		}
		for (let index = start; index < cut; index++) {
			remaining -= widths[index] ?? 0;
		}
		const text = part.map((token) => token.text).join("");
		rows.push(`${lead}${text}${style.length > 0 ? SGR_RESET : ""}`);
		start = cut;
	};
	while (remaining > room) {
		pushRow(breakPreviewRow(tokens, widths, start, room));
		room = continuationRoom;
	}
	pushRow(tokens.length);
	return rows;
}

const SGR_RESET = "\u001b[0m";
interface PreviewToken {
	escape: boolean;
	text: string;
}

/** Graphemes and whole escape sequences, in order. */
function tokenizePreviewLine(line: string): PreviewToken[] {
	const tokens: PreviewToken[] = [];
	let index = 0;
	while (index < line.length) {
		const escapeAt = line.indexOf("\u001b", index);
		const textEnd = escapeAt === -1 ? line.length : escapeAt;
		for (const { segment } of GRAPHEMES.segment(line.slice(index, textEnd))) {
			tokens.push({ escape: false, text: segment });
		}
		if (escapeAt === -1) {
			break;
		}
		index = escapeSequenceEnd(line, escapeAt);
		tokens.push({ escape: true, text: line.slice(escapeAt, index) });
	}
	return tokens;
}

const STRING_ESCAPES = new Set(["]", "_", "P", "^", "X"]);

/** End of the escape sequence at `start`: a CSI sequence, an OSC/APC/DCS string, or a two-byte escape. */
function escapeSequenceEnd(line: string, start: number): number {
	const kind = line[start + 1];
	if (kind === undefined) {
		return start + 1;
	}
	if (kind === "[") {
		let index = start + 2;
		// Parameter and intermediate bytes, then one final byte.
		while (index < line.length && isCsiBody(line.charCodeAt(index))) {
			index++;
		}
		return Math.min(line.length, index + 1);
	}
	if (!STRING_ESCAPES.has(kind)) {
		return start + 2;
	}
	const bell = line.indexOf("\u0007", start + 2);
	const terminator = line.indexOf("\u001b\\", start + 2);
	const ends = [
		bell === -1 ? line.length : bell + 1,
		terminator === -1 ? line.length : terminator + 2,
	];
	return Math.min(...ends);
}

function isCsiBody(code: number): boolean {
	return code >= 0x20 && code <= 0x3f;
}

/** The SGR sequences still in effect after `token`. */
function applySgr(style: string[], token: PreviewToken): string[] {
	const sequence = token.text;
	if (
		!(token.escape && sequence.startsWith("\u001b[") && sequence.endsWith("m"))
	) {
		return style;
	}
	const params = sequence.slice(2, -1);
	return params === "" || params === "0" ? [] : [...style, sequence];
}

/** End of the row from `start`: after the last space that fits, else as many graphemes as fit (at least one). */
function breakPreviewRow(
	tokens: PreviewToken[],
	widths: number[],
	start: number,
	room: number
): number {
	let used = 0;
	let fit = start;
	let afterSpace = 0;
	let seenText = false;
	for (let index = start; index < tokens.length; index++) {
		used += widths[index] ?? 0;
		if (used > room) {
			break;
		}
		fit = index + 1;
		const token = tokens[index];
		const text = token?.escape ? "" : (token?.text ?? "");
		if (text === " " && seenText) {
			afterSpace = index + 1;
		}
		seenText ||= text.trim() !== "";
	}
	const cut = afterSpace > 0 && fit < tokens.length ? afterSpace : fit;
	return Math.max(start + 1, cut);
}

/** Widest line of a preview, in cells. */
export function measurePreviewWidth(preview: string | undefined): number {
	return Math.max(
		0,
		...(preview ?? NO_PREVIEW_TEXT)
			.split("\n")
			.map((line) => visibleWidth(line))
	);
}

/** Whether every line of a preview fits a box of `boxWidth` without wrapping. */
export function previewFitsBox(
	preview: string | undefined,
	boxWidth: number
): boolean {
	return measurePreviewWidth(preview) <= boxTextWidth(boxWidth);
}

/**
 * The preview box of the focused option at full height: its label, its
 * description and every preview line, wrapped, never cut. The form's scroll
 * region scrolls it.
 */
export function renderPreviewPaneContent(
	selectedOption:
		| {
				label: string;
				description?: string;
				preview?: string;
		  }
		| undefined,
	theme: Theme,
	width: number
): string[] {
	if (!selectedOption) {
		return renderBox([{ text: NO_PREVIEW_TEXT, color: "dim" }], width, theme);
	}
	const content: Array<{
		text: string;
		color: ThemeColor;
		preserveSpacing?: boolean;
	}> = [{ text: selectedOption.label, color: "accent" }];
	if (selectedOption.description) {
		content.push({ text: selectedOption.description, color: "muted" });
	}
	content.push({ text: "", color: "dim" });
	for (const previewLine of (selectedOption.preview ?? NO_PREVIEW_TEXT).split(
		"\n"
	)) {
		content.push({
			text: previewLine,
			color: selectedOption.preview ? "text" : "dim",
			preserveSpacing: true,
		});
	}
	return renderBox(content, width, theme);
}

// Box-drawing, block and arrow characters (DESIGN.md Preview, round 5).
const DRAWING_CHARACTER = /[\u2190-\u21FF\u2500-\u259F\u25B2-\u25C0]/u;

/** Columns one preview pan key press moves the drawing lines. */
export const PREVIEW_PAN_STEP = 8;
export const PAN_MARKER_LEFT = "‹";
export const PAN_MARKER_RIGHT = "›";

/** A drawing line never wraps; it pans when it is wider than the space. */
export function isDrawingLine(line: string): boolean {
	return DRAWING_CHARACTER.test(line);
}

/** Widest drawing line of a preview, in cells; 0 without one. */
export function measureDrawingWidth(preview: string | undefined): number {
	return Math.max(
		0,
		...(preview ?? "")
			.split("\n")
			.filter(isDrawingLine)
			.map((line) => visibleWidth(line))
	);
}

/** Pan state of a preview: the shared offset of its drawing lines and its largest value. */
export interface PreviewPanState {
	maxOffset: number;
	offset: number;
}

/**
 * The pan geometry of a preview shown in `textWidth` columns: undefined when
 * every drawing line fits; otherwise the drawing lines show in a view one
 * column narrower on each side, and the offset is clamped so the widest
 * drawing line's end can be reached.
 */
export function getPreviewPan(
	preview: string | undefined,
	textWidth: number,
	requestedOffset: number
): (PreviewPanState & { markers: boolean; viewWidth: number }) | undefined {
	const widest = measureDrawingWidth(preview);
	if (widest <= textWidth) {
		return;
	}
	// Under 3 columns the marker columns go, so the view keeps a column.
	const markers = textWidth >= 3;
	const viewWidth = Math.max(1, markers ? textWidth - 2 : textWidth);
	const maxOffset = Math.max(0, widest - viewWidth);
	return {
		markers,
		maxOffset,
		offset: clamp(requestedOffset, 0, maxOffset),
		viewWidth,
	};
}

/**
 * One drawing line in the pan view, between its two marker columns: `‹` when
 * columns are hidden on the left, `›` when the line goes on past the right
 * edge, a space otherwise. A marker never covers a character.
 */
export function panDrawingLine(
	line: string,
	offset: number,
	viewWidth: number
): { left: string; right: string; text: string } {
	return {
		left: offset > 0 ? PAN_MARKER_LEFT : " ",
		right: visibleWidth(line) > offset + viewWidth ? PAN_MARKER_RIGHT : " ",
		text: sliceColumns(line, offset, viewWidth),
	};
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Columns `start` to `start + width` of a plain line, padded to `width`. A wide
 * character cut by an edge shows as spaces, so the other columns keep their place.
 */
function sliceColumns(line: string, start: number, width: number): string {
	let column = 0;
	let text = "";
	for (const { segment } of GRAPHEMES.segment(line)) {
		const cells = visibleWidth(segment);
		if (column >= start && column + cells <= start + width) {
			text += " ".repeat(column - start - visibleWidth(text)) + segment;
		}
		column += cells;
	}
	return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

/**
 * The focused option's preview stacked under the options, without a border so
 * the content gets the full width: label, description, then every preview
 * line. Prose lines wrap with `↪`; drawing lines never wrap and, when one is
 * wider than `width`, all of them pan together by `requestedOffset`.
 */
/** The focused option's label and description, then a blank row. */
function renderStackedPreviewHeading(
	selectedOption: { label: string; description?: string } | undefined,
	theme: Theme,
	width: number
): string[] {
	if (!selectedOption) {
		return [];
	}
	return [
		...wrapText(selectedOption.label, width).map((line) =>
			theme.fg("accent", line)
		),
		...(selectedOption.description
			? wrapText(selectedOption.description, width).map((line) =>
					theme.fg("muted", line)
				)
			: []),
		"",
	];
}

export function renderStackedPreviewContent(
	selectedOption:
		| {
				label: string;
				description?: string;
				preview?: string;
		  }
		| undefined,
	theme: Theme,
	width: number,
	requestedOffset: number
): { lines: string[]; pan?: PreviewPanState } {
	const textWidth = Math.max(1, width);
	const lines = renderStackedPreviewHeading(selectedOption, theme, textWidth);
	const preview = selectedOption?.preview;
	const color: ThemeColor = preview ? "text" : "dim";
	const pan = getPreviewPan(preview, textWidth, requestedOffset);
	for (const previewLine of (preview ?? NO_PREVIEW_TEXT).split("\n")) {
		if (!(pan && isDrawingLine(previewLine))) {
			// A drawing line that does not pan fits the width.
			const rows = isDrawingLine(previewLine)
				? [previewLine]
				: wrapPreviewLine(previewLine, textWidth);
			lines.push(...rows.map((row) => theme.fg(color, row)));
			continue;
		}
		const { left, right, text } = panDrawingLine(
			previewLine,
			pan.offset,
			pan.viewWidth
		);
		lines.push(
			pan.markers
				? `${theme.fg("dim", left)}${theme.fg(color, text)}${theme.fg("dim", right)}`
				: theme.fg(color, text)
		);
	}
	return {
		lines,
		pan: pan && { maxOffset: pan.maxOffset, offset: pan.offset },
	};
}

export function mergeColumns(
	left: string[],
	right: string[],
	leftWidth: number,
	width: number
): string[] {
	const lines: string[] = [];
	const rowCount = Math.max(left.length, right.length);
	for (let index = 0; index < rowCount; index++) {
		const leftLine = left[index] ?? "";
		const rightLine = right[index] ?? "";
		const paddedLeft = padToVisibleWidth(leftLine, leftWidth);
		// Safety guard only: both columns are wrapped to their widths.
		lines.push(truncateToWidth(`${paddedLeft}  ${rightLine}`, width));
	}
	return lines;
}

/** Right-column width of the side-by-side preview layout. */
export function getPreviewRightWidth(leftWidth: number, width: number): number {
	return Math.max(
		UI_DIMENSIONS.previewMinRightWidth,
		width - leftWidth - 2 - UI_DIMENSIONS.contentRightMargin
	);
}

export function measurePreviewLeftWidth(
	options: Array<{
		label: string;
		recommended?: boolean;
	}>,
	width: number
): number {
	let widest = 0;
	for (let index = 0; index < options.length; index++) {
		const option = options[index];
		widest = Math.max(
			widest,
			visibleWidth(`${index + 1}. ${option.label}`),
			option.recommended ? visibleWidth(UI_TEXT.recommendedMarker) : 0
		);
	}

	const preferred = widest + 4;
	const maxWidth = Math.min(
		UI_DIMENSIONS.previewLeftMaxWidth,
		Math.floor(width * UI_DIMENSIONS.previewLeftRatio)
	);
	return clamp(
		preferred,
		UI_DIMENSIONS.previewLeftMinWidth,
		Math.max(UI_DIMENSIONS.previewLeftMinWidth, maxWidth)
	);
}

export function getSavedNotePrefixes(
	theme: Theme,
	args: { indent: string; label?: string }
) {
	const title = args.label
		? `${args.label} ${UI_TEXT.questionNoteTitle}`
		: UI_TEXT.questionNoteTitle;
	return {
		prefix: `${args.indent}${theme.fg("syntaxString", title)} `,
		continuationPrefix: `${args.indent}${" ".repeat(visibleWidth(title) + 1)}`,
	};
}

export function pushSavedNote(args: {
	lines: string[];
	note: string;
	width: number;
	theme: Theme;
	indent: string;
	label?: string;
}) {
	const { lines, note, width, theme, indent, label } = args;
	const { prefix, continuationPrefix } = getSavedNotePrefixes(theme, {
		indent,
		label,
	});
	pushWrappedText(
		lines,
		note,
		width,
		theme,
		"muted",
		prefix,
		continuationPrefix
	);
}

export function renderFooterText(
	config: AskConfig,
	mode: FooterKeymapContext
): string {
	return renderFooterKeymaps(config, mode);
}

function padToVisibleWidth(text: string, width: number): string {
	return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}
