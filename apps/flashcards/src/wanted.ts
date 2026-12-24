// A card that somebody can only write half of: they know what they want to learn and not the answer. They leave the front, and
// whoever knows it writes the back; then it is a card like any other, for everyone who has the deck. Pure; useWays.ts reads and writes
// the room.
//
// One entry each, `n:<id>`, in the room of the ways to remember a card (ways.ts), and never among the cards themselves: a review
// asks only what has an answer. An older Flashcards does not know these entries and leaves them alone.
import { TEXT_MAX, tidy } from "./decks";
import { cleanWho, shortWho, TAG } from "./team";

export interface WantedValue { front: string; from: string; who: string }
export interface Wanted extends WantedValue { id: string }

export const wantedEntry = (id: string): string => `n:${id}`;
/** Of more than this, nobody reads the list. */
export const WANTED_MAX = 100;

export function wantedProblem(id: string, v: unknown): string | null {
  const { front, from, who } = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof WantedValue, unknown>>;
  const good = id.startsWith("n:") && TAG.test(id.slice(2)) && typeof front === "string" && front !== "" && front.length <= TEXT_MAX && tidy(front) === front && typeof from === "string" && from !== "" && from.length <= 200 && shortWho(who);
  return good ? null : "not a card without an answer";
}

/** Two fronts that ask the same, whoever wrote them. */
export const sameFront = (a: string, b: string): boolean => tidy(a).toLocaleLowerCase() === tidy(b).toLocaleLowerCase();

/** The cards that wait for an answer: those of others first, since the person cannot answer their own, and the oldest before the
 *  others. One that the deck has by now, from a list or a file, waits for nothing. */
export function wantedOf(entries: readonly { id: string; seq: number; value: unknown }[], me: string, fronts: readonly string[]): Wanted[] {
  const have = new Set(fronts.map((f) => tidy(f).toLocaleLowerCase())), own = (w: Wanted) => Number(w.from === me);
  return entries.filter((e) => e.id.startsWith("n:")).sort((a, b) => a.seq - b.seq)
    .map((e) => { const v = e.value as WantedValue; return { id: e.id.slice(2), front: v.front, from: v.from, who: cleanWho(v.who) }; })
    .filter((w) => !have.has(w.front.toLocaleLowerCase())).sort((a, b) => own(a) - own(b));
}
