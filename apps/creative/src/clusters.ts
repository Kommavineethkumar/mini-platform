// Find groups (part of the Sort together lab, hands.ts): the board reads its own cards and offers the groups it sees,
// each with a name, for one press to stack. Nothing leaves the device and nothing is guessed from outside the board:
// cards share a group when they share a word that means something here (a word in every card of a lane says nothing
// about which go together). A card already in a stack brings its stack with it, and a stack that has a name keeps it.
import type { Board, CardView, Item, Person, Stack, StackName } from "./model";
import { STACK_NAME_MAX, oneLine, stackId, stackNameId } from "./model";
import type { Stacks } from "./stacks";

/** Words too common to say what a card is about. */
const STOP = new Set(
  ("the and for with that this from into onto over under about after before then than when what which who whom whose why how " +
    "are was were been being have has had having does did doing will would could should shall might must can may " +
    "our ours your yours their theirs them they she her hers him his its it's you we us me my mine i'm we're you're " +
    "not but nor yet also just only very more most less least much many some any all each every both few other such " +
    "own same too out off one two three get got make made let lets like use used using need needs want wants way ways " +
    "thing things lot lots new old good better best idea ideas maybe try there here where these those").split(" "),
);

/** A word cut down to its stem: plurals and the commonest endings, so "teams", "teaming" and "team" meet. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith("es") && /(?:ch|sh|x|ss|zz)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ed")) w = w.slice(0, -2);
  return w;
}

/** A card's words that could name a theme: each stem once, with the word as it was first written. */
export function wordsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)) {
    const as = m[0].replace(/['’-]+$/, "");
    const low = as.toLowerCase().replace(/’/g, "'");
    if (low.length < 3 || STOP.has(low) || /^\d+$/.test(low)) continue;
    const s = stem(low.replace(/'s$/, ""));
    if (s.length < 3 || out.has(s)) continue;
    out.set(s, as);
  }
  return out;
}

/** A group the board offers: the card it gathers onto, the cards (and stacks) that go under it, and its name. */
export interface Found {
  key: string;
  lane: string;
  /** The card on top once grouped: an existing stack's top when the group takes one in. */
  top: string;
  /** The cards and stack tops that go onto `top`, in board order. */
  joins: readonly string[];
  /** Every card that ends up in the group, `top` first. */
  cards: readonly string[];
  name: string;
  /** True when `name` is a stack's own name already, so grouping does not write one. */
  named: boolean;
}

/** At most this many groups are offered at once: more is a chore, not a help. */
export const FOUND_MAX = 6;

interface Unit { id: string; at: number; view: CardView; cards: readonly string[]; words: Map<string, string>; pile: number }

/**
 * The groups worth offering on a board: per lane, the words shared by two cards or more (and not by nearly all of
 * them), the most widely shared first, each taking the cards no earlier word took. Two words that start the same and
 * are four letters or more ("hack", "hackathon") count as one.
 */
export function findGroups(board: Board, stacks: Stacks, names: ReadonlyMap<string, string>, max = FOUND_MAX): Found[] {
  const out: (Found & { size: number; order: number })[] = [];
  let order = 0;
  for (const l of board.lanes) {
    const views = new Map(l.cards.map((c) => [c.id, c] as const));
    const units: Unit[] = [];
    for (const c of l.cards) {
      if (stacks.under.has(c.id)) continue;
      const pile = stacks.piles.get(c.id) ?? [];
      const words = new Map<string, string>();
      for (const id of [c.id, ...pile]) {
        const v = views.get(id);
        if (!v) continue;
        for (const [s, as] of wordsOf(v.card.text)) if (!words.has(s)) words.set(s, as);
      }
      units.push({ id: c.id, at: order++, view: c, cards: [c.id, ...pile], words, pile: pile.length });
    }
    if (units.length < 2) continue;
    // One spelling per family of words: a stem that starts with a shorter stem of four letters or more is that stem.
    const all = [...new Set(units.flatMap((u) => [...u.words.keys()]))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
    const root = new Map<string, string>();
    for (const s of all) {
      const short = s.length > 4 ? all.find((r) => r.length >= 4 && r.length < s.length && s.startsWith(r)) : undefined;
      root.set(s, short ? (root.get(short) ?? short) : s);
    }
    const said = new Map<string, string>();
    const has = new Map<string, Set<Unit>>();
    for (const u of units) {
      for (const [s, as] of u.words) {
        const r = root.get(s) ?? s;
        if (!has.has(r)) has.set(r, new Set());
        has.get(r)?.add(u);
        // The theme reads as the shortest way the board wrote it.
        const was = said.get(r);
        if (was === undefined || as.length < was.length) said.set(r, as);
      }
    }
    const most = units.length <= 3 ? units.length : Math.ceil(units.length * 0.7);
    const themes = [...has].filter(([, us]) => us.size >= 2 && us.size <= most)
      .sort(([a, x], [b, y]) => y.size - x.size || b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
    const taken = new Set<Unit>();
    for (const [r, us] of themes) {
      const members = [...us].filter((u) => !taken.has(u)).sort((a, b) => a.at - b.at);
      if (members.length < 2) continue;
      for (const u of members) taken.add(u);
      // The top: a named stack, else the biggest stack, else the card with the most votes, else the first.
      const top = [...members].sort((a, b) =>
        Number(names.has(b.id)) - Number(names.has(a.id)) || b.pile - a.pile || b.view.votes - a.view.votes || a.at - b.at)[0];
      if (!top) continue;
      const own = names.get(top.id);
      const name = own ?? themeName(r, said.get(r) ?? r, top, members, root);
      out.push({
        key: `${l.lane.id}:${r}`, lane: l.lane.id, top: top.id,
        joins: members.filter((u) => u !== top).map((u) => u.id),
        cards: [top.id, ...top.cards.slice(1), ...members.filter((u) => u !== top).flatMap((u) => u.cards)],
        name, named: own !== undefined, size: members.reduce((n, u) => n + u.cards.length, 0), order: top.at,
      });
    }
  }
  out.sort((a, b) => b.size - a.size || a.order - b.order);
  return out.slice(0, max).map(({ size: _, order: __, ...f }) => f);
}

/**
 * A theme's name: the words every card in the group shares, two at most, read in the order the top card has them
 * ("Team lunch"), and as the board most briefly wrote the theme's own word.
 */
function themeName(r: string, as: string, top: Unit, members: readonly Unit[], root: ReadonlyMap<string, string>): string {
  const shared: string[] = [];
  for (const [s, w] of top.words) {
    const o = root.get(s) ?? s;
    if (shared.length >= 2) break;
    if (o === r) { shared.push(as); continue; }
    if (members.every((u) => [...u.words.keys()].some((k) => (root.get(k) ?? k) === o))) shared.push(w);
  }
  if (!shared.includes(as)) shared.splice(0, shared.length, as);
  const words = shared.map((w, i) => (i === 0 ? w : w.toLowerCase())).join(" ");
  return oneLine(words.charAt(0).toUpperCase() + words.slice(1), STACK_NAME_MAX);
}

/** The writes that make a group: each card that joins goes onto the top, with the cards of its own stack, and the name. */
export function groupWrites(f: Found, stacks: Stacks, by: Person, at: number): { id: string; value: Item }[] {
  const out: { id: string; value: Item }[] = [];
  for (const j of f.joins) {
    for (const card of [j, ...(stacks.piles.get(j) ?? [])]) {
      const value: Stack = { t: "stack", card, onto: f.top, by, at };
      out.push({ id: stackId(card), value });
    }
  }
  if (!f.named && f.name) {
    const value: StackName = { t: "stackname", card: f.top, name: f.name, by, at };
    out.push({ id: stackNameId(f.top), value });
  }
  return out;
}

/** What is read out once groups are made. */
export const groupedText = (groups: readonly Found[]): string => {
  const [one] = groups;
  if (groups.length === 1 && one) return `Grouped ${one.cards.length} cards as ${one.name}`;
  return `Made ${groups.length} groups`;
};
/** The words on the notice that offers the groups back. */
export const foundText = (n: number): string => (n === 0 ? "No groups to find yet" : n === 1 ? "1 group found" : `${n} groups found`);

/** What a screen reader hears after "Open all stacks" and "Close all stacks". */
export const unfoldedText = (n: number): string => (n === 1 ? "Opened 1 stack" : `Opened ${n} stacks`);
export const foldedText = (n: number): string => (n === 1 ? "Closed 1 stack" : `Closed ${n} stacks`);
