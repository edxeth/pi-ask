import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { DEFAULT_ASK_CONFIG } from "../src/config/defaults.ts";
import type { AskConfig } from "../src/config/schema.ts";
import {
	AskConfigStore,
	getAskConfigPath,
	getAskConfigStore,
	getLegacyAskConfigPaths,
	resetAskConfigStore,
} from "../src/config/store.ts";

const DEFAULT_KEYMAPS_NOTICE_PATTERN =
	/Using default ask keymaps for this session/;

const SAVE_FAILURE_PATTERN =
	/Unable to save ask config .* managed outside pi-ask/;

function expectedConfigFile(
	overrides: { behaviour?: typeof DEFAULT_ASK_CONFIG.behaviour } = {}
) {
	return {
		schemaVersion: 5,
		shortcuts: DEFAULT_ASK_CONFIG.shortcuts,
		answer: DEFAULT_ASK_CONFIG.answer,
		behaviour: overrides.behaviour ?? DEFAULT_ASK_CONFIG.behaviour,
		keymaps: DEFAULT_ASK_CONFIG.keymaps,
		notifications: DEFAULT_ASK_CONFIG.notifications,
	};
}

async function makeTempPath(name: string): Promise<string> {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), name))
	);

	return join(root, "pi-ask.json");
}

test("default config discovery prioritizes fork file before upstream locations", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-discovery-"))
	);

	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;

	try {
		process.env.PI_CODING_AGENT_DIR = root;
		assert.equal(getAskConfigPath(), join(root, "pi-ask.json"));
		assert.deepEqual(getLegacyAskConfigPaths(), [
			join(root, "extensions", "pi-ask.json"),
			join(root, "extensions", "eko24ive-pi-ask.json"),
			join(root, "eko24ive-pi-ask.json"),
		]);
	} finally {
		if (previousAgentDir === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		}

		await rm(root, { force: true, recursive: true });
	}
});

test("resetAskConfigStore reloads the global store from disk", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-config-reset-"))
	);

	const path = join(root, "extensions", "pi-ask.json");
	await mkdir(dirname(path), { recursive: true });
	await writeFile(
		path,
		JSON.stringify({
			...expectedConfigFile(),
			behaviour: {
				...DEFAULT_ASK_CONFIG.behaviour,
				autoSubmitWhenAnsweredWithoutNotes: true,
			},
		})
	);
	process.env.PI_CODING_AGENT_DIR = root;
	resetAskConfigStore();
	getAskConfigStore().setConfig(DEFAULT_ASK_CONFIG);

	resetAskConfigStore();
	const result = await getAskConfigStore().ensureLoaded();

	assert.equal(
		result.config.behaviour.autoSubmitWhenAnsweredWithoutNotes,
		true
	);
	delete process.env.PI_CODING_AGENT_DIR;
	resetAskConfigStore();
	await rm(root, { force: true, recursive: true });
});

test("config store writes defaults when file is missing", async () => {
	const path = await makeTempPath("pi-ask-config-missing-");
	const store = new AskConfigStore(path);

	const result = await store.ensureLoaded();

	assert.deepEqual(result.config, DEFAULT_ASK_CONFIG);
	assert.deepEqual(
		JSON.parse(await readFile(path, "utf-8")),
		expectedConfigFile()
	);
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store uses defaults when initial config creation fails", async () => {
	class FailingInitialSaveStore extends AskConfigStore {
		override save(_config: AskConfig | Partial<AskConfig>): Promise<AskConfig> {
			return Promise.reject(
				new Error("Unable to save ask config; edit it manually.")
			);
		}
	}

	const path = await makeTempPath("pi-ask-config-initial-save-failure-");
	const store = new FailingInitialSaveStore(path);

	const result = await store.ensureLoaded();

	assert.deepEqual(result.config, DEFAULT_ASK_CONFIG);
	assert.equal(result.notice?.kind, "warning");
	assert.equal(
		result.notice?.text,
		"Unable to save ask config; edit it manually."
	);
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store writes full normalized config on save", async () => {
	const path = await makeTempPath("pi-ask-config-save-");
	const store = new AskConfigStore(path);

	await store.save({
		behaviour: {
			...DEFAULT_ASK_CONFIG.behaviour,
			autoSubmitWhenAnsweredWithoutNotes: true,
			showFooterHints: false,
		},
		keymaps: DEFAULT_ASK_CONFIG.keymaps,
	});

	const content = await readFile(path, "utf-8");
	assert.deepEqual(
		JSON.parse(content),
		expectedConfigFile({
			behaviour: {
				...DEFAULT_ASK_CONFIG.behaviour,
				autoSubmitWhenAnsweredWithoutNotes: true,
				showFooterHints: false,
			},
		})
	);
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store reports friendly save failures", async () => {
	const path = await makeTempPath("pi-ask-config-save-failure-");
	await mkdir(path, { recursive: true });
	const store = new AskConfigStore(path);

	await assert.rejects(store.save(DEFAULT_ASK_CONFIG), SAVE_FAILURE_PATTERN);
	await rm(path, { force: true, recursive: true });
});

