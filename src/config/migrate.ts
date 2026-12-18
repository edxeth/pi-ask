import {
	isLegacyFlatKeymaps,
	normalizeConfiguredKeymaps,
	normalizeKeyId,
} from "../constants/keymaps.ts";
import { normalizeAskConfig } from "./defaults.ts";
import {
	AskConfigVersionMigrationError,
	type AskConfigVersionMigrationResult,
	migrateAskConfigFileToCurrent,
} from "./migrations/index.ts";
import type { AskConfigFileCandidate } from "./migrations/types.ts";
import type { AskConfig } from "./schema.ts";
import { validateAskConfigFileV5 } from "./schema.ts";

export class AskConfigMigrationError extends Error {
	readonly reason: "invalid_or_unsupported" | "migration_failed";

	constructor(
		message: string,
		reason: "invalid_or_unsupported" | "migration_failed"
	) {
		super(message);
		this.reason = reason;
	}
}

interface AskConfigMigrationResult {
	config: AskConfig;
	migrated: boolean;
	notice?: string;
}

export function migrateAskConfig(
	raw: AskConfigFileCandidate
): AskConfigMigrationResult {
	let migratedFile: AskConfigVersionMigrationResult;

	try {
		migratedFile = migrateAskConfigFileToCurrent(raw);
	} catch (error) {
		throw new AskConfigMigrationError(
			"Config was invalid or unsupported.",
			error instanceof AskConfigVersionMigrationError
				? error.reason
				: "migration_failed"
		);
	}

	const currentFile = migratedFile.config;

	if (!validateAskConfigFileV5.Check(currentFile)) {
		throw new AskConfigMigrationError(
			"Config was invalid or unsupported.",
			"invalid_or_unsupported"
		);
	}

	const config = normalizeAskConfig(currentFile);
	const replay = currentFile.shortcuts?.replay;

	const shortcutNotice =
		replay !== undefined && replay !== null && !normalizeKeyId(replay).ok
			? "Invalid replay shortcut. Using the default replay shortcut for this session. Edit the config and restart pi or run /reload."
			: undefined;

	// The v3-to-v4 step keeps only the actions a flat file set; the rest are defaults.
	const keymapsResult = normalizeConfiguredKeymaps(currentFile.keymaps, {
		fillUnsetActions: isLegacyFlatKeymaps(raw.keymaps),
	});

	if (!keymapsResult.ok) {
		return {
			config: {
				...config,
				keymaps: normalizeAskConfig().keymaps,
			},
			migrated: migratedFile.migrated,
			notice: [
				`${keymapsResult.error} Using default ask keymaps for this session. Edit the config and restart pi or run /reload.`,
				shortcutNotice,
			]
				.filter(Boolean)
				.join(" "),
		};
	}

	return {
		config: {
			...config,
			keymaps: keymapsResult.keymaps,
		},
		migrated: migratedFile.migrated,
		notice:
			[...keymapsResult.notices, shortcutNotice].filter(Boolean).join(" ") ||
			undefined,
	};
}
