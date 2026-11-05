/*
 * Instagram Full Size's offscreen document: where a carousel becomes a zip.
 *
 * The worker cannot finish that job itself. It has no URL.createObjectURL, so
 * the archive could only leave it as a data: URL, and chrome.downloads fails
 * those once they pass a couple of megabytes — about four photos. Nor should
 * it do the fetching: Chrome stops a worker whose fetch() goes 30 seconds
 * without an answer, taking the whole download with it. A page has neither
 * problem, so the worker opens this one (hidden; offscreen documents only get
 * chrome.runtime) and hands it the list.
 *
 * Every photo it gets is reported back to the worker, which passes it on to the
 * tab's toast; the same report is repeated every few seconds while a photo is
 * slow, which also keeps the worker from being stopped as idle in the meantime.
 */

import { zipStore } from "../common/zip";
import {
	IG_CDN_HOST,
	IG_ZIP_CANCEL,
	IG_ZIP_PROGRESS,
	IG_ZIP_RELEASE,
	IG_ZIP_START,
} from "../tools/instagram-full-size/constants";
import { describeFailure, fetchBytes } from "../tools/instagram-full-size/media";
import type { DownloadFile, Progress, ZipResult } from "../tools/instagram-full-size/progress";

/** Photos in flight at once: enough to keep the line busy, few enough that each still finishes. */
const CONCURRENCY = 4;

/** Under the worker's 30-second idle limit, with room to spare. */
const HEARTBEAT_MS = 10_000;

interface Job {
	controller: AbortController;
	url?: string;
}

const jobs = new Map<string, Job>();

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
	// Only the worker: a content script's message always carries its tab.
	if (sender.id !== chrome.runtime.id || sender.tab) return;
	if (!raw || typeof raw !== "object") return;
	const message = raw as { type?: unknown; job?: unknown; files?: unknown };
	if (typeof message.job !== "string") return;
	const id = message.job;

	if (message.type === IG_ZIP_START) {
		void zip(id, message.files).then(respond, () => respond({ ok: false, reason: "Something went wrong" }));
		return true; // the answer is async
	}
	if (message.type === IG_ZIP_CANCEL) {
		jobs.get(id)?.controller.abort();
	}
	if (message.type === IG_ZIP_RELEASE) {
		const url = jobs.get(id)?.url;
		if (url) URL.revokeObjectURL(url);
		jobs.delete(id);
	}
});

async function zip(id: string, raw: unknown): Promise<ZipResult> {
	const files = Array.isArray(raw) ? raw.filter(isCdnFile) : [];
	if (files.length === 0) return { ok: false, reason: "Nothing to download" };

	const controller = new AbortController();
	jobs.set(id, { controller });

	const total = files.length;
	const photos: (Uint8Array<ArrayBuffer> | null)[] = files.map(() => null);
	let done = 0;
	let firstError: unknown;

	let latest: Progress = { stage: "downloading", done, total };
	const report = (progress: Progress) => {
		latest = progress;
		void chrome.runtime.sendMessage({ type: IG_ZIP_PROGRESS, job: id, progress }).catch(() => {});
	};
	const heartbeat = setInterval(() => report(latest), HEARTBEAT_MS);

	try {
		await eachLimited(files, CONCURRENCY, async (file, index) => {
			try {
				photos[index] = await fetchBytes(file.url, { signal: controller.signal });
			} catch (error) {
				if (controller.signal.aborted) return;
				firstError ??= error;
			}
			done++;
			report({ stage: "downloading", done, total });
		});
	} finally {
		clearInterval(heartbeat);
	}
	if (controller.signal.aborted) return { ok: false, reason: "Cancelled" };

	const entries = files.flatMap((file, index) => {
		const data = photos[index];
		return data ? [{ name: file.filename, data }] : [];
	});
	if (entries.length === 0) return { ok: false, reason: describeFailure(firstError) };

	report({ stage: "zipping" });
	const archive = zipStore(entries);
	const url = URL.createObjectURL(new Blob([archive as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
	const job = jobs.get(id);
	if (job) job.url = url;

	const failed = files.filter((_, index) => !photos[index]).map((file) => file.slide);
	return { ok: true, url, saved: entries.length, failed };
}

/** `run` over every item, at most `limit` at a time, in order of start. */
async function eachLimited<T>(items: T[], limit: number, run: (item: T, index: number) => Promise<void>): Promise<void> {
	let next = 0;
	const lane = async () => {
		while (next < items.length) {
			const index = next++;
			await run(items[index] as T, index);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** The worker already checked these; checked again, since this page fetches them. */
function isCdnFile(value: unknown): value is DownloadFile {
	if (!value || typeof value !== "object") return false;
	const { url, filename, slide } = value as Partial<DownloadFile>;
	if (typeof url !== "string" || typeof filename !== "string" || typeof slide !== "number") return false;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && IG_CDN_HOST.test(parsed.hostname);
	} catch {
		return false;
	}
}
