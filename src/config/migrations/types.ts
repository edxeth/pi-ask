import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";

// The top-level fields of any config file version, none of them checked yet. The
// migrations carry every field through, and the current version's schema checks them.
const askConfigFileFields = {
	answer: Type.Optional(Type.Unknown()),
	behaviour: Type.Optional(Type.Unknown()),
	keymaps: Type.Optional(Type.Unknown()),
	notifications: Type.Optional(Type.Unknown()),
	shortcuts: Type.Optional(Type.Unknown()),
};

const AskConfigFileCandidateSchema = Type.Object({
	...askConfigFileFields,
	schemaVersion: Type.Optional(Type.Unknown()),
});

const VersionedAskConfigFileSchema = Type.Object({
	...askConfigFileFields,
	schemaVersion: Type.Integer(),
});

/** A parsed config file that is a JSON object; its fields are not checked yet. */
export type AskConfigFileCandidate = Static<
	typeof AskConfigFileCandidateSchema
>;

/** A config file of any version: an object with an integer `schemaVersion`. */
export type VersionedAskConfigFile = Static<
	typeof VersionedAskConfigFileSchema
>;

export const validateAskConfigFileCandidate = Compile(
	AskConfigFileCandidateSchema
);

export const validateVersionedAskConfigFile = Compile(
	VersionedAskConfigFileSchema
);

export interface AskConfigMigration {
	from: number;
	migrate: (config: VersionedAskConfigFile) => VersionedAskConfigFile;
	to: number;
}
