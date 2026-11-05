/**
 * The values that cross a bundle boundary.
 *
 * The id and the tone setting are needed by definition.ts, which the registry
 * pulls into every content bundle. The message name is shared by the worker and
 * the content script, which never import each other. The prompt and the
 * OpenRouter call live in rewrite.ts, which only the worker imports.
 */

export const X_REPLY_ID = "x-reply";

/**
 * Content script → worker: suggest replies for this text.
 *
 * Answered through `sendResponse`, not a message back to the tab: the card that
 * asked is the only one that wants the answer, and a reply on the same channel
 * cannot land in a different frame or a tab that has navigated away.
 */
export const X_REPLY_REQUEST = "fz:x-reply-request";

/** Shared with Task Name Translator: the worker already answers this one. */
export const OPEN_OPTIONS = "fz:open-options";

/** The one site this tool runs on. Checked in the worker against `sender.url`. */
export const X_ORIGIN = "https://x.com";

export const TONE_SETTING = "tone";

export const TONES = ["casual", "friendly", "witty", "professional"] as const;
export type Tone = (typeof TONES)[number];

export const DEFAULT_TONE: Tone = "casual";

/** How many suggestions a request asks for. */
export const SUGGESTION_COUNT = 3;

/** A click that dragged, not a phrase. */
export const MIN_SELECTION_LENGTH = 2;

/** Longer than a post. Anything past this is not a reply to rewrite. */
export const MAX_SELECTION_LENGTH = 600;

/** What a single post can hold. */
export const MAX_REPLY_LENGTH = 280;

/** Worker → content script, as the `sendResponse` payload. */
export type XReplyResponse =
	| { ok: true; replies: string[] }
	| { ok: false; message: string; openSettings?: boolean };
