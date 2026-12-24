// An import before it happens: which cards of a file go to which deck, and which are there already. The preview comes from here,
// and the worker checks each part by the same rule when it adds it (importRun.ts). Pure.
//
// A card is already there when its deck has a card with the same front. Two cards of one file with the same front and different
// backs both come in, so a deck that Mini exported comes back whole.
import type { CardsRead, FileCard, LeftWhy } from "./cardFile";
import { counted } from "./days";
import { type Card, DECK_CARDS_MAX, DECKS_MAX, type Pair, pairKey } from "./decks";

export const frontKey = (p: Pick<Pair, "front">): string => pairKey({ front: p.front, back: "" });
/** Deck names are one name whatever their capitals. */
export const nameKey = (name: string): string => pairKey({ front: name, back: "" });

/** Which of `cards` are new. `there`: the cards the deck has. `mine`: the keys of those this import added before. */
export function freshCards<T extends Pair>(cards: readonly T[], there: readonly Pair[], mine: ReadonlySet<string> = new Set()): { add: T[]; known: number } {
  const fronts = new Set(there.filter((c) => !mine.has(pairKey(c))).map(frontKey)), pairs = new Set([...there.map(pairKey), ...mine]);
  const add: T[] = [];
  for (const c of cards) {
    const key = pairKey(c);
    if (fronts.has(frontKey(c)) || pairs.has(key)) continue;
    pairs.add(key);
    add.push(c);
  }
  return { add, known: cards.length - add.length };
}

/** Where the cards go: the decks the file names, or one deck, by the id it has or the name it will get. */
export type Target = { to: "file"; otherwise: string } | { to: "deck"; id: string; name: string } | { to: "new"; name: string };

export interface Group { /** The deck's id, when there is one. */ id: string | null; name: string; cards: FileCard[] }
export interface Plan { groups: Group[]; adds: number; known: number; /** A sentence that says why it cannot be done, or null. */ problem: string | null }

/** The decks of a file by name, the first way each was written. */
export function decksIn(cards: readonly FileCard[], otherwise: string): Map<string, { name: string; cards: FileCard[] }> {
  const out = new Map<string, { name: string; cards: FileCard[] }>();
  for (const c of cards) {
    const name = c.deck || otherwise, key = nameKey(name), was = out.get(key);
    if (was) was.cards.push(c); else out.set(key, { name, cards: [c] });
  }
  return out;
}

export function planImport(cards: readonly FileCard[], target: Target, decks: readonly { id: string; name: string }[], cardsOf: ReadonlyMap<string, readonly Card[]>): Plan {
  const byName = new Map(decks.map((d) => [nameKey(d.name), d]));
  const wanted = target.to === "file" ? [...decksIn(cards, target.otherwise).values()] : [{ name: target.name, cards: [...cards] }];
  const plan: Plan = { groups: [], adds: 0, known: 0, problem: null };
  let made = 0;
  for (const w of wanted) {
    const deck = target.to === "deck" ? target : byName.get(nameKey(w.name)), there = (deck && cardsOf.get(deck.id)) ?? [];
    const { add, known } = freshCards(w.cards, there);
    plan.known += known;
    if (!add.length) continue;
    if (!deck) made++;
    if (there.length + add.length > DECK_CARDS_MAX) plan.problem ??= `${w.name} would have more than ${DECK_CARDS_MAX / 1000},000 cards, the most a deck holds. Import the file in parts, into different decks.`;
    plan.adds += add.length;
    plan.groups.push({ id: deck?.id ?? null, name: deck?.name ?? w.name, cards: add });
  }
  if (decks.length + made > DECKS_MAX) plan.problem ??= `There is room for ${DECKS_MAX} decks, and this file would make more. Put the cards in one deck, or delete decks you no longer use.`;
  return plan;
}

// ------------------------------------------------------------------ in words

/** "43 cards to add to Spanish." or "43 cards to add, in 3 decks." */
export function addWords(plan: Plan): string {
  const [one] = plan.groups;
  if (!one) return "Nothing to add.";
  return plan.groups.length === 1 ? `${counted(plan.adds, "card")} to add to ${one.name}.` : `${counted(plan.adds, "card")} to add, in ${counted(plan.groups.length, "deck")}.`;
}
export const knownWords = (known: number): string => (known === 0 ? "" : known === 1 ? "1 card is already here, so it is not added again." : `${counted(known, "card")} are already here, so they are not added again.`);

export const LEFT_WORDS: Record<LeftWhy, string> = { front: "No front", back: "No back", long: "A side is longer than 1,000 characters", picture: "One side is only a picture or a sound" };

/** What stays behind, in a sentence, or "". */
export function behindWords(read: CardsRead, kind: string): string {
  const what = [read.pictures ? "pictures and sounds" : "", read.tags ? "tags" : "", kind === "anki" ? "when Anki would show each card next" : ""].filter(Boolean);
  if (!what.length) return "";
  const list = what.length === 1 ? what[0] ?? "" : `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}`;
  return `What does not come along: ${list}.`;
}
