import type { ToolDefinition } from "../../common/types";
import { DEFAULT_TONE, TONE_SETTING, X_REPLY_ID } from "./constants";

export const xReply: ToolDefinition = {
	id: X_REPLY_ID,
	name: "X Reply Suggester",
	description: "Select text on X for three natural English replies.",
	scope: "x.com",
	// Off until asked for: every suggestion is a paid OpenRouter call, and the
	// tool needs the key from Settings before it can make one.
	defaultEnabled: false,
	settings: [
		{
			key: TONE_SETTING,
			label: "Tone",
			hint: "How the suggested replies sound.",
			default: DEFAULT_TONE,
			options: [
				{ value: "casual", label: "Casual" },
				{ value: "friendly", label: "Friendly" },
				{ value: "witty", label: "Witty" },
				{ value: "professional", label: "Pro" },
			],
		},
	],
};
