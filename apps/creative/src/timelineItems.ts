// When a card happens (cardDays.ts): what the session's room keeps of a card that people put on the timeline. The day a card is due stays
// where it already is, on its Board task or its action item, and is never copied here; this keeps the day it starts, and the rest for a
// card that has neither. Kept apart from cardDays.ts so the model can check these items without importing the rest, as planItems.ts is.
import type { Person } from "./model";
import { isDay } from "./whoWhen";

/**
 * A card's place on the timeline, at `whenId`, one for each card. `start` and `end` are days, `YYYY-MM-DD`. `end` and `who` count only
 * while the card has no Board task and no action item, which say both themselves. `off`: people took the card off the timeline, for one
 * that would be there by itself because of its task. `by` and `at`: who changed it last, so the others see that it moved.
 */
export interface When { t: "when"; card: string; start: string | null; end: string | null; who: Person | null; off?: true; by: Person; at: number }

export const WHEN_PREFIX = "when:";
export const whenId = (card: string): string => `${WHEN_PREFIX}${card}`;

const KEYS: readonly string[] = ["t", "card", "start", "end", "who", "off", "by", "at"];
const isText = (x: unknown, max: number): boolean => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): boolean => typeof x === "object" && x !== null && Object.keys(x).length === 2 && isText((x as Person).id, 256) && isText((x as Person).name, 120);

/** Why a value cannot be stored as a card's place on the timeline; null when it can. (`by` and `at` are checked by the model.) Strict: nothing else rides along. */
export function whenProblem(x: Record<string, unknown>): string | null {
  if (!Object.keys(x).every((k) => KEYS.includes(k)) || (x.off !== undefined && x.off !== true)) return "The card's dates cannot be read.";
  if (!isText(x.card, 256 - WHEN_PREFIX.length)) return "The dates do not say which card they are for.";
  if ((x.start !== null && !isDay(x.start)) || (x.end !== null && !isDay(x.end))) return "The card's dates cannot be read.";
  if (x.start !== null && x.end !== null && (x.start as string) > (x.end as string)) return "A card cannot end before it starts.";
  return x.who === null || isPerson(x.who) ? null : "Who has the card cannot be read.";
}
/** A card's dates live under that card's own id, and that id holds nothing else. */
export function whenEntryProblem(id: string, value: unknown): string | null {
  const is = (value as { t?: unknown }).t === "when";
  if (is !== id.startsWith(WHEN_PREFIX)) return is ? "A card's dates have their own place in a session." : "This place holds a card's dates.";
  return is && id !== whenId((value as When).card) ? "A card's dates have their own place in a session." : null;
}
