// Idea maps (Labs): people draw links between cards, so a board of separate notes becomes a map of how the ideas hang
// together ("this leads to that", "this needs that"). A link is a relation of its own, beside stacks: a stack says two
// cards are much the same, a link says how two different cards are tied. What is Mini's own: a link is drawn by pulling a
// thread out of a card's edge and letting go on another card (or from the card's menu, with the keyboard), the line
// follows both cards wherever they go (another lane, a vote that reorders the lane, a stack, scrolling), a link someone
// else makes draws itself on in their colour, a few everyday words name a link in one press, and the whole map can be
// laid out tidily in one move (see mapLayout).
import { oneLine, type Board, type CardLink, type CardView, type Entry, type Item, itemProblem } from "./model";
import type { Stacks } from "./stacks";

/** Creative's own Labs switch, in its manifest (default off). */
export const LINKS_SETTING = "labsLinks";
/** The lab is on only when the setting is exactly `true`. */
export function linksLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LINKS_SETTING] === true;
}

/** The words a link can be named with in one press: the ties people draw on a wall most often. */
export const LINK_WORDS = ["leads to", "because", "needs", "goes with", "blocks", "instead of"] as const;
/** The longest name a link can have: a few words on a line, not a sentence. */
export { LINK_LABEL_MAX } from "./model";

/** A link as the board draws it: the two cards it joins on the board right now (a card in a closed stack is drawn by its top card). */
export interface LinkView {
  id: string;
  from: string;
  to: string;
  /** The cards the line is drawn between: `from` and `to`, or the top of the closed stack each is in. */
  a: string;
  b: string;
  label?: string;
  by: CardLink["by"];
  at: number;
}

/**
 * The links on a board: one per pair of cards (the newest, if two people linked the same pair at once), only while both
 * cards are there. A link to a card in a closed stack is drawn to the stack's top card; a link inside one stack is not
 * drawn, and two links that land on the same pair of shown cards are drawn once (the newest). Oldest first, so the newest
 * line is drawn on top.
 */
export function linksOf(entries: Iterable<Entry<Item>>, board: Board, stacks?: Stacks, open?: ReadonlySet<string>): LinkView[] {
  const here = new Set<string>();
  for (const l of board.lanes) for (const c of l.cards) here.add(c.id);
  const best = new Map<string, LinkView>();
  const shown = (id: string): string => {
    const top = stacks?.under.get(id);
    return top !== undefined && !open?.has(top) ? top : id;
  };
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "link" || itemProblem(v) !== null || !here.has(v.from) || !here.has(v.to)) continue;
    const a = shown(v.from), b = shown(v.to);
    if (a === b) continue;
    const pair = pairKey(a, b);
    const was = best.get(pair);
    if (was && (was.at > v.at || (was.at === v.at && was.id > e.id))) continue;
    best.set(pair, { id: e.id, from: v.from, to: v.to, a, b, ...(v.label ? { label: v.label } : {}), by: v.by, at: v.at });
  }
  return [...best.values()].sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

const pairKey = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/** Each card's links, by card id: who it is tied to on the board now. */
export function linkedTo(links: readonly LinkView[]): ReadonlyMap<string, readonly LinkView[]> {
  const out = new Map<string, LinkView[]>();
  for (const l of links) {
    for (const id of [l.a, l.b]) {
      const list = out.get(id);
      if (list) list.push(l);
      else out.set(id, [l]);
    }
  }
  return out;
}

/** The link between two cards, either way round, if there is one. */
export function linkBetween(links: readonly LinkView[], x: string, y: string): LinkView | undefined {
  return links.find((l) => (l.from === x && l.to === y) || (l.from === y && l.to === x) || (l.a === x && l.b === y) || (l.a === y && l.b === x));
}

/** A link's name, cleaned: one line, a few words, or nothing. */
export function cleanLabel(text: string | null | undefined, max = 40): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The cards a card can be linked to from its menu: the ones it is already linked to first (pressing one takes the link off),
 * then the cards in other lanes, then the rest of its own lane, each in board order. A card in a closed stack is offered
 * by its top card only.
 */
