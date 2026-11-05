/*
 * X Reply Suggester's half of the worker: the OpenRouter call.
 *
 * The content script sends the selected text and gets back three replies or an
 * error sentence through `sendResponse`. Nothing in the request is trusted: the
 * sender has to be an x.com page (Chrome's `sender.url`, not anything the page
 * says), the tool has to be switched on, and the tone is read from storage
 * here rather than taken from the message.
 */

import { getSettings, OpenRouterError } from "../common/openrouter";
import { getToolStates } from "../common/storage";
import {
	DEFAULT_TONE,
	MAX_SELECTION_LENGTH,
	TONE_SETTING,
	TONES,
	type Tone,
	X_ORIGIN,
	X_REPLY_ID,
	X_REPLY_REQUEST,
	type XReplyResponse,
} from "../tools/x-reply/constants";
import { suggestReplies } from "../tools/x-reply/rewrite";

export function listenForXReplies(): void {
	chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
		if (!raw || typeof raw !== "object") return;
		const message = raw as { type?: string; source?: unknown };
		if (message.type !== X_REPLY_REQUEST) return;

		if (!sender.url?.startsWith(`${X_ORIGIN}/`) || typeof message.source !== "string") {
			sendResponse({ ok: false, message: "Not available here." } satisfies XReplyResponse);
			return;
		}

		void answer(message.source).then(sendResponse);
		// Keeps the channel open for the async answer.
		return true;
	});
}

async function answer(selection: string): Promise<XReplyResponse> {
	const source = selection.trim().slice(0, MAX_SELECTION_LENGTH);
	if (!source) return { ok: false, message: "Select some text first." };

	const state = (await getToolStates())[X_REPLY_ID];
	if (!state?.enabled) {
		return { ok: false, message: "X Reply Suggester is switched off." };
	}

	const settings = await getSettings().catch(() => null);
	if (!settings) {
		return {
			ok: false,
			message: "Add your OpenRouter API key in Settings, then try again.",
			openSettings: true,
		};
	}

	try {
		const replies = await suggestReplies(settings, source, toneOf(state.settings[TONE_SETTING]));
		return { ok: true, replies };
	} catch (error) {
		if (error instanceof OpenRouterError) {
			return error.needsSettings
				? { ok: false, message: error.message, openSettings: true }
				: { ok: false, message: error.message };
		}
		return { ok: false, message: "Something went wrong talking to OpenRouter." };
	}
}

function toneOf(value: string | undefined): Tone {
	return (TONES as readonly string[]).includes(value ?? "") ? (value as Tone) : DEFAULT_TONE;
}
