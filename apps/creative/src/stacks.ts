// Card stacks (Labs): cards that say much the same thing go into one stack, with one card on top and "2 more like this"
// under it, the way sticky notes are grouped on a wall after a session. The idea comes from Dribbble affinity-mapping
// shots that group sticky notes under themes: Amani's "Organized Affinity Mapping"
// (https://dribbble.com/shots/24073190-Organized-Affinity-Mapping) and Walushka Faleiro's "Lets Do Affinity Mapping"
// (https://dribbble.com/shots/27351197-So-Much-Research-Data-Lets-Do-Affinity-Mapping). Nothing is copied. What is
// Mini's own: you build a stack by dropping one card on another, or from the card's menu with the keyboard; the stack
// stays in its lane and opens in place; each card keeps its own votes and the stack shows what they add up to; and
// nothing is lost, since taking a card out of a stack (or deleting the top card) puts it back as it was.
import { cardCount, oneLine, voteCount, type Board, type CardView, type Entry, type Item, type Stack, type StackName, itemProblem } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const STACKS_SETTING = "labsStacks";
/** The lab is on only when the setting is exactly `true`. */
export function stacksLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[STACKS_SETTING] === true;
}

export interface Stacks {
  /** Each card that is in a stack, and the card on top of that stack. */
  under: ReadonlyMap<string, string>;
  /** Each stack by its top card: the cards under it, in the order they were put there. */
  piles: ReadonlyMap<string, readonly string[]>;
}
export const NO_STACKS: Stacks = { under: new Map(), piles: new Map() };

/** How far a chain of stacked cards is followed to find the top: farther than any real stack goes. */
const MAX_DEPTH = 64;

/**
 * The stacks on a board. A link counts only while both cards are there and in the same lane, so a card whose top card
 * was deleted or moved stands on its own again (and goes back if that is undone). A card stacked on a card that is in a
 * stack joins that stack. Two people stacking two cards on each other at once makes no stack of either.
 */
export function stacksOf(entries: Iterable<Entry<Item>>, board: Board): Stacks {
  const lane = new Map<string, string>();
  for (const l of board.lanes) for (const c of l.cards) lane.set(c.id, l.lane.id);
  const links = new Map<string, Stack>();
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "stack" || itemProblem(v) !== null || !lane.has(v.card)) continue;
    const was = links.get(v.card);
    if (!was || was.at < v.at || (was.at === v.at && was.onto < v.onto)) links.set(v.card, v);
  }
  if (links.size === 0) return NO_STACKS;
  const topOf = (id: string): string | null => {
    const home = lane.get(id);
    let at = id;
    const seen = new Set([id]);
    for (let i = 0; i < MAX_DEPTH; i++) {
      const next = links.get(at)?.onto;
      if (next === undefined || lane.get(next) !== home) return at;
      if (seen.has(next)) return null;
      seen.add(next);
      at = next;
    }
    return null;
  };
  const under = new Map<string, string>();
  const order = new Map<string, number>();
  for (const [id, link] of links) {
    const top = topOf(id);
    if (top === null || top === id) continue;
    under.set(id, top);
    order.set(id, link.at);
  }
  if (under.size === 0) return NO_STACKS;
  const piles = new Map<string, string[]>();
  for (const [id, top] of under) {
    const pile = piles.get(top);
    if (pile) pile.push(id);
    else piles.set(top, [id]);
  }
  for (const pile of piles.values()) pile.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0));
  return { under, piles };
}

/**
 * A lane's cards as they are drawn with stacks: each stack's top card where the stack stands in the lane, the cards
 * under it only while it is open, right below it, in the order they were stacked.
 */
export function laneWithStacks(cards: readonly CardView[], stacks: Stacks, open: ReadonlySet<string>): readonly CardView[] {
  if (stacks.under.size === 0) return cards;
  const byId = new Map<string, CardView>();
  for (const c of cards) byId.set(c.id, c);
  const out: CardView[] = [];
  for (const c of cards) {
    if (stacks.under.has(c.id)) continue;
    out.push(c);
    const pile = open.has(c.id) ? stacks.piles.get(c.id) : undefined;
    if (pile) for (const id of pile) { const v = byId.get(id); if (v) out.push(v); }
  }
  return out;
}

