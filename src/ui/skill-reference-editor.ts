import { Editor, matchesKey } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { SKILL_COMPLETION_PREFIX } from "./autocomplete.ts";
import { EDITOR_BOTTOM_BORDER_MARKER } from "./render-helpers.ts";

const AT_FILE_TOKEN = /@(?:"[^"]*|[^\s"']*)$/u;

/** pi-tui's private `Editor.tryTriggerAutocomplete`, which opens the completion menu at the cursor. */
const AutocompleteTriggerSchema = Type.Object({
	tryTriggerAutocomplete: Type.Function([], Type.Unknown()),
});

// pi-tui only opens slash completion at the start of the first line. Ask notes
// and custom answers need the same menu after prose and on later lines.
export class SkillReferenceEditor extends Editor {
	private tabRequestedCompletion = false;

	/**
	 * Tags the bottom border with a zero-width marker, so the form tells it
	 * apart from typed rows and autocomplete rows by structure, not by text.
	 */
	protected override renderBottomBorder(
		width: number,
		hiddenLineCount: number
	): string {
		return `${super.renderBottomBorder(width, hiddenLineCount)}${EDITOR_BOTTOM_BORDER_MARKER}`;
	}

	override handleInput(data: string): void {
		const menuOpen = this.isShowingAutocomplete();

		if (matchesKey(data, "tab") && !menuOpen) {
			this.tabRequestedCompletion = true;
		}

		if (matchesKey(data, "enter") && menuOpen && !this.tabRequestedCompletion) {
			const { line, col } = this.getCursor();
			const before = (this.getLines()[line] ?? "").slice(0, col);

			if (!AT_FILE_TOKEN.test(before)) {
				// pi-tui applies menu selections on Enter before submitting. Cancel
				// automatic menus through the public API to keep the typed text.
				this.setText(this.getText());
			}
		}

		const previousText = this.getText();
		super.handleInput(data);

		if (this.getText() === previousText) {
			return;
		}

		this.tabRequestedCompletion = false;
		const { line, col } = this.getCursor();
		const before = (this.getLines()[line] ?? "").slice(0, col);

		if (!SKILL_COMPLETION_PREFIX.test(before)) {
			return;
		}

		// Private in pi-tui 0.99.0-1.10.0: no public request-menu API exists.
		// If a later pi-tui renames it, skip the mid-line menu instead of throwing
		// on every keystroke; line-start completion still works through pi-tui.
		const editor: object = this;

		if (Value.Check(AutocompleteTriggerSchema, editor)) {
			editor.tryTriggerAutocomplete();
		}
	}
}