test("config store leaves broken json unchanged and loads defaults", async () => {
	const path = await makeTempPath("pi-ask-config-broken-");
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, "{bad json", "utf-8");
	const store = new AskConfigStore(path);

	const result = await store.ensureLoaded();
	const dirEntries = await readdir(dirname(path));

	assert.deepEqual(result.config, DEFAULT_ASK_CONFIG);
	assert.equal(
		result.notice?.text,
		"Config was invalid or unsupported. Loaded defaults for this session and left the config file unchanged. Edit the config file or run /reload after fixing it."
	);
	assert.equal(
		dirEntries.some((entry) => entry.includes(".bak.json")),
		false
	);
	assert.equal(await readFile(path, "utf-8"), "{bad json");
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store loads migrated config without rewriting", async () => {
	const path = await makeTempPath("pi-ask-config-current-");
	await mkdir(dirname(path), { recursive: true });

	const content = JSON.stringify({
		schemaVersion: 1,
		behaviour: {
			autoSubmitWhenAnsweredWithoutNotes: true,
			confirmDismissWhenDirty: true,
			doublePressReviewShortcuts: true,
			showFooterHints: false,
		},
		keymaps: DEFAULT_ASK_CONFIG.keymaps,
	});

	await writeFile(path, content);
	const store = new AskConfigStore(path);

	const result = await store.ensureLoaded();

	assert.equal(
		result.config.behaviour.autoSubmitWhenAnsweredWithoutNotes,
		true
	);
	assert.equal(result.config.behaviour.confirmDismissWhenDirty, true);
	assert.equal(result.config.behaviour.doublePressReviewShortcuts, true);
	assert.equal(result.config.behaviour.showFooterHints, false);
	assert.deepEqual(result.config.keymaps, DEFAULT_ASK_CONFIG.keymaps);
	assert.equal(await readFile(path, "utf-8"), content);
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store reads legacy root config without copying it", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-config-legacy-"))
	);

	const path = join(root, "extensions", "pi-ask.json");
	const legacyPath = join(root, "eko24ive-pi-ask.json");
	await writeFile(
		legacyPath,
		JSON.stringify({
			schemaVersion: 1,
			behaviour: {
				autoSubmitWhenAnsweredWithoutNotes: true,
				confirmDismissWhenDirty: true,
				doublePressReviewShortcuts: true,
				showFooterHints: false,
			},
			keymaps: DEFAULT_ASK_CONFIG.keymaps,
		})
	);
	const store = new AskConfigStore(path, [legacyPath]);

	const result = await store.ensureLoaded();

	assert.equal(
		result.config.behaviour.autoSubmitWhenAnsweredWithoutNotes,
		true
	);
	assert.equal(result.config.behaviour.confirmDismissWhenDirty, true);
	assert.equal(result.config.behaviour.doublePressReviewShortcuts, true);
	assert.equal(result.config.behaviour.showFooterHints, false);
	assert.ok(await readFile(legacyPath, "utf-8"));
	await assert.rejects(readFile(path, "utf-8"));
	await rm(root, { force: true, recursive: true });
});

