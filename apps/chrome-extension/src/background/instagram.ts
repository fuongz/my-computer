/*
 * Instagram Full Size's half of the worker: the downloads.
 *
 * The content script finds the URLs; this is where they are saved, because only
 * here can Chrome name a file the extension downloads. Each download arrives on
 * its own port and is answered on it, step by step, until it is on disk or has
 * failed — the page's toast shows each step, so a download is never a silent
 * wait. A carousel's zip is built by the offscreen document (see
 * src/offscreen/instagram-zip.ts for why it cannot be built here); this side
 * opens that document, passes its progress on, and saves what it hands back.
 *
 * Nothing a port says is taken on trust. The sender has to be an instagram.com
 * page with the tool switched on, every URL has to be https on Instagram's own
 * CDN, and every file name is cut down to a bare, safe name — so the worst a
 * forged request can do is save an Instagram photo.
 */

import { getToolStates } from "../common/storage";
import {
	IG_CDN_HOST,
	IG_DOWNLOAD_PORT,
	IG_OFFSCREEN_PATH,
	IG_ORIGIN,
	IG_ZIP_CANCEL,
	IG_ZIP_PROGRESS,
	IG_ZIP_RELEASE,
	IG_ZIP_START,
	INSTAGRAM_FULL_SIZE_ID,
} from "../tools/instagram-full-size/constants";
import {
	type DownloadFile,
	type DownloadRequest,
	isFinal,
	type Progress,
	type ZipResult,
} from "../tools/instagram-full-size/progress";

/** A carousel holds twenty; anything far past that was not sent by the tool. */
const MAX_FILES = 40;

type Report = (progress: Progress) => void;

/** Zips in flight, by job id: where the offscreen document's progress for each one goes. */
const zipJobs = new Map<string, Report>();

export function listenForInstagramDownloads(): void {
	chrome.runtime.onConnect.addListener((port) => {
		if (port.name !== IG_DOWNLOAD_PORT) return;
		// The frame Chrome saw the port open from — not what the page says.
		if (!port.sender?.url?.startsWith(`${IG_ORIGIN}/`)) {
			port.disconnect();
			return;
		}

		// The page closing the port is its cancel, and a tab that navigated away.
		const controller = new AbortController();
		port.onDisconnect.addListener(() => controller.abort());

		let finished = false;
		const report: Report = (progress) => {
			if (finished || controller.signal.aborted) return;
			finished = isFinal(progress);
			try {
				port.postMessage(progress);
			} catch {
				// Gone between the check and the post.
			}
		};

		const start = (raw: unknown) => {
			port.onMessage.removeListener(start); // one request per port
			void handle(raw, report, controller.signal).catch(() =>
				report({ stage: "failed", reason: "Something went wrong" }),
			);
		};
		port.onMessage.addListener(start);
	});

	chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
		// Only the offscreen document: a content script's message carries its tab.
		if (sender.id !== chrome.runtime.id || sender.tab) return;
		if (!raw || typeof raw !== "object") return;
		const message = raw as { type?: unknown; job?: unknown; progress?: unknown };
		if (message.type !== IG_ZIP_PROGRESS || typeof message.job !== "string") return;

		const progress = message.progress as Progress | undefined;
		if (progress?.stage === "downloading" || progress?.stage === "zipping") {
			zipJobs.get(message.job)?.(progress);
		}
	});
}

async function handle(raw: unknown, report: Report, signal: AbortSignal): Promise<void> {
	if (!(await getToolStates())[INSTAGRAM_FULL_SIZE_ID]?.enabled) {
		return report({ stage: "failed", reason: "Instagram Full Size is switched off" });
	}

	const request = validRequest(raw);
	if (!request) return report({ stage: "failed", reason: "That download was refused" });

	if (request.kind === "one") {
		const { file } = request;
		report({ stage: "downloading", done: 0, total: 1 });
		const outcome = await saveAndWait(file.url, file.filename);
		return report(outcome ?? { stage: "saved", filename: file.filename, saved: 1, total: 1, failed: [] });
	}

	return downloadAll(request.files, request.zipName, report, signal);
}

async function downloadAll(
	files: DownloadFile[],
	zipName: string,
	report: Report,
	signal: AbortSignal,
): Promise<void> {
	const job = crypto.randomUUID();
	zipJobs.set(job, report);
	const cancel = () => void chrome.runtime.sendMessage({ type: IG_ZIP_CANCEL, job }).catch(() => {});
	signal.addEventListener("abort", cancel, { once: true });

	try {
		report({ stage: "downloading", done: 0, total: files.length });
		await openOffscreen();
		const result = (await chrome.runtime.sendMessage({ type: IG_ZIP_START, job, files })) as ZipResult | undefined;
		if (signal.aborted) return;
		if (!result?.ok) return report({ stage: "failed", reason: result?.reason ?? "Something went wrong" });

		report({ stage: "zipping" });
		const outcome = await saveAndWait(result.url, zipName);
		report(
			outcome ?? {
				stage: "saved",
				filename: zipName,
				saved: result.saved,
				total: files.length,
				failed: result.failed,
			},
		);
	} finally {
		signal.removeEventListener("abort", cancel);
		zipJobs.delete(job);
		// The blob: URL has to outlive the download reading it, so it is let go only now.
		await chrome.runtime.sendMessage({ type: IG_ZIP_RELEASE, job }).catch(() => {});
		await closeOffscreenIfIdle();
	}
}

/* --- saving, and knowing it is saved ----------------------------------- */

