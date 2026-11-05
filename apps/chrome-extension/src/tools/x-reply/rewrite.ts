/**
 * Selected text in, three English replies for X out.
 *
 * Only the service worker imports this, so neither the instruction nor the
 * OpenRouter client ships to x.com.
 */

import {
	complete,
	OpenRouterError,
	type OpenRouterSettings,
} from "../../common/openrouter";
import {
	MAX_REPLY_LENGTH,
	MAX_SELECTION_LENGTH,
	SUGGESTION_COUNT,
	type Tone,
} from "./constants";

const TONE_GUIDE: Record<Tone, string> = {
	casual:
		"Casual and relaxed, the way people actually talk on X. Lowercase is fine. Short.",
	friendly: "Warm, positive and encouraging, like a supportive follower.",
	witty: "Playful and clever, with a light touch of humour. Never mean.",
	professional:
		"Polished and respectful, suitable for replying to a brand, founder or colleague.",
};

/**
 * The output contract.
 *
 * Like the task-title prompt, it never names the input language: the model
 * recognises Vietnamese on its own, and naming it pushes it towards a literal
 * translation — the opposite of "say this the way a native speaker would".
 */
export function replyInstruction(tone: Tone): string {
	return [
		"You turn a short note into replies for X (Twitter).",
		"The note is what the user wants to say, possibly in Vietnamese, English or a mix.",
		`Write ${SUGGESTION_COUNT} different English replies that say the same thing the way a native English speaker would naturally post it.`,
		"",
		`Tone: ${TONE_GUIDE[tone]}`,
		"",
		"Rules:",
		"- Keep the meaning. Do not add facts, questions, names or claims the note does not contain.",
		"- Each reply must use a clearly different phrasing, not the same sentence with one word swapped.",
		`- At most ${MAX_REPLY_LENGTH} characters each, and usually far shorter than the limit.`,
		"- No hashtags. No emoji unless the note has one. No quotation marks around the reply.",
		"- Keep @handles, names, links and numbers exactly as written.",
		`- Answer with a JSON array of exactly ${SUGGESTION_COUNT} strings and nothing else.`,
		"",
		'Example: note "love your work" → ["always love seeing your stuff", "big fan of your work", "your work never misses"]',
	].join("\n");
}

/** Rewrite `selection` as replies. Throws {@link OpenRouterError}. */
export async function suggestReplies(
	settings: OpenRouterSettings,
	selection: string,
	tone: Tone,
): Promise<string[]> {
	const source = selection.trim().slice(0, MAX_SELECTION_LENGTH);
	if (!source) throw new OpenRouterError("Select some text first.");

	const answer = await complete({
		settings,
		system: replyInstruction(tone),
		user: source,
		// Three phrasings of one thought need room to differ; the task title's
		// 0.2 would hand back three near-copies.
		temperature: 0.8,
	});

	const replies = parseReplies(answer);
	if (replies.length === 0) {
		throw new OpenRouterError(`${settings.model} answered with nothing usable.`);
	}
	return replies;
}

/**
 * The JSON array asked for, or the next best thing.
 *
 * Models wrap it in a code fence, put a sentence before it, or give up on JSON
 * and number the lines. Each of those still holds the replies, so each is read
 * rather than reported as a failure.
 */
export function parseReplies(answer: string): string[] {
	const text = answer.trim();

	const array = text.match(/\[[\s\S]*\]/);
	if (array) {
		try {
			const parsed: unknown = JSON.parse(array[0]);
			if (Array.isArray(parsed)) {
				return finish(parsed.filter((item): item is string => typeof item === "string"));
			}
		} catch {
			// Not valid JSON after all — fall through to reading it as lines.
		}
	}

	return finish(
		text
			.split("\n")
			.map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""))
			.filter((line) => !/^```/.test(line.trim())),
	);
}

function finish(items: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of items) {
		const reply = clean(item);
		const key = reply.toLowerCase();
		if (!reply || seen.has(key)) continue;
		seen.add(key);
		out.push(reply);
		if (out.length === SUGGESTION_COUNT) break;
	}
	return out;
}

function clean(reply: string): string {
	return reply
		.trim()
		.replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_REPLY_LENGTH);
}
