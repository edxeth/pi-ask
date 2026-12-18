import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAskConfig } from "../src/config/defaults.ts";
import {
	DEFAULT_ASK_KEYMAPS,
	getAskContextBindings,
	matchesBinding,
	normalizeConfiguredKeymaps,
} from "../src/constants/keymaps.ts";
import {
	getFormRowBudget,
	getScrollCount,
	getScrollThumb,
	isPromptPinned,
	layoutMinimizedBar,
	windowScrollRegion,
} from "../src/state/form-layout.ts";
import { getMinimizedInputCommand } from "../src/ui/input.ts";

// Requirement: height budget = floor(50%) of available rows, at least 10 (or all when fewer).
test("height budget per tested size follows DESIGN.md's table", () => {
	assert.equal(getFormRowBudget(20), 10); // 48x22
	assert.equal(getFormRowBudget(38), 19); // 48x40
	assert.equal(getFormRowBudget(16), 10); // 100x18, floor
	assert.equal(getFormRowBudget(26), 13); // 109x28
	assert.equal(getFormRowBudget(7), 7); // fewer than 10 available
	assert.equal(getFormRowBudget(21), 10);
});

// Requirement: at full height the form may use every available row but one, which pi keeps for its transcript.
test("full-height budget is every available row but the transcript row", () => {
	assert.equal(getFormRowBudget(26, true), 25);
	assert.equal(getFormRowBudget(7, true), 7);
});

// Requirement: prompt pinned while its rows <= floor(form rows / 3).
test("prompt is pinned up to one third of the form and scrolls above it", () => {
	assert.equal(isPromptPinned(3, 10), true);
	assert.equal(isPromptPinned(4, 10), false);
	assert.equal(isPromptPinned(4, 13), true);
	assert.equal(isPromptPinned(5, 13), false);
});

// Requirement: keys move focus and the view follows the whole focused block.
test("focus-follow shows the whole focused block when it fits", () => {
	const view = windowScrollRegion({
		contentRows: 40,
		focus: { start: 12, end: 15 },
		followFocus: true,
		regionRows: 5,
		top: 0,
	});
	assert.equal(view.top, 10);
	assert.deepEqual(view.rows, [10, 11, 12, 13, 14]);
	assert.equal(view.above, 10);
	assert.equal(view.below, 25);
});

// Requirement: a block taller than the region shows its label at the top.
test("focus-follow puts the label of a tall block at the top", () => {
	const view = windowScrollRegion({
		contentRows: 40,
		focus: { start: 20, end: 30 },
		followFocus: true,
		regionRows: 5,
		top: 2,
	});
	assert.equal(view.rows[0], 20);
});

// Requirement: the wheel suspends focus-follow until the next key.
test("suspended focus-follow keeps the wheel position", () => {
	const view = windowScrollRegion({
		contentRows: 40,
		focus: { start: 0, end: 2 },
		followFocus: false,
		regionRows: 5,
		top: 17,
	});
	assert.equal(view.top, 17);
});

// Requirement: nothing unreachable: every content row is shown at some scroll offset.
test("every content row is reachable by scrolling", () => {
	for (const [total, rows] of [
		[1, 1],
		[7, 3],
		[40, 6],
		[13, 13],
	] as const) {
		const seen = new Set<number>();
		const { maxTop } = windowScrollRegion({
			contentRows: total,
			followFocus: false,
			regionRows: rows,
			top: 0,
		});
		for (let top = 0; top <= maxTop; top++) {
			for (const row of windowScrollRegion({
				contentRows: total,
				followFocus: false,
				regionRows: rows,
				top,
			}).rows) {
				seen.add(row);
			}
		}
		assert.equal(seen.size, total, `${total} rows in ${rows}`);
	}
});

// Requirement: long typed answer: label row sticks, cursor line stays visible.
test("an editor taller than the region keeps its label and the cursor line", () => {
	const sticky = { start: 4, end: 30, cursorRow: 29 };
	const view = windowScrollRegion({
		contentRows: 34,
		focus: sticky,
		followFocus: true,
		regionRows: 6,
		sticky,
		top: 0,
	});
	assert.equal(view.rows[0], 4);
	assert.equal(view.rows.length, 6);
	assert.ok(view.rows.includes(29));
	const early = windowScrollRegion({
		contentRows: 34,
		focus: sticky,
		followFocus: true,
		regionRows: 6,
		sticky: { ...sticky, cursorRow: 6 },
		top: view.top,
	});
	assert.equal(early.rows[0], 4);
	assert.ok(early.rows.includes(6));
});

