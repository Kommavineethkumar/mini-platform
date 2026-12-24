// Downloads land (Labs, browse.html#downloads-land): the pure half. A finished download lands as a small card at the bottom of
// the pane that started it, instead of only adding a row to the Downloads list; a shelf keeps recent ones. This file decides
// which download just landed, what is on the shelf, and what a card carries when it is dragged. It never opens or runs a file.
import type { Download } from "./downloads";
import { sizeStep } from "./sizeStep";

/** A landed card settles onto the shelf this long after it lands, unless the pointer or focus is on the strip. */
export const SETTLE_MS = 20_000;
/** At most this many cards land side by side; an older one settles when a newer one lands. */
export const MAX_LANDED = 3;
/** The shelf shows this many recent downloads at most. */
export const SHELF_MAX = 8;
/** And only downloads that finished within this long. */
export const SHELF_DAYS = 7;
const DAY = 86_400_000;
/** At most this many shelf removals are remembered (ids only). */
export const MAX_HIDDEN = 60;

/** Drag data type the card carries for Mini apps that want the name and location together. */
export const DOWNLOAD_MIME = "application/x-mini-download";

/** A finished file that can land: completed, and not blocked by the organization. */
export const landable = (d: Download | undefined): d is Download => !!d && d.state === "completed" && !d.blocked;

/**
 * The download that finished between two versions of the list, or null. Only a row that is completed now and was not completed
 * before counts, so reloading the saved list or a repeated "completed" event never lands a card twice.
 */
export function justLanded(before: readonly Download[], after: readonly Download[]): Download | null {
  for (const d of after) {
    if (!landable(d)) continue;
    const was = before.find((b) => b.id === d.id);
    if (!was || was.state !== "completed") return d;
  }
  return null;
}

/** Put a newly landed id first; the oldest beyond MAX_LANDED leave the row (they are on the shelf already). */
export function addLanded(landed: readonly string[], id: string): string[] {
  return [id, ...landed.filter((x) => x !== id)].slice(0, MAX_LANDED);
}

/** Keep only ids that still name a landable download (a row removed from the list takes its card with it). */
export function liveLanded(landed: readonly string[], list: readonly Download[]): string[] {
  return landed.filter((id) => landable(list.find((d) => d.id === id)));
}

const finishedAt = (d: Download) => d.endedAt ?? d.startedAt;

/** The shelf: recent finished downloads, newest first, minus the ones the person took off it. */
export function shelfOf(list: readonly Download[], hidden: readonly string[], now: number): Download[] {
  const off = new Set(hidden);
  return list
    .filter((d) => landable(d) && !off.has(d.id) && now - finishedAt(d) <= SHELF_DAYS * DAY)
    .sort((a, b) => finishedAt(b) - finishedAt(a))
    .slice(0, SHELF_MAX);
}

/** Add an id to the removed list; ids no longer in the downloads list are dropped, and private rows are never remembered. */
export function hideOnShelf(hidden: readonly string[], id: string, list: readonly Download[]): string[] {
  const known = new Set(list.filter((d) => !d.private).map((d) => d.id));
  const next = [id, ...hidden.filter((x) => x !== id)].filter((x) => known.has(x));
  return next.slice(0, MAX_HIDDEN);
}

/** A stored removed list read back: strings only, at most MAX_HIDDEN. */
export function readHidden(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 100).slice(0, MAX_HIDDEN) : [];
}

/** A local path as a file:// URL (POSIX or Windows), each segment escaped. Null for anything that is not an absolute path. */
export function fileUrl(path: string): string | null {
  const p = path.trim();
  if (!p || p.length > 4000 || /[\0\r\n]/.test(p)) return null;
  const win = /^[A-Za-z]:[\\/]/.test(p);
  if (!win && !p.startsWith("/")) return null;
  const parts = p.replace(/\\/g, "/").split("/");
  const enc = parts.map((seg, i) => (win && i === 0 ? seg : encodeURIComponent(seg)));
  return win ? `file:///${enc.join("/")}` : `file://${enc.join("/")}`;
}

/**
 * What a card carries when dragged into another pane or app: the file's location as a file:// URL and as plain text, and the
 * name and location together for Mini apps. Never the address it came from (it may carry a token) and never the bytes.
 * Null when the host did not say where the file was saved: such a card has no drag, only its buttons.
 */
export function dragPayload(d: Download): Record<string, string> | null {
  if (!landable(d) || !d.path) return null;
  const url = fileUrl(d.path);
  if (!url) return null;
  return { "text/uri-list": url, "text/plain": d.path, [DOWNLOAD_MIME]: JSON.stringify({ name: d.name, path: d.path }) };
}

const bytes = (n: number, step: number) => (n >= step * step ? `${(n / (step * step)).toFixed(1)} MB` : n >= step ? `${Math.round(n / step)} KB` : `${n} B`);

/** The small line under a card's name: size when known, and where it came from, unless a line of its own says that (`fromBelow`). */
export function cardLine(d: Download, step: number = sizeStep(), fromBelow = false): string {
  const size = d.totalBytes || d.receivedBytes;
  let host = "";
  try { host = d.url ? new URL(d.url).hostname.replace(/^www\./, "") : ""; } catch { /* not a URL */ }
  const parts = [size ? bytes(size, step) : "", host && !fromBelow ? `from ${host}` : "", d.private ? "Private" : ""].filter(Boolean);
  return parts.join(" · ") || "Downloaded";
}

/** The kind badge on a card: the extension in capitals, or FILE. */
export function kindOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1]!.toUpperCase() : "FILE";
}
