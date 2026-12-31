// Small page thumbnails for Stacks piles. They need the webview `capture` op (CR B3a); without it nothing is captured.
// Throttled (per tab and overall), only for the tab on screen, JPEG ≤ 64 KB, cached in memory and in kv.
import { signal } from "@preact/signals";
import { KV } from "./core/types";
import { mini } from "./mini";

export const MAX_THUMB_BYTES = 64 * 1024;
const TARGET_W = 200;
const PER_TAB_MS = 90_000;
const GLOBAL_MS = 4_000;
const KEEP = 40;
const MAX_STORED_BYTES = 1024 * 1024; // mini-caps storage.kv limit per JSON value

export const thumbs = signal<Record<string, string>>({});
/** null = not tried yet, false = the host has no capture op (never try again this session). */
let supported: boolean | null = null;
let failures = 0; // Consecutive transient failures, reset by a stored thumbnail.
const lastAt = new Map<string, { at: number }>();
let lastAny = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let thumbWrites: Promise<unknown> = Promise.resolve();
function writeThumbs(write: () => Promise<unknown>) {
  thumbWrites = thumbWrites.then(write).catch(() => {});
}

export const captureSupported = () => supported;
export const resetThumbs = () => { supported = null; failures = 0; lastAt.clear(); lastAny = 0; thumbs.value = {}; fresh.clear(); };
export const throttledTabsForTests = () => lastAt.size;

/** Width and quality, tried in order until the JPEG fits the budget. */
const LADDER = [[TARGET_W, 0.62], [TARGET_W, 0.45], [160, 0.45], [120, 0.4], [80, 0.35]] as const;
const fits = (u: string | null, max: number): u is string => !!u && u.startsWith("data:image/jpeg") && u.length <= max;

/** Render at decreasing size and quality until the data URL fits `max`; null when it never does. Pure so it can be tested. */
export function fitToBudget(render: (width: number, quality: number) => string | null, max = MAX_THUMB_BYTES): string | null {
  for (const [w, q] of LADDER) {
    const u = render(w, q);
    if (fits(u, max)) return u;
  }
  return null;
}

/** [`fitToBudget`] for an encoder that works asynchronously (off the main thread where the engine can). */
export async function fitToBudgetAsync(render: (width: number, quality: number) => Promise<string | null>, max = MAX_THUMB_BYTES): Promise<string | null> {
  for (const [w, q] of LADDER) {
    const u = await render(w, q);
    if (fits(u, max)) return u;
  }
  return null;
}

/** Something a canvas can draw, with its pixel size: a canvas (the off-screen surface), an ImageBitmap, a loaded image. */
export type ThumbSource = CanvasImageSource & { width: number; height: number };

/**
 * A source of any size -> small JPEG data URL (the stored format). The source is scaled once to the target width
 * (`createImageBitmap` with a resize, which the engine may do off the main thread); each attempt then encodes only that
 * small image, asynchronously (`OffscreenCanvas.convertToBlob`, else `canvas.toBlob`). Nothing full-size is encoded.
 */
export async function shrinkSource(src: ThumbSource): Promise<string | null> {
  if (!src.width || !src.height) return null;
  const small = await downscale(src, Math.min(TARGET_W, src.width));
  try {
    return await fitToBudgetAsync((w, q) => encodeJpeg(small, Math.min(w, small.width), q));
  } finally {
    if (small !== src) (small as ImageBitmap).close?.();
  }
}

/** PNG (base64) -> small JPEG data URL. For hosts whose `capture` returns a PNG. */
export async function shrink(png: string): Promise<string | null> {
  const src = await decodePng(png);
  if (!src) return null;
  try { return await shrinkSource(src); } finally { (src as ImageBitmap).close?.(); }
}

