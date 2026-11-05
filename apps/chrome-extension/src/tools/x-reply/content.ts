/*
 * Everything X Reply Suggester does inside x.com: the button that appears over
 * a selection, and the card with three English replies.
 *
 * It holds no key and makes no request. The selection goes to the worker as a
 * message and the replies come back as its response — this code runs in a page
 * the extension does not trust. With the tool off it draws nothing and reads no
 * selection.
 *
 * Built on the same shape as Task Name Translator's overlay, with its own
 * class prefix (`fz-xr-`) so the two never style each other when both are on.
 */

import { BubbleChatEditIcon } from "@hugeicons/core-free-icons";
import { renderIcon } from "../../common/icons";
import { getToolStates, onToolStatesChanged } from "../../common/storage";
import type { ToolStates } from "../../common/types";
import {
	MAX_SELECTION_LENGTH,
	MIN_SELECTION_LENGTH,
	OPEN_OPTIONS,
	X_REPLY_ID,
	X_REPLY_REQUEST,
	type XReplyResponse,
} from "./constants";

declare global {
	interface Window {
		__fzXReplyMounted?: true;
	}
}

if (!window.__fzXReplyMounted) {
	window.__fzXReplyMounted = true;
	mount();
}

/** Where something is on the page, in page coordinates. */
interface Anchor {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The composer the selection was made in, so Insert can write back into it. */
interface Target {
	editable: HTMLElement;
	range: Range;
}

const TRIGGER_SIZE = 30;

function mount(): void {
	let enabled = false;
	let source = "";
	let anchor: Anchor | null = null;
	let target: Target | null = null;

	let trigger: HTMLButtonElement | null = null;
	let card: HTMLElement | null = null;

	/** Bumped on every request; an answer for an older one is dropped. */
	let requestId = 0;

	void getToolStates().then((states) => {
		enabled = isOn(states);
	});
	onToolStatesChanged((states) => {
		enabled = isOn(states);
		if (!enabled) {
			hideTrigger();
			dismiss();
		}
	});

	function isOn(states: ToolStates): boolean {
		return states[X_REPLY_ID]?.enabled === true;
	}

	/* --- the button over the selection ----------------------------------- */

	// `mouseup`/`keyup`, not `selectionchange`: the latter fires on every pixel
	// of a drag and the button would chase the cursor.
	document.addEventListener("mouseup", onSelectionSettled, true);
	document.addEventListener("keyup", onSelectionSettled, true);
	document.addEventListener("mousedown", onPointerDown, true);
	document.addEventListener("keydown", onKeydown, true);

	function onSelectionSettled(event: Event): void {
		if (!enabled || ours(event.target)) return;

		setTimeout(() => {
			const selection = window.getSelection();
			const text = selection?.toString().trim() ?? "";
			if (!selection || selection.isCollapsed || text.length < MIN_SELECTION_LENGTH) {
				hideTrigger();
				return;
			}
			showTrigger(selection);
		}, 0);
	}

	function onPointerDown(event: Event): void {
		if (ours(event.target)) return;
		hideTrigger();
	}

	function showTrigger(selection: Selection): void {
		const rects = selection.getRangeAt(0).getClientRects();
		const last = rects[rects.length - 1];
		if (!last) return;

		const button = trigger ?? createTrigger();
		const below = window.innerHeight - last.bottom >= TRIGGER_SIZE + 10;

		/*
		 * Just past the end of the selection, one button-width further right than
		 * Task Name Translator puts its own — that tool runs on every page, so with
		 * both switched on the two buttons sit side by side instead of stacked.
		 */
		place(button, {
			left: window.scrollX + last.right + TRIGGER_SIZE / 2 + 6,
			top: window.scrollY + (below ? last.bottom + 6 : last.top - TRIGGER_SIZE - 6),
		});
	}

	function createTrigger(): HTMLButtonElement {
		const button = el("button", "fz-xr-trigger");
		button.type = "button";
		button.setAttribute("aria-label", "Suggest English replies");
		button.setAttribute("title", "Suggest English replies");
		button.append(renderIcon(BubbleChatEditIcon, "fz-xr-trigger-icon"));

		// A press must not move focus, or the selection it is about collapses
		// before the click reads it.
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", () => {
			const selection = window.getSelection();
			const text = selection?.toString().trim().slice(0, MAX_SELECTION_LENGTH) ?? "";
			hideTrigger();
			if (!selection || !text) return;

			anchor = selectionAnchor(selection);
			target = composerOf(selection);
			source = text;
			request();
		});

