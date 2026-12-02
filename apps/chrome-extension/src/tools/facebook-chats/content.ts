import { getToolStates, onToolStatesChanged } from "../../common/storage";
import { COLLAPSED_KEY, FACEBOOK_CHATS_ID } from "./constants";
import { privacyNeedsSync, syncPrivacy } from "./privacy";

const PREFIX = "data-fz-chats";
const LINK = 'a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"]';
let enabled = false;
let collapsed = false;
let panel: HTMLElement | null = null;
let frame = 0;
const marked = new Set<Element>();
let observer: MutationObserver;
let preferenceVersion = 0;
const labels = new Map<Element, string | null>();
const tooltip = document.createElement("div");
tooltip.className = "fz-chats-tooltip";
tooltip.setAttribute("role", "tooltip");
tooltip.id = "fz-chats-tooltip";
function hideTooltip(): void {
	tooltip.remove();
}
function showTooltip(event: Event): void {
	const link =
		event.target instanceof Element
			? event.target.closest<HTMLElement>(`[${PREFIX}-link]`)
			: null;
	if (!link || !collapsed) return;
	tooltip.textContent = link.getAttribute(`${PREFIX}-link`);
	const rect = link.getBoundingClientRect();
	tooltip.style.top = `${Math.max(4, Math.min(innerHeight - 48, rect.top))}px`;
	tooltip.style.left = `${Math.max(4, Math.min(innerWidth - 240, rect.right + 8))}px`;
	document.body.append(tooltip);
}
document.addEventListener("mouseover", showTooltip);
document.addEventListener("focusin", showTooltip);
document.addEventListener("mouseout", hideTooltip);
document.addEventListener("focusout", hideTooltip);
document.addEventListener("scroll", hideTooltip, true);
document.addEventListener("keydown", (event) => {
	if (event.key === "Escape") hideTooltip();
});
const button = document.createElement("button");
button.type = "button";
button.className = "fz-chats-toggle";
const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
icon.setAttribute("viewBox", "0 0 24 24");
icon.setAttribute("width", "24");
icon.setAttribute("height", "24");
icon.setAttribute("fill", "none");
icon.setAttribute("stroke", "currentColor");
icon.setAttribute("stroke-width", "2");
icon.setAttribute("stroke-linecap", "round");
icon.setAttribute("stroke-linejoin", "round");
icon.setAttribute("aria-hidden", "true");
const chevrons = document.createElementNS("http://www.w3.org/2000/svg", "path");
chevrons.setAttribute("d", "M6 6l6 6-6 6M12 6l6 6-6 6");
icon.append(chevrons);
button.append(icon);
button.addEventListener("click", () => {
	collapsed = !collapsed;
	preferenceVersion++;
	void chrome.storage.local.set({ [COLLAPSED_KEY]: collapsed });
	sync();
});

const initialVersion = preferenceVersion;
void chrome.storage.local.get(COLLAPSED_KEY).then((value) => {
	if (preferenceVersion === initialVersion)
		collapsed = value[COLLAPSED_KEY] === true;
	schedule();
});
void getToolStates().then(updateEnabled);
onToolStatesChanged(updateEnabled);
chrome.storage.onChanged.addListener((changes, area) => {
	if (area !== "local" || !changes[COLLAPSED_KEY]) return;
	collapsed = changes[COLLAPSED_KEY].newValue === true;
	preferenceVersion++;
	schedule();
});

function updateEnabled(
	states: Awaited<ReturnType<typeof getToolStates>>,
): void {
	enabled = states[FACEBOOK_CHATS_ID]?.enabled === true;
	sync();
}

// URL polling also sees pushState performed in Facebook's main world; isolated
// content scripts cannot reliably intercept those calls by patching history.
let lastPath = location.pathname;
setInterval(() => {
	if (lastPath === location.pathname) return;
	lastPath = location.pathname;
	schedule();
}, 500);
window.addEventListener("popstate", schedule);
window.addEventListener("resize", schedule);

observer = new MutationObserver((records) => {
	if (!enabled || !/^\/messages(?:\/|$)/.test(location.pathname)) return;
	if (
		privacyNeedsSync() ||
		!panel?.isConnected ||
		records.some(
			(record) =>
				panel?.contains(record.target) ||
				[...record.addedNodes].some(
					(node) =>
						node instanceof Element &&
						(node.matches('[role="navigation"]') ||
							node.querySelector('[role="navigation"]')),
				),
		)
	)
		schedule();
});
observe();

