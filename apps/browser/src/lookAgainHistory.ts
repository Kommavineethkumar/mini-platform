// Look again (Labs) on the History page (BRW-18): the runtime. Each time the page is shown, the newest rows' pages get one local
// read of what Look again keeps for them (src/lookAgainBar.ts `readChange`, in the profile each was visited in); a page whose
// reading holds changes the person has not looked at yet wears "2 changes since Tue" (core/lookAgainHistory.ts), and a click on
// its row opens it at the change in a new tab (src/lookAgainReload.ts `openNewTabAtChange`).
//
// Nothing is read with the switch off, when History is shown in a private or Agent tab, or for a page Look again may not keep.
// Nothing is fetched and nothing leaves the device. What was looked up is dropped each time the page is shown again.
//
// A row whose page Mini keeps text of (one read of the index per showing, `keptKeys`) also gets a button that forgets that page's
// text in the profile it was visited in, without opening it: a first press asks (it can't be undone, and names unseen changes that
// go with it), a second forgets (src/lookAgain.ts `forgetKeptPageAt`). The visit stays in History. The Bookmarks page's rows use
// the same question and forget (`place: "bookmarks"`), each in the profile of the tab the page is shown in; the bookmark stays.
//
// When kept text is forgotten anywhere (this view's site panel, another History row, Forget what Mini saw, or another Browser view,
// heard through src/lookAgain.ts `lookAgainListeners`), the rows drop their chips at once and the index is read again, so a button
// never offers to forget a page that is already gone; a question still open for such a page says it was forgotten.
import { signal } from "@preact/signals";
import { snapshotKey } from "./core/lookAgain";
import { barCount, barKey, type BarChange } from "./core/lookAgainBar";
import { historyLookups, type ForgetPlace, type HistoryLookup } from "./core/lookAgainHistory";
import type { HistoryEntry, Tab } from "./core/types";
import { readChange } from "./lookAgainBar";
import { forgetKeptPageAt, lookAgainListeners, lookAgainOn, neverHosts, snapshots } from "./lookAgain";
import { dropTileChanges } from "./lookAgainTiles";

/** The tab the History page is shown in. */
export type HistoryViewer = Pick<Tab, "private" | "agent"> | null | undefined;

/** What each looked-up page found, by `barKey`: its unseen changes, or null for none. */
const found = signal<Record<string, BarChange | null>>({});
let round = 0;

const viewerMay = (v: HistoryViewer): boolean => !v || (!v.private && !v.agent);

/** The pages Mini keeps text of (`snapshotKey`s), read once per showing; null until read. */
const kept = signal<ReadonlySet<string> | null>(null);
let keptRound = -1;
/** Counts each read of the index, so an answer from before a later read (or a forget) never lands. */
let keptAsk = 0;

/** A row's forget, while asked, under way or just answered: only one row at a time. */
export interface HistoryForget {
  /** `barKey` of the page (its normalised address and profile). */
  key: string;
  /** The row pressed: a page visited several times has several rows, and the question goes under this one. */
  rowKey: string;
  url: string;
  profile?: string;
  /** Changes not looked at yet when the question was asked; they go with the page. */
  unseen: number;
  state: "ask" | "busy" | "done" | "problem";
  /** Where the row is: History (the default) or the Bookmarks page; only the words differ. */
  place?: ForgetPlace;
}
export const historyForget = signal<HistoryForget | null>(null);

/** Start again: forget what was looked up (the page is shown afresh, or a row was opened at its change). */
export function resetHistoryChanges(): void {
  round++;
  if (Object.keys(found.peek()).length) found.value = {};
  if (kept.peek()) kept.value = null;
  if (historyForget.peek()?.state !== "busy") historyForget.value = null;
}

/** One read of the index: which pages Mini keeps text of now. */
async function lookUpKept(): Promise<void> {
  if (keptRound === round) return;
  keptRound = round;
  await readKept();
}

/** Read the index (again) for this showing; only the newest read lands. */
async function readKept(): Promise<void> {
  const r = round, ask = ++keptAsk;
  const keys = await snapshots().keptKeys().catch(() => null);
  if (r !== round || ask !== keptAsk || !keys || !lookAgainOn.peek()) return;
  kept.value = keys;
}

/**
 * The Bookmarks page: read the index once per showing, so its rows know which pages Mini keeps text of. Not in a private or Agent
 * tab, and not with the switch off. (History reads it through `lookUpHistoryChanges`.)
 */
export function lookUpKeptPages(viewer: HistoryViewer): void {
  if (!lookAgainOn.peek() || !viewer || !viewerMay(viewer)) return;
  void lookUpKept();
}

/** The page of a `barKey` (`profile\nurl`). */
function pageOfKey(key: string): { url: string; profile?: string } {
  const i = key.indexOf("\n");
  const profile = key.slice(0, i);
  return profile ? { url: key.slice(i + 1), profile } : { url: key.slice(i + 1) };
}

