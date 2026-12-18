import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
	DEFAULT_ASK_CONFIG,
	normalizeAskConfig,
	toAskConfigFileV5,
} from "./defaults.ts";
import { AskConfigMigrationError, migrateAskConfig } from "./migrate.ts";
import {
	type AskConfigFileCandidate,
	validateAskConfigFileCandidate,
} from "./migrations/types.ts";
import type { AskConfig } from "./schema.ts";

const INVALID_CONFIG_NOTICE =
	"Config was invalid or unsupported. Loaded defaults for this session and left the config file unchanged. Edit the config file or run /reload after fixing it.";

const MIGRATION_FAILED_NOTICE =
	"Config migration failed. Loaded defaults for this session and left the config file unchanged. Edit the config file or run /reload after fixing it.";

export interface AskConfigNotice {
	kind: "error" | "warning" | "success";
	text: string;
}

interface AskConfigLoadResult {
	config: AskConfig;
	notice?: AskConfigNotice;
}

export class AskConfigStore {
	private config?: AskConfig;
	private loadPromise?: Promise<AskConfigLoadResult>;
	private notice?: AskConfigNotice;
	private readonly listeners = new Set<(config: AskConfig) => void>();
	private readonly configPath: string;
	private readonly legacyConfigPaths: string[];

	constructor(configPath?: string, legacyConfigPaths?: string[]) {
		this.configPath = configPath ?? getAskConfigPath();
		this.legacyConfigPaths = (
			legacyConfigPaths ?? (configPath ? [] : getLegacyAskConfigPaths())
		).filter((path) => path !== this.configPath);
	}

	subscribe(onChange: (config: AskConfig) => void): () => void {
		this.listeners.add(onChange);

		return () => {
			this.listeners.delete(onChange);
		};
	}

	async ensureLoaded(): Promise<AskConfigLoadResult> {
		if (this.config) {
			return { config: this.config, notice: this.notice };
		}

		if (!this.loadPromise) {
			this.loadPromise = this.loadFromDisk();
		}

		const result = await this.loadPromise;
		this.config = result.config;
		this.notice = result.notice;
		this.loadPromise = undefined;

		return result;
	}

	async getConfig(): Promise<AskConfig> {
		return (await this.ensureLoaded()).config;
	}

	async save(config: AskConfig | Partial<AskConfig>): Promise<AskConfig> {
		const normalized = normalizeAskConfig(config);

		const content = JSON.stringify(
			toAskConfigFileV5(normalized),
			null,
			2
		).concat("\n");

		try {
			await mkdir(dirname(this.configPath), { recursive: true });
			await writeFile(this.configPath, content, "utf-8");
		} catch (error) {
			throw createConfigSaveError(this.configPath, error);
		}

		this.setConfig(normalized);

		return normalized;
	}

	setConfig(config: AskConfig): void {
		this.config = normalizeAskConfig(config);
		this.notice = undefined;

		for (const listener of this.listeners) {
			listener(this.config);
		}
	}

	private async loadFromDisk(): Promise<AskConfigLoadResult> {
		const content = await this.readDiskConfig();

		if (content === undefined) {
			return this.loadMissingConfig();
		}

		const parsed = parseConfigFile(content);

		if (!parsed.ok) {
			return this.loadDefaultsWithNotice(INVALID_CONFIG_NOTICE);
		}

		return this.loadParsedConfig(parsed.value);
	}

	private async readDiskConfig(): Promise<string | undefined> {
		for (const path of [this.configPath, ...this.legacyConfigPaths]) {
			const content = await readConfigFileIfPresent(path);

			if (content !== undefined) {
				return content;
			}
		}
	}

	private async loadMissingConfig(): Promise<AskConfigLoadResult> {
		const config = normalizeAskConfig(DEFAULT_ASK_CONFIG);

		try {
			await this.save(config);

			return { config };
		} catch (saveError) {
			return {
				config,
				notice: {
					kind: "warning",
					text: getErrorMessage(saveError),
				},
			};
		}
	}

	private loadParsedConfig(
		parsed: AskConfigFileCandidate
	): AskConfigLoadResult {
		try {
			const migrated = migrateAskConfig(parsed);

			return {
				config: migrated.config,
				notice: migrated.notice
					? {
							kind: "error",
							text: migrated.notice,
						}
					: undefined,
			};
		} catch (error) {
			if (error instanceof AskConfigMigrationError) {
				return this.loadDefaultsWithNotice(
					error.reason === "migration_failed"
						? MIGRATION_FAILED_NOTICE
						: INVALID_CONFIG_NOTICE
				);
			}

			throw error;
		}
	}

	private loadDefaultsWithNotice(text: string): AskConfigLoadResult {
		return {
			config: normalizeAskConfig(DEFAULT_ASK_CONFIG),
			notice: {
				kind: "error",
				text,
			},
		};
	}
}

let askConfigStore: AskConfigStore | undefined;

export function getAskConfigStore(): AskConfigStore {
	askConfigStore ??= new AskConfigStore();

	return askConfigStore;
}

export function resetAskConfigStore(): void {
	askConfigStore = undefined;
}

/** In pi's agent directory (`PI_CODING_AGENT_DIR`, default `~/.pi/agent`), beside other extensions' config files. */
export function getAskConfigPath(): string {
	return join(getAgentDir(), "pi-ask.json");
}

/** Read in this order when the current file is missing; saves go to the current file. */
export function getLegacyAskConfigPaths(): string[] {
	return [
		join(getAgentDir(), "extensions", "pi-ask.json"),
		join(getAgentDir(), "extensions", "eko24ive-pi-ask.json"),
		join(getAgentDir(), "eko24ive-pi-ask.json"),
	];
}

function createConfigSaveError(path: string, cause: unknown): Error {
	const detail = getErrorMessage(cause);

	return new Error(
		`Unable to save ask config at ${path}. The file may be read-only or managed outside pi-ask; edit it manually and run /reload. ${detail}`
	);
}

/** A config file must hold a JSON object; migration checks its fields. */
function parseConfigFile(
	content: string
): { ok: true; value: AskConfigFileCandidate } | { ok: false } {
	let value: unknown;

	try {
		value = JSON.parse(content);
	} catch {
		return { ok: false };
	}

	return validateAskConfigFileCandidate.Check(value)
		? { ok: true, value }
		: { ok: false };
}

async function readConfigFileIfPresent(
	path: string
): Promise<string | undefined> {
	try {
		return await readFile(path, "utf-8");
	} catch (error) {
		if (isMissingFileError(error)) {
			return;
		}

		throw error;
	}
}

function getErrorMessage(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

const MissingFileErrorSchema = Type.Object({ code: Type.Literal("ENOENT") });

function isMissingFileError(cause: unknown): boolean {
	return Value.Check(MissingFileErrorSchema, cause);
}
