import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { createAskAutocompleteProvider } from "../src/ui/autocomplete.ts";

/** The skill API request fields this fake provider reads. */
const SkillRequestSchema = Type.Object({
	operation: Type.String(),
	query: Type.Optional(Type.String()),
	reply: Type.Function([Type.Unknown()], Type.Void()),
});

const SKILL_MENU_ITEM = /skill:tdd/;
const BRAINSTORM_MENU_ITEM = /skill:brainstorm/;
const USER_STORY_MENU_ITEM = /skill:user-story/;

const skills = [
	{
		name: "skill:tdd",
		description: "Test first",
		source: "skill" as const,
		sourceInfo: {
			path: "/skills/tdd/SKILL.md",
			source: "test",
			scope: "user" as const,
			origin: "top-level" as const,
		},
	},
	{
		name: "skill:other",
		source: "skill" as const,
		sourceInfo: {
			path: "/skills/other/SKILL.md",
			source: "test",
			scope: "user" as const,
			origin: "top-level" as const,
		},
	},
];

test("ask autocomplete explicitly triggers on file mention marker", () => {
	const provider = createAskAutocompleteProvider(process.cwd());

	assert.deepEqual(provider.triggerCharacters, ["@"]);
});

test("bare slash lists registered skills at the start and after a space, not mid-word", async () => {
	const provider = createAskAutocompleteProvider(process.cwd(), skills);

	for (const [lines, line, col] of [
		[["/"], 0, 1],
		[["Please /"], 0, 8],
		[["First line", "Please /"], 1, 8],
	] as const) {
		const suggestions = await provider.getSuggestions([...lines], line, col, {
			signal: new AbortController().signal,
		});

		assert.deepEqual(
			suggestions?.items.map((item) => item.value),
			["skill:tdd", "skill:other"]
		);
		assert.equal(suggestions?.prefix, "/");
	}

	const noSkill = await provider.getSuggestions(["word/"], 0, 5, {
		signal: new AbortController().signal,
	});

	assert.equal(noSkill, null);
});

test("@ file mentions retain pi's file completion", async () => {
	const provider = createAskAutocompleteProvider(process.cwd(), skills);

	const suggestions = await provider.getSuggestions(
		["See @package.json"],
		0,
		17,
		{
			signal: new AbortController().signal,
		}
	);

	assert.ok(suggestions);
	assert.equal(suggestions.prefix, "@package.json");
	assert.ok(suggestions.items.length > 0);
});

test("ask editor offers pi skill commands after /skill: mid-note and completes at the cursor", async () => {
	const provider = createAskAutocompleteProvider(process.cwd(), [
		{
			name: "skill:tdd",
			description: "Test first",
			source: "skill",
			sourceInfo: {
				path: "/skills/tdd/SKILL.md",
				source: "test",
				scope: "user",
				origin: "top-level",
			},
		},
		{
			name: "skill:other",
			source: "extension",
			sourceInfo: {
				path: "/other",
				source: "test",
				scope: "user",
				origin: "top-level",
			},
		},
	]);

	const lines = ["Please use /skill:td after this"];
	const col = "Please use /skill:td".length;

	const suggestions = await provider.getSuggestions(lines, 0, col, {
		signal: new AbortController().signal,
	});

	assert.deepEqual(suggestions?.items, [
		{ value: "skill:tdd", label: "skill:tdd", description: "Test first" },
	]);
	assert.ok(suggestions);
	assert.deepEqual(
		provider.applyCompletion(
			lines,
			0,
			col,
			suggestions.items[0],
			suggestions.prefix
		),
		{
			lines: ["Please use /skill:tdd after this"],
			cursorLine: 0,
			cursorCol: "Please use /skill:tdd".length,
		}
	);
});

test("better-skills ranking is used when available; absent API retains pi ranking", async () => {
	const events = createEventBus();
	const absent = createAskAutocompleteProvider(process.cwd(), skills, events);
	const options = { signal: new AbortController().signal };
	assert.deepEqual(
		(await absent.getSuggestions(["/"], 0, 1, options))?.items.map(
			(item) => item.value
		),
		["skill:tdd", "skill:other"]
	);
	const queries: string[] = [];
	events.on("pi-better-skills:request", (request) => {
		assert.ok(Value.Check(SkillRequestSchema, request));
		const message = request;

		if (message.operation === "probe") {
			message.reply({
				version: 1,
				operation: "probe",
				available: true,
				versions: [1],
			});
		} else if (message.operation === "suggest") {
			queries.push(message.query ?? "missing");
			message.reply({
				version: 1,
				operation: "suggest",
				items: [
					{ value: "skill:other", label: "skill:other" },
					{ value: "skill:tdd", label: "skill:tdd" },
				],
			});
		}
	});
	const provider = createAskAutocompleteProvider(process.cwd(), skills, events);
	const suggestions = await provider.getSuggestions(["/"], 0, 1, options);
	assert.deepEqual(queries, [""]);
	assert.deepEqual(
		suggestions?.items.map((item) => item.value),
		["skill:other", "skill:tdd"]
	);

	const matched = await provider.getSuggestions(
		["Use /skill:td"],
		0,
		13,
		options
	);

	assert.equal(queries.at(-1), "skill:td");
	assert.deepEqual(
		matched?.items.map((item) => item.value),
		["skill:other", "skill:tdd"]
	);
});