// Requirement: scroll cue: `↓ N` lines below, `↑ N` when nothing is below; thumb only on overflow.
test("scroll cue counts and thumb", () => {
	assert.equal(getScrollCount(0, 12), "↓ 12");
	assert.equal(getScrollCount(5, 0), "↑ 5");
	assert.equal(getScrollCount(0, 0), "");
	assert.equal(getScrollThumb(5, 5, 0), undefined);
	assert.deepEqual(getScrollThumb(20, 5, 0), { start: 0, end: 1 });
	assert.deepEqual(getScrollThumb(20, 5, 15), { start: 4, end: 5 });
});

const measure = (text: string) => [...text].length;

// Requirement: [+] leads the bar and stays whole; the bar drops the title, then
// the answered count, then cuts its text from the end, always on one row.
test("minimized bar degrades by width in the decided order", () => {
	const base = {
		answered: 2,
		// ASCII-only reference: keep width - 1 characters and add the ellipsis.
		cut: (text: string, width: number) => `${text.slice(0, width - 1)}…`,
		measure,
		questions: 6,
		title: "Billing database migration plan",
	};
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 120 }), {
		button: "[+]",
		text: "Billing database migration plan · 6 questions waiting · 2 answered",
	});
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 60 }), {
		button: "[+]",
		text: "6 questions waiting · 2 answered",
	});
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 30 }), {
		button: "[+]",
		text: "6 questions waiting",
	});
	// 16 cells: 1 padding each side, [+], a space, 10 cells of text.
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 16 }), {
		button: "[+]",
		text: "6 questio…",
	});
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 5 }), {
		button: "[+]",
		text: "",
	});
	assert.deepEqual(layoutMinimizedBar({ ...base, width: 2 }), {
		button: "+",
		text: "",
	});
	assert.equal(
		layoutMinimizedBar({
			...base,
			answered: 0,
			questions: 1,
			title: undefined,
			width: 80,
		}).text,
		"1 question waiting"
	);
});

const config = normalizeAskConfig();
const minimize = getAskContextBindings(config, "global").minimize;

// Requirement: alt+? matches legacy Alt+? and kitty's Alt+Shift+/ forms; the
// alt+/ default catches the herdr app, which drops Shift and sends \x1b[47;3u.
test("minimize key matches alt+? and alt+shift+/ in legacy and kitty encodings, and herdr's alt+/", () => {
	assert.deepEqual(DEFAULT_ASK_KEYMAPS.global.minimize, ["alt+?", "alt+/"]);
	assert.equal(matchesBinding("\x1b[47;3u", minimize), true);
	assert.equal(matchesBinding("\x1b/", minimize), true);
	assert.equal(matchesBinding("\x1b?", minimize), true);
	assert.equal(matchesBinding("\x1b[47;4u", minimize), true);
	assert.equal(matchesBinding("\x1b[47:63;4u", minimize), true);
	assert.equal(matchesBinding("\x1b[63;3u", minimize), true);
	assert.equal(matchesBinding("?", minimize), false);
});

// Requirement: the minimize key must not collide with other pi-ask keymaps.
test("minimize key collisions with pi-ask keymaps are rejected, also in the shift form", () => {
	const keymaps = structuredClone(DEFAULT_ASK_KEYMAPS);
	keymaps.main.toggle = ["alt+shift+/"];
	const result = normalizeConfiguredKeymaps(keymaps);
	assert.equal(result.ok, false);
	const missing = structuredClone(DEFAULT_ASK_KEYMAPS) as {
		global: Partial<typeof DEFAULT_ASK_KEYMAPS.global>;
	};
	missing.global.minimize = undefined;
	missing.global.maximize = undefined;
	const migrated = normalizeConfiguredKeymaps(missing);
	assert.ok(migrated.ok);
	assert.deepEqual(migrated.ok && migrated.keymaps.global.minimize, [
		"alt+?",
		"alt+/",
	]);
	assert.deepEqual(migrated.ok && migrated.keymaps.global.maximize, ["alt+m"]);
});

// Requirement: while minimized, Enter and the key restore, Esc and other keys do nothing, dismiss keeps working.
test("minimized input: restore triggers, Esc ignored, dismiss kept", () => {
	assert.equal(getMinimizedInputCommand(config, "\r"), "restore");
	assert.equal(getMinimizedInputCommand(config, "\x1b?"), "restore");
	assert.equal(getMinimizedInputCommand(config, "\x1b"), "ignore");
	assert.equal(getMinimizedInputCommand(config, "j"), "ignore");
	assert.equal(getMinimizedInputCommand(config, "\x03"), "dismiss");
});
