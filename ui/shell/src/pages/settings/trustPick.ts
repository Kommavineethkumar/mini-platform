// Round two hundred and twenty: the Trust ledger remembers the person's own Sort and Source picks, per place, for the session.
// Settings › Trust and the ledger's sheet over a pane (frame/PaneTrustSheet.tsx) are two places, each with its own pick, so
// narrowing a pane's sheet to Task never narrows Settings. The picks live in this module's memory only: nothing is written to
// the disk, a reload of Mini forgets them, and nothing here reads anything until a ledger opens. Only the person's own presses
// on Sort, Source and Show all sources write here; a link that opens the ledger at a line clears the source on screen for that
// open without changing what is remembered.
// Round two hundred and thirty-two: each place also keeps the list the person picked (Yeses or Blocks, by its tab or by Show
// blocks / Show yeses) and what they typed in the search. A link that opens the ledger at a line still opens on that line's own
// list with no search, and leaves what is remembered as it was. A remembered search opens only where the list it opens on holds
// a match, so another app's sheet never opens reading "Nothing under Yeses or Blocks matches".
// Round two hundred and thirty-eight: while What it can touch is on (the lab the ledger's sheet rides), each place's Sort, Source
// and list (Yeses or Blocks) also go into this window's `sessionStorage`, so a reload of the same window opens the ledger as the
// person left it; closing the window forgets them, and nothing is written anywhere that lasts. The search is never written: it is
// what the person typed and can hold anything. Storage is read only when a ledger opens with the lab on, never at module load;
// what is read is checked value by value against the known picks, and anything else (an unknown place, sort, source or list, a
// query, a long or broken entry) is ignored. With the lab off nothing is read from or written to storage.
import type { TrustLine } from "../../state/trustModel";
import { viewLines, type LedgerSort, type LedgerView, type SourceFilter } from "./trustLogic";
import type { LedgerApp } from "./trustForApp";

/** Where a ledger is drawn: Settings › Trust, or the sheet over a pane (one place for every app's sheet). */
export type LedgerPlace = "settings" | "sheet";
export interface LedgerPick { sort: LedgerSort; source: SourceFilter; view: LedgerView; query: string }

/** What a ledger opens with when the person has picked nothing there yet this session. */
export const DEFAULT_PICK: Readonly<LedgerPick> = { sort: "expiry", source: "all", view: "yes", query: "" };

/** The longest search kept for a place; a longer paste is kept cut, as the search field itself still holds it whole. */
export const PICK_QUERY_MAX = 200;

const picks = new Map<LedgerPlace, LedgerPick>();

/** Round two hundred and thirty-eight: the `sessionStorage` key for the picks kept across a reload of this window. */
export const PICK_STORAGE_KEY = "mini.trustLedger.picks.v1";
/** The longest stored entry read; anything longer is not a set of picks and is ignored whole. */
export const PICK_STORED_MAX = 400;

/** The part of a pick kept across a reload: never the search. */
type StoredPick = Pick<LedgerPick, "sort" | "source" | "view">;
const PLACES: Record<LedgerPlace, true> = { settings: true, sheet: true };
const SORTS: Record<LedgerSort, true> = { expiry: true, newest: true, used: true };
const VIEWS: Record<LedgerView, true> = { yes: true, blocks: true };
const SOURCES: Record<SourceFilter, true> = { all: true, you: true, task: true, harness: true, guest: true, org: true, app: true, vouch: true };
const known = <K extends string>(set: Record<K, true>, v: unknown): v is K =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(set, v);

/** What this window's storage held when a ledger last opened with the lab on; `undefined` until then, and nothing is written. */
let stored: Partial<Record<LedgerPlace, Partial<StoredPick>>> | undefined;

function sessionStore(): Storage | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage; } catch { return undefined; }
}

/**
 * Round two hundred and thirty-eight: read a stored entry, keeping only known places and known values. A field that is not a
 * known pick is dropped (its place keeps the default for it); a place with no known field, or an entry that is too long, not
 * JSON or not an object, gives nothing.
 */
