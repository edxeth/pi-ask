import { isCustomOnlyAnswer } from "./state/answers.ts";
import type { AskResult, AskValidationIssue } from "./types.ts";

/** A note under a question's answer: a question note, or a note on one selected option. */
interface TranscriptNote {
	/** The option the note belongs to; none for a question note. */
	option?: string;
	text: string;
}

/** One question in the transcript's answer rows. */
interface TranscriptAnswer {
	/** The answer labels joined with ", "; none when the question has no answer. */
	answer?: string;
	label: string;
	notes: TranscriptNote[];
	/** The user typed the answer and selected no option. */
	typed: boolean;
}

/** One row under "More detail requested". */
interface TranscriptElaboration {
	/** The answer the question had, for a question with an answer and no elaboration item. */
	after?: string;
	label: string;
	note?: string;
	option?: string;
}

/**
 * What an `ask_user` result shows in the transcript, before layout and colour. Whether an
 * unanswered question reads `waiting` or `no answer` depends on the open form, so the
 * renderer decides it.
 */
export type TranscriptRows =
	| {
			kind: "answers";
			questions: TranscriptAnswer[];
			/** Some questions were shown as multi-select by the user's setting. */
			presentationNote: boolean;
	  }
	| { kind: "ended"; reason: "user" | "aborted" | "ui_unavailable" }
	| { kind: "invalid"; issues: AskValidationIssue[] }
	| { kind: "elaborate"; items: TranscriptElaboration[] };

export function transcriptRows(result: AskResult): TranscriptRows {
	if (result.error) {
		return { kind: "invalid", issues: result.error.issues };
	}

	if (result.cancelled) {
		return {
			kind: "ended",
			reason:
				result.cancelReason === "aborted" ||
				result.cancelReason === "ui_unavailable"
					? result.cancelReason
					: "user",
		};
	}

	if (result.mode === "elaborate") {
		return { kind: "elaborate", items: elaborationRows(result) };
	}

	// Every question's metadata counts, answered or not (DESIGN.md Transcript rows, Answer rows).
	const presentationNote = result.questions.some(
		(question) =>
			question.presentedType !== undefined &&
			question.presentedType !== question.type
	);

	const questions = result.questions.map((question): TranscriptAnswer => {
		const answer = result.answers[question.id];

		if (!answer) {
			return { label: question.label, typed: false, notes: [] };
		}

		const notes: TranscriptNote[] = answer.note ? [{ text: answer.note }] : [];

		for (const [index, value] of answer.values.entries()) {
			const text = answer.optionNotes?.[value];

			if (text) {
				notes.push({ option: answer.labels[index] ?? value, text });
			}
		}

		const text = answer.labels.join(", ");

		return {
			label: question.label,
			answer: text || undefined,
			typed: !!text && isCustomOnlyAnswer(answer),
			notes,
		};
	});

	return { kind: "answers", questions, presentationNote };
}

function elaborationRows(result: AskResult): TranscriptElaboration[] {
	const items = result.elaboration?.items ?? [];

	if (items.length > 0) {
		return items.map((item) => ({
			label: item.question.label,
			option: "option" in item ? item.option.label : undefined,
			note: item.note,
		}));
	}

	return result.questions.flatMap((question) => {
		const labels = result.answers[question.id]?.labels ?? [];

		return labels.length > 0
			? [{ label: question.label, after: labels.join(", ") }]
			: [];
	});
}