test("config store leaves legacy root config when extensions config exists", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-config-conflict-"))
	);

	const path = join(root, "extensions", "pi-ask.json");
	const legacyPath = join(root, "eko24ive-pi-ask.json");
	await mkdir(dirname(path), { recursive: true });
	await writeFile(
		path,
		JSON.stringify({
			schemaVersion: 1,
			behaviour: {
				autoSubmitWhenAnsweredWithoutNotes: false,
				confirmDismissWhenDirty: true,
				doublePressReviewShortcuts: true,
				showFooterHints: true,
			},
			keymaps: DEFAULT_ASK_CONFIG.keymaps,
		})
	);
	await writeFile(
		legacyPath,
		JSON.stringify({
			schemaVersion: 1,
			behaviour: {
				autoSubmitWhenAnsweredWithoutNotes: true,
				confirmDismissWhenDirty: true,
				doublePressReviewShortcuts: true,
				showFooterHints: false,
			},
			keymaps: DEFAULT_ASK_CONFIG.keymaps,
		})
	);
	const store = new AskConfigStore(path, [legacyPath]);

	const result = await store.ensureLoaded();

	assert.equal(
		result.config.behaviour.autoSubmitWhenAnsweredWithoutNotes,
		false
	);
	assert.equal(result.config.behaviour.showFooterHints, true);
	assert.ok(await readFile(legacyPath, "utf-8"));
	await rm(root, { force: true, recursive: true });
});

test("upstream extensions config loads as fallback and save leaves it byte-identical", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-fork-legacy-"))
	);

	const path = join(root, "pi-ask.json");
	const legacyPath = join(root, "extensions", "eko24ive-pi-ask.json");
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;

	const legacyBytes = JSON.stringify({
		...expectedConfigFile(),
		behaviour: {
			...DEFAULT_ASK_CONFIG.behaviour,
			autoSubmitWhenAnsweredWithoutNotes: true,
		},
	});

	try {
		process.env.PI_CODING_AGENT_DIR = root;
		await mkdir(dirname(legacyPath), { recursive: true });
		await writeFile(legacyPath, legacyBytes);
		const store = new AskConfigStore();
		assert.equal(
			(await store.ensureLoaded()).config.behaviour
				.autoSubmitWhenAnsweredWithoutNotes,
			true
		);
		await assert.rejects(readFile(path, "utf-8"));
		await store.save(await store.getConfig());
		assert.equal(await readFile(legacyPath, "utf-8"), legacyBytes);
		assert.equal(
			JSON.parse(await readFile(path, "utf-8")).behaviour
				.autoSubmitWhenAnsweredWithoutNotes,
			true
		);
		assert.deepEqual(await readdir(dirname(path)), [
			"extensions",
			"pi-ask.json",
		]);
		assert.deepEqual(await readdir(dirname(legacyPath)), [
			"eko24ive-pi-ask.json",
		]);
	} finally {
		if (previousAgentDir === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		}

		await rm(root, { force: true, recursive: true });
	}
});

test("current config in the agent directory wins over upstream extensions config", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-fork-current-"))
	);

	const path = join(root, "pi-ask.json");
	const legacyPath = join(root, "extensions", "eko24ive-pi-ask.json");
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;

	try {
		process.env.PI_CODING_AGENT_DIR = root;
		await mkdir(dirname(legacyPath), { recursive: true });
		await writeFile(path, JSON.stringify(expectedConfigFile()));
		await writeFile(
			legacyPath,
			JSON.stringify({
				...expectedConfigFile(),
				behaviour: {
					...DEFAULT_ASK_CONFIG.behaviour,
					autoSubmitWhenAnsweredWithoutNotes: true,
				},
			})
		);
		const store = new AskConfigStore();
		assert.equal(
			(await store.ensureLoaded()).config.behaviour
				.autoSubmitWhenAnsweredWithoutNotes,
			false
		);
	} finally {
		if (previousAgentDir === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		}

		await rm(root, { force: true, recursive: true });
	}
});