/** An image that does not decode is no thumbnail (null), not a failure of the host's capture op. */
async function decodePng(png: string): Promise<ThumbSource | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const fromB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64;
      let bytes: Uint8Array<ArrayBuffer>;
      if (typeof fromB64 === "function") {
        bytes = fromB64(png);
      } else {
        const bin = atob(png);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      }
      return await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    } catch { return null; }
  }
  if (typeof Image === "undefined") return null;
  const img = new Image();
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("bad image")); img.src = `data:image/png;base64,${png}`; });
  return img.naturalWidth ? img : null;
}

export async function downscale(src: ThumbSource, width: number): Promise<ThumbSource> {
  if (width >= src.width || typeof createImageBitmap !== "function") return src;
  const height = Math.max(1, Math.round((src.height * width) / src.width));
  try { return await createImageBitmap(src, { resizeWidth: width, resizeHeight: height, resizeQuality: "medium" }); } catch { return src; }
}

export async function encodeJpeg(src: ThumbSource, width: number, quality: number): Promise<string | null> {
  const height = Math.max(1, Math.round((src.height * width) / src.width));
  let blob: Blob | null = null;
  if (typeof OffscreenCanvas !== "undefined") {
    const c = new OffscreenCanvas(width, height);
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, width, height);
    g.drawImage(src, 0, 0, width, height);
    blob = await c.convertToBlob({ type: "image/jpeg", quality });
  } else if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = width; c.height = height;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, width, height);
    g.drawImage(src, 0, 0, width, height);
    blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", quality));
  }
  return blob && blob.type === "image/jpeg" ? blobToDataUrl(blob) : null;
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(typeof r.result === "string" ? r.result : null);
    r.onerror = () => ok(null);
    r.readAsDataURL(blob);
  });
}

const NO_OP_CODES = new Set(["not_found", "invalid_input", "unsupported_role", "unsupported", "forbidden", "capability_not_granted"]);

/**
 * Capture `wvId` for `tabId` if the throttles allow. Resolves true when a new thumbnail was stored. Never rejects.
 * `capture` gives a `source` to draw from (an off-screen surface's canvas: no full-size PNG is ever encoded) or a PNG.
 */
export async function maybeCapture(tabId: string, capture: () => Promise<{ png?: string; dataUrl?: string; source?: ThumbSource | null }>, now = Date.now()): Promise<boolean> {
  if (supported === false || failures >= 3) return false;
  if (now - (lastAt.get(tabId)?.at ?? 0) < PER_TAB_MS || now - lastAny < GLOBAL_MS) return false;
  const request = { at: now };
  const current = () => lastAt.get(tabId) === request;
  lastAt.set(tabId, request); lastAny = now;
  try {
    const r = await capture();
    if (!current()) return false;
    const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
    const shrunk = r.source ? shrinkSource(r.source) : png ? shrink(png) : null;
    if (!shrunk) { failures++; return false; }
    supported = true;
    const jpeg = await shrunk;
    if (!jpeg || !current()) return false;
    setThumb(tabId, jpeg);
    failures = 0;
    return true;
  } catch (e) {
    if (!current()) return false;
    const code = (e as { code?: string }).code;
    if (supported !== true && code && NO_OP_CODES.has(code)) supported = false; else failures++;
    return false;
  }
}

const thumbsEncoder = new TextEncoder();
const PLAIN_ASCII_THUMB_RE = /^[\x20-\x21\x23-\x5b\x5d-\x7e]*$/;

/** Persist the newest thumbnails that fit without reducing this session's in-memory cache. */
function thumbsForStorage(cache: Record<string, string>) {
  const entries = Object.entries(cache);
  const kept: [string, string][] = [];
  let remaining = MAX_STORED_BYTES - 2; // object braces
  for (const [id, url] of entries.reverse()) {
    // Base64 data URLs and tab ids are plain unescaped ASCII: exact JSON byte length is id.length + url.length + 5.
    const bytes = (PLAIN_ASCII_THUMB_RE.test(id) && PLAIN_ASCII_THUMB_RE.test(url)
      ? id.length + url.length + 5
      : thumbsEncoder.encode(`${JSON.stringify(id)}:${JSON.stringify(url)}`).length) + (kept.length ? 1 : 0);
    if (bytes > remaining) break;
    remaining -= bytes;
    kept.push([id, url]);
  }
  return Object.fromEntries(kept.reverse());
}

