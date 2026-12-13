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

export const ledgerPlace = (forApp?: LedgerApp): LedgerPlace => (forApp ? "sheet" : "settings");

/** The person's last picks in this place this session, else the defaults. */
export function rememberedPick(place: LedgerPlace): LedgerPick {
  return { ...(picks.get(place) ?? DEFAULT_PICK) };
}

/** Keep one of the person's own picks for this place; the other pick stays as it was. */
export function rememberPick(place: LedgerPlace, pick: Partial<LedgerPick>): void {
  const next = { ...rememberedPick(place), ...pick };
  picks.set(place, { ...next, query: next.query.slice(0, PICK_QUERY_MAX) });
}

/** Forget every place's picks (the defaults again). For tests; Mini itself forgets them on reload. */
export function forgetLedgerPicks(): void {
  picks.clear();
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
