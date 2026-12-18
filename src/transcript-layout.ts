import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { TranscriptRows } from "./result.ts";

type ToolTheme = ExtensionContext["ui"]["theme"];

/** Mark, gap, label, two spaces: the cells before the answer column, besides the label. */
const COLUMN_CELLS = 4;

/** DESIGN.md Transcript rows, Stacked fallback: columns while they take at most 40% of the box. */
const COLUMNS_SHARE = 0.4;

const STACKED_INDENT = 2;
const WHITESPACE_RUN = /\s+/g;

const PRESENTATION_NOTE =
	"Some questions were shown as multi-select by your setting.";

/**
 * `text` wrapped within `width`, every row after the first indented by `indent` cells; the
 * first row starts with `prefix`, which takes those cells. Nothing is cut: a word wider than
 * its row is broken across rows.
 */
export function hangingRows(
	text: string,
	width: number,
	indent: number,
	prefix = " ".repeat(indent)
): string[] {
	const room = width - indent;

	// A row too narrow for the indent gets the prefix alone and the text at full width. A prefix
	// wider than the row wraps too, so a 1-cell row gets the mark without its gap. pi-tui cannot
	// fit a 2-cell grapheme (CJK, emoji) into a 1-cell row; that is pi's limit for every component.
	if (room < 2) {
		const rows = wrapTextWithAnsi(text, Math.max(1, width));

		if (!prefix.trim()) {
			return rows;
		}

		return [
			...(visibleWidth(prefix) > width
				? wrapTextWithAnsi(prefix, Math.max(1, width))
				: [prefix]),
			...rows,
		];
	}

	return wrapTextWithAnsi(text, room).map(
		(row, index) => (index === 0 ? prefix : " ".repeat(indent)) + row
	);
}

/** One labelled row group: a mark, a label, then its value rows (answer, notes). */
interface LabelledRow {
	label: string;
	mark: string;
	values: string[];
}

/**
 * The rows of labelled values: columns, each value starting in one shared column after the
 * widest label; stacked, label and values on their own rows, when that column takes more than
 * 40% of the width.
 */
function labelledRows(
	labelled: LabelledRow[],
	theme: ToolTheme,
	width: number
): string[] {
	// A label or issue path can hold line breaks (labels are only trimmed). pi writes each row as
	// one terminal line, so every whitespace run shows as one space; nothing else is dropped.
	const rows = labelled.map((row) => ({
		...row,
		label: row.label.replace(WHITESPACE_RUN, " "),
	}));

	const labelWidth = Math.max(0, ...rows.map((row) => visibleWidth(row.label)));
	const column = COLUMN_CELLS + labelWidth;

	if (column > width * COLUMNS_SHARE) {
		return rows.flatMap((row) => [
			...hangingRows(
				theme.fg("muted", row.label),
				width,
				STACKED_INDENT,
				`${row.mark} `
			),
			...row.values.flatMap((value) =>
				hangingRows(value, width, STACKED_INDENT)
			),
		]);
	}

	return rows.flatMap((row) => {
		const label = theme.fg(
			"muted",
			row.label + " ".repeat(labelWidth - visibleWidth(row.label))
		);

		return row.values.flatMap((value, index) =>
			hangingRows(
				value,
				width,
				column,
				index === 0 ? `${row.mark} ${label}  ` : undefined
			)
		);
	});
}

/** The cells of a status mark and its space, `✗ `. */
const MARK_WIDTH = 2;

/** The status text of an ask that ended without answers, after its `✗ ` mark. */
function endedText(
	reason: Extract<TranscriptRows, { kind: "ended" }>["reason"],
	theme: ToolTheme
): string {
	if (reason === "ui_unavailable") {
		return theme.fg("warning", "Not asked, pi was not in interactive mode");
	}

	// No /ask:replay hint: replay reopens the newest saved ask on the branch, which need not be
	// this one (owner, after review, 2026-12-18).
	return theme.fg(
		"warning",
		reason === "aborted" ? "Stopped, the run was aborted" : "Cancelled"
	);
}

/**
 * The transcript rows of an `ask_user` result within `width`. `formOpen`: the form still
 * waits for the user, so an unanswered question reads `waiting` rather than `no answer`.
 */
export function transcriptLines(
	rows: TranscriptRows,
	theme: ToolTheme,
	width: number,
	formOpen: boolean
): string[] {
	switch (rows.kind) {
		case "ended":
			// Later rows start after the `✗ ` mark.
			return hangingRows(
				endedText(rows.reason, theme),
				width,
				MARK_WIDTH,
				theme.fg("warning", "✗ ")
			);
		case "invalid":
			return [
				...hangingRows(theme.fg("error", "✗ Invalid ask"), width, 0),
				...labelledRows(
					rows.issues.map((issue) => ({
						mark: " ",
						label: issue.path,
						values: [theme.fg("text", issue.message)],
					})),
					theme,
					width
				),
			];
		case "elaborate":
			return [
				...hangingRows(
					theme.fg("accent", theme.bold("More detail requested")),
					width,
					0
				),
				...labelledRows(
					rows.items.map((item) => ({
						mark: theme.fg("accent", "?"),
						label: item.label,
						values: [
							item.after === undefined
								? (item.option === undefined
										? ""
										: theme.fg("text", item.option) + theme.fg("dim", " · ")) +
									theme.fg("text", item.note ?? "")
								: theme.fg("dim", "after ") + theme.fg("text", item.after),
						],
					})),
					theme,
					width
				),
			];
		case "answers":
			return answerLines(rows, theme, width, formOpen);
		default:
			return rows satisfies never;
	}
}

/** The answer rows: one per question, then the presentation note. */
function answerLines(
	rows: Extract<TranscriptRows, { kind: "answers" }>,
	theme: ToolTheme,
	width: number,
	formOpen: boolean
): string[] {
	return [
		...labelledRows(
			rows.questions.map((question) => ({
				mark:
					question.answer === undefined
						? theme.fg("dim", "○")
						: theme.fg("success", "●"),
				label: question.label,
				values: [
					question.answer === undefined
						? theme.fg("dim", formOpen ? "waiting" : "no answer")
						: (question.typed ? theme.fg("dim", "(typed) ") : "") +
							theme.fg("text", question.answer),
					...question.notes.map(
						(note) =>
							theme.fg(
								"dim",
								note.option === undefined ? "note " : `${note.option} note `
							) + theme.fg("muted", note.text)
					),
				],
			})),
			theme,
			width
		),
		...(rows.presentationNote
			? hangingRows(theme.fg("dim", PRESENTATION_NOTE), width, 0)
			: []),
	];
}
