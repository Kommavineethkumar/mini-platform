// Round two hundred and twenty: the Trust ledger remembers the person's own Sort and Source picks, per place, for the session.
// Settings › Trust and the ledger's sheet over a pane (frame/PaneTrustSheet.tsx) are two places, each with its own pick, so
// narrowing a pane's sheet to Task never narrows Settings. The picks live in this module's memory only: nothing is written to
// the disk, a reload of Mini forgets them, and nothing here reads anything until a ledger opens. Only the person's own presses
// on Sort, Source and Show all sources write here; a link that opens the ledger at a line clears the source on screen for that
// open without changing what is remembered.
import type { TrustLine } from "../../state/trustModel";
import { viewLines, type LedgerSort, type SourceFilter } from "./trustLogic";
import type { LedgerApp } from "./trustForApp";

/** Where a ledger is drawn: Settings › Trust, or the sheet over a pane (one place for every app's sheet). */
export type LedgerPlace = "settings" | "sheet";
export interface LedgerPick { sort: LedgerSort; source: SourceFilter }

/** What a ledger opens with when the person has picked nothing there yet this session. */
export const DEFAULT_PICK: Readonly<LedgerPick> = { sort: "expiry", source: "all" };

const picks = new Map<LedgerPlace, LedgerPick>();

export const ledgerPlace = (forApp?: LedgerApp): LedgerPlace => (forApp ? "sheet" : "settings");

/** The person's last picks in this place this session, else the defaults. */
export function rememberedPick(place: LedgerPlace): LedgerPick {
  return { ...(picks.get(place) ?? DEFAULT_PICK) };
}

/** Keep one of the person's own picks for this place; the other pick stays as it was. */
export function rememberPick(place: LedgerPlace, pick: Partial<LedgerPick>): void {
  picks.set(place, { ...rememberedPick(place), ...pick });
}

/** Forget every place's picks (the defaults again). For tests; Mini itself forgets them on reload. */
export function forgetLedgerPicks(): void {
  picks.clear();
}

/**
 * The source a ledger opens with: the remembered one only while the list it opens on (Yeses) holds a line of it, so a pick
 * made in another app's sheet, or one whose lines have gone, never opens a list that reads "Nothing under Yeses is marked Task.".
 */
export function openingSource(lines: readonly TrustLine[], remembered: SourceFilter, now: number = Date.now()): SourceFilter {
  if (remembered === "all") return "all";
  return viewLines([...lines], "yes", "", "expiry", now, remembered).length > 0 ? remembered : "all";
}
