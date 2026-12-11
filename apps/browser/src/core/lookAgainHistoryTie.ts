// Look again (Labs, browse.html#look-again): kept page text lives no longer than the visit that History keeps of it. The hub's
// "To forget: this page's Forget button, or Settings › Privacy › Clear history for both." The Browser's own History page already
// forgets the text of the rows it deletes; history deleted elsewhere (Settings › Privacy › Delete browsing data, the host's own
// history retention, clearing a project profile) leaves the Browser's history list without the visit, and this decides which kept
// pages that leaves behind.
//
// A kept page goes when no visit of the person's to it, in the same profile, is in the Browser's history list any more. Two cases
// wait instead: a page read within the last minute (its visit may still be on its way to the list), and, when the list is full
// (HISTORY_CAP), a page last read before the oldest visit in it (its visit may only have aged out of the cap, not been deleted).
// Only the index is read (one key per page), so this is cheap enough to run each time the Browser comes back to the front.
//
// A partial clear (Settings › Privacy › Delete browsing data for the last hour, day or week) can leave an older visit to a page
// whose kept text was read in the cleared time. Each index row remembers the visit its reading came from (`IndexRow.v`, the newest
// visit to the page that History held when it was read); when that visit is gone and only older ones remain, the page's text goes
// too, as the Browser's own History page does for a page with a visit in the range it deletes. Neither the history cap nor the
// host's retention can do that (both take the oldest visits first), so it only happens when someone deleted the visit. A reading
// History recorded no visit for (a reload on an engine that reports no new address) keeps the page's earlier visit, so a clear
// that removes only that reload's time leaves the text.
import { normalisePageUrl, snapshotKey, type IndexRow } from "./lookAgain";
import { HISTORY_CAP, type HistoryEntry } from "./types";

/** A page read this recently is left alone: its visit may not be written to the history list yet. */
export const HISTORY_TIE_GRACE_MS = 60_000;

/** The person's visits in the history list, by snapshot key (`snapshotKey`), with what says how complete the list is. */
export interface VisitBook {
  keys: Set<string>;
  /** The newest of the person's visits to each page, by snapshot key. */
  newest: Map<string, number>;
  /** The list is at its cap, so older visits may have aged out of it. */
  full: boolean;
  /** When the oldest visit in the list was (any party); Infinity for an empty list. */
  oldest: number;
}

const isEntry = (h: unknown): h is HistoryEntry =>
  !!h && typeof h === "object" && typeof (h as HistoryEntry).url === "string" && typeof (h as HistoryEntry).visitedAt === "number";

/**
 * The visits of a stored history list, or null when the list cannot be read as one (absent, or not an array): then nothing can be
 * told about any kept page, and none is forgotten.
 */
export function visitBook(raw: unknown, cap = HISTORY_CAP): VisitBook | null {
  if (!Array.isArray(raw)) return null;
  const keys = new Set<string>();
  const newest = new Map<string, number>();
  let oldest = Infinity;
  for (const h of raw) {
    if (!isEntry(h)) continue;
    if (h.visitedAt < oldest) oldest = h.visitedAt;
    if (h.by === "agent") continue; // Agent tabs are never kept, and an agent's visit is not the person's
    const url = normalisePageUrl(h.url);
    if (!url) continue;
    const k = snapshotKey(url, h.profile || undefined);
    keys.add(k);
    if (!(h.visitedAt <= (newest.get(k) ?? -Infinity))) newest.set(k, h.visitedAt);
  }
  return { keys, newest, full: raw.length >= cap, oldest };
}

/**
 * When the person's newest visit to a page (normalised address, profile) was, among the visits a stored history list holds at
 * `at` or before: the visit a reading taken at `at` came from. Undefined when the list cannot be read or holds no such visit.
 */
export function visitFor(raw: unknown, url: string, profile: string | undefined, at: number): number | undefined {
  if (!Array.isArray(raw)) return undefined;
  const k = snapshotKey(url, profile || undefined);
  let best: number | undefined;
  for (const h of raw) {
    if (!isEntry(h) || h.by === "agent" || !Number.isFinite(h.visitedAt) || h.visitedAt > at) continue;
    if (best !== undefined && h.visitedAt <= best) continue;
    const u = normalisePageUrl(h.url);
    if (u && snapshotKey(u, h.profile || undefined) === k) best = h.visitedAt;
  }
  return best;
}

/** What to do with one kept page: forget it, keep it, or wait (read too recently to tell; ask again a minute later). */
export type TieVerdict = "forget" | "keep" | "wait";

/**
 * The verdict for one index row (`k` its snapshot key, `seen` when the page was last read, `v` the visit that reading came from).
 * A page with visits left is forgotten when the visit its reading came from is not among them (a partial clear took it).
 */
export function tieVerdict(row: Pick<IndexRow, "k" | "seen" | "v">, book: VisitBook, now: number, graceMs = HISTORY_TIE_GRACE_MS): TieVerdict {
  if (book.keys.has(row.k)) return row.v !== undefined && (book.newest.get(row.k) ?? -Infinity) < row.v ? "forget" : "keep";
  if (book.full && row.seen < book.oldest) return "keep";
  if (now - row.seen < graceMs) return "wait";
  return "forget";
}
