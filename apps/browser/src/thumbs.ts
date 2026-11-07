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

export const thumbs = signal<Record<string, string>>({});
/** null = not tried yet, false = the host has no capture op (never try again this session). */
let supported: boolean | null = null;
let failures = 0;
const lastAt = new Map<string, number>();
let lastAny = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const captureSupported = () => supported;
export const resetThumbs = () => { supported = null; failures = 0; lastAt.clear(); lastAny = 0; thumbs.value = {}; };

/** Render at decreasing size and quality until the data URL fits `max`; null when it never does. Pure so it can be tested. */
export function fitToBudget(render: (width: number, quality: number) => string | null, max = MAX_THUMB_BYTES): string | null {
  for (const [w, q] of [[TARGET_W, 0.62], [TARGET_W, 0.45], [160, 0.45], [120, 0.4], [80, 0.35]] as const) {
    const u = render(w, q);
    if (u && u.startsWith("data:image/jpeg") && u.length <= max) return u;
  }
  return null;
}

/** PNG (base64) -> small JPEG data URL, using the page's own canvas. */
export async function shrink(png: string): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const img = new Image();
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("bad image")); img.src = `data:image/png;base64,${png}`; });
  if (!img.naturalWidth) return null;
  return fitToBudget((w, q) => {
    const c = document.createElement("canvas");
    c.width = Math.min(w, img.naturalWidth);
    c.height = Math.max(1, Math.round((img.naturalHeight * c.width) / img.naturalWidth));
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", q);
  });
}

const NO_OP_CODES = new Set(["not_found", "invalid_input", "unsupported_role", "unsupported", "forbidden", "capability_not_granted"]);

/** Capture `wvId` for `tabId` if the throttles allow. Resolves true when a new thumbnail was stored. Never rejects. */
export async function maybeCapture(tabId: string, capture: () => Promise<{ png?: string; dataUrl?: string }>, now = Date.now()): Promise<boolean> {
  if (supported === false || failures >= 3) return false;
  if (now - (lastAt.get(tabId) ?? 0) < PER_TAB_MS || now - lastAny < GLOBAL_MS) return false;
  lastAt.set(tabId, now); lastAny = now;
  try {
    const r = await capture();
    const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
    if (!png) { failures++; return false; }
    supported = true;
    const jpeg = await shrink(png);
    if (!jpeg) return false;
    setThumb(tabId, jpeg);
    return true;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (supported !== true && code && NO_OP_CODES.has(code)) supported = false; else failures++;
    return false;
  }
}

export function setThumb(tabId: string, dataUrl: string) {
  const cur = thumbs.value;
  const keys = Object.keys(cur).filter((k) => k !== tabId);
  const keep = keys.slice(-(KEEP - 1));
  thumbs.value = { ...Object.fromEntries(keep.map((k) => [k, cur[k]!])), [tabId]: dataUrl };
  if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; void mini.kv.set(KV.thumbs, thumbs.value).catch(() => {}); }, 3000);
}

export function dropThumbs(live: ReadonlySet<string>) {
  const gone = Object.keys(thumbs.value).filter((k) => !live.has(k));
  if (!gone.length) return;
  thumbs.value = Object.fromEntries(Object.entries(thumbs.value).filter(([k]) => live.has(k)));
}

export async function loadThumbs() {
  try { const v = await mini.kv.get<Record<string, string>>(KV.thumbs); if (v && typeof v === "object") thumbs.value = Object.fromEntries(Object.entries(v).filter(([, u]) => typeof u === "string" && u.length <= MAX_THUMB_BYTES)); } catch { /* none */ }
}
