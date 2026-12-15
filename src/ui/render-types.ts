import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Editor } from "@earendil-works/pi-tui";
import type {
	getAnswer,
	getCurrentQuestion,
	getRenderableOptions,
} from "../state/selectors.ts";
import type { AskDisplayOption, AskState } from "../types.ts";

export type Theme = ExtensionContext["ui"]["theme"];

export interface QuestionRenderContext {
	editor: Editor;
	lines: string[];
	onOptionRow?: (index: number, start: number, end: number) => void;
	/**
	 * Reports where the focused option's preview ends: the preview belongs to
	 * that option's block, so ↓ scrolls through it before focus moves.
	 */
	onPreviewEnd?: (end: number) => void;
	/** Reports the pan state while the focused preview's drawing lines pan. */
	onPreviewPan?: (pan: { maxOffset: number; offset: number }) => void;
	options: ReturnType<typeof getRenderableOptions>;
	/** Requested shared offset of the focused preview's drawing lines. */
	previewPanOffset?: number;
	question: NonNullable<ReturnType<typeof getCurrentQuestion>>;
	state: AskState;
	theme: Theme;
	width: number;
}

export interface OptionDetailRenderContext {
	answer: ReturnType<typeof getAnswer>;
	editor: Editor;
	lines: string[];
	option: AskDisplayOption | undefined;
	questionId: string;
	selected?: boolean;
	state: AskState;
	theme: Theme;
	width: number;
	withGap?: boolean;
}