test("config store falls back only keymaps when configured keymaps are invalid", async () => {
	const path = await makeTempPath("pi-ask-config-invalid-keymaps-");
	await mkdir(dirname(path), { recursive: true });
	await writeFile(
		path,
		JSON.stringify({
			schemaVersion: 1,
			behaviour: {
				autoSubmitWhenAnsweredWithoutNotes: true,
				confirmDismissWhenDirty: true,
				doublePressReviewShortcuts: true,
				showFooterHints: false,
			},
			// Both flat actions the file sets take Enter, so they conflict. (A flat
			// cancel on "?" is valid now: global.settings, which flat files never set,
			// yields "?" to it; see tests/keymap-upgrade.test.ts.)
			keymaps: {
				cancel: "enter",
				dismiss: "ctrl+c",
				toggle: "space",
				confirm: "enter",
				optionNote: "n",
				questionNote: "shift+n",
			},
		})
	);
	const store = new AskConfigStore(path);

	const result = await store.ensureLoaded();

	assert.equal(
		result.config.behaviour.autoSubmitWhenAnsweredWithoutNotes,
		true
	);
	assert.equal(result.config.behaviour.confirmDismissWhenDirty, true);
	assert.equal(result.config.behaviour.doublePressReviewShortcuts, true);
	assert.equal(result.config.behaviour.showFooterHints, false);
	assert.deepEqual(result.config.keymaps, DEFAULT_ASK_CONFIG.keymaps);
	assert.match(result.notice?.text ?? "", DEFAULT_KEYMAPS_NOTICE_PATTERN);
	await rm(dirname(path), { force: true, recursive: true });
});

test("config store persists a disabled replay shortcut and leaves an existing file untouched on load", async () => {
	const path = await makeTempPath("pi-ask-shortcut-");

	const content = JSON.stringify({
		...expectedConfigFile(),
		shortcuts: { replay: null },
	});

	await writeFile(path, content);
	const store = new AskConfigStore(path);
	assert.equal((await store.getConfig()).shortcuts.replay, null);
	assert.equal(await readFile(path, "utf-8"), content);
	await store.save(await store.getConfig());
	assert.equal(
		JSON.parse(await readFile(path, "utf-8")).shortcuts.replay,
		null
	);
	await rm(dirname(path), { force: true, recursive: true });
});

// Requirement: pi-ask.json lives in the agent directory (PI_CODING_AGENT_DIR);
// the earlier extensions/pi-ask.json still loads, ahead of the upstream file,
// and a save writes the new file and leaves the old one untouched.
test("earlier extensions/pi-ask.json loads as fallback; save writes the agent-dir file", async () => {
	const root = await import("node:fs/promises").then(({ mkdtemp }) =>
		mkdtemp(join(tmpdir(), "pi-ask-agent-dir-"))
	);

	const path = join(root, "pi-ask.json");
	const earlierPath = join(root, "extensions", "pi-ask.json");
	const upstreamPath = join(root, "extensions", "eko24ive-pi-ask.json");
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;

	const withAutoSubmit = (value: boolean) =>
		JSON.stringify({
			...expectedConfigFile(),
			behaviour: {
				...DEFAULT_ASK_CONFIG.behaviour,
				autoSubmitWhenAnsweredWithoutNotes: value,
			},
		});

	const earlierBytes = withAutoSubmit(true);

	try {
		process.env.PI_CODING_AGENT_DIR = root;
		await mkdir(dirname(earlierPath), { recursive: true });
		await writeFile(earlierPath, earlierBytes);
		await writeFile(upstreamPath, withAutoSubmit(false));
		const store = new AskConfigStore();
		const { config } = await store.ensureLoaded();
		assert.equal(config.behaviour.autoSubmitWhenAnsweredWithoutNotes, true);
		await assert.rejects(readFile(path, "utf-8"));
		await store.save(config);
		assert.equal(await readFile(earlierPath, "utf-8"), earlierBytes);
		assert.equal(
			JSON.parse(await readFile(path, "utf-8")).behaviour
				.autoSubmitWhenAnsweredWithoutNotes,
			true
		);
	} finally {
		if (previousAgentDir === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		}

		await rm(root, { force: true, recursive: true });
	}
});
