// This is a visual privacy toggle. Keep Facebook's messages in place so new
// messages and scrolling recover normally when the user explicitly unlocks.
import { syncMessagePrivacy } from "./message-privacy";
let locked = false;
let messages: HTMLElement | null = null;
let originalInert = false;

const eye = document.createElement("button");
eye.type = "button";
eye.className = "fz-chats-privacy";
const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
svg.setAttribute("viewBox", "0 0 24 24");
svg.setAttribute("width", "20");
svg.setAttribute("height", "20");
svg.setAttribute("fill", "none");
svg.setAttribute("stroke", "currentColor");
svg.setAttribute("stroke-width", "2");
svg.setAttribute("stroke-linecap", "round");
svg.setAttribute("stroke-linejoin", "round");
svg.setAttribute("aria-hidden", "true");
const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
outline.setAttribute("d", "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0");
const slash = document.createElementNS("http://www.w3.org/2000/svg", "path");
slash.setAttribute("d", "M3 3l18 18");
svg.append(outline, slash);
eye.append(svg);
eye.addEventListener("click", () => {
	locked = !locked;
	applyLock();
});

export function privacyNeedsSync(): boolean {
	return !eye.isConnected || !messages?.isConnected;
}

export function syncPrivacy(active: boolean): void {
	const main = active ? document.querySelector<HTMLElement>('[role="main"]') : null;
	const next = main?.querySelector<HTMLElement>('[role="log"]') ?? null;
	syncMessagePrivacy(next);
	if (next !== messages) {
		restoreMessages();
		messages = next;
		originalInert = messages?.inert ?? false;
	}
	if (!main || !messages) {
		eye.remove();
		restoreMessages();
		return;
	}
	const info = main.querySelector<HTMLElement>(
		'[role="button"][aria-label="Conversation information"], [role="button"][aria-label="Thông tin về cuộc trò chuyện"], [role="button"][aria-label="Thông tin cuộc trò chuyện"]',
	);
	let actions = info?.parentElement ?? null;
	while (actions && actions !== main && !actions.querySelector('[role="log"]')) {
		if (actions.querySelectorAll('[role="button"][aria-label]').length >= 3) break;
		actions = actions.parentElement;
	}
	if (actions && actions !== main && !actions.querySelector('[role="log"]')) {
		if (eye.parentElement !== actions) actions.append(eye);
	} else eye.remove();
	// Do not leave messages locked without a reachable unlock control.
	if (eye.isConnected) applyLock();
	else restoreMessages();
}

function applyLock(): void {
	eye.title = locked ? "Unlock chat" : "Lock chat";
	eye.setAttribute("aria-label", eye.title);
	eye.setAttribute("aria-pressed", String(locked));
	slash.style.display = locked ? "" : "none";
	if (!messages) return;
	messages.toggleAttribute("data-fz-chat-locked", locked);
	messages.inert = locked || originalInert;
}

function restoreMessages(): void {
	if (!messages) return;
	messages.removeAttribute("data-fz-chat-locked");
	messages.inert = originalInert;
}
