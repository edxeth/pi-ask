import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Editor } from "@earendil-works/pi-tui";
import type {
	getCurrentQuestion,
	getRenderableOptions,
} from "../state/selectors.ts";
import type { AskState } from "../types.ts";

export type Theme = ExtensionContext["ui"]["theme"];

/** The option list and the preview box of a side-by-side preview, before they are merged into rows. */
export interface SideBySideBlock {
	/** The focused option's label rows, in list rows. */
	focused: { end: number; start: number };
	left: string[];
	leftWidth: number;
	/** First list row of each option. */
	optionStarts: number[];
	right: string[];
	/** Body row of the block's first row. */
	start: number;
	width: number;
}

/** What a tap does: focus an option or review action, open a tab, or step to the previous or next tab. */
export type TapAction =
	| `option:${number}`
	| `tab:${number}`
	| "tab:next"
	| "tab:prev";

/** Cells of a rendered row that a tap acts on: `start`/`end` are cells, `y` is the row. */
export interface TapTarget {
	action: TapAction;
	end: number;
	start: number;
	y: number;
}

export type PreviewBlock =
	| { layout: "stacked" }
	| ({ layout: "wide" } & SideBySideBlock);

export interface QuestionRenderContext {
	editor: Editor;
	lines: string[];
	/** Rows of each option; `labelEnd` ends its label rows, where the description starts. */
	onOptionRow?: (
		index: number,
		start: number,
		end: number,
		labelEnd?: number
	) => void;
	/**
	 * Reports where the focused option's preview ends: the preview belongs to
	 * that option's block, so ↓ scrolls through it before focus moves.
	 */
	onPreviewEnd?: (end: number) => void;
	/** Reports the layout of a preview shown beside or below the options. */
	onPreviewBlock?: (block: PreviewBlock) => void;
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
