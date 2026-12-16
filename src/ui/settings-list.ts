import {
	type TuiMouseEvent,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { DEFAULT_ASK_CONFIG, normalizeAskConfig } from "../config/defaults.ts";
import type { AskConfig } from "../config/schema.ts";
import type { AskConfigNotice } from "../config/store.ts";
import {
	formatKeybindingLabel,
	getAskContextBindings,
	matchesBinding,
	renderSettingsFooterKeymaps,
} from "../constants/keymaps.ts";
import { UI_TEXT } from "../constants/ui.ts";
import {
	areHintsPinned,
	getArrowScrollTop,
	getScrollBodyWidth,
	getScrollCount,
	getScrollThumb,
	hasFrameRules,
	type RowRange,
	windowScrollRegion,
} from "../state/form-layout.ts";
import { renderRegion } from "./render.ts";
import { fitIndent } from "./render-helpers.ts";

interface Theme {
	bg(color: string, text: string): string;
	fg(color: string, text: string): string;
}

interface TuiLike {
	requestRender(): void;
	terminal: { rows: number };
}

interface AskSettingsListOptions {
	configPath: string;
	notice?: AskConfigNotice;
	onClose: () => void;
	/** Set while an ask form is open: the minimize key closes settings and minimizes it. */
	onMinimize?: () => void;
	onSave: (config: AskConfig) => Promise<AskConfig>;
	savedConfig: AskConfig;
	tui: TuiLike;
}

// Rows start with one column of padding, then the cursor slot.
const ROW_INDENT = "   ";
/** Under this width the overlay drops its side borders and rules. */
const MIN_BORDERED_WIDTH = 8;
const COMPACT_WIDTH = 40;
const RESET_CONFIRMATION_MS = 2000;
const OVERLAY_HEIGHT_FRACTION = 0.9;

type SettingSection = "Actions" | "Defaults for future asks" | "Live settings";
type ToggleSettingKey = keyof AskConfig["behaviour"] | "notifications.enabled";

interface BaseSetting {
	description: string;
	label: string;
	section: SettingSection;
}

interface ActionSetting extends BaseSetting {
	key: "resetConfig";
	type: "action";
}

interface ToggleSetting extends BaseSetting {
	key: ToggleSettingKey;
	type: "toggle";
}

type Setting = ActionSetting | ToggleSetting;

export const SETTINGS = [
	{
		description:
			"Auto-submit completed ask flows when no question or option notes were added.",
		key: "autoSubmitWhenAnsweredWithoutNotes",
		section: "Live settings",
		label: "Auto-submit when answered without notes",
		type: "toggle",
	},
	{
		description:
			"Require a second cancel or dismiss action before discarding answered or drafted ask content.",
		key: "confirmDismissWhenDirty",
		section: "Live settings",
		label: "Confirm dismiss when dirty",
		type: "toggle",
	},
	{
		description:
			"Require pressing 1, 2, or 3 twice on the review tab before triggering Submit, Elaborate, or Cancel.",
		key: "doublePressReviewShortcuts",
		section: "Live settings",
		label: "Double-press review shortcuts",
		type: "toggle",
	},
	{
		description:
			"Emit one external notification when the ask flow opens and waits for input.",
		key: "notifications.enabled",
		section: "Live settings",
		label: "Notifications",
		type: "toggle",
	},
	{
		description: "Show footer keymap hints at the bottom of the ask flow.",
		key: "showFooterHints",
		section: "Live settings",
		label: "Show footer hints",
		type: "toggle",
	},
	{
		description:
			"Default new and replayed ask flows to render single-select questions as multi-select. This is not hot-applied to the current flow; use the type hotkey there.",
		key: "presentSingleAsMulti",
		section: "Defaults for future asks",
		label: "Present single-select as multi-select",
		type: "toggle",
	},
	{
		description:
			"Reset behaviour, keymaps, notifications, and extraction settings to defaults. Press twice quickly to confirm.",
		key: "resetConfig",
		section: "Actions",
		label: "Reset config to defaults",
		type: "action",
	},
] as const satisfies readonly Setting[];

type SettingKey = ToggleSettingKey;

interface SettingsContent {
	/** Each setting's label and description, in content rows. */
	blocks: RowRange[];
	lines: string[];
}

interface SettingsScroll {
	blocks: RowRange[];
	/** The view follows the focused setting until the wheel scrolls it. */
	followFocus: boolean;
	maxTop: number;
	regionRows: number;
	top: number;
}

export class AskSettingsList {
	private closed = false;
	private config: AskConfig;
	private error?: string;
	private focusIndex = 0;
	private resetConfirmUntil = 0;
	private notice?: AskConfigNotice;
	private readonly configPath: string;
	private readonly onClose: () => void;
	private readonly onMinimize?: () => void;
	private readonly onSave: (config: AskConfig) => Promise<AskConfig>;
	private readonly theme: Theme;
	private readonly tui: TuiLike;
	// Opens at the top of the scroll region, like the form; focus-follow resumes with the first key.
	private scroll: SettingsScroll = {
		blocks: [],
		followFocus: false,
		maxTop: 0,
		regionRows: 1,
		top: 0,
	};

	constructor(theme: Theme, options: AskSettingsListOptions) {
		this.theme = theme;
		this.config = options.savedConfig;
		this.configPath = options.configPath;
		this.notice = options.notice;
		this.onClose = options.onClose;
		this.onMinimize = options.onMinimize;
		this.onSave = options.onSave;
		this.tui = options.tui;
	}

	handleInput(data: string): void {
		const bindings = getAskContextBindings(this.config, "settingsModal");
		if (matchesBinding(data, bindings.close)) {
			this.close();
			return;
		}
		if (
			this.onMinimize &&
			matchesBinding(
				data,
				getAskContextBindings(this.config, "global").minimize
			)
		) {
			this.close();
			this.onMinimize();
			return;
		}
		if (matchesBinding(data, bindings.previousOption)) {
			this.arrow(-1);
			return;
		}
		if (matchesBinding(data, bindings.nextOption)) {
			this.arrow(1);
			return;
		}
		if (matchesBinding(data, bindings.toggle)) {
			this.scroll.followFocus = true;
			this.activateSelectedSetting();
		}
	}

	/** Whether the last render drew side borders. */
	private bordered = true;

	render(width: number): string[] {
		// Under 8 columns the side borders go, so the interior keeps the columns.
		this.bordered = width >= MIN_BORDERED_WIDTH;
		const innerWidth = Math.max(1, this.bordered ? width - 2 : width);
		const budget = this.getRowBudget();
		const rules = hasFrameRules(budget) && this.bordered;
		const contentWidth = getScrollBodyWidth(innerWidth);
		const content = this.renderContent(contentWidth);
		const titleRows: string[] = [];
		this.appendWrapped(
			titleRows,
			this.theme.fg("accent", "@fasalzein/pi-ask"),
			contentWidth,
			{ center: true }
		);
		const [title = "", ...titleRest] = titleRows;
		content.lines.unshift(...titleRest);
		content.blocks = content.blocks.map((block) => ({
			start: block.start + titleRest.length,
			end: block.end + titleRest.length,
		}));
		const notices = this.renderNotices(contentWidth);
		const top = rules ? [this.topBorder(innerWidth)] : [];
		const bottom = rules ? [this.bottomBorder(innerWidth)] : [];
		const whole = [
			title,
			"",
			...content.lines,
			...(notices.length > 0 ? ["", ...notices] : []),
			"",
			...this.renderHints(contentWidth, ""),
		];
		if (whole.length + top.length + bottom.length <= budget) {
			this.scroll = { ...this.scroll, maxTop: 0, top: 0 };
			return this.frame(top, whole, bottom, innerWidth, width);
		}
		const region = this.layoutRegion({
			budget,
			content,
			contentWidth,
			innerWidth,
			notices,
			pinnedRows: top.length + bottom.length,
			title,
		});
		return this.frame(
			top,
			[...region.title, ...region.lines, ...region.notices, ...region.hints],
			bottom,
			innerWidth,
			width
		);
	}

	/**
	 * Scrolls like the form: the shared scroll window, edge rule and scrollbar.
	 * Pinned rows (rules, title, notices, hints) take at most half the overlay;
	 * past that the hints, then the notices move to the end of the region, and
	 * the title moves to its start when no region row would be left.
	 */
	private layoutRegion(args: {
		budget: number;
		content: SettingsContent;
		contentWidth: number;
		innerWidth: number;
		notices: string[];
		pinnedRows: number;
		title: string;
	}): { hints: string[]; lines: string[]; notices: string[]; title: string[] } {
		const { budget, content, contentWidth, innerWidth, notices } = args;
		const reserve = `↓ ${content.lines.length + notices.length + 1}`;
		const hintRows = this.renderHints(contentWidth, reserve);
		const pin = { hints: true, notices: true, title: true };
		const pinnedCount = () =>
			args.pinnedRows +
			(pin.title ? 1 : 0) +
			(pin.notices ? notices.length : 0) +
			(pin.hints ? hintRows.length : 0);
		for (const key of ["hints", "notices"] as const) {
			if (!areHintsPinned(pinnedCount(), budget)) {
				pin[key] = false;
			}
		}
		if (budget - pinnedCount() < 1) {
			pin.title = false;
		}
		const lead = pin.title ? [] : [args.title];
		const lines = [
			...lead,
			...content.lines,
			...(pin.notices ? [] : notices),
			...(pin.hints ? [] : hintRows),
		];
		const blocks = content.blocks.map((block) => ({
			start: block.start + lead.length,
			end: block.end + lead.length,
		}));
		const regionRows = Math.max(1, budget - pinnedCount());
		const view = windowScrollRegion({
			contentRows: lines.length,
			focus: blocks[this.focusIndex],
			followFocus: this.scroll.followFocus,
			regionRows,
			top: this.scroll.top,
		});
		const shownRows = Math.min(regionRows, lines.length);
		this.scroll = {
			blocks,
			followFocus: this.scroll.followFocus,
			maxTop: view.maxTop,
			regionRows: shownRows,
			top: view.top,
		};
		const scrollCount = getScrollCount(view.above, view.below);
		const hints = this.renderHints(contentWidth, scrollCount, reserve);
		if (!pin.hints) {
			// Unpinned hints carry the live count on their last row.
			lines.splice(lines.length - hints.length, hints.length, ...hints);
		}
		const region = renderRegion({
			content: lines,
			contentWidth: innerWidth - 1,
			rows: view.rows,
			shownRows,
			theme: this.theme,
			thumb: getScrollThumb(lines.length, shownRows, view.above),
		});
		return {
			hints: pin.hints ? hints : [],
			lines: region,
			notices: pin.notices ? notices : [],
			title: pin.title ? [args.title] : [],
		};
	}

	private frame(
		top: string[],
		rows: string[],
		bottom: string[],
		innerWidth: number,
		width: number
	): string[] {
		return (
			[...top, ...rows.map((row) => this.line(row, innerWidth)), ...bottom]
				// Safety guard only: each row is laid out to the width.
				.map((line) => truncateToWidth(line, width))
		);
	}

	/** Pi clips overlays from the top, so the view keeps within the overlay's rows. */
	private getRowBudget(): number {
		const rows = this.tui.terminal.rows;
		return Math.max(
			1,
			Math.min(Math.floor(rows * OVERLAY_HEIGHT_FRACTION), rows - 2)
		);
	}

	/** Scroll-region content: config notice, every setting with its description, the minimize and full-height rows. */
	private renderContent(width: number): SettingsContent {
		const lines: string[] = [];
		this.appendWrapped(
			lines,
			this.theme.fg(
				"muted",
				"Edit this config file to customize keymaps, notifications, and extraction settings:"
			),
			width
		);
		this.appendWrapped(lines, this.theme.fg("accent", this.configPath), width, {
			center: true,
		});
		lines.push("");
		const blocks = this.appendSettings(lines, width);
		lines.push("");
		this.appendFormKey(lines, width, "Minimize / restore", "minimize");
		this.appendFormKey(lines, width, "Full height / half height", "maximize");
		return { blocks, lines };
	}

	/** Key hints wrap, all shown; the scroll count sits right-aligned on the last row. */
	private renderHints(
		width: number,
		scrollCount: string,
		reserve = scrollCount
	): string[] {
		const margin = width >= 2 ? " " : "";
		const textWidth = Math.max(1, width - margin.length);
		const rows = wrapTextWithAnsi(
			renderSettingsFooterKeymaps(this.config),
			textWidth
		);
		// A count wider than the row is left out; the scrollbar still shows the position.
		const fits =
			Math.max(visibleWidth(scrollCount), visibleWidth(reserve)) <= textWidth;
		const shownCount = fits ? scrollCount : "";
		const reserveWidth = fits
			? Math.max(visibleWidth(scrollCount), visibleWidth(reserve))
			: 0;
		const last = rows.at(-1) ?? "";
		if (reserveWidth > 0 && visibleWidth(last) + 1 + reserveWidth > textWidth) {
			rows.push("");
		}
		return rows.map((row, index) => {
			const count = index === rows.length - 1 ? shownCount : "";
			const gap = Math.max(
				0,
				textWidth - visibleWidth(row) - visibleWidth(count)
			);
			return `${margin}${this.theme.fg("dim", `${row}${" ".repeat(gap)}${count}`)}`;
		});
	}

	private appendSettings(lines: string[], width: number): RowRange[] {
		let previousSection: SettingSection | undefined;
		const blocks: RowRange[] = [];
		for (const [index, setting] of SETTINGS.entries()) {
			// A section heading belongs to its first setting's block, so arrows reach it.
			let headingStart: number | undefined;
			if (setting.section !== previousSection) {
				if (previousSection) {
					lines.push("");
				}
				headingStart = lines.length;
				this.appendWrapped(
					lines,
					this.theme.fg("accent", setting.section),
					width
				);
				previousSection = setting.section;
			}
			const start = headingStart ?? lines.length;
			lines.push(...this.renderSetting(setting, index, width));
			const indent = fitIndent(ROW_INDENT, width);
			for (const line of wrapTextWithAnsi(
				this.theme.fg("muted", setting.description),
				Math.max(1, width - indent.length)
			)) {
				lines.push(`${indent}${line}`);
			}
			blocks.push({ start, end: lines.length });
			if (width < COMPACT_WIDTH && index < SETTINGS.length - 1) {
				lines.push("");
			}
		}
		return blocks;
	}

	invalidate(): void {
		// State-driven component; nothing cached across theme changes.
	}

	dispose(): void {
		this.close();
	}

	/** Read-only row: the form's minimize and full-height keys are not settings, but they are listed here. */
	private appendFormKey(
		lines: string[],
		width: number,
		label: string,
		action: "maximize" | "minimize"
	): void {
		const keys =
			this.config.keymaps.global[action]
				.map(formatKeybindingLabel)
				.join(" / ") || "unbound";
		this.appendWrapped(
			lines,
			this.theme.fg("muted", `${label}: ${keys}`),
			width
		);
	}

	/** Load warnings and save errors stay pinned above the key hints. */
	private renderNotices(width: number): string[] {
		const lines: string[] = [];
		if (this.notice) {
			this.appendWrapped(
				lines,
				this.theme.fg(
					this.notice.kind === "success" ? "accent" : "warning",
					this.notice.text
				),
				width
			);
		}
		if (this.error) {
			this.appendWrapped(lines, this.theme.fg("error", this.error), width);
		}
		return lines;
	}

	private appendWrapped(
		lines: string[],
		content: string,
		width: number,
		options: { center?: boolean } = {}
	): void {
		const margin = width >= 2 ? " " : "";
		const textWidth = Math.max(1, width - margin.length);
		for (const line of wrapTextWithAnsi(content, textWidth)) {
			lines.push(`${margin}${options.center ? center(line, textWidth) : line}`);
		}
	}

	private renderSetting(
		setting: Setting,
		index: number,
		innerWidth: number
	): string[] {
		const selected = index === this.focusIndex;
		const prefix = selected
			? this.theme.fg("accent", UI_TEXT.cursor)
			: ROW_INDENT;
		const continuationPrefix = ROW_INDENT;
		// Actions show their label like toggles: every label is shown in full.
		const value = this.renderSettingValue(setting, selected);
		const valueWidth = visibleWidth(value);
		const labelWidth = Math.max(
			1,
			innerWidth - visibleWidth(prefix) - valueWidth - 2
		);
		const room = innerWidth - visibleWidth(prefix) - valueWidth - 2;
		if (room < Math.ceil(innerWidth / 2)) {
			return this.renderNarrowSetting(
				setting.label,
				value,
				selected,
				innerWidth
			);
		}
		const labelLines = wrapTextWithAnsi(setting.label, labelWidth);
		const firstLabelLine = labelLines[0] ?? "";
		const gap = " ".repeat(
			Math.max(1, labelWidth - visibleWidth(firstLabelLine) + 1)
		);
		const firstLine = `${prefix}${firstLabelLine}${gap}${value}`;
		const continuationLines = labelLines
			.slice(1)
			.map((line) => `${continuationPrefix}${line}`);
		return [firstLine, ...continuationLines];
	}

	/** A row too narrow for label and value side by side: the label wraps, the value follows. */
	private renderNarrowSetting(
		label: string,
		value: string,
		selected: boolean,
		width: number
	): string[] {
		const pointer = selected ? this.theme.fg("accent", "▶ ") : "  ";
		const prefix = width >= 6 ? pointer : "";
		const textWidth = Math.max(1, width - visibleWidth(prefix));
		const pad = " ".repeat(visibleWidth(prefix));
		const rows = [
			...wrapTextWithAnsi(label, textWidth),
			...wrapTextWithAnsi(value, textWidth),
		];
		return rows.map((row, index) => `${index === 0 ? prefix : pad}${row}`);
	}

	private renderSettingValue(setting: Setting, selected: boolean): string {
		if (setting.type === "action") {
			return this.renderValue(
				this.isResetConfirmationActive() ? "confirm reset" : "reset all",
				selected
			);
		}
		return this.renderValue(this.getSettingValue(setting.key), selected);
	}

	private renderValue(value: boolean | string, selected: boolean): string {
		const valueText = formatSettingValue(value);
		const styledValue = selected
			? this.theme.bg("selectedBg", this.theme.fg("accent", valueText))
			: this.theme.fg("muted", valueText);
		return `${this.theme.fg("dim", "[")}${styledValue}${this.theme.fg("dim", "]")}`;
	}

	private getSettingValue(key: SettingKey): boolean {
		return key === "notifications.enabled"
			? this.config.notifications.enabled
			: this.config.behaviour[key];
	}

	/** The wheel scrolls the region freely and suspends focus-follow until the next key. */
	handleMouse(event: TuiMouseEvent): { handled: true } | undefined {
		if (event.type !== "wheel" || !event.wheelDelta) {
			return;
		}
		const { maxTop, top } = this.scroll;
		const next = Math.max(0, Math.min(maxTop, top + event.wheelDelta));
		if (next === top) {
			return;
		}
		this.scroll = { ...this.scroll, followFocus: false, top: next };
		this.tui.requestRender();
		return { handled: true };
	}

	/** The form's arrow edge rule: scroll at the edges and through tall blocks first. */
	private arrow(delta: 1 | -1): void {
		const { blocks, maxTop, regionRows, top } = this.scroll;
		const next = getArrowScrollTop({
			direction: delta,
			focus: blocks[this.focusIndex],
			isFirst: this.focusIndex === 0,
			isLast: this.focusIndex === SETTINGS.length - 1,
			maxTop,
			regionRows,
			top,
		});
		if (next === undefined) {
			this.moveFocus(delta);
			return;
		}
		this.resetConfirmUntil = 0;
		this.scroll = { ...this.scroll, followFocus: false, top: next };
		this.tui.requestRender();
	}

	private moveFocus(delta: 1 | -1): void {
		this.resetConfirmUntil = 0;
		this.scroll.followFocus = true;
		this.focusIndex =
			(this.focusIndex + delta + SETTINGS.length) % SETTINGS.length;
		this.tui.requestRender();
	}

	private activateSelectedSetting(): void {
		const setting = SETTINGS[this.focusIndex];
		if (!setting) {
			return;
		}
		if (setting.type === "action") {
			this.resetConfigWithConfirmation();
			return;
		}
		this.resetConfirmUntil = 0;
		this.saveSetting(setting.key, !this.getSettingValue(setting.key));
		this.tui.requestRender();
	}

	private resetConfigWithConfirmation(): void {
		if (!this.isResetConfirmationActive()) {
			this.resetConfirmUntil = Date.now() + RESET_CONFIRMATION_MS;
			this.tui.requestRender();
			return;
		}
		this.resetConfirmUntil = 0;
		this.saveConfig(normalizeAskConfig(DEFAULT_ASK_CONFIG));
	}

	private isResetConfirmationActive(): boolean {
		return Date.now() <= this.resetConfirmUntil;
	}

	private saveSetting(key: SettingKey, enabled: boolean): void {
		const nextConfig =
			key === "notifications.enabled"
				? {
						...this.config,
						notifications: {
							...this.config.notifications,
							enabled,
						},
					}
				: {
						...this.config,
						behaviour: {
							...this.config.behaviour,
							[key]: enabled,
						},
					};
		this.saveConfig(nextConfig);
	}

	private saveConfig(nextConfig: AskConfig): void {
		this.error = undefined;
		const previousConfig = this.config;
		this.config = nextConfig;
		this.onSave(nextConfig)
			.then((savedConfig) => {
				this.config = savedConfig;
				this.notice = undefined;
				this.tui.requestRender();
			})
			.catch((error: unknown) => {
				this.config = previousConfig;
				this.error = error instanceof Error ? error.message : String(error);
				this.tui.requestRender();
			});
	}

	private topBorder(innerWidth: number): string {
		return this.theme.fg("border", `┌${"─".repeat(innerWidth)}┐`);
	}

	private bottomBorder(innerWidth: number): string {
		return this.theme.fg("border", `└${"─".repeat(innerWidth)}┘`);
	}

	private line(content: string, innerWidth: number): string {
		// Safety guard only: every caller wraps its content to the inner width.
		const clipped = truncateToWidth(content, innerWidth, "");
		if (!this.bordered) {
			return padToWidth(clipped, innerWidth);
		}
		return `${this.theme.fg("border", "│")}${padToWidth(clipped, innerWidth)}${this.theme.fg("border", "│")}`;
	}

	private close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.onClose();
	}
}

function formatSettingValue(value: boolean | string): string {
	if (typeof value === "string") {
		return value;
	}
	return value ? "on" : "off";
}

function center(text: string, width: number): string {
	const padding = Math.max(0, width - visibleWidth(text));
	const left = Math.floor(padding / 2);
	const right = padding - left;
	return `${" ".repeat(left)}${text}${" ".repeat(right)}`;
}

function padToWidth(text: string, width: number): string {
	return `${text}${" ".repeat(Math.max(0, width - visibleWidth(text)))}`;
}
