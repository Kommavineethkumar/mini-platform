// A test over a deck: which cards are asked, how, and what the answers come to. Pure; TestView.tsx draws it. Nothing is said of an
// answer before the end, and no card comes back sooner or later for it.
import type { Card, Pair } from "./decks";
import { drawn, pickFrom } from "./picks";
import { type Judged, judge } from "./typed";

export type Kind = "pick" | "type" | "tf";
export const KINDS: readonly Kind[] = ["pick", "type", "tf"];
export type Row = Pick<Card, "id"> & Pair;
/** One question, with the words the card had when the test began: a card that is changed meanwhile does not change it. */
export interface Asked { id: string; front: string; back: string; kind: Kind; /** For `pick`. */ choices?: string[]; /** For `tf`: the answer that may be the right one. */ claim?: string }
/** What was said to each: the choice, the words typed, or "true" and "false". Empty when nothing was. */
export type Said = readonly string[];

export const COUNTS = [10, 20, 50] as const;
export const TEST_MAX = 200;
const BACK_MAX = 160;
/** A long answer is typed only when nothing else was chosen for it. */
const TYPE_MAX = 60;
/** Wrong answers come from so many cards on either side of the one that is asked, so that a deck of thousands is no wait. */
const NEAR = 150;

const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
/** The cards that matter for this one: its neighbours, and all that ask the same. */
function around(card: Row, cards: readonly Row[]): readonly Row[] {
  if (cards.length <= 2 * NEAR) return cards;
  const n = cards.findIndex((c) => c.id === card.id), from = Math.max(0, n - NEAR), to = n + NEAR, front = plain(card.front);
  return cards.filter((c, i) => (i >= from && i <= to) || plain(c.front) === front);
}
/** An answer of another card that is wrong for this one. */
function wrongFor(card: Row, near: readonly Row[], seed: string): string | undefined {
  const random = drawn(`${seed}/claim`), q = pickFrom(card, near, seed), front = plain(card.front);
  const right = near.filter((c) => c.id === card.id || plain(c.front) === front).map((c) => c.back);
  const wrong = q ? q.choices.filter((_, i) => i !== q.right)
    : near.map((c) => c.back).filter((b) => b.length <= BACK_MAX && plain(b) !== front && !right.some((r) => plain(r) === plain(b) || judge(b, { front, back: r }).verdict === "right" || judge(r, { front, back: b }).verdict === "right"));
  return wrong[Math.floor(random() * wrong.length)];
}

/** The card asked in this way, or null when it cannot be. */
function ask(card: Row, kind: Kind, near: readonly Row[], seed: string): Asked | null {
  const base = { id: card.id, front: card.front, back: card.back, kind };
  if (kind === "type") return base;
  if (card.back.length > BACK_MAX) return null;
  if (kind === "pick") { const q = pickFrom(card, near, seed); return q && { ...base, choices: q.choices }; }
  const wrong = wrongFor(card, near, seed);
  return wrong === undefined ? null : { ...base, claim: drawn(`${seed}/true`)() < 0.5 ? card.back : wrong };
}

/** The kinds of question that this deck has cards for. */
export const kindsIn = (cards: readonly Row[]): Kind[] => KINDS.filter((k) => cards.some((c) => ask(c, k, around(c, cards), "any")));
export const WHY_NOT: Record<Kind, string> = { pick: "Needs three cards with different, short answers.", type: "", tf: "Needs two cards with different, short answers." };
/** About how many cards can be asked: all when some are typed, else those with an answer that is short enough to be read among others. */
export const cardsFor = (cards: readonly Row[], kinds: readonly Kind[]): number => (kinds.includes("type") ? cards.length : kinds.length ? cards.filter((c) => c.back.length <= BACK_MAX).length : 0);
/** How many cards there are to choose from, "all" of them last. */
export const countsFor = (most: number): number[] => [...COUNTS.filter((n) => n < most), Math.min(most, TEST_MAX)];

/** The test: `cards` in the order given, each asked in one of the ways chosen, and each way about as often. */
export function testOf(cards: readonly Row[], all: readonly Row[], kinds: readonly Kind[], count: number, seed: string): Asked[] {
  const out: Asked[] = [], had: Record<Kind, number> = { pick: 0, type: 0, tf: 0 };
  for (const card of cards) {
    if (out.length >= count) break;
    const near = around(card, all), long = card.back.length > TYPE_MAX || card.back.includes("\n");
    const order = [...kinds].sort((a, b) => (long ? Number(a === "type") - Number(b === "type") : 0) || had[a] - had[b]);
    for (const kind of order) {
      const q = ask(card, kind, near, `${seed}/${card.id}`);
      if (q) { out.push(q); had[kind]++; break; }
    }
  }
  return out;
}

export interface Mark { ok: boolean; /** Nothing was said. */ blank?: true; /** For what was typed: what was off in it. */ judged?: Judged }
/** `all`: the cards of the deck, for an answer that belongs to another one. */
export function mark(q: Asked, said: string, all: readonly Row[]): Mark {
  if (!said.trim()) return { ok: false, blank: true };
  if (q.kind === "pick") return { ok: said === q.back };
  if (q.kind === "tf") return { ok: said === String(q.claim === q.back) };
  const judged = judge(said, q, around(q, all).filter((c) => c.id !== q.id));
  return { ok: judged.verdict === "right" || judged.verdict === "near", judged };
}

/** A test that was left halfway, as it is kept. `at`: the question that was on screen. */
export interface Halfway { asked: Asked[]; said: string[]; at: number }
export const answeredIn = (said: Said): number => said.filter((s) => s.trim()).length;
/** Anything malformed is no test. */
export function readHalfway(raw: unknown): Halfway | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown): v is string => typeof v === "string";
  if (!Array.isArray(r.asked) || !Array.isArray(r.said) || !r.asked.length || r.asked.length > TEST_MAX || r.said.length !== r.asked.length || !r.said.every(text)) return null;
  const fine = r.asked.every((q: unknown) => {
    const a = (q && typeof q === "object" ? q : {}) as Record<string, unknown>;
    return text(a.id) && text(a.front) && text(a.back) && (a.kind === "type" || (a.kind === "pick" && Array.isArray(a.choices) && a.choices.length > 1 && a.choices.every(text)) || (a.kind === "tf" && text(a.claim)));
  });
  return fine ? { asked: r.asked as Asked[], said: r.said, at: Number.isInteger(r.at) ? Math.max(0, Math.min(r.asked.length - 1, r.at as number)) : 0 } : null;
}
