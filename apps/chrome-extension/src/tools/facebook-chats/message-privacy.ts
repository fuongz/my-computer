type Entry = {
	id: string;
	bubble: HTMLElement;
	host: HTMLElement;
	button: HTMLButtonElement;
	inert: boolean;
};

// Facebook's message ids are stable across virtualization and chat changes.
// Keep only ids, never message contents; this state lasts for the current tab.
const hiddenIds = new Set<string>();
const entries = new Map<HTMLElement, Entry>();
let log: HTMLElement | null = null;
let frame = 0;
const observer = new MutationObserver(() => {
	if (frame) return;
	frame = requestAnimationFrame(() => { frame = 0; reconcile(); });
});

export function syncMessagePrivacy(next: HTMLElement | null): void {
	if (log !== next) {
		observer.disconnect();
		for (const [message, entry] of entries) remove(message, entry);
		entries.clear();
		log = next;
	}
	reconcile();
}

function remove(message: HTMLElement, entry: Entry): void {
	entry.bubble.removeAttribute("data-fz-message-blurred");
	entry.bubble.inert = entry.inert;
	entry.host.removeAttribute("data-fz-message-actions");
	message.removeAttribute("data-fz-message-privacy");
	message.removeAttribute("data-fz-message-hidden");
	entry.button.remove();
}

function reconcile(): void {
	observer.disconnect();
	for (const [message, entry] of entries) {
		if (!log?.contains(message) || message.dataset.messageId !== entry.id ||
			!message.contains(entry.bubble) || !message.contains(entry.button)) {
			remove(message, entry);
			entries.delete(message);
		}
	}
	if (!log) return;
	for (const message of log.querySelectorAll<HTMLElement>('[data-message-id]')) {
		if (entries.has(message)) continue;
		const id = message.dataset.messageId;
		const toolbar = message.querySelector<HTMLElement>('[role="toolbar"]');
		const host = toolbar?.parentElement;
		const row = host?.parentElement?.parentElement;
		const bubble = row?.children[1];
		// Confirmed in facebook-chat.md: avatar, bubble, actions, spacer.
		// Refuse a changed structure rather than blur an action or adjacent message.
		if (!id || !host || row?.parentElement !== message || row.children.length !== 4 ||
			!(bubble instanceof HTMLElement) || bubble.contains(toolbar!)) continue;
		const button = document.createElement("button");
		button.type = "button";
		button.className = "fz-message-privacy";
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		for (const [key, value] of Object.entries({viewBox:"0 0 24 24",width:"18",height:"18",fill:"none",stroke:"currentColor","stroke-width":"2","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"})) svg.setAttribute(key, value);
		const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
		path.setAttribute("d", "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0");
		const slash = document.createElementNS("http://www.w3.org/2000/svg", "path");
		slash.setAttribute("d", "M3 3l18 18");
		svg.append(path, slash);
		button.append(svg);
		const entry: Entry = {id, bubble, host, button, inert:bubble.inert};
		const update = () => {
			const hidden = hiddenIds.has(id);
			message.toggleAttribute("data-fz-message-hidden", hidden);
			bubble.toggleAttribute("data-fz-message-blurred", hidden);
			bubble.inert = hidden || entry.inert;
			button.title = hidden ? "Show message" : "Blur message";
			button.setAttribute("aria-label", button.title);
			button.setAttribute("aria-pressed", String(hidden));
			slash.style.display = hidden ? "" : "none";
		};
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			if (hiddenIds.has(id)) hiddenIds.delete(id);
			else hiddenIds.add(id);
			update();
		});
		button.addEventListener("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") event.stopPropagation();
		});
		message.setAttribute("data-fz-message-privacy", "");
		host.setAttribute("data-fz-message-actions", "");
		host.append(button);
		entries.set(message, entry);
		update();
	}
	observer.observe(log, {subtree:true,childList:true,attributes:true,attributeFilter:["data-message-id"]});
}
