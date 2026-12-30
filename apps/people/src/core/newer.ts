// A card that was changed twice at once: what the person changed on the one they had in front of them, put on the newer one.
// Pure. Everything they did not touch is as the newer card has it, so nothing they never saw is written over.
import { LIMITS, type Draft } from "../types";
import { cleanDraft } from "./clean";

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The newer list without what was taken off the old one here, and with what was put on it here. */
function listOver<T>(from: readonly T[], mine: readonly T[], newer: readonly T[]): T[] {
  const has = (list: readonly T[], row: T) => list.some((x) => same(x, row));
  if (same(from, newer)) return [...mine];
  if (same(from, mine)) return [...newer];
  return [...newer.filter((x) => has(mine, x) || !has(from, x)), ...mine.filter((x) => !has(from, x) && !has(newer, x))];
}

/** `mine` was made from `from`, and the card is `newer` by now. Where both changed one single value, the person's own stays. */
export function overNewer(from: Draft, mine: Draft, newer: Draft): Draft {
  const [was, now, there] = [cleanDraft(from), cleanDraft(mine), cleanDraft(newer)];
  const next: Draft = { ...there };
  for (const key of ["name", "nickname", "company", "role", "about", "birthday", "zone", "starred"] as const) {
    if (same(was[key], now[key])) continue;
    if (now[key] === undefined) delete next[key]; else Object.assign(next, { [key]: now[key] });
  }
  for (const key of ["emails", "phones", "links", "addresses", "tags", "dates"] as const) {
    // With one more than fits, what the person has in front of them is what they meant.
    const list = listOver<unknown>(was[key], now[key], there[key]), most = key === "tags" ? LIMITS.tags : key === "dates" ? LIMITS.dates : LIMITS.details;
    Object.assign(next, { [key]: list.length > most ? now[key] : list });
  }
  return next;
}
