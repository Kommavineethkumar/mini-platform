// An import before it happens: which cards of a file go to which deck, and which are there already. The preview comes from here,
// and the worker checks each part by the same rule when it adds it (importRun.ts). Pure.
//
// A card is already there when its deck has a card with the same front. Two cards of one file with the same front and different
// backs both come in, so a deck that Mini exported comes back whole.
import type { CardsRead, FileCard, LeftWhy } from "./cardFile";
import { counted } from "./days";
import { type Card, cutTo, DECK_CARDS_MAX, DECKS_MAX, NAME_MAX, type Pair, pairKey } from "./decks";

export const frontKey = (p: Pick<Pair, "front">): string => pairKey({ front: p.front, back: "" });
/** Deck names are one name whatever their capitals. */
export const nameKey = (name: string): string => pairKey({ front: name, back: "" });

/** What a new card is held against, as short marks: the fronts of the cards a deck has, and front and back of those this import added. */
export interface Seen { fronts: Set<string>; pairs: Set<string> }

/** Two sums over the text: long enough that no two cards share a mark, and short enough to keep beside an import. */
function shortKey(text: string): string {
  let a = 0x811c9dc5, b = 0x2f0b4a17;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); b ^= b >>> 13; }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** `there`: the cards the deck has. `mine`: the ids of those this import added before. */
export function seenIn(there: readonly (Pair & { id?: string })[], mine: ReadonlySet<string> = new Set()): Seen {
  const seen: Seen = { fronts: new Set(), pairs: new Set() };
  for (const c of there) if (c.id !== undefined && mine.has(c.id)) seen.pairs.add(shortKey(pairKey(c))); else seen.fronts.add(shortKey(frontKey(c)));
  return seen;
}

/** Which of `cards` are new. They are in `seen` from then on. */
export function freshCards<T extends Pair>(cards: readonly T[], { fronts, pairs }: Seen): { add: T[]; known: number } {
  const add: T[] = [];
  for (const c of cards) {
    const key = shortKey(pairKey(c));
    if (fronts.has(shortKey(frontKey(c))) || pairs.has(key)) continue;
    pairs.add(key);
    add.push(c);
  }
  return { add, known: cards.length - add.length };
}

/** Where the cards go: the decks the file names, or one deck, by the id it has or the name it will get. */
export type Target = { to: "file"; otherwise: string } | { to: "deck"; id: string; name: string } | { to: "new"; name: string };

export interface Group { /** The deck's id, when there is one. */ id: string | null; name: string; cards: FileCard[] }
/** A shared deck of the name the file gives, and the person's own deck its cards go to instead. */
export interface Aside { name: string; where: string; own: string }
export interface Plan { groups: Group[]; adds: number; known: number; aside: Aside[]; /** A sentence that says why it cannot be done, or null. */ problem: string | null }

/** What the plan has to know of a deck. `team`: it is shared, so what is added to it goes to everyone there. */
export interface HereDeck { id: string; name: string; team?: { where: string } }

/** Where the cards of a deck called `name` go. An import is for the person alone, so a shared deck of that name is only looked in for
 *  what is there already; the rest goes to a deck of the person's own beside it, the same one the next time. */
export function placeFor(name: string, decks: readonly HereDeck[]): { name: string; deck?: HereDeck; shared: HereDeck[] } {
  const byName = new Map(decks.map((d) => [nameKey(d.name), d])), shared: HereDeck[] = [];
  for (let n = 0; ; n++) {
    const end = n === 0 ? "" : n === 1 ? " (imported)" : ` (imported ${n})`, here = `${cutTo(name, NAME_MAX - end.length)}${end}`, deck = byName.get(nameKey(here));
    if (!deck?.team) return { name: here, shared, ...(deck ? { deck } : {}) };
    shared.push(deck);
  }
}

/** The decks of a file by name, the first way each was written. */
export function decksIn(cards: readonly FileCard[], otherwise: string): Map<string, { name: string; cards: FileCard[] }> {
  const out = new Map<string, { name: string; cards: FileCard[] }>();
  for (const c of cards) {
    const name = c.deck || otherwise, key = nameKey(name), was = out.get(key);
    if (was) was.cards.push(c); else out.set(key, { name, cards: [c] });
  }
  return out;
}

export function planImport(cards: readonly FileCard[], target: Target, decks: readonly HereDeck[], cardsOf: ReadonlyMap<string, readonly Card[]>): Plan {
  const wanted = target.to === "file" ? [...decksIn(cards, target.otherwise).values()] : [{ name: target.name, cards: [...cards] }];
  const plan: Plan = { groups: [], adds: 0, known: 0, aside: [], problem: null };
  let made = 0;
  for (const w of wanted) {
    const { deck, name, shared }: ReturnType<typeof placeFor> = target.to === "deck" ? { deck: target, name: target.name, shared: [] } : placeFor(w.name, decks);
    const there = (deck && cardsOf.get(deck.id)) ?? [], { add, known } = freshCards(w.cards, seenIn([...there, ...shared.flatMap((d) => cardsOf.get(d.id) ?? [])]));
    plan.known += known;
    if (!add.length) continue;
    if (!deck) made++;
    if (there.length + add.length > DECK_CARDS_MAX) plan.problem ??= `${name} would have more than ${DECK_CARDS_MAX / 1000},000 cards, the most a deck holds. Import the file in parts, into different decks.`;
    plan.adds += add.length;
    plan.groups.push({ id: deck?.id ?? null, name: deck?.name ?? name, cards: add });
    const [other] = shared;
    if (other?.team) plan.aside.push({ name: other.name, where: other.team.where, own: deck?.name ?? name });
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

/** Why cards do not go to the shared deck of that name. */
export function asideWords(aside: readonly Aside[]): string {
  const [one] = aside;
  if (!one) return "";
  return aside.length === 1 ? `${one.name} is shared with ${one.where}, so these cards go to a deck of your own: ${one.own}.` : `${aside.length} of these decks are shared with a team, so the cards go to decks of your own beside them.`;
}

export const LEFT_WORDS: Record<LeftWhy, string> = { front: "No front", back: "No back", long: "A side is longer than 1,000 characters", picture: "One side is only a picture or a sound" };

/** What stays behind, in a sentence, or "". */
export function behindWords(read: CardsRead, kind: string): string {
  const what = [read.pictures ? "pictures and sounds" : "", read.tags ? "tags" : "", kind === "anki" ? "when Anki would show each card next" : ""].filter(Boolean);
  if (!what.length) return "";
  const list = what.length === 1 ? what[0] ?? "" : `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}`;
  return `What does not come along: ${list}.`;
}
