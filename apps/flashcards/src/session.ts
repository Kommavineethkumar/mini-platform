// One sitting: the cards that are ready, in the order they are shown, and what happens as each is answered. Pure. Every answer is
// saved by the worker at once, so a sitting itself is never stored: leaving it loses nothing, and coming back starts with what is
// still ready.
import { type Card, type How, orderOf, pairKey, turned } from "./decks";
import type { Answer, Plan } from "./schedule";

export interface Item { deck: string; deckName: string; card: Card; /** How it is answered: turned over when left out. */ how?: Exclude<How, "flip"> }
/** One answer, with what Undo needs. */
export interface Step { item: Item; before: Plan; after: Plan; answer: Answer; queue: Item[] }
export interface Sitting {
  /** Cards still to show, the one on screen first. */
  queue: Item[];
  total: number;
  steps: Step[];
}

const keyOf = (i: Item) => `${i.deck}/${i.card.id}`;
const rank = (c: Card) => (c.plan.k === "learn" ? 0 : c.plan.k === "review" ? 1 : 2);

/** What was begun first (cards being learned), then the known ones, longest waiting first, then new ones in the order they were
 *  added. A card and the same card the other way round do not follow each other: the second goes to the end. */
export function inOrder(items: readonly Item[]): Item[] {
  const sorted = [...items].sort((a, b) => rank(a.card) - rank(b.card)
    || (a.card.plan.k === "new" ? 0 : a.card.plan.due - b.card.plan.due) || orderOf(a.card.id) - orderOf(b.card.id));
  const seen = new Set<string>();
  const first: Item[] = [], later: Item[] = [];
  for (const i of sorted) {
    (seen.has(pairKey(turned(i.card))) ? later : first).push(i);
    seen.add(pairKey(i.card));
  }
  return [...first, ...later];
}

export const begin = (items: readonly Item[]): Sitting => ({ queue: inOrder(items), total: items.length, steps: [] });

/** The queue with the next card first. A card that is being learned is shown when its minutes are over, or earlier when nothing else is left. */
function lineUp(queue: readonly Item[], ms: number): Item[] {
  const learning = queue.filter((i) => i.card.plan.k === "learn").sort((a, b) => a.card.plan.due - b.card.plan.due);
  const due = learning.filter((i) => i.card.plan.due <= ms);
  const rest = queue.filter((i) => i.card.plan.k !== "learn");
  return [...due, ...rest, ...learning.slice(due.length)];
}

/** The sitting after the card on screen was answered and is now `card`. */
export function step(s: Sitting, answer: Answer, card: Card, ms: number): Sitting {
  const [item, ...rest] = s.queue;
  if (!item) return s;
  const queue = lineUp(card.plan.k === "learn" ? [...rest, { ...item, card }] : rest, ms);
  return { ...s, queue, steps: [...s.steps, { item, before: item.card.plan, after: card.plan, answer, queue: s.queue }] };
}

/** All cards of a deck once, in the order given: for going through them without changing when they come back. */
export const beginAll = (items: readonly Item[]): Sitting => ({ queue: [...items], total: items.length, steps: [] });

/** Going through all cards: one that was not known comes again after the others. Its plan stays as it is. */
export function stepOn(s: Sitting, knew: boolean): Sitting {
  const [item, ...rest] = s.queue;
  if (!item) return s;
  const { plan } = item.card;
  return { ...s, queue: knew ? rest : [...rest, item], steps: [...s.steps, { item, before: plan, after: plan, answer: knew ? "good" : "again", queue: s.queue }] };
}

/** Another order each time, so that a card is not known by its place. */
export function shuffled<T>(list: readonly T[], random: () => number = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** The sitting before its last answer. */
export function back(s: Sitting): Sitting {
  const last = s.steps[s.steps.length - 1];
  return last ? { ...s, queue: last.queue, steps: s.steps.slice(0, -1) } : s;
}

/** The cards of `deck` are answered another way from here on, also those that Undo goes back to. */
export function answerBy(s: Sitting, deck: string, how: How): Sitting {
  const set = (i: Item): Item => { if (i.deck !== deck) return i; const { how: _was, ...item } = i; return how === "flip" ? item : { ...item, how }; };
  return { ...s, queue: s.queue.map(set), steps: s.steps.map((x) => ({ ...x, item: set(x.item), queue: x.queue.map(set) })) };
}

/** The card on screen was edited (`card`), or taken out: paused, deleted, or changed in another window (null). */
export function change(s: Sitting, card: Card | null): Sitting {
  const [item, ...rest] = s.queue;
  if (!item) return s;
  const key = keyOf(item);
  // The queues that Undo goes back to hold the card too: its new words go there, and a card taken out does not come back that way.
  const inPast = (queue: Item[]) => (card ? queue.map((i) => (keyOf(i) === key ? { ...i, card: { ...i.card, front: card.front, back: card.back } } : i)) : queue.filter((i, n) => n === 0 || keyOf(i) !== key));
  const steps = s.steps.map((x) => ({ ...x, queue: inPast(x.queue) }));
  if (card) return { ...s, steps, queue: [{ ...item, card }, ...rest] };
  return { ...s, steps, queue: rest, total: steps.some((x) => keyOf(x.item) === key) ? s.total : s.total - 1 };
}

export interface Progress { /** The card on screen is the nth of `total` different ones. */ at: number; total: number; /** Seen before in this sitting and coming back. */ again: number; /** From 0 to 1, for a bar: a card counts half when it was seen and whole when it is done for now. */ part: number }
export function progress(s: Sitting): Progress {
  const seen = new Set(s.steps.map((x) => keyOf(x.item)));
  const again = s.queue.filter((i) => seen.has(keyOf(i))).length;
  const now = s.queue[0];
  return { at: Math.min(s.total, seen.size + (now && !seen.has(keyOf(now)) ? 1 : 0)), total: s.total, again, part: s.total ? (seen.size + s.total - s.queue.length) / (2 * s.total) : 0 };
}

export interface Summary { reviewed: number; /** The cards answered Again at least once. */ hard: Item[] }
export function summary(s: Sitting): Summary {
  const seen = new Map<string, Item>(), hard = new Map<string, Item>();
  for (const x of s.steps) { seen.set(keyOf(x.item), x.item); if (x.answer === "again") hard.set(keyOf(x.item), x.item); }
  return { reviewed: seen.size, hard: [...hard.values()] };
}
