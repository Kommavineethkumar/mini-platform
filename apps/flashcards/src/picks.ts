// Which answers a card is asked with when its answer is picked: its own, and up to three others of the same deck that could be it.
// Pure. In a round (round.ts) the wrong ones are about as long as the right one. Here a person goes through the same deck for
// months, so more is looked at: a year stands among years, a name among names, and a word of the language that is asked for among
// words of that language.
import { type Card, orderOf, type Pair } from "./decks";
import { asAsked } from "./gaps";
import type { Question } from "./round";
import { wobble } from "./schedule";
import { judge } from "./typed";

const WRONG = 3;
/** With one other answer it would be a coin. */
const WRONG_MIN = 2;
const BACK_MAX = 160;
/** So many of the best are drawn from, so that the same card does not always stand among the same three. */
const DRAWN_FROM = 8;
/** One that is this much less like the answer than the third best is left out: it would be told at once. */
const LESS = 1.2;

const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const kindOf = (s: string) => (/^[\W_]*\d/.test(s) ? "number" : /\p{Script=Latin}/u.test(s) ? "latin" : "other");
const capital = (s: string) => /^\P{L}*\p{Lu}/u.test(s);
const wordCount = (s: string) => s.trim().split(/\s+/).length;
type Row = Pick<Card, "id"> & Pair;

/** Numbers from 0 up to 1 that are the same each time for one `seed`: a card that comes back with Undo has the same choices. */
export function drawn(seed: string): () => number {
  let n = 0;
  return () => Math.min(0.999999, (wobble(`${seed}:${n++}`) + 1) / 2);
}
function mixed<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j] as T, out[i] as T]; }
  return out;
}

/** Which way round a card is that was added both ways: 1 for the one that was written, -1 for the one turned over, 0 for neither. */
function sideOf(cards: readonly Row[]): (c: Row) => number {
  const by = new Map(cards.map((c) => [`${plain(c.front)}\n${plain(c.back)}`, c]));
  return (c) => { const twin = by.get(`${plain(c.back)}\n${plain(c.front)}`); return !twin || twin.id === c.id ? 0 : orderOf(c.id) < orderOf(twin.id) ? 1 : -1; };
}

/** Whether a card is the other way round of one that was written, as "Both ways" makes it. */
export const turnedOver = (card: Row, cards: readonly Row[]): boolean => sideOf(cards)(card) === -1;

/** How little `back` looks like it could be the answer of `card`. */
function unlike(card: Row, back: string): number {
  const a = card.back, longest = Math.max(a.length, back.length);
  return 3 * (Math.abs(a.length - back.length) / longest) + (kindOf(a) === kindOf(back) ? 0 : 3) + (a.includes("\n") === back.includes("\n") ? 0 : 2)
    + 0.5 * Math.min(3, Math.abs(wordCount(a) - wordCount(back))) + (capital(a) === capital(back) ? 0 : 0.7) - (plain(a).slice(-2) === plain(back).slice(-2) ? 0.6 : 0);
}

/** The card as a question, or null when its answer is too long to pick, or the deck has too few others that would do. */
export function pickFrom(of: Row, others: readonly Row[], seed: string): Question | null {
  const [card = of] = asAsked([of]), cards = asAsked(others);
  if (card.back.length > BACK_MAX) return null;
  const all = cards.some((c) => c.id === card.id) ? cards : [...cards, card], side = sideOf(all), mine = side(card), front = plain(card.front);
  // A card that asks the same has a right answer too, and none of those may stand here as a wrong one.
  const right = [card.back, ...all.filter((c) => c.id !== card.id && plain(c.front) === front).map((c) => c.back)];
  const seen = new Set([...right.map(plain), front]), rows: { back: string; off: number }[] = [];
  for (const c of all) {
    const key = plain(c.back);
    if (seen.has(key) || c.back.length > BACK_MAX) continue;
    seen.add(key);
    rows.push({ back: c.back, off: unlike(card, c.back) + (side(c) === mine ? 0 : 4) + 0.5 * Math.min(1, Math.abs(orderOf(c.id) - orderOf(card.id)) / 50) });
  }
  rows.sort((a, b) => a.off - b.off);
  const good: string[] = [];
  let worst = Number.POSITIVE_INFINITY;
  for (const { back, off } of rows) {
    if (good.length === DRAWN_FROM || off > worst) break;
    // "cafe" beside "café", or "car" beside "car / automobile", would be two right answers.
    if (!right.some((r) => judge(back, { front, back: r }).verdict === "right" || judge(r, { front, back }).verdict === "right") && good.push(back) === WRONG) worst = off + LESS;
  }
  if (good.length < WRONG_MIN) return null;
  const random = drawn(seed), choices = mixed([card.back, ...mixed(good, random).slice(0, WRONG)], random);
  return { tag: "", front: card.front, choices, right: choices.indexOf(card.back) };
}
