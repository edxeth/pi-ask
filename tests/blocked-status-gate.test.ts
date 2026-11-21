import assert from "node:assert/strict";
import test from "node:test";
import {
	installBlockedStatusGate,
	installBlockedStatusGateFromContext,
	openAskGate,
} from "../src/blocked-status-gate.ts";

interface Status {
	kind?: string;
	message?: string;
	state: string;
}

/** A stand-in for pi-tui's terminal that records the OSC 7501 reports it writes. */
function fakeTerminal() {
	const written: Status[] = [];
	return {
		written,
		setProgramStatus(status: Status) {
			written.push(status);
		},
	};
}

const working = { state: "working", message: "fix login" };
const idle = { state: "idle" };
const selectDialog = {
	state: "blocked",
	kind: "question",
	message: "Pick one",
};
const askForm = {
	state: "blocked",
	kind: "question",
	message: "Which branch?",
};

// Requirement: a dialog the person opened (select, confirm, input) must not show as "needs you".
test("a blocked report without an open ask form keeps the previous status", () => {
	const terminal = fakeTerminal();
	installBlockedStatusGate(terminal);
	terminal.setProgramStatus(working);
	terminal.setProgramStatus(selectDialog);
	terminal.setProgramStatus(working);
	assert.deepEqual(terminal.written, [working, working]);
});

// Requirement: only an agent's ask_user form reports blocked.
test("a blocked report while an ask form is open reaches the terminal", () => {
	const terminal = fakeTerminal();
	installBlockedStatusGate(terminal);
	terminal.setProgramStatus(working);
	const close = openAskGate();
	terminal.setProgramStatus(askForm);
	close();
	terminal.setProgramStatus(working);
	assert.deepEqual(terminal.written, [working, askForm, working]);
});

// A dialog opened from the form (its settings) can outlive the form: the form's blocked report must not stay.
test("closing the ask form under another dialog withdraws its blocked report", () => {
	const terminal = fakeTerminal();
	installBlockedStatusGate(terminal);
	terminal.setProgramStatus(idle);
	const close = openAskGate();
	terminal.setProgramStatus(askForm);
	close();
	terminal.setProgramStatus(selectDialog);
	assert.deepEqual(terminal.written, [idle, askForm, idle]);
});

test("closing an ask gate twice closes it once", () => {
	const terminal = fakeTerminal();
	installBlockedStatusGate(terminal);
	const closeFirst = openAskGate();
	const closeSecond = openAskGate();
	closeFirst();
	closeFirst();
	terminal.setProgramStatus(askForm);
	closeSecond();
	assert.deepEqual(terminal.written, [askForm]);
});

// An extension reload starts a new session and installs again on the same terminal.
test("installing twice wraps the terminal once", () => {
	const terminal = fakeTerminal();
	installBlockedStatusGate(terminal);
	const wrapped = terminal.setProgramStatus;
	installBlockedStatusGate(terminal);
	assert.equal(terminal.setProgramStatus, wrapped);
});

test("session start installs the gate on pi's terminal through a widget it removes", () => {
	const terminal = fakeTerminal();
	const widgets: [string, unknown][] = [];
	const ui = {
		setWidget(key: string, content: unknown) {
			widgets.push([key, content]);
			if (typeof content === "function") {
				const component = content({ terminal }, {});
				assert.deepEqual(component.render(80), []);
			}
		},
	};
	installBlockedStatusGateFromContext({ mode: "tui", ui } as never);
	terminal.setProgramStatus(selectDialog);
	assert.deepEqual(terminal.written, []);
	assert.equal(widgets.length, 2);
	assert.equal(widgets[1]?.[1], undefined);
});

test("session start without a TUI installs nothing", () => {
	installBlockedStatusGateFromContext({ mode: "rpc", ui: undefined } as never);
});