// Kept text went (here or in another Browser view): drop what the rows show for it, and read the index again if it was read.
lookAgainListeners.add({
  forgot(match) {
    const was = found.peek();
    const keep = Object.entries(was).filter(([k]) => { const p = pageOfKey(k); return !match(p.url, p.profile); });
    if (keep.length !== Object.keys(was).length) found.value = Object.fromEntries(keep);
    const f = historyForget.peek();
    if (f?.state === "ask" && match(f.url, f.profile)) historyForget.value = { ...f, state: "done" };
    if (keptRound === round) void readKept();
  },
});

/** Look up the unseen changes of the pages behind `rows` (the newest first), one local read each. Answers when all are in. */
export async function lookUpHistoryChanges(rows: readonly Pick<HistoryEntry, "url" | "by" | "profile">[], viewer: HistoryViewer): Promise<void> {
  if (!lookAgainOn.peek() || !viewerMay(viewer)) return;
  void lookUpKept();
  const r = round;
  const have = found.peek();
  const todo: HistoryLookup[] = historyLookups(rows, neverHosts.peek()).filter((p) => !(barKey(p.url, p.profile) in have));
  if (!todo.length) return;
  const got: Record<string, BarChange | null> = {};
  await Promise.all(todo.map((p) => readChange(p.url, p.profile).then((c) => { got[barKey(p.url, p.profile)] = c; }).catch(() => {})));
  if (r !== round || !lookAgainOn.peek()) return;
  found.value = { ...found.peek(), ...got };
}

/** A row's unseen changes, once looked up; undefined with none, while looking, or where none may be shown. */
export function historyChangeFor(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer): BarChange | undefined {
  if (!lookAgainOn.value || !viewerMay(viewer) || row.by !== "you") return undefined;
  // Read the never-store list here too, so a site put on it after the lookup loses its chip at once.
  const page = historyLookups([row], neverHosts.value, 1)[0];
  if (!page) return undefined;
  const c = found.value[barKey(page.url, page.profile)];
  return c && barCount(c) > 0 ? c : undefined;
}

/** The page a row may forget: the person's own visit, a page Look again may keep, in the profile it was visited in. */
function rowPage(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer): { url: string; profile?: string } | undefined {
  if (!lookAgainOn.value || !viewerMay(viewer) || row.by !== "you") return undefined;
  return historyLookups([row], neverHosts.value, 1)[0];
}

/** Whether the row's page has text Mini keeps, so its forget button shows. */
export function historyKeptFor(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer): boolean {
  const page = rowPage(row, viewer);
  const keys = kept.value;
  return !!page && !!keys && keys.has(snapshotKey(page.url, page.profile));
}

/** The forget that belongs to this row (asked, under way or answered), if any. */
export function historyForgetFor(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer): HistoryForget | undefined {
  const f = historyForget.value;
  const page = rowPage(row, viewer);
  return f && page && f.key === barKey(page.url, page.profile) ? f : undefined;
}

/** First press: ask about this row's page, under the row `rowKey`. Does nothing while another forget is under way. */
export function askForgetHistoryRow(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer, rowKey: string, place: ForgetPlace = "history", unseen?: number): void {
  if (historyForget.peek()?.state === "busy") return;
  const page = rowPage(row, viewer);
  if (!page || !historyKeptFor(row, viewer)) return;
  const c = unseen === undefined ? historyChangeFor(row, viewer) : undefined;
  historyForget.value = { key: barKey(page.url, page.profile), rowKey, ...page, unseen: unseen ?? (c ? barCount(c) : 0), state: "ask", ...(place === "history" ? {} : { place }) };
}

/** Cancel the question. */
export function cancelForgetHistoryRow(): void {
  if (historyForget.peek()?.state === "ask") historyForget.value = null;
}

/**
 * Second press: forget what Mini kept of the asked page, in its profile, with its chips, offer, marks and notes. Checked again at
 * the press: the switch, the tab History is shown in, and that the site may still be kept (a site put on the never-store list
 * meanwhile was already forgotten). Answers whether it was forgotten.
 */
export async function forgetHistoryRow(viewer: HistoryViewer): Promise<boolean> {
  const f = historyForget.peek();
  if (f?.state !== "ask") return false;
  const page = lookAgainOn.peek() && viewerMay(viewer) ? historyLookups([{ url: f.url, by: "you", ...(f.profile ? { profile: f.profile } : {}) }], neverHosts.peek(), 1)[0] : undefined;
  if (!page) { historyForget.value = null; return false; }
  historyForget.value = { ...f, state: "busy" };
  try {
    await forgetKeptPageAt(f.url, f.profile);
  } catch {
    if (historyForget.peek()?.key === f.key) historyForget.value = { ...f, state: "problem" };
    return false;
  }
  const k = snapshotKey(page.url, page.profile);
  const keys = kept.peek();
  if (keys?.has(k)) { const next = new Set(keys); next.delete(k); kept.value = next; }
  if (f.key in found.peek()) found.value = Object.fromEntries(Object.entries(found.peek()).filter(([k2]) => k2 !== f.key));
  dropTileChanges((u, p) => u === page.url && (p ?? "") === (page.profile ?? ""));
  historyForget.value = { ...f, state: "done" };
  return true;
}

/** Tests: start again. */
export function resetHistoryForTests(): void {
  historyForget.value = null;
  keptRound = -1;
  resetHistoryChanges();
}
