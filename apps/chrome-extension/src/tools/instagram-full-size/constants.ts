/** Constants shared between this tool's definition, its script, its CSS, the worker and the offscreen document. */

export const INSTAGRAM_FULL_SIZE_ID = "instagram-full-size";

/*
 * Every download is a port from the content script to the service worker. The
 * page cannot download a cross-origin image under a name of its choosing, and
 * it cannot read the CDN's bytes to zip them without CORS; the worker can do
 * both. A port rather than one message because the worker talks back the whole
 * way — every step is a `Progress` — and because a port that drops says the
 * worker is gone, where a lost message says nothing.
 *
 * The first message on it is the request: `{ kind: "one", file }` or
 * `{ kind: "all", files, zipName }`. Closing it from the page cancels.
 */
export const IG_DOWNLOAD_PORT = "fz.ig.download";

/*
 * Between the worker and the offscreen document that builds a carousel's zip.
 * A worker has no URL.createObjectURL, and a zip handed to chrome.downloads as
 * a data: URL fails once it passes a couple of megabytes; the offscreen page
 * has Blobs, so the archive goes out as a blob: URL instead.
 */

/** Worker → offscreen: `{ type, job, files }`, answered with a `ZipResult`. */
export const IG_ZIP_START = "fz.ig.zip-start";

/** Offscreen → worker: `{ type, job, progress }`, at every photo and every few seconds between. */
export const IG_ZIP_PROGRESS = "fz.ig.zip-progress";

/** Worker → offscreen: `{ type, job }` — stop fetching, the page gave up. */
export const IG_ZIP_CANCEL = "fz.ig.zip-cancel";

/** Worker → offscreen: `{ type, job }` — the download is done with the blob: URL. */
export const IG_ZIP_RELEASE = "fz.ig.zip-release";

/** Relative to the extension's root, as chrome.offscreen wants it. */
export const IG_OFFSCREEN_PATH = "dist/offscreen/instagram-zip.html";

/*
 * Class names. Every element this tool draws is its own and hangs off <body>,
 * never inside Instagram's React tree, so the prefix is all the scoping the
 * stylesheet needs.
 */
export const IG_BUTTON_CLASS = "fz-ig-button";
export const IG_MENU_CLASS = "fz-ig-menu";
export const IG_LIGHTBOX_CLASS = "fz-ig-lightbox";
export const IG_TOASTS_CLASS = "fz-ig-toasts";
export const IG_TOAST_CLASS = "fz-ig-toast";

/**
 * Where full-size images may be fetched from. The worker checks every URL it is
 * handed against this, so a message can only ever download Instagram's own
 * images, whatever page sent it.
 */
export const IG_CDN_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/;

/** The only page allowed to ask for a download. */
export const IG_ORIGIN = "https://www.instagram.com";
