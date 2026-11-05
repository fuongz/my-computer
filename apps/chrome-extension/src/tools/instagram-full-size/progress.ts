/*
 * What a download says about itself on the way, and the line the toast shows
 * for it. Pure, like media.ts, so scripts/check-instagram.ts can read every
 * line offline.
 *
 * The worker sends these over the download's port; the offscreen document sends
 * the "downloading" and "zipping" ones to the worker, which passes them on.
 */

export type Progress =
	/** The content script is still asking for the post's full-size URLs. */
	| { stage: "loading" }
	/** `done` of `total` photos are in. A single image is `total: 1`. */
	| { stage: "downloading"; done: number; total: number }
	| { stage: "zipping" }
	/** On disk. `failed` lists the slides left out of a zip, numbered from 1. */
	| { stage: "saved"; filename: string; saved: number; total: number; failed: number[] }
	| { stage: "failed"; reason: string }
	/** Called off from Chrome's own download UI or its Save As dialog. */
	| { stage: "cancelled" };

/** One photo the page asks for. `slide` counts from 1, the way the dots do. */
export interface DownloadFile {
	url: string;
	filename: string;
	slide: number;
}

export type DownloadRequest =
	| { kind: "one"; file: DownloadFile }
	| { kind: "all"; files: DownloadFile[]; zipName: string };

/** What the offscreen document answers a zip with. */
export type ZipResult =
	| { ok: true; url: string; saved: number; failed: number[] }
	| { ok: false; reason: string };

/** Once a download reaches one of these, nothing more comes over its port. */
export function isFinal(progress: Progress): boolean {
	return progress.stage === "saved" || progress.stage === "failed" || progress.stage === "cancelled";
}

export function describeProgress(progress: Progress): string {
	switch (progress.stage) {
		case "loading":
			return "Loading post…";
		case "downloading":
			return progress.total > 1 ? `Downloading ${progress.done} of ${progress.total}` : "Downloading…";
		case "zipping":
			return "Zipping…";
		case "saved":
			return progress.failed.length === 0
				? `Saved ${progress.filename}`
				: `Saved ${progress.saved} of ${progress.total} (${slides(progress.failed)} failed)`;
		case "failed":
			return `Failed: ${progress.reason}`;
		case "cancelled":
			return "Cancelled";
	}
}

/** "slide 4", "slides 4 and 7", "slides 2, 4 and 7". */
function slides(numbers: number[]): string {
	if (numbers.length === 1) return `slide ${numbers[0]}`;
	const head = numbers.slice(0, -1).join(", ");
	return `slides ${head} and ${numbers[numbers.length - 1]}`;
}