/** Pictures this view took since its last save. Only these are written: the rest of storage is what other panes and windows took. */
const fresh = new Set<string>();
export function setThumb(tabId: string, dataUrl: string) {
  const cur = thumbs.value;
  const keys = Object.keys(cur).filter((k) => k !== tabId);
  const keep = keys.slice(-(KEEP - 1));
  thumbs.value = { ...Object.fromEntries(keep.map((k) => [k, cur[k]])), [tabId]: dataUrl };
  fresh.add(tabId);
  const workspace = mini.context?.workspace;
  if (!saveTimer) saveTimer = setTimeout(() => {
    saveTimer = null;
    const taken = [...fresh];
    fresh.clear();
    writeThumbs(async () => {
      if (mini.context?.workspace !== workspace) return;
      const stored = await mini.kv.get<Record<string, string>>(KV.thumbs, workspace);
      if (mini.context?.workspace !== workspace) return;
      const now = thumbs.peek(), mine = taken.filter((id) => Object.hasOwn(now, id));
      const others = Object.entries(stored && typeof stored === "object" ? stored : {}).filter(([id, u]) => typeof u === "string" && !mine.includes(id));
      await mini.kv.set(KV.thumbs, thumbsForStorage(Object.fromEntries([...others, ...mine.map((id) => [id, now[id] ?? ""] as const)].slice(-KEEP))), workspace);
    });
  }, 3000);
}

export function dropThumbs(live: ReadonlySet<string>) {
  for (const k of [...lastAt.keys()]) if (!live.has(k)) lastAt.delete(k);
  const gone = Object.keys(thumbs.value).filter((k) => !live.has(k));
  if (!gone.length) return;
  thumbs.value = Object.fromEntries(Object.entries(thumbs.value).filter(([k]) => live.has(k)));
  const workspace = mini.context?.workspace;
  const swap = mini.kv.compareExchange?.bind(mini.kv);
  if (!swap) return;
  writeThumbs(async () => {
    // Prune only closed IDs from storage; another pane may have saved previews not in this view's cache.
    for (let attempt = 0; attempt < 3 && mini.context?.workspace === workspace; attempt++) {
      const stored = await mini.kv.get<Record<string, string>>(KV.thumbs, workspace);
      if (!stored || typeof stored !== "object" || mini.context?.workspace !== workspace) return;
      const remove = gone.filter(id => Object.hasOwn(stored, id) && !Object.hasOwn(thumbs.peek(), id));
      if (!remove.length) return;
      const next = { ...stored };
      for (const id of remove) delete next[id];
      if (await swap(KV.thumbs, stored, next, workspace)) return;
    }
  });
}

/** Immediately drop oldest in-memory thumbnails under memory pressure (0 drops all on critical pressure). */
export function trimThumbs(maxKeep: number) {
  const cur = thumbs.peek();
  const keys = Object.keys(cur);
  if (keys.length <= maxKeep) return;
  if (maxKeep <= 0) {
    thumbs.value = {};
    return;
  }
  const keep = keys.slice(-maxKeep);
  const next: Record<string, string> = {};
  for (const k of keep) {
    const url = cur[k];
    if (url !== undefined) next[k] = url;
  }
  thumbs.value = next;
}

export async function loadThumbs() {
  try { const v = await mini.kv.get<Record<string, string>>(KV.thumbs); if (v && typeof v === "object") thumbs.value = Object.fromEntries(Object.entries(v).filter(([, u]) => typeof u === "string" && u.length <= MAX_THUMB_BYTES)); } catch { /* none */ }
}