function observe(): void {
	observer.observe(document.body, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["href", "aria-label", "aria-selected", "aria-current"],
	});
}

function schedule(): void {
	if (frame) return;
	frame = requestAnimationFrame(() => {
		frame = 0;
		sync();
	});
}

function mark(element: Element, suffix: string, value = ""): void {
	element.setAttribute(`${PREFIX}-${suffix}`, value);
	marked.add(element);
}

function clear(): void {
	for (const [element, label] of labels) {
		if (label === null) element.removeAttribute("aria-label");
		else element.setAttribute("aria-label", label);
	}
	labels.clear();
	for (const element of marked) {
		for (const attr of element.getAttributeNames()) {
			if (attr.startsWith(`${PREFIX}-`)) element.removeAttribute(attr);
		}
	}
	marked.clear();
}

function threadId(url: string): string | undefined {
	return new URL(url, location.href).pathname.match(
		/^\/messages\/(?:e2ee\/)?t\/(\d+)\/?$/,
	)?.[1];
}

function findPanel(): HTMLElement | null {
	// Confirmed against facebook-chat.md: navigation is the flex sibling of
	// the conversation, and owns the search field and the Chats grid. Targeting
	// an inner wrapper would shrink avatars without giving the chat more room.
	for (const grid of document.querySelectorAll<HTMLElement>('[role="grid"]')) {
		const candidate = grid.closest<HTMLElement>('[role="navigation"]');
		if (
			!candidate ||
			!grid.querySelector(LINK) ||
			!candidate.querySelector('[role="combobox"], input[type="search"]') ||
			candidate.querySelector('[contenteditable="true"], [role="main"]')
		)
			continue;
		const rect = candidate.getBoundingClientRect();
		if (rect.width >= 60 && rect.height >= 200) return candidate;
	}
	return null;
}

function sync(): void {
	// Ignore our own changes, including subtree removals, so the observer does
	// not trigger a perpetual render loop. Reconnect after reconciliation.
	observer?.disconnect();
	clear();
	syncPrivacy(enabled && /^\/messages(?:\/|$)/.test(location.pathname));
	const next =
		enabled && /^\/messages(?:\/|$)/.test(location.pathname)
			? findPanel()
			: null;
	if (next !== panel) button.remove();
	panel = next;
	if (panel) {
		mark(panel, "panel");
		for (const child of panel.children) {
			if (child !== button) mark(child, "content");
		}
		const newMessage = panel.querySelector<HTMLAnchorElement>('a[href="/messages/new/"]');
		// Facebook's header groups Settings and New message in sibling wrappers.
		// Append to that action row so the collapse control follows New message.
		const actions = newMessage?.parentElement?.parentElement?.parentElement;
		if (!collapsed && actions && panel.contains(actions)) {
			if (button.parentElement !== actions) actions.append(button);
		} else if (button.parentElement !== panel) panel.prepend(button);
		button.title = collapsed ? "Expand Chats" : "Collapse Chats";
		button.setAttribute("aria-label", button.title);
		button.setAttribute("aria-expanded", String(!collapsed));
		button.dataset.collapsed = String(collapsed);
		if (collapsed) collapse(panel);
	} else button.remove();
	if (!panel || !collapsed) hideTooltip();
	if (observer) observe();
}

function collapse(root: HTMLElement): void {
	mark(root, "mini");
	const current = threadId(location.href);
	for (const link of root.querySelectorAll<HTMLAnchorElement>(LINK)) {
		const id = threadId(link.href);
		const row = link.closest<HTMLElement>('[role="row"]');
		const image = link.querySelector("svg:has(image), img");
		// This wrapper contains overlapping group photos and online status.
		const avatar =
			image?.closest('[data-visualcompletion="ignore-dynamic"]') || image;
		if (!id || !row || !avatar) continue;
		const name =
			link.querySelector('[dir="auto"]')?.textContent?.trim() ||
			link.getAttribute("aria-label") ||
			image?.getAttribute("alt") ||
			"Chat";
		mark(link, "link", name);
		labels.set(link, link.getAttribute("aria-label"));
		link.setAttribute("aria-label", name);
		if (id === current) mark(link, "selected");
		mark(row, "row");
		mark(avatar, "avatar");
		// Keep the original avatar subtree (including group avatars/status dots).
		let node: Element | null = avatar;
		while (node && node !== root) {
			mark(node, "keep");
			node = node.parentElement;
		}
	}
}