test("unsupported provider versions use registered skill suggestions", async () => {
	const events = createEventBus();
	let suggestionsRequested = 0;
	let probes = 0;
	events.on("pi-better-skills:request", (request) => {
		assert.ok(Value.Check(SkillRequestSchema, request));
		const message = request;

		if (message.operation === "probe") {
			probes++;
			message.reply({
				version: 1,
				operation: "probe",
				available: true,
				versions: [2],
			});
		} else if (message.operation === "suggest") {
			suggestionsRequested++;
		}
	});
	const provider = createAskAutocompleteProvider(process.cwd(), skills, events);

	const result = await provider.getSuggestions(["/"], 0, 1, {
		signal: new AbortController().signal,
	});

	assert.equal(probes, 1);
	assert.equal(suggestionsRequested, 0);
	assert.deepEqual(
		result?.items.map((item) => item.value),
		["skill:tdd", "skill:other"]
	);
});

async function createEditor(commands = skills) {
	const { SkillReferenceEditor } =
		await import("../src/ui/skill-reference-editor.ts");

	const identity = (text: string) => text;

	const editor = new SkillReferenceEditor(
		// SAFETY: pi-tui's Editor reads only requestRender and terminal.rows from its TUI.
		{
			requestRender() {
				/* No screen redraw is needed for the test. */
			},
			terminal: { rows: 40 },
		} as never,
		{
			borderColor: identity,
			selectList: {
				description: identity,
				noMatch: identity,
				scrollInfo: identity,
				selectedPrefix: identity,
				selectedText: identity,
			},
		}
	);

	editor.setAutocompleteProvider(
		createAskAutocompleteProvider(process.cwd(), commands)
	);

	return editor;
}

/** pi-tui's own Editor with the same TUI stand-in, theme and completion provider. */
async function createNativeEditor(commands = skills) {
	const { Editor } = await import("@earendil-works/pi-tui");
	const identity = (text: string) => text;

	const editor = new Editor(
		// SAFETY: pi-tui's Editor reads only requestRender and terminal.rows from its TUI.
		{
			requestRender() {
				/* No screen redraw is needed for the test. */
			},
			terminal: { rows: 40 },
		} as never,
		{
			borderColor: identity,
			selectList: {
				description: identity,
				noMatch: identity,
				scrollInfo: identity,
				selectedPrefix: identity,
				selectedText: identity,
			},
		}
	);

	editor.setAutocompleteProvider(
		createAskAutocompleteProvider(process.cwd(), commands)
	);

	return editor;
}

const waitForMenu = () => new Promise((resolve) => setTimeout(resolve, 20));

async function waitForFileMenu(
	editor: Awaited<ReturnType<typeof createEditor>>
) {
	for (let attempt = 0; attempt < 40; attempt++) {
		if (editor.isShowingAutocomplete()) {
			return;
		}

		await new Promise((resolve) => setTimeout(resolve, 25));
	}

	assert.fail("File mention menu did not open");
}

test("Enter submits literal slash text while the skill list is open", async () => {
	for (const [text, skill] of [
		["/tmp", "tmp"],
		["a /b", "brainstorm"],
	]) {
		const editor = await createEditor([
			{ ...skills[0], name: `skill:${skill}` },
		]);

		let submitted: string | undefined;
		editor.onSubmit = (value) => {
			submitted = value;
		};

		for (const char of text) {
			editor.handleInput(char);
		}

		await waitForMenu();
		assert.match(editor.render(80).join("\n"), new RegExp(`skill:${skill}`));
		editor.handleInput("\r");
		assert.equal(submitted, text);
	}
});

test("Enter submits a typed skill reference after trailing space, not a cwd suggestion", async () => {
	const editor = await createEditor([skills[0]]);
	let submitted: string | undefined;
	editor.onSubmit = (value) => {
		submitted = value;
	};

	for (const char of "red /skill:tdd ") {
		editor.handleInput(char);
	}

	await waitForMenu();
	assert.equal(editor.getText(), "red /skill:tdd ");
	editor.handleInput("\r");
	// pi-tui's normal submit removes trailing whitespace, not the skill reference.
	assert.equal(submitted, "red /skill:tdd");
});