/** What a stack's top card says about the stack: how many cards are under it, and the votes of all of them. */
export interface StackFacts { more: number; votes: number }
export function stackFacts(top: CardView, pile: readonly string[] | undefined, views: ReadonlyMap<string, CardView>): StackFacts | undefined {
  if (!pile || pile.length === 0) return undefined;
  let votes = top.votes;
  for (const id of pile) votes += views.get(id)?.votes ?? 0;
  return { more: pile.length, votes };
}

/** The words on a stack's button: "2 more like this". */
export const moreLikeThis = (n: number): string => `${n} more like this`;

/** The cards a card can be stacked onto from its menu: other cards on top in its lane, nearest first, a few at most. */
export const STACK_CHOICES = 8;
export function stackChoices(lane: readonly CardView[], card: string, stacks: Stacks, max = STACK_CHOICES): CardView[] {
  const tops = lane.filter((c) => !stacks.under.has(c.id));
  const here = tops.findIndex((c) => c.id === card);
  const others = tops.filter((c) => c.id !== card);
  if (here < 0) return others.slice(0, max);
  // Nearest first: the cards right above and below it in the lane are the likeliest to be about the same thing.
  return others
    .map((c, i) => ({ c, d: Math.abs((i >= here ? i + 1 : i) - here) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.c);
}

/** What is read out once a card goes into a stack or comes out of one. */
export const stackedText = (card: string, onto: string): string => `Stacked ${oneLine(card, 40)} with ${oneLine(onto, 40)}`;
export const unstackedText = (card: string): string => `Took ${oneLine(card, 40)} out of its stack`;
export const spreadText = (n: number): string => (n === 1 ? "Took 1 card out of the stack" : `Took ${n} cards out of the stack`);

/**
 * Each stack's name, by its top card: the newest name kept for a card that is on top of a stack now. A name kept for a
 * card that has no stack under it any more is not shown, and comes back if the stack does.
 */
export function stackNamesOf(entries: Iterable<Entry<Item>>, stacks: Stacks): ReadonlyMap<string, string> {
  if (stacks.piles.size === 0) return NO_NAMES;
  const best = new Map<string, StackName>();
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "stackname" || !stacks.piles.has(v.card) || itemProblem(v) !== null) continue;
    const was = best.get(v.card);
    if (!was || was.at < v.at) best.set(v.card, v);
  }
  if (best.size === 0) return NO_NAMES;
  return new Map([...best].map(([id, v]) => [id, oneLine(v.name, 60)]));
}
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** A stack as the recap names it: its name (or its top card's words), how many cards it holds, and their votes. */
export interface Theme { top: string; name: string; named: boolean; lane: string; cards: number; votes: number }

/** The board's stacks as themes, the ones with the most votes first, then the biggest, then in board order. */
export function themesOf(board: Board, stacks: Stacks, names: ReadonlyMap<string, string>): Theme[] {
  if (stacks.piles.size === 0) return [];
  const out: (Theme & { at: number })[] = [];
  let at = 0;
  for (const l of board.lanes) {
    const views = new Map(l.cards.map((c) => [c.id, c] as const));
    for (const c of l.cards) {
      at++;
      const facts = stackFacts(c, stacks.piles.get(c.id), views);
      if (!facts) continue;
      const name = names.get(c.id);
      out.push({ top: c.id, name: name ?? oneLine(c.card.text, 60), named: name !== undefined, lane: l.lane.title, cards: facts.more + 1, votes: facts.votes, at });
    }
  }
  out.sort((a, b) => b.votes - a.votes || b.cards - a.cards || a.at - b.at);
  return out.map(({ at: _, ...t }) => t);
}

/** The themes as the copied summary gives them: a Themes section, or nothing when there are no stacks. */
export function themesText(themes: readonly Theme[], veiled: boolean): string {
  if (themes.length === 0) return "";
  const lines = themes.map((t) => `- ${t.name} (${t.lane}): ${cardCount(t.cards)}${veiled ? "" : `, ${voteCount(t.votes)}`}`);
  return `\n## Themes\n\n${lines.join("\n")}\n`;
}

/** What is read out once a stack is named, renamed or its name is taken off. */
export const namedText = (name: string): string => `Named the stack ${name}`;
export const unnamedText = "Took the stack's name off";
