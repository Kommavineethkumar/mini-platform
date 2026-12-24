// What a card of a shared deck said before, and the cards that somebody took out of it. Everyone may change a shared deck, so a
// mistake is everyone's: this is the way back, for whoever notices it. Pure; useTeamDecks.tsx writes the room, EarlierView.tsx reads it.
//
// The room `was-<deck>` has one entry a card, `w:<card>`: the last few things it said before others changed it, the newest first.
// `gone` stands on one that was taken out: its first is then what it said last. Whoever changes a card writes what was there before,
// so a card that nobody changed has none.
import type { Pair } from "./decks";
import { deckProblem, cardEntry, isDay, saying, shortWho } from "./team";

/** `who` wrote it, and `by` changed it on `day`. `from` is that person's id. */
export interface Former extends Pair { who: string; by: string; from: string; day: number }
export interface Was { was: Former[]; gone?: true }
export interface TakenOut extends Former { card: string }
type Entry = { id: string; seq: number; value: unknown };

export const earlierRoom = (deck: string): string => `was-${deck}`;
export const wasEntry = (card: string): string => `w:${card}`;
/** So many of the longest cards still fit one entry. */
const FORMER_MAX = 3;
/** For so long a card that was taken out can be put back. */
export const KEEP_DAYS = 30;
/** A room holds 2,000 entries. */
const ENTRIES_MAX = 1500;

export function wasProblem(id: string, v: unknown): string | null {
  const { was, gone } = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof Was, unknown>>, card = id.slice(2);
  const good = id.startsWith("w:") && Array.isArray(was) && was.length > 0 && was.length <= FORMER_MAX && (gone === undefined || gone === true)
    && was.every((f: unknown) => deckProblem(cardEntry(card), f) === null && shortWho((f as Former).by) && typeof (f as Former).from === "string" && isDay((f as Former).day));
  return good ? null : "not what a card said before";
}

/** What to keep when a person changes a card or takes it out. Undefined when nothing new is to be kept: they put right what they wrote
 *  themselves that day. `card.fresh` says so. */
export function keep(before: Was | undefined, card: Pair & { who: string; fresh: boolean }, by: { from: string; who: string }, day: number, gone: boolean): Was | undefined {
  if (!gone && card.fresh) return undefined;
  const now: Former = { front: card.front, back: card.back, who: card.who, by: by.who, from: by.from, day }, as = saying(now);
  return { was: [now, ...(before?.was ?? []).filter((f) => saying(f) !== as)].slice(0, FORMER_MAX), ...(gone ? { gone: true as const } : {}) };
}

/** What a card said before, other than what it says now. */
export function formerOf(entries: readonly Entry[], card: string, now: Pair): Former[] {
  const value = entries.find((e) => e.id === wasEntry(card))?.value as Was | undefined, as = saying(now);
  return (value?.was ?? []).filter((f) => saying(f) !== as);
}

/** The cards that were taken out and are not in the deck again, the last one first. */
export function takenOutOf(entries: readonly Entry[], there: ReadonlySet<string>, today: number): TakenOut[] {
  return entries.filter((e) => (e.value as Was).gone && !there.has(e.id.slice(2))).sort((a, b) => b.seq - a.seq)
    .flatMap((e) => { const last = (e.value as Was).was[0]; return last && last.day > today - KEEP_DAYS ? [{ ...last, card: e.id.slice(2) }] : []; });
}

/** What nobody needs any more: cards that were taken out long ago, and the oldest when there are too many. */
export function spent(entries: readonly Entry[], today: number): string[] {
  const old = (e: Entry) => { const { was, gone } = e.value as Was; return !!gone && (was[0]?.day ?? 0) <= today - KEEP_DAYS; };
  const kept = entries.filter((e) => !old(e)).sort((a, b) => b.seq - a.seq);
  return [...entries.filter(old), ...kept.slice(ENTRIES_MAX)].map((e) => e.id);
}