export function linkChoices(board: Board, from: string, links: readonly LinkView[], stacks?: Stacks): { linked: CardView[]; others: CardView[] } {
  const linkedIds = new Set<string>();
  for (const l of links) {
    if (l.from === from || l.a === from) linkedIds.add(l.b === from ? l.a : l.b);
    else if (l.to === from || l.b === from) linkedIds.add(l.a);
  }
  const home = board.lanes.find((l) => l.cards.some((c) => c.id === from))?.lane.id;
  const linked: CardView[] = [], away: CardView[] = [], near: CardView[] = [];
  for (const l of board.lanes) {
    for (const c of l.cards) {
      if (c.id === from || stacks?.under.has(c.id)) continue;
      if (linkedIds.has(c.id)) linked.push(c);
      else (l.lane.id === home ? near : away).push(c);
    }
  }
  return { linked, others: [...away, ...near] };
}

// ---------------------------------------------------------------- words

/** What is read out once a link is made, named or taken off. */
export const linkedText = (from: string, to: string): string => `Connected ${oneLine(from, 40)} to ${oneLine(to, 40)}`;
export const unlinkedText = (from: string, to: string): string => `Took the link between ${oneLine(from, 40)} and ${oneLine(to, 40)} off`;
export const namedLinkText = (label: string): string => (label ? `Named the link ${label}` : "Took the link's name off");
export const turnedText = "Turned the link around";
export const alreadyText = "These cards are already connected";
/** A link said in words, for its button and the copied summary: "Faster sign-up leads to More people stay". */
export function linkWords(l: Pick<LinkView, "from" | "to" | "label">, text: (id: string) => string | undefined, max = 40): string {
  const from = oneLine(text(l.from) ?? "", max), to = oneLine(text(l.to) ?? "", max);
  return l.label ? `${from} ${l.label} ${to}` : `${from}, connected to ${to}`;
}
/** How many links a card has, for the line read out on it. */
export const linkCount = (n: number): string => (n === 1 ? "1 link" : `${n} links`);

