// The page a card's picture came from, as the session's room keeps it (cardFrom.tsx): one entry for a card, at the card's own place.
import { sourceUrl } from "@mini/sdk";
import type { Person } from "./model";

export interface CardFrom { t: "from"; card: string; url: string; title?: string; by: Person; at: number }

export const CARD_FROM_PREFIX = "from:";
export const cardFromId = (card: string): string => `${CARD_FROM_PREFIX}${card}`;

const KEYS: ReadonlySet<string> = new Set(["t", "card", "url", "title", "by", "at"]);
/** What is wrong with one, besides who wrote it and when; null for nothing. */
export function cardFromProblem(x: Record<string, unknown>): string | null {
  const ok = Object.keys(x).every((k) => KEYS.has(k)) && typeof x.card === "string" && x.card !== "" && x.card.length <= 200 && typeof x.url === "string" && sourceUrl(x.url) === x.url &&
    (x.title === undefined || (typeof x.title === "string" && x.title !== "" && x.title.length <= 200));
  return ok ? null : "Where the card came from cannot be read.";
}