		document.documentElement.append(button);
		trigger = button;
		return button;
	}

	function hideTrigger(): void {
		trigger?.remove();
		trigger = null;
	}

	/* --- talking to the worker ------------------------------------------- */

	function request(): void {
		const id = ++requestId;
		render(loading());

		chrome.runtime
			.sendMessage({ type: X_REPLY_REQUEST, source })
			.then((response: XReplyResponse | undefined) => {
				if (id !== requestId || !card) return;
				if (!response) {
					render(failure("No answer from the extension. Reload the page and try again.", false));
				} else if (response.ok) {
					render(result(response.replies));
				} else {
					render(failure(response.message, response.openSettings === true));
				}
			})
			.catch(() => {
				if (id !== requestId || !card) return;
				// The extension was reloaded under this page: the content script is
				// orphaned and only a page reload reconnects it.
				render(failure("The extension was updated. Reload the page and try again.", false));
			});
	}

	/* --- the card -------------------------------------------------------- */

	function render(body: HTMLElement): void {
		const host = card ?? create();
		host.querySelector(".fz-xr-body")?.replaceChildren(body);
		position(host);
	}

	function create(): HTMLElement {
		const host = el("div", "fz-xr-card");
		host.setAttribute("role", "dialog");
		host.setAttribute("aria-label", "Reply suggestions");
		host.setAttribute("dir", "ltr");
		// Every press is swallowed so the composer keeps the selection Insert
		// writes over.
		host.addEventListener("mousedown", (event) => event.preventDefault());

		const header = el("div", "fz-xr-header");
		header.append(el("span", "fz-xr-title", "Reply suggestions"));

		const close = el("button", "fz-xr-close");
		close.type = "button";
		close.setAttribute("aria-label", "Close");
		close.append(closeMark());
		close.addEventListener("click", dismiss);
		header.append(close);

		host.append(el("span", "fz-xr-arrow"), header, el("div", "fz-xr-body"));
		document.documentElement.append(host);
		card = host;
		return host;
	}

	function position(host: HTMLElement): void {
		if (!anchor) {
			host.dataset["place"] = "corner";
			host.style.left = "";
			host.style.top = "";
			return;
		}

		const width = host.offsetWidth;
		const height = host.offsetHeight;
		const gap = 12;
		const margin = 8;

		const belowTop = anchor.bottom + gap;
		const roomBelow = window.scrollY + window.innerHeight - belowTop - margin;
		const below = roomBelow >= height || anchor.top - window.scrollY < height;

		const centre = (anchor.left + anchor.right) / 2;
		const left = clamp(
			centre - width / 2,
			window.scrollX + margin,
			window.scrollX + window.innerWidth - width - margin,
		);

		host.dataset["place"] = below ? "below" : "above";
		place(host, { left, top: below ? belowTop : anchor.top - height - gap });

		const arrow = host.querySelector<HTMLElement>(".fz-xr-arrow");
		if (arrow) arrow.style.left = `${clamp(centre - left, 16, width - 16)}px`;
	}

	function dismiss(): void {
		requestId++;
		card?.remove();
		card = null;
		anchor = null;
		target = null;
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== "Escape" || (!card && !trigger)) return;
		event.stopPropagation();
		hideTrigger();
		dismiss();
	}

	/* --- states ---------------------------------------------------------- */

	/** What was picked up, so a drag that missed a word is visible. */
	function before(): HTMLElement {
		const wrap = el("div", "fz-xr-before");
		wrap.append(el("span", "fz-xr-label", "Selected"), el("p", "fz-xr-source", source));
		return wrap;
	}

	function loading(): HTMLElement {
		const wrap = el("div", "fz-xr-state");
		const busy = el("div", "fz-xr-busy");
		busy.append(el("span", "fz-xr-spinner"), el("p", "fz-xr-note", "Writing replies…"));
		wrap.append(before(), busy);
		return wrap;
	}

	function result(replies: string[]): HTMLElement {
		const wrap = el("div", "fz-xr-state");
		wrap.append(before());

		const list = el("ol", "fz-xr-list");
		for (const reply of replies) list.append(suggestion(reply));
		wrap.append(list, row(againButton()));
		return wrap;
	}

	function suggestion(reply: string): HTMLElement {
		const item = el("li", "fz-xr-item");
		item.append(el("p", "fz-xr-reply", reply));

		const actions: HTMLButtonElement[] = [];
		if (target) actions.push(insertButton(reply));

		const copy = button("Copy", target ? "fz-xr-ghost" : "fz-xr-primary");
		copy.addEventListener("click", () => {
			void navigator.clipboard.writeText(reply).then(
				() => flash(copy, "Copied"),
				() => flash(copy, "Press ⌘C"),
			);
		});
		actions.push(copy);

		item.append(row(...actions));
		return item;
	}

	/**
	 * Write the reply over the selected text in the composer.
	 *
	 * `execCommand("insertText")` is deprecated and still the only route that
	 * goes through the editor's own input handling — X's composer keeps its own
	 * model of the text, and setting the DOM by hand leaves that model, the
	 * character counter and the Post button out of step with what is on screen.
	 */
	function insertButton(reply: string): HTMLButtonElement {
		const insert = button("Insert", "fz-xr-primary");
		insert.addEventListener("click", () => {
			const done = target ? writeInto(target, reply) : false;
			if (done) {
				dismiss();
			} else {
				flash(insert, "Select it again");
			}
		});
		return insert;
	}

	function againButton(): HTMLButtonElement {
		const again = button("Try again", "fz-xr-ghost");
		again.addEventListener("click", request);
		return again;
	}

	function failure(message: string, openSettings: boolean): HTMLElement {
		const wrap = el("div", "fz-xr-state");
		wrap.append(before(), el("p", "fz-xr-error", message));

		const actions: HTMLButtonElement[] = [];
		if (openSettings) {
			const settings = button("Open settings", "fz-xr-primary");
			settings.addEventListener("click", () => {
				void chrome.runtime.sendMessage({ type: OPEN_OPTIONS });
				dismiss();
			});
			actions.push(settings);
		}
		actions.push(againButton());
		wrap.append(row(...actions));
		return wrap;
	}

	/* --- small parts ----------------------------------------------------- */

	function ours(node: EventTarget | null): boolean {
		return node instanceof Node
			? Boolean(card?.contains(node)) || Boolean(trigger?.contains(node))
			: false;
	}
}

