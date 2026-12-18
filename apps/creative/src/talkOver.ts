// Talk over the differences (Trail, Labs: Creative `labsTrail`, no switch of its own; docs/design/trail.md "Talk over the
// differences"). On a board, a frame a Builder app was made from lists how the app differs from what was first drawn ("The sketch
// and the app"), and "Talk it over" there starts a review session about the frame, as "Start a session about this" does, with
// first cards seeded from the differences: "Not in this frame now: the field “Due date”", "Sketch said “Log in”, this frame says “Sign
// in”", "Only in this frame: the button “Export”", each about its part.
//
// They arrive as one optional, versioned field of Canvas's hand-off, `seeded: { v: 1, cards: [{ text, part? }] }`, read here:
//
// - only with the lab on, only from Canvas, and only for a review, as the sketch is (sketchSession.ts);
// - strictly: anything but exactly `{ v: 1, cards: [...] }` is no seeded cards (never a refusal of the hand-off); a card is exactly
//   `{ text }` or `{ text, part }`, its words 1 to 500 characters (a card's own limit, model.ts `LIMITS.text`), its part read as a
//   card keeps one (`isCardAbout`: exactly `{ k, t }`, a known kind, one line of at most 60). A malformed card is dropped on its
//   own, and at most 12 are kept, in the order they came.
//
// Started, they are ordinary cards written by the person who started the session, in the lane a card about a part starts in
// (a review's To change, aboutPart.ts), each with its part's chip, so people react to, move, vote on and answer them as any card.
//
// Pure.
import { HANDOFF_KEY } from "./handoff";
import { isCardAbout, LIMITS, type CardAbout } from "./model";

/** At most this many seeded cards are kept. */
export const SEED_LIMITS = { cards: 12, text: LIMITS.text } as const;
export const SEED_V = 1;

/** One seeded card: its words, and the part of the screen it is about, when it said one. */
export interface SeedCard { text: string; about?: CardAbout }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const exactly = (r: Record<string, unknown>, keys: readonly string[]) => Object.keys(r).every((k) => keys.includes(k));

/** One seeded card read strictly, or null when it is malformed. */
export function readSeedCard(v: unknown): SeedCard | null {
  const c = rec(v);
  if (!c || !exactly(c, ["text", "part"]) || typeof c.text !== "string") return null;
  const text = c.text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text || text.length > SEED_LIMITS.text) return null;
  if (!("part" in c)) return { text };
  return isCardAbout(c.part) ? { text, about: { k: c.part.k, t: c.part.t } } : null;
}

/** The hand-off's `seeded` field read strictly: the cards that read, at most 12, in order. Empty for anything else. */
export function readSeeded(v: unknown): SeedCard[] {
  const s = rec(v);
  if (!s || !exactly(s, ["v", "cards"]) || s.v !== SEED_V || !Array.isArray(s.cards)) return [];
  const out: SeedCard[] = [];
  for (const c of s.cards) {
    if (out.length >= SEED_LIMITS.cards) break;
    const card = readSeedCard(c);
    if (card) out.push(card);
  }
  return out;
}

/** The seeded cards a "Talk it over" from Canvas carried: only from Canvas and only for a review. Null when there are none. */
export function arrivalSeeds(params: unknown): SeedCard[] | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  if (h?.from !== "canvas" || h.kind !== "review" || h.seeded === undefined) return null;
  const cards = readSeeded(h.seeded);
  return cards.length ? cards : null;
}

/** The notice once starting cards are in: "3 cards from Canvas added to To change." (two lanes: "to Works well and To change"). */
export function seededNotice(n: number, from: string, lanes: readonly string[]): string {
  const where = [...new Set(lanes)].join(" and ");
  return `${n === 1 ? "1 card" : `${n} cards`} from ${from} added to ${where}.`;
}