export function parseStoredPicks(raw: string | null): Partial<Record<LedgerPlace, Partial<StoredPick>>> {
  if (!raw || raw.length > PICK_STORED_MAX) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return {}; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Partial<Record<LedgerPlace, Partial<StoredPick>>> = {};
  for (const [place, entry] of Object.entries(v as Record<string, unknown>)) {
    if (!known(PLACES, place) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const pick: Partial<StoredPick> = {};
    if (known(SORTS, e.sort)) pick.sort = e.sort;
    if (known(SOURCES, e.source)) pick.source = e.source;
    if (known(VIEWS, e.view)) pick.view = e.view;
    if (Object.keys(pick).length) out[place] = pick;
  }
  return out;
}

/**
 * Round two hundred and thirty-eight: what a ledger opens with in this place. With the lab on (`keepAcrossReload`) this window's
 * storage is read now, and a place the person has picked nothing in since the window loaded takes its stored Sort, Source and
 * list (never a search). With the lab off nothing is read, and the picks are this window's memory only, as before.
 */
export function openLedgerPick(place: LedgerPlace, keepAcrossReload: boolean): LedgerPick {
  if (keepAcrossReload) {
    const store = sessionStore();
    let raw: string | null = null;
    try { raw = store ? store.getItem(PICK_STORAGE_KEY) : null; } catch { raw = null; }
    stored = store ? parseStoredPicks(raw) : undefined;
    const kept = stored?.[place];
    if (kept && !picks.has(place)) picks.set(place, { ...DEFAULT_PICK, ...kept, query: "" });
  }
  return rememberedPick(place);
}

function writeStored(place: LedgerPlace, pick: LedgerPick): void {
  const store = sessionStore();
  if (!store || !stored) return;
  const was = stored[place];
  if (was && was.sort === pick.sort && was.source === pick.source && was.view === pick.view) return;
  stored = { ...stored, [place]: { sort: pick.sort, source: pick.source, view: pick.view } };
  try { store.setItem(PICK_STORAGE_KEY, JSON.stringify(stored)); } catch { /* storage full or refused: the memory still holds it */ }
}

export const ledgerPlace = (forApp?: LedgerApp): LedgerPlace => (forApp ? "sheet" : "settings");

/** The person's last picks in this place this session, else the defaults. */
export function rememberedPick(place: LedgerPlace): LedgerPick {
  return { ...(picks.get(place) ?? DEFAULT_PICK) };
}

/**
 * Keep one of the person's own picks for this place; the other pick stays as it was. Round two hundred and thirty-eight: with the
 * lab on (`keepAcrossReload`), and only once a ledger has read this window's storage, the Sort, Source and list are written there
 * too; the search never is.
 */
export function rememberPick(place: LedgerPlace, pick: Partial<LedgerPick>, keepAcrossReload = false): void {
  const next = { ...rememberedPick(place), ...pick };
  const kept = { ...next, query: next.query.slice(0, PICK_QUERY_MAX) };
  picks.set(place, kept);
  if (keepAcrossReload) writeStored(place, kept);
}

/**
 * Forget every place's picks in memory (the defaults again), as a reload of the window does; what this window's storage holds
 * stays, as it does across a reload. For tests.
 */
export function forgetLedgerPicks(): void {
  picks.clear();
  stored = undefined;
}

/**
 * The source a ledger opens with: the remembered one only while the list it opens on (Yeses, or the remembered Blocks) holds a
 * line of it, so a pick made in another app's sheet, or one whose lines have gone, never opens a list that reads "Nothing under
 * Yeses is marked Task.".
 */
export function openingSource(lines: readonly TrustLine[], remembered: SourceFilter, now: number = Date.now(), view: LedgerView = "yes"): SourceFilter {
  if (remembered === "all") return "all";
  return viewLines([...lines], view, "", "expiry", now, remembered).length > 0 ? remembered : "all";
}

/**
 * Round two hundred and thirty-two: the search a ledger opens with: the remembered one only while the list it opens on holds a
 * match for it (whatever the source), else none, so a search typed in Notes' sheet never opens Mail's sheet on an empty list.
 */
export function openingQuery(lines: readonly TrustLine[], remembered: string, now: number = Date.now(), view: LedgerView = "yes"): string {
  if (!remembered.trim()) return "";
  return viewLines([...lines], view, remembered, "expiry", now).length > 0 ? remembered : "";
}
