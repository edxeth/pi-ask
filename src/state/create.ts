import type { AskParams, AskState } from "../types.ts";
import { normalizeQuestions } from "./normalize.ts";
import { navigateView } from "./view.ts";

interface CreateInitialStateOptions {
	allowFreeform?: boolean;
	presentSingleAsMulti?: boolean;
}

export function createInitialState(
	params: AskParams,
	options: CreateInitialStateOptions = {}
): AskState {
	return {
		title: params.title?.trim() || undefined,
		questions: normalizeQuestions(params, options),
		activeTabIndex: 0,
		activeOptionIndex: 0,
		activeSubmitActionIndex: 0,
		view: navigateView(),
		answers: {},
		completed: false,
		cancelled: false,
		mode: "submit",
	};
}