test("Enter cancels a stale skill list immediately after typing a trailing space", async () => {
	const editor = await createEditor([skills[0]]);
	let submitted: string | undefined;
	editor.onSubmit = (value) => {
		submitted = value;
	};

	for (const char of "red /skill:td") {
		editor.handleInput(char);
	}

	await waitForMenu();

	for (const char of "d ") {
		editor.handleInput(char);
	}

	editor.handleInput("\r");
	assert.equal(submitted, "red /skill:tdd");
});

test("Enter retains pi's file selection for an explicit Tab list and @ mention", async () => {
	// Two entries share the prefix, so Tab opens a list on every platform.
	const root = mkdtempSync(join(tmpdir(), "pi-ask-paths-"));
	mkdirSync(join(root, "alpha-one"));
	mkdirSync(join(root, "alpha-two"));

	// pi-tui 0.99 applies the path and submits; 1.10 applies it and keeps
	// editing. The ask editor must do exactly what pi's own editor does.
	const outcomes = [];

	for (const editor of [
		await createEditor([skills[0]]),
		await createNativeEditor([skills[0]]),
	]) {
		let submitted: string | undefined;
		editor.onSubmit = (value) => {
			submitted = value;
		};

		editor.setText(`see ${root}/alp`);
		editor.handleInput("\t");
		await waitForMenu();
		assert.ok(editor.isShowingAutocomplete());
		editor.handleInput("\r");
		outcomes.push({ submitted, text: editor.getText() });
	}

	const [ours, native] = outcomes;
	assert.deepEqual(ours, native);
	assert.ok(
		[`see ${root}/alpha-one/`, `see ${root}/alpha-two/`].includes(
			ours?.submitted ?? ours?.text ?? ""
		)
	);

	const mentionEditor = await createEditor([skills[0]]);
	let mentionSubmitted: string | undefined;
	mentionEditor.onSubmit = (value) => {
		mentionSubmitted = value;
	};

	for (const char of "see @package") {
		mentionEditor.handleInput(char);
	}

	await waitForFileMenu(mentionEditor);
	mentionEditor.handleInput("\r");
	assert.equal(mentionSubmitted, undefined);
	assert.notEqual(mentionEditor.getText(), "see @package");
});

test("Tab accepts the highlighted skill, and falls back to paths without a skill match", async () => {
	const editor = await createEditor([
		{ ...skills[0], name: "skill:brainstorm" },
	]);

	for (const char of "a /b") {
		editor.handleInput(char);
	}

	await waitForMenu();
	assert.match(editor.render(80).join("\n"), BRAINSTORM_MENU_ITEM);
	editor.handleInput("\t");
	assert.equal(editor.getText(), "a /skill:brainstorm ");

	// An absolute fixture path completes the same way on every platform.
	const root = mkdtempSync(join(tmpdir(), "pi-ask-paths-"));
	mkdirSync(join(root, "volumes-fixture"));
	editor.setText(`see ${root}/volu`);
	editor.handleInput("\t");
	await waitForMenu();
	assert.equal(editor.getText(), `see ${root}/volumes-fixture/`);
});

test("see /us with an open skill list accepts its highlighted skill on Tab", async () => {
	const editor = await createEditor([
		{ ...skills[0], name: "skill:user-story" },
	]);

	for (const char of "see /us") {
		editor.handleInput(char);
	}

	await waitForMenu();
	assert.match(editor.render(80).join("\n"), USER_STORY_MENU_ITEM);
	editor.handleInput("\t");
	assert.equal(editor.getText(), "see /skill:user-story ");
});

test("forced Tab at see /us uses file paths when no skill menu is open", async () => {
	const provider = createAskAutocompleteProvider(process.cwd(), [
		{ ...skills[0], name: "skill:user-story" },
	]);

	const suggestions = await provider.getSuggestions(["see /us"], 0, 7, {
		signal: new AbortController().signal,
		force: true,
	});

	assert.ok(suggestions);
	assert.equal(suggestions.prefix, "/us");
	assert.ok(suggestions.items.every((item) => item.value.startsWith("/")));
});

test("Enter keeps a partially typed /skill: reference literal when its list is open", async () => {
	const editor = await createEditor([{ ...skills[0], name: "skill:tmp" }]);
	let submitted: string | undefined;
	editor.onSubmit = (value) => {
		submitted = value;
	};

	for (const char of "/skill:tm") {
		editor.handleInput(char);
	}

	await waitForMenu();
	editor.handleInput("\r");
	assert.equal(submitted, "/skill:tm");
});

test("skill menu opens after prose and on a later line in the embedded editor", async () => {
	const editor = await createEditor([skills[0]]);

	for (const initial of ["", "Use ", "First line\nUse "]) {
		editor.setText(initial);

		for (const char of "/") {
			editor.handleInput(char);
		}

		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.match(editor.render(80).join("\n"), SKILL_MENU_ITEM);
		editor.handleInput("\t");
		assert.equal(editor.getText(), `${initial}/skill:tdd `);
	}
});