/** The board's links as the copied summary gives them: a Connections section, or nothing when there are none. */
export function linksText(links: readonly LinkView[], text: (id: string) => string | undefined): string {
  if (links.length === 0) return "";
  const lines = links.map((l) => {
    const from = oneLine(text(l.from) ?? "", 60), to = oneLine(text(l.to) ?? "", 60);
    return `- ${from} → ${l.label ? `${l.label} → ` : ""}${to}`;
  });
  return `\n## Connections\n\n${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- tidy map layout

/** Where a card stands on the tidy map: its column (how far down the chain of links it is) and its row in that column. */
export interface MapSpot { col: number; row: number }
export interface MapLayout {
  /** Each linked card's place. Groups of cards that are linked to each other stand one under another. */
  spots: ReadonlyMap<string, MapSpot>;
  cols: number;
  rows: number;
  /** Cards with no link, in board order: kept to one side, ready to be pulled into the map. */
  loose: readonly string[];
}

/**
 * A tidy layout of the map, the same for everyone who looks at the same links: cards flow left to right along their links
 * (a card stands one column after the furthest card that leads to it; a loop is cut at the link that closes it), the cards
 * of a column are ordered to keep lines short and straight (a few sweeps of the average place of their neighbours), and
 * each group of linked cards gets its own band of rows, the biggest group first.
 */
export function mapLayout(order: readonly string[], links: readonly Pick<LinkView, "a" | "b">[]): MapLayout {
  const place = new Map(order.map((id, i) => [id, i] as const));
  const out = new Map<string, string[]>(), into = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, v: string) => { const l = m.get(k); if (l) { if (!l.includes(v)) l.push(v); } else m.set(k, [v]); };
  for (const l of links) {
    if (!place.has(l.a) || !place.has(l.b) || l.a === l.b) continue;
    add(out, l.a, l.b);
    add(into, l.b, l.a);
  }
  const byPlace = (x: string, y: string) => (place.get(x) ?? 0) - (place.get(y) ?? 0);
  const linked = order.filter((id) => out.has(id) || into.has(id));
  const loose = order.filter((id) => !out.has(id) && !into.has(id));

  // Groups: cards joined by links either way.
  const group = new Map<string, number>();
  const groups: string[][] = [];
  for (const id of linked) {
    if (group.has(id)) continue;
    const g: string[] = [];
    const stack = [id];
    group.set(id, groups.length);
    while (stack.length) {
      const at = stack.pop() as string;
      g.push(at);
      for (const n of [...(out.get(at) ?? []), ...(into.get(at) ?? [])]) if (!group.has(n)) { group.set(n, groups.length); stack.push(n); }
    }
    groups.push(g.sort(byPlace));
  }
  groups.sort((x, y) => y.length - x.length || byPlace(x[0] as string, y[0] as string));

  const spots = new Map<string, MapSpot>();
  let rowBase = 0, cols = 0;
  for (const g of groups) {
    // Cut loops: a depth-first walk from the earliest cards keeps only links that go forward in the walk.
    const state = new Map<string, 1 | 2>();
    const fwd = new Map<string, string[]>();
    const walk = (id: string) => {
      state.set(id, 1);
      for (const n of [...(out.get(id) ?? [])].sort(byPlace)) {
        const s = state.get(n);
        if (s === 1) continue; // closes a loop
        add(fwd, id, n);
        if (s === undefined) walk(n);
      }
      state.set(id, 2);
    };
    const starts = g.filter((id) => !(into.get(id)?.length));
    for (const id of [...starts, ...g]) if (!state.has(id)) walk(id);
    // Columns: the longest chain of forward links leading to each card.
    const col = new Map<string, number>();
    const colOf = (id: string, seen: Set<string>): number => {
      const known = col.get(id);
      if (known !== undefined) return known;
      if (seen.has(id)) return 0;
      seen.add(id);
      let c = 0;
      for (const p of g) if (fwd.get(p)?.includes(id)) c = Math.max(c, colOf(p, seen) + 1);
      col.set(id, c);
      return c;
    };
    for (const id of g) colOf(id, new Set());
    const width = Math.max(...g.map((id) => col.get(id) ?? 0)) + 1;
    const columns: string[][] = Array.from({ length: width }, () => []);
    for (const id of g) columns[col.get(id) ?? 0]?.push(id);
    // Order within a column by the average row of its neighbours, a few sweeps each way, ties by board order.
    const rowOf = new Map<string, number>();
    const setRows = () => { for (const c of columns) for (const [i, id] of c.entries()) rowOf.set(id, i); };
    setRows();
    const near = (id: string, side: "in" | "out") => (side === "in" ? into : out).get(id)?.filter((n) => group.get(n) === group.get(id)) ?? [];
    for (let sweep = 0; sweep < 4; sweep++) {
      const side = sweep % 2 === 0 ? "in" : "out";
      const range = side === "in" ? columns.slice(1) : columns.slice(0, -1).reverse();
      for (const c of range) {
        const score = new Map(c.map((id) => {
          const ns = near(id, side).filter((n) => rowOf.has(n));
          return [id, ns.length ? ns.reduce((s, n) => s + (rowOf.get(n) ?? 0), 0) / ns.length : (rowOf.get(id) ?? 0)] as const;
        }));
        c.sort((x, y) => (score.get(x) ?? 0) - (score.get(y) ?? 0) || byPlace(x, y));
        setRows();
      }
    }
    const height = Math.max(...columns.map((c) => c.length));
    for (const [ci, c] of columns.entries()) {
      for (const [ri, id] of c.entries()) spots.set(id, { col: ci, row: rowBase + ri + Math.floor((height - c.length) / 2) });
    }
    rowBase += height;
    cols = Math.max(cols, width);
  }
  return { spots, cols, rows: rowBase, loose };
}

// ---------------------------------------------------------------- someone else connecting, live

/** The key a window shares, beside a live session's own signal, while its person is drawing a link. */
export const LINK_KEY = "link";
/** How long a peer's thread stays drawn without news from them, in case their window went quiet mid-pull. */
export const PEER_PULL_MS = 12_000;
export interface PeerPull { from: string; over: string | null; at: number }

/** A peer's shared pull, or null when what they share is not one. */
export function pullOf(live: Readonly<Record<string, unknown>> | null | undefined): PeerPull | null {
  const p = live?.[LINK_KEY];
  if (!p || typeof p !== "object") return null;
  const { from, over, at } = p as { from?: unknown; over?: unknown; at?: unknown };
  const ok = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;
  if (!ok(from) || !(over === null || ok(over)) || over === from) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return { from, over, at };
}

export const connectingText = (name: string): string => `${oneLine(name, 24)} is connecting`;
