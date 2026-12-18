import type {
	Component,
	OverlayHandle,
	OverlayOptions,
	Terminal,
	TerminalColorScheme,
	TerminalColors,
	TUI,
	TuiInputListener,
	TuiMode,
	TuiStopOptions,
} from "@earendil-works/pi-tui";

type TerminalColorQuery = Parameters<TUI["queryTerminalColors"]>[0];

/** A terminal that reports unlimited rows and passes everything else on. */
class UnboundedRowsTerminal implements Terminal {
	private readonly terminal: Terminal;

	constructor(terminal: Terminal) {
		this.terminal = terminal;
	}

	get rows(): number {
		return Number.MAX_SAFE_INTEGER;
	}

	get columns(): number {
		return this.terminal.columns;
	}

	get kittyProtocolActive(): boolean {
		return this.terminal.kittyProtocolActive;
	}

	start(onInput: (data: string) => void, onResize: () => void): void {
		this.terminal.start(onInput, onResize);
	}

	stop(): void {
		this.terminal.stop();
	}

	drainInput(maxMs?: number, idleMs?: number): Promise<void> {
		return this.terminal.drainInput(maxMs, idleMs);
	}

	write(data: string): void {
		this.terminal.write(data);
	}

	moveBy(lines: number): void {
		this.terminal.moveBy(lines);
	}

	hideCursor(): void {
		this.terminal.hideCursor();
	}

	showCursor(): void {
		this.terminal.showCursor();
	}

	clearLine(): void {
		this.terminal.clearLine();
	}

	clearFromCursor(): void {
		this.terminal.clearFromCursor();
	}

	clearScreen(): void {
		this.terminal.clearScreen();
	}

	setTitle(title: string): void {
		this.terminal.setTitle(title);
	}

	setProgress(active: boolean): void {
		this.terminal.setProgress(active);
	}
}

/**
 * pi's TUI, except that its terminal reports unlimited rows.
 *
 * pi-tui's Editor caps its height at 30% of `tui.terminal.rows` and scrolls
 * inside. The ask form shows every editor line inline and scrolls itself, so
 * its editors get this TUI. Every member reads or calls pi's TUI, so state
 * such as pending renders stays on pi's TUI.
 */
export class UnboundedEditorTui implements TUI {
	private readonly tui: TUI;
	private wrappedTerminal: Terminal | undefined;
	private unboundedTerminal: UnboundedRowsTerminal | undefined;

	constructor(tui: TUI) {
		this.tui = tui;
	}

	get terminal(): Terminal {
		if (
			this.unboundedTerminal === undefined ||
			this.wrappedTerminal !== this.tui.terminal
		) {
			this.wrappedTerminal = this.tui.terminal;
			this.unboundedTerminal = new UnboundedRowsTerminal(this.tui.terminal);
		}

		return this.unboundedTerminal;
	}

	get mode(): TuiMode {
		return this.tui.mode;
	}

	get children(): Component[] {
		return this.tui.children;
	}

	set children(children: Component[]) {
		this.tui.children = children;
	}

	get onDebug(): (() => void) | undefined {
		return this.tui.onDebug;
	}

	set onDebug(onDebug: (() => void) | undefined) {
		this.tui.onDebug = onDebug;
	}

	get fullRedraws(): number {
		return this.tui.fullRedraws;
	}

	render(width: number): string[] {
		return this.tui.render(width);
	}

	invalidate(): void {
		this.tui.invalidate();
	}

	addChild(component: Component): void {
		this.tui.addChild(component);
	}

	removeChild(component: Component): void {
		this.tui.removeChild(component);
	}

	clear(): void {
		this.tui.clear();
	}

	getShowHardwareCursor(): boolean {
		return this.tui.getShowHardwareCursor();
	}

	setShowHardwareCursor(enabled: boolean): void {
		this.tui.setShowHardwareCursor(enabled);
	}

	getClearOnShrink(): boolean {
		return this.tui.getClearOnShrink();
	}

	setClearOnShrink(enabled: boolean): void {
		this.tui.setClearOnShrink(enabled);
	}

	setFocus(component: Component | null): void {
		this.tui.setFocus(component);
	}

	showOverlay(component: Component, options?: OverlayOptions): OverlayHandle {
		return this.tui.showOverlay(component, options);
	}

	hideOverlay(): void {
		this.tui.hideOverlay();
	}

	hasOverlay(): boolean {
		return this.tui.hasOverlay();
	}

	start(): void {
		this.tui.start();
	}

	stop(options?: TuiStopOptions): void {
		this.tui.stop(options);
	}

	renderNow(force?: boolean): void {
		this.tui.renderNow(force);
	}

	requestRender(force?: boolean): void {
		this.tui.requestRender(force);
	}

	addInputListener(listener: TuiInputListener): () => void {
		return this.tui.addInputListener(listener);
	}

	removeInputListener(listener: TuiInputListener): void {
		this.tui.removeInputListener(listener);
	}

	onTerminalColorSchemeChange(
		listener: (scheme: TerminalColorScheme) => void
	): () => void {
		return this.tui.onTerminalColorSchemeChange(listener);
	}

	setTerminalColorSchemeNotifications(enabled: boolean): void {
		this.tui.setTerminalColorSchemeNotifications(enabled);
	}

	queryTerminalColors(options: TerminalColorQuery): Promise<TerminalColors> {
		return this.tui.queryTerminalColors(options);
	}
}
