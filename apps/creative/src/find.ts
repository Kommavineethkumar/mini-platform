// Find in a session (Labs, `labsFind`, off by default). Everything here is pure: the bar, the board's lights and the
// tests share these functions.
//
// A card matches when every word typed is somewhere in it: its words, who wrote it, its label, or the lane it is in.
// The search forgives the way a person does: case, accents and runs of spaces are ignored. Matches come in reading
// order, lane by lane and top to bottom, the order the eye walks the board in. A card tucked under a closed stack still
// counts, and stepping to it opens the stack it is in, for this person only.
import { LABEL_TEXT, oneLine, writerOf, type Board, type Card } from "./model";
import type { Stacks } from "./stacks";

/** Creative's own Labs switch (manifest setting `labsFind`): only an explicit `true` turns it on. */
export const FIND_SETTING = "labsFind";
export const findLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[FIND_SETTING] === true;

/** The longest search kept; past it the extra letters are dropped. */
export const FIND_MAX = 200;
/** The bar's own name, said on the menu row, the field and the switch. */
export const FIND_LABEL = "Find on the board";

/** Lower case, no accents, every run of spaces one space, trimmed. */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The words of a search, folded, each once, longest first (so "ann anna" lights "anna" once, not twice). */
export function findWords(query: string): string[] {
  const words = [...new Set(foldText(query.slice(0, FIND_MAX)).split(" ").filter(Boolean))];
  return words.sort((a, b) => b.length - a.length);
}

/** Where a found card sits, and what about it matched. */
export interface FindHit {
  id: string;
  /** The lane it is in, by its place on the board and by name. */
  lane: number;
  laneTitle: string;
  /** Who wrote it, as the card says. */
  by: string;
  /** The top card of the stack it is tucked under, when it is in one. */
  top?: string;
  /** True when the card's own words hold the whole search; false when only its writer, label or lane do. */
  inText: boolean;
}

/** What a card is searched by, folded: its words, its writer, its label word and its lane. */
export function hayOf(card: Card, laneTitle: string): string {
  return foldText([card.text, writerOf(card), card.label ? LABEL_TEXT[card.label] : "", laneTitle].join(" "));
}

/** Every card on the board that holds every word of `query`, in reading order: lane by lane, top to bottom. */
export function findHits(board: Board, query: string, stacks?: Stacks): FindHit[] {
  const words = findWords(query);
  if (words.length === 0) return [];
  const hits: FindHit[] = [];
  board.lanes.forEach((l, lane) => {
    for (const c of l.cards) {
      if (!words.every((w) => hayOf(c.card, l.lane.title).includes(w))) continue;
      const text = foldText(c.card.text);
      const top = stacks?.under.get(c.id);
      hits.push({ id: c.id, lane, laneTitle: l.lane.title, by: writerOf(c.card), ...(top ? { top } : {}), inText: words.every((w) => text.includes(w)) });
    }
  });
  return hits;
}

/** A person the search names, with how many of the board's cards they wrote. */
export interface FoundPerson { name: string; cards: number }

/**
 * The people whose name holds the whole search, as writers of cards on the board or as people here now, most cards
 * first. Pressing one searches for their cards. A search of fewer than two letters names nobody: it would name everyone.
 */
export function peopleFound(board: Board, here: readonly string[], query: string): FoundPerson[] {
  const q = foldText(query.slice(0, FIND_MAX));
  if (q.length < 2) return [];
  const count = new Map<string, number>();
  for (const l of board.lanes) for (const c of l.cards) {
    const name = c.card.by?.name;
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  for (const name of here) if (name && !count.has(name)) count.set(name, 0);
  return [...count].filter(([name]) => foldText(name).includes(q)).map(([name, cards]) => ({ name, cards }))
    .sort((a, b) => b.cards - a.cards || a.name.localeCompare(b.name)).slice(0, 3);
}

/**
 * The stretches of `text` (start, end, as string offsets of `text` itself) that a word of the search covers, sorted and
 * never overlapping. Folding can change a letter's length (an accent comes off), so the stretches are found on the
 * folded text and mapped back letter by letter.
 */
export function matchRanges(text: string, query: string): [number, number][] {
  const words = findWords(query);
  if (words.length === 0 || !text) return [];
  // The folded text, letter by letter, and where each folded letter came from in `text`.
  let folded = "";
  const from: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = /\s/.test(ch) ? " " : ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    for (let k = 0; k < f.length; k++) { folded += f[k]; from.push(i); }
    i += ch.length;
  }
  from.push(text.length);
  const spans: [number, number][] = [];
  for (const w of words) {
    let at = folded.indexOf(w);
    while (at !== -1) {
      const end = at + w.length;
      spans.push([from[at] ?? 0, end < from.length - 1 ? from[end] ?? text.length : text.length]);
      at = folded.indexOf(w, end);
    }
  }
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: [number, number][] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

/** Which match to show first: the one in view now if it still matches, else the first. -1 when there is none. */
export function startAt(hits: readonly FindHit[], current: string | null): number {
  if (hits.length === 0) return -1;
  const i = current === null ? -1 : hits.findIndex((h) => h.id === current);
  return Math.max(i, 0);
}

/** The next (1) or previous (-1) match, round the end. */
export const stepAt = (index: number, count: number, dir: 1 | -1): number =>
  count === 0 ? -1 : index < 0 ? (dir === 1 ? 0 : count - 1) : (index + dir + count) % count;

/** The cards that match now and did not a moment ago: someone just wrote them, or changed them to match. */
export function newHits(was: ReadonlySet<string> | null, hits: readonly FindHit[]): string[] {
  if (!was) return [];
  return hits.filter((h) => !was.has(h.id)).map((h) => h.id);
}

/** How many cards match, said in a few words: "3 of 7", "1 card", "No cards match". */
export function countWords(index: number, count: number, typed: boolean): string {
  if (!typed) return "";
  if (count === 0) return "No cards match";
  if (index < 0) return count === 1 ? "1 card" : `${count} cards`;
  return `${index + 1} of ${count}`;
}

/** What the status line says as a match comes into view. */
export function hitSaid(hit: FindHit, index: number, count: number, text: string): string {
  const where = hit.top ? `${hit.laneTitle}, in a stack` : hit.laneTitle;
  return `${index + 1} of ${count}, in ${where}: ${oneLine(text, 60)}${hit.by ? `, by ${hit.by}` : ""}`;
}

/** What the status line says when cards that match land while the bar is open. */
export const landedSaid = (n: number): string => (n === 1 ? "A new card matches" : `${n} new cards match`);

/** How many matches each lane holds, by lane id, for the small count on each lane's heading. */
export function perLane(board: Board, hits: readonly FindHit[]): Map<string, number> {
  const n = new Map<string, number>();
  for (const h of hits) {
    const id = board.lanes[h.lane]?.lane.id;
    if (id) n.set(id, (n.get(id) ?? 0) + 1);
  }
  return n;
}
