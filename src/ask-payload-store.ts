import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { validateParams } from "./ask-tool-helpers.ts";
import { AskParamsSchema } from "./schema.ts";
import type { AskParams } from "./types.ts";

export const ASK_PAYLOAD_ENTRY_TYPE = "ask:payload";
const ASK_PAYLOAD_ENTRY_VERSION = 1;

export type AskPayloadSource = "answer-extraction" | "tool";

export interface AskPayloadEntryData {
	params: AskParams;
	source: AskPayloadSource;
	sourceEntryId?: string;
	timestamp: number;
	version: typeof ASK_PAYLOAD_ENTRY_VERSION;
}

const MAX_TREE_LABEL_LENGTH = 60;

export function askTreeLabel(
	params: AskParams,
	outcome?: "answered" | "dismissed"
): string {
	const title = params.title?.replace(/\s+/g, " ").trim();
	const first = params.questions[0];

	const question = (first?.label || first?.prompt || "ask")
		.replace(/\s+/g, " ")
		.trim();

	const count = params.questions.length;

	const detail =
		title || `${question} (${count} question${count === 1 ? "" : "s"})`;

	const suffix = outcome ? ` (${outcome})` : "";
	const prefix = "ask: ";
	const available = MAX_TREE_LABEL_LENGTH - prefix.length - suffix.length;
	const chars = Array.from(detail);

	const shortened =
		chars.length > available
			? `${chars
					.slice(0, available - 1)
					.join("")
					.trimEnd()}…`
			: detail;

	return `${prefix}${shortened}${suffix}`;
}

export function appendAskPayload(
	pi: Pick<ExtensionAPI, "appendEntry" | "setLabel">,
	ctx: Pick<ExtensionContext, "sessionManager">,
	data: Omit<AskPayloadEntryData, "timestamp" | "version">
): void {
	const payload = {
		version: ASK_PAYLOAD_ENTRY_VERSION,
		timestamp: Date.now(),
		...data,
	};

	pi.appendEntry(ASK_PAYLOAD_ENTRY_TYPE, payload);
	// appendEntry returns void in both supported Pi versions; the append is synchronous.
	const entry = ctx.sessionManager?.getBranch().at(-1);

	if (
		entry?.type === "custom" &&
		entry.customType === ASK_PAYLOAD_ENTRY_TYPE &&
		entry.data === payload
	) {
		pi.setLabel(entry.id, askTreeLabel(data.params));
	}
}

/** The result of looking up the latest stored payload of one source. */
interface AskPayloadLookup {
	data?: AskPayloadEntryData;
	invalidMatchFound: boolean;
}

export function findLatestPayloadInCurrentBranch(
	ctx: Pick<ExtensionContext, "sessionManager">,
	source: AskPayloadSource
): AskPayloadLookup {
	let invalidMatchFound = false;

	for (const entry of [...ctx.sessionManager.getBranch()].reverse()) {
		const data = storedPayloadFrom(entry, source);

		if (data === undefined) {
			continue;
		}

		if (isValidAskPayloadData(data)) {
			return { data, invalidMatchFound };
		}

		invalidMatchFound = true;
	}

	return { invalidMatchFound };
}

export function findPayloadForSourceEntry(
	ctx: Pick<ExtensionContext, "sessionManager">,
	sourceEntryId: string,
	source: AskPayloadSource
): AskPayloadEntryData | undefined {
	for (const entry of [...ctx.sessionManager.getBranch()].reverse()) {
		const data = storedPayloadFrom(entry, source);

		if (data?.sourceEntryId !== sourceEntryId) {
			continue;
		}

		if (isValidAskPayloadData(data)) {
			return data;
		}
	}

	return;
}

/** The keys a stored payload is matched by, before the full check. */
const StoredPayloadKeysSchema = Type.Object({
	source: Type.Optional(Type.Unknown()),
	sourceEntryId: Type.Optional(Type.Unknown()),
});

type StoredPayloadKeys = Static<typeof StoredPayloadKeysSchema>;

/** The data of an ask payload entry that `source` wrote; undefined for every other entry. */
function storedPayloadFrom(
	entry: SessionEntry,
	source: AskPayloadSource
): StoredPayloadKeys | undefined {
	if (entry.type !== "custom" || entry.customType !== ASK_PAYLOAD_ENTRY_TYPE) {
		return;
	}

	return Value.Check(StoredPayloadKeysSchema, entry.data) &&
		entry.data.source === source
		? entry.data
		: undefined;
}

/** The fields a payload needs for replay. `timestamp` and `sourceEntryId` were never checked. */
const ReplayablePayloadSchema = Type.Object({
	version: Type.Literal(ASK_PAYLOAD_ENTRY_VERSION),
	source: Type.Union([Type.Literal("tool"), Type.Literal("answer-extraction")]),
	params: AskParamsSchema,
});

function isValidAskPayloadData(
	data: StoredPayloadKeys
): data is AskPayloadEntryData {
	return (
		Value.Check(ReplayablePayloadSchema, data) &&
		validateParams(data.params, {
			allowFreeform: data.source === "answer-extraction",
		}).ok
	);
}

export function findAskPayloadEntryId(
	ctx: Pick<ExtensionContext, "sessionManager">,
	sourceEntryId: string
): string | undefined {
	for (const entry of [...ctx.sessionManager.getBranch()].reverse()) {
		const data = storedPayloadFrom(entry, "tool");

		if (data?.sourceEntryId === sourceEntryId && isValidAskPayloadData(data)) {
			return entry.id;
		}
	}

	return;
}
