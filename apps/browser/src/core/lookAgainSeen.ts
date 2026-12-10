// Look again (Labs, browse.html#look-again): which changes the person has seen. The hub's rule is that Mini takes the new version
// of a page as the one it remembers only after every change has been seen; until then the old baseline stays and the chip comes
// back on the next visit, counting what is still unseen. A change counts as seen when its row in the diff panel has been on
// screen, or when it was the current mark in the page (stepping to it). This file is the pure part: a stable id for each change,
// so a seen change stays seen when the page is read again, and the counts the chip shows.
import type { DiffEntry } from "./lookAgain";

/** Most ids kept per page: more changes than this are counted unseen until "Mark all as seen". */
export const MAX_SEEN_IDS = 2000;

const fold = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function fnv(s: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** What a change is, in one string: its kind and its text (a changed figure also by the text before). */
const bodyOf = (e: DiffEntry) => (e.kind === "changed" ? `${e.kind}\n${fold(e.before)}\n${fold(e.text)}` : `${e.kind}\n${fold(e.text)}`);

/**
 * A stable id for each change, in the same order: the same change read again later gets the same id. Two equal changes on one page
 * (the same paragraph added twice) are told apart by their order.
 */
export function changeIds(entries: readonly DiffEntry[]): string[] {
  const seenBodies = new Map<string, number>();
  return entries.map((e) => {
    const body = bodyOf(e);
    const n = seenBodies.get(body) ?? 0;
    seenBodies.set(body, n + 1);
    const id = fnv(body, 0x811c9dc5) + fnv(body, 0x2f9be6cd);
    return n ? `${id}.${n}` : id;
  });
}

/** Stored seen ids, checked: strings only, no repeats, at most MAX_SEEN_IDS. */
export function readSeenIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const id of raw) if (typeof id === "string" && /^[0-9a-f]{16}(\.\d{1,5})?$/.test(id)) out.add(id);
  return [...out].slice(0, MAX_SEEN_IDS);
}

/** The seen ids that still name a change in `entries` (a change that went from the page is not kept as seen). */
export function seenAmong(entries: readonly DiffEntry[], seen: readonly string[]): string[] {
  if (!seen.length) return [];
  const ids = new Set(changeIds(entries));
  return seen.filter((id) => ids.has(id));
}

/** Add newly seen ids to what was seen, keeping only those that name a change in `entries`. */
export function addSeen(entries: readonly DiffEntry[], seen: readonly string[], add: readonly string[]): string[] {
  const ids = changeIds(entries);
  const had = new Set([...seen, ...add]);
  return ids.filter((id) => had.has(id)).slice(0, MAX_SEEN_IDS);
}

/** How many of the changes have not been seen yet. */
export function unseenCount(entries: readonly DiffEntry[], seen: readonly string[]): number {
  if (!seen.length) return entries.length;
  const had = new Set(seen);
  return changeIds(entries).filter((id) => !had.has(id)).length;
}

/** Every change has been seen: the baseline may move forward. Never true for no changes. */
export const allSeen = (entries: readonly DiffEntry[], seen: readonly string[]): boolean => entries.length > 0 && unseenCount(entries, seen) === 0;

/** The words the chip adds while some, but not all, changes have been seen: " (2 not seen yet)". Empty otherwise. */
export function unseenSuffix(c: { unseen?: number; added: number; removed: number; changed?: number }): string {
  const total = c.added + c.removed + (c.changed ?? 0);
  const u = c.unseen;
  return u === undefined || u <= 0 || u >= total ? "" : ` (${u} not seen yet)`;
}

/**
 * Which rows of a scrolled list have been on screen: a row counts when at least 60% of it is inside the list's visible box, or when
 * it is taller than that and fills 60% of the box. With no layout to go by (a zero-size box), every row counts, as the panel
 * shows each change in full.
 */
export function rowsOnScreen(box: { top: number; bottom: number }, rows: readonly { top: number; bottom: number }[]): boolean[] {
  const h = box.bottom - box.top;
  if (!(h > 0)) return rows.map(() => true);
  return rows.map((r) => {
    const rh = r.bottom - r.top;
    const vis = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
    if (vis <= 0) return false;
    return rh <= 0 ? r.top >= box.top && r.top <= box.bottom : vis >= rh * 0.6 || vis >= h * 0.6;
  });
}

/**
 * The number the top band's change chip wears: the changes not seen yet while some are, else all of them (the in-pane chip's
 * sentence says the rest, "(2 not seen yet)").
 */
export function chipCount(c: { unseen?: number; seen?: boolean; added: number; removed: number; changed?: number }): number {
  const total = c.added + c.removed + (c.changed ?? 0);
  const u = c.unseen;
  return !c.seen && u !== undefined && u > 0 && u < total ? u : total;
}
