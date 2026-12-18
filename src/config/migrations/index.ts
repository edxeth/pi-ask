import {
	isLegacyFlatKeymaps,
	normalizeLegacyFlatKeymaps,
} from "../../constants/keymaps.ts";
import {
	type AskConfigFileCandidate,
	type AskConfigMigration,
	type VersionedAskConfigFile,
	validateVersionedAskConfigFile,
} from "./types.ts";

export const CURRENT_ASK_CONFIG_SCHEMA_VERSION = 5;

const ASK_CONFIG_MIGRATIONS: AskConfigMigration[] = [
	{
		from: 1,
		to: 2,
		migrate: (config) => ({
			...config,
			schemaVersion: 2,
		}),
	},
	{
		from: 2,
		to: 3,
		migrate: (config) => ({
			...config,
			notifications: {
				channels: ["bell"],
				enabled: true,
			},
			schemaVersion: 3,
		}),
	},
	{
		from: 3,
		to: 4,
		migrate: (config) => ({
			...config,
			keymaps: isLegacyFlatKeymaps(config.keymaps)
				? normalizeLegacyFlatKeymaps(config.keymaps)
				: config.keymaps,
			schemaVersion: 4,
		}),
	},
	{
		from: 4,
		to: 5,
		migrate: (config) => {
			// The behaviour is unchecked until the current schema runs. Object() boxes a
			// primitive and keeps an object as is, so the spread copies what it always did.
			const behaviour: object = Object(config.behaviour);

			return {
				...config,
				behaviour: { ...behaviour, presentSingleAsMulti: false },
				schemaVersion: 5,
			};
		},
	},
];

export class AskConfigVersionMigrationError extends Error {
	readonly reason: "invalid_or_unsupported" | "migration_failed";

	constructor(
		message: string,
		reason: "invalid_or_unsupported" | "migration_failed"
	) {
		super(message);
		this.reason = reason;
	}
}

export interface AskConfigVersionMigrationResult {
	config: VersionedAskConfigFile;
	migrated: boolean;
}

export function migrateAskConfigFileToCurrent(
	file: AskConfigFileCandidate
): AskConfigVersionMigrationResult {
	if (!validateVersionedAskConfigFile.Check(file)) {
		throw new AskConfigVersionMigrationError(
			"Ask config must include an integer schemaVersion",
			"invalid_or_unsupported"
		);
	}

	let config: VersionedAskConfigFile = file;
	let migrated = false;

	while (config.schemaVersion < CURRENT_ASK_CONFIG_SCHEMA_VERSION) {
		const migration = ASK_CONFIG_MIGRATIONS.find(
			(candidate) => candidate.from === config.schemaVersion
		);

		if (!migration) {
			throw new AskConfigVersionMigrationError(
				`No ask config migration from schemaVersion ${config.schemaVersion}`,
				"migration_failed"
			);
		}

		config = migration.migrate(config);

		if (config.schemaVersion !== migration.to) {
			throw new AskConfigVersionMigrationError(
				`Ask config migration from schemaVersion ${migration.from} did not produce schemaVersion ${migration.to}`,
				"migration_failed"
			);
		}

		migrated = true;
	}

	if (config.schemaVersion !== CURRENT_ASK_CONFIG_SCHEMA_VERSION) {
		throw new AskConfigVersionMigrationError(
			`Unsupported ask config schemaVersion ${config.schemaVersion}`,
			"invalid_or_unsupported"
		);
	}

	return { config, migrated };
}