/**
 * The editable the selection sits in, if any — X's post and reply composers
 * are `contenteditable`. A selection in a post being read gives null, and the
 * card then offers Copy only.
 */
function composerOf(selection: Selection): Target | null {
	if (selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	const start =
		range.commonAncestorContainer instanceof Element
			? range.commonAncestorContainer
			: range.commonAncestorContainer.parentElement;
	const editable = start?.closest<HTMLElement>('[contenteditable="true"]');
	return editable ? { editable, range: range.cloneRange() } : null;
}

function writeInto(target: Target, text: string): boolean {
	if (!target.editable.isConnected) return false;

	target.editable.focus({ preventScroll: true });
	const selection = window.getSelection();
	if (!selection) return false;

	try {
		selection.removeAllRanges();
		selection.addRange(target.range);
	} catch {
		// The composer re-rendered and the range's nodes are gone.
		return false;
	}
	if (selection.isCollapsed) return false;

	return document.execCommand("insertText", false, text);
}

function selectionAnchor(selection: Selection): Anchor | null {
	if (selection.isCollapsed || selection.rangeCount === 0) return null;
	const rect = selection.getRangeAt(0).getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) return null;
	return {
		left: rect.left + window.scrollX,
		right: rect.right + window.scrollX,
		top: rect.top + window.scrollY,
		bottom: rect.bottom + window.scrollY,
	};
}

function place(node: HTMLElement, at: { left: number; top: number }): void {
	node.style.left = `${Math.round(at.left)}px`;
	node.style.top = `${Math.round(at.top)}px`;
}

function clamp(value: number, low: number, high: number): number {
	return Math.max(low, Math.min(value, Math.max(low, high)));
}

/** Drawn rather than typed, so it is centred whatever font the page resolves. */
function closeMark(): SVGSVGElement {
	const NS = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("class", "fz-xr-close-mark");
	svg.setAttribute("fill", "none");
	svg.setAttribute("aria-hidden", "true");
	for (const d of ["M7 7 17 17", "M17 7 7 17"]) {
		const path = document.createElementNS(NS, "path");
		path.setAttribute("d", d);
		path.setAttribute("stroke", "currentColor");
		path.setAttribute("stroke-width", "1.8");
		path.setAttribute("stroke-linecap", "round");
		svg.append(path);
	}
	return svg;
}

/** Says what happened, then puts the label back. */
function flash(target: HTMLButtonElement, text: string): void {
	const original = target.textContent ?? "";
	target.textContent = text;
	target.disabled = true;
	setTimeout(() => {
		target.textContent = original;
		target.disabled = false;
	}, 1400);
}

function row(...children: HTMLElement[]): HTMLElement {
	const wrap = el("div", "fz-xr-actions");
	wrap.append(...children);
	return wrap;
}

function button(label: string, variant: string): HTMLButtonElement {
	const node = el("button", `fz-xr-btn ${variant}`, label);
	node.type = "button";
	return node;
}

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