/**
 * Hands the URL to Chrome and waits for the file to be on disk. `null` is
 * success; anything else is what the toast should say instead.
 * chrome.downloads.download resolves when a download *starts*, which says
 * nothing about whether it finishes — so the answer comes from onChanged.
 */
async function saveAndWait(url: string, filename: string): Promise<Progress | null> {
	let id: number;
	try {
		id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify" });
	} catch {
		return { stage: "failed", reason: "Chrome refused the download" };
	}

	const error = await settled(id);
	if (error === null) return null;
	// Cancelled from Chrome's own download UI, or its Save As dialog.
	if (error === "USER_CANCELED") return { stage: "cancelled" };
	return { stage: "failed", reason: `Chrome couldn't save it (${error})` };
}

/** Under the worker's 30-second idle limit, with room to spare. */
const DOWNLOAD_POLL_MS = 10_000;

/**
 * `null` once the download completes, its error code if it is interrupted.
 *
 * onChanged only fires on state changes, not on bytes received, so a download
 * that takes longer than 30 seconds — a long video, a slow line, a Save As
 * dialog left open — would leave the worker idle, Chrome would stop it, and the
 * port would drop mid-way ("Stopped. Try again." on the toast). Asking Chrome
 * about the download every few seconds is an API call, which keeps the worker
 * awake, and doubles as a check for an event that was missed.
 */
function settled(id: number): Promise<string | null> {
	return new Promise((resolve) => {
		let finished = false;
		const done = (error: string | null) => {
			if (finished) return;
			finished = true;
			clearInterval(poll);
			chrome.downloads.onChanged.removeListener(listen);
			resolve(error);
		};
		const listen = (delta: chrome.downloads.DownloadDelta) => {
			if (delta.id !== id) return;
			if (delta.state?.current === "complete") done(null);
			else if (delta.state?.current === "interrupted") done(delta.error?.current ?? "INTERRUPTED");
		};
		const check = () =>
			void chrome.downloads
				.search({ id })
				.then(([item]) => {
					if (!item) done("NOT_FOUND"); // erased from Chrome's list mid-way
					else if (item.state === "complete") done(null);
					else if (item.state === "interrupted") done(item.error ?? "INTERRUPTED");
				})
				.catch(() => {});
		chrome.downloads.onChanged.addListener(listen);
		const poll = setInterval(check, DOWNLOAD_POLL_MS);

		// A small file can finish before the listener is in place.
		check();
	});
}

/* --- the offscreen document -------------------------------------------- */

/*
 * One document for every zip in flight, closed when the last one is saved.
 * Opening and closing go through one queue, so a zip that starts just as the
 * previous one finishes never has the document closed out from under it.
 */
let offscreenQueue: Promise<unknown> = Promise.resolve();

function withOffscreen(run: () => Promise<void>): Promise<void> {
	const next = offscreenQueue.then(run);
	offscreenQueue = next.catch(() => {});
	return next;
}

function openOffscreen(): Promise<void> {
	return withOffscreen(async () => {
		if (await hasOffscreen()) return;
		await chrome.offscreen.createDocument({
			url: IG_OFFSCREEN_PATH,
			reasons: [chrome.offscreen.Reason.BLOBS],
			justification: "Builds an Instagram carousel's zip as a Blob, so it can be downloaded as one file.",
		});
	});
}

function closeOffscreenIfIdle(): Promise<void> {
	return withOffscreen(async () => {
		if (zipJobs.size > 0 || !(await hasOffscreen())) return;
		await chrome.offscreen.closeDocument();
	});
}

async function hasOffscreen(): Promise<boolean> {
	const contexts = await chrome.runtime.getContexts({
		contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
	});
	return contexts.length > 0;
}

/* --- checking what the page sent --------------------------------------- */

function validRequest(raw: unknown): DownloadRequest | null {
	if (!raw || typeof raw !== "object") return null;
	const message = raw as { kind?: unknown; file?: unknown; files?: unknown; zipName?: unknown };

	if (message.kind === "one") {
		const file = validFile(message.file);
		return file ? { kind: "one", file } : null;
	}
	if (message.kind !== "all") return null;

	if (!Array.isArray(message.files) || message.files.length === 0 || message.files.length > MAX_FILES) {
		return null;
	}
	const files = message.files.map(validFile);
	if (files.some((file) => file === null)) return null;

	const zipName = typeof message.zipName === "string" ? safeName(message.zipName, "zip") : null;
	return zipName ? { kind: "all", files: files as DownloadFile[], zipName } : null;
}

function validFile(value: unknown): DownloadFile | null {
	if (!value || typeof value !== "object") return null;
	const { url, filename, slide } = value as { url?: unknown; filename?: unknown; slide?: unknown };
	if (typeof url !== "string" || typeof filename !== "string") return null;
	if (!isCdnUrl(url)) return null;
	if (typeof slide !== "number" || !Number.isInteger(slide) || slide < 1 || slide > MAX_FILES) return null;

	const name = safeName(filename, "jpg|jpeg|png|webp|heic");
	return name ? { url, filename: name, slide } : null;
}

function isCdnUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && IG_CDN_HOST.test(parsed.hostname);
	} catch {
		return false;
	}
}

/**
 * A bare file name with an expected extension, or nothing. No directories, no
 * dot-files: chrome.downloads resolves names under the Downloads folder, and
 * this keeps them directly in it.
 */
function safeName(name: string, extensions: string): string | null {
	const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_");
	if (cleaned.startsWith(".") || cleaned.length > 200) return null;
	return new RegExp(`\\.(${extensions})$`, "i").test(cleaned) ? cleaned : null;
}
