// Ways to remember a card of a shared deck: a picture, a rhyme, where a word comes from. Each person can leave one on a card, and
// everyone who has the deck sees it with the answer. Pure; useWays.ts reads and writes the room.
//
// They are in a room of their own, `ways-<deck>`, one entry each, `w:<card>:<person>`: a full deck still has room for them, and
// they are read only where they are shown. That somebody finds a card hard is said by nobody but the person who writes one.
import { tidy } from "./decks";
import { cleanWho, shortWho, TAG } from "./team";

export const WAY_MAX = 200;
export interface WayValue { text: string; who: string }
export interface Way extends WayValue { by: string }

export const waysRoom = (deck: string): string => `ways-${deck}`;
export const wayEntry = (card: string, person: string): string => `w:${card}:${person}`;
/** On one line and short: it is read in passing. */
export const tidyWay = (v: unknown): string => tidy(v).replace(/\s+/g, " ").trim();

export function wayProblem(id: string, v: unknown): string | null {
  const [kind, card = "", person] = id.split(":"), { text, who } = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof WayValue, unknown>>;
  if (kind !== "w" || !TAG.test(card) || !person) return "not a way to remember a card";
  return typeof text === "string" && text !== "" && text.length <= WAY_MAX && tidyWay(text) === text && shortWho(who) ? null : "not a way to remember a card";
}

/** What people left on a card, the oldest first. One in the name of somebody else does not count. */
export function waysOf(entries: readonly { id: string; by: string; seq: number; value: unknown }[], card: string): Way[] {
  return entries.filter((e) => e.id === wayEntry(card, e.by)).sort((a, b) => a.seq - b.seq).map((e) => { const { text, who } = e.value as WayValue; return { text, who: cleanWho(who), by: e.by }; });
}
