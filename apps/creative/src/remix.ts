// Remix (Labs): anyone can take a session into a new one of their own, and the new one keeps saying whose work it grew
// from. Pure but for `writeRemixCards`, which is handed the rooms; RemixLine.tsx draws it and App.tsx starts it.
//
// What a remix copies: the cards people wrote (their words, their label and who wrote them), and nothing else. Votes,
// reactions, stacks, rounds and cards an app wrote stay with the source. The new session's entry in the list carries a
// short credit line (`RemixFrom`), and every remix in the family can be found from that line alone.

import { withRecord } from "./cardRecord";
import { cut } from "./cut";
import type { MiniCollab } from "@mini/sdk";
import {
  LANES,
  LIMITS,
  REMIX_CARDS,
  REMIX_MAKERS,
  type Board,
  type Card,
  type CardView,
  type Entry,
  type Kind,
  type Person,
  type RemixFrom,
  type Item,
  type SessionInfo,
  remixedFrom,
  roomOf,
  sessionProblem,
  SESSION_ID,
  validItem,
} from "./model";
import { roomSettled } from "./trail";

/** The Labs switch, as Creative's settings carry it. Off unless someone turned it on. */
export const remixLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>).labsRemix === true;

// ---------------------------------------------------------------- what comes along

/** Which cards a remix takes along. */
export type Carry = "all" | "liked" | "none";
export const CARRY_TEXT: Record<Carry, { title: string; sentence: string }> = {
  all: { title: "Every card", sentence: "Start from everything they wrote." },
  liked: { title: "The ones people voted for", sentence: "Keep only what the group liked." },
  none: { title: "Just the lanes", sentence: "A clean board of the same kind, with credit kept." },
};

/** A card a person wrote, also one written while names were off. Cards an app wrote stay behind, since no person can be credited for them. */
const personCard = (v: CardView): boolean => (v.card.by !== undefined || v.card.anon === true) && v.card.fromApp === undefined;

/** The cards a person wrote, lane by lane, in the order the board shows them. */
export function writtenCards(board: Board): CardView[] {
  const out: CardView[] = [];
  for (const lane of board.lanes) for (const v of lane.cards) if (personCard(v)) out.push(v);
  return out;
}

/**
 * The choices worth offering for this board. "The ones people voted for" is offered only when votes are visible and
 * some, but not all, cards have them; otherwise it would mean the same as one of the others.
 */
export function carryChoices(board: Board, votesShown: boolean): Carry[] {
  const cards = writtenCards(board);
  if (cards.length === 0) return ["none"];
  const liked = cards.filter((v) => v.votes > 0).length;
  return votesShown && liked > 0 && liked < cards.length ? ["all", "liked", "none"] : ["all", "none"];
}

/** The cards that go along for a choice, up to `REMIX_CARDS`. */
export function cardsToCarry(board: Board, carry: Carry): CardView[] {
  if (carry === "none") return [];
  const cards = writtenCards(board);
  return (carry === "liked" ? cards.filter((v) => v.votes > 0) : cards).slice(0, REMIX_CARDS);
}

/** Everyone who wrote a card on the board, most cards first, then who wrote first. */
export function makersOf(board: Board): Person[] {
  const seen = new Map<string, { who: Person; cards: number; first: number }>();
  for (const v of writtenCards(board)) {
    const who = v.card.by;
    if (!who) continue;
    const m = seen.get(who.id);
    if (m) {
      m.cards++;
      m.first = Math.min(m.first, v.card.at);
    } else seen.set(who.id, { who, cards: 1, first: v.card.at });
  }
  return [...seen.values()].sort((a, b) => b.cards - a.cards || a.first - b.first || a.who.id.localeCompare(b.who.id)).map((m) => m.who);
}

/**
 * The cards of the new session, each with a fresh id. The writer (nobody, for a card written while names were off), the words, the picture, link or file and the label stay, so the people who
 * wrote them are still credited on every card. A remix of the same kind keeps each card's lane, and comes with the session's own lanes (duplicate.ts `copyLanes`); a remix of another
 * kind starts every card in the new kind's first lane, ready to be sorted again.
 */
export function remixCards(views: readonly CardView[], from: Kind, to: Kind, newId: () => string): { id: string; card: Card }[] {
  const first = LANES[to][0]?.id ?? "";
  return views.map((v) => {
    const lane = from === to ? v.card.lane : first;
    const card: Card = { t: "card", text: v.card.text, lane, ...(v.card.by ? { by: v.card.by } : { anon: true }), at: v.card.at, ...(v.card.media ? { media: v.card.media } : {}), ...withRecord(v.card) };
    if (v.card.label) card.label = v.card.label;
    return { id: newId(), card };
  });
}

/** The credit line the new session keeps. */
export function remixFrom(source: { session: string; title: string; kind: Kind }, board: Board, carried: number): RemixFrom {
  const makers = makersOf(board);
  return {
    session: source.session,
    title: cut(source.title, LIMITS.title),
    kind: source.kind,
    makers: makers.slice(0, REMIX_MAKERS),
    people: makers.length,
    cards: Math.min(carried, REMIX_CARDS),
  };
}

export const REMIX_PREFIX = "Remix of ";

/** The title a remix is offered: "Remix of <title>", once, however many times the family has been remixed. */
export function remixTitle(title: string): string {
  const t = title.trim();
  return cut(t.startsWith(REMIX_PREFIX) ? t : `${REMIX_PREFIX}${t}`, LIMITS.title);
}

/**
 * The makers as one phrase: "Asha", "Asha and Ben", "Asha, Ben and Chen", "Asha, Ben and 3 others". The person reading
 * is "you". `people` is how many there were in all, which can be more than the names kept.
 */
export function creditText(makers: readonly Person[], people: number, me?: string): string {
  const names = makers.map((m) => (m.id === me ? "you" : m.name));
  const total = Math.max(people, names.length);
  if (names.length === 0) return total === 0 ? "" : total === 1 ? "one person" : `${total} people`;
  if (total <= 3 && names.length === total) {
    if (names.length === 1) return `${names[0]}`;
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  const shown = names.slice(0, 2);
  const rest = total - shown.length;
  return `${shown.join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/** "6 cards", "1 card", "no cards". */
export const cardCount = (n: number): string => (n === 0 ? "no cards" : n === 1 ? "1 card" : `${n} cards`);

// ---------------------------------------------------------------- the family

/** One session in a family of remixes. A session the list no longer has is kept as a ghost, from its child's credit line. */
export interface FamilyNode {
  id: string;
  title: string;
  kind: Kind;
  /** Who started it; unknown for a ghost. */
  by?: Person;
  at?: number;
  /** How many cards came along from its parent. Absent for the root. */
  carried?: number;
  parent?: string;
  children: string[];
  depth: number;
  /** Where it sits across: leaves take whole steps, a parent sits over the middle of its children. */
  x: number;
  listed: boolean;
}

export interface Family {
  root: string;
  nodes: FamilyNode[];
  /** How many steps across and down the drawing needs. */
  width: number;
  depth: number;
  /** Remixes left out because the family is bigger than the drawing keeps. */
  more: number;
}

export const FAMILY_NODES = 40;
export const FAMILY_DEPTH = 8;

const validEntries = (entries: Iterable<Entry<SessionInfo>>): Map<string, SessionInfo> => {
  const out = new Map<string, SessionInfo>();
  for (const e of entries) {
    if (!SESSION_ID.test(e.id) || sessionProblem(e.value) !== null) continue;
    const from = remixedFrom(e.value);
    out.set(e.id, from && !e.value.from ? { ...e.value, from } : e.value);
  }
  return out;
};

const childrenIndex = (infos: Map<string, SessionInfo>): Map<string, string[]> => {
  const kids = new Map<string, string[]>();
  for (const [id, info] of infos) {
    const p = info.from?.session;
    if (!p || p === id) continue;
    const list = kids.get(p);
    if (list) list.push(id);
    else kids.set(p, [id]);
  }
  const at = (id: string) => infos.get(id)?.at ?? 0;
  for (const list of kids.values()) list.sort((a, b) => at(a) - at(b) || a.localeCompare(b));
  return kids;
};

/** The remixes made straight from a session, oldest first. */
export function remixesOf(entries: Iterable<Entry<SessionInfo>>, session: string): { id: string; info: SessionInfo }[] {
  const infos = validEntries(entries);
  const out: { id: string; info: SessionInfo }[] = [];
  for (const id of childrenIndex(infos).get(session) ?? []) {
    const info = infos.get(id);
    if (info) out.push({ id, info });
  }
  return out;
}

/**
 * The family a session belongs to: up through the sessions it was remixed from to the first one, then down through
 * every remix of that one. Null when the session was never remixed and is no remix itself.
 */
export function familyOf(entries: Iterable<Entry<SessionInfo>>, focus: string, maxNodes = FAMILY_NODES, maxDepth = FAMILY_DEPTH): Family | null {
  const infos = validEntries(entries);
  const kids = childrenIndex(infos);
  const here = infos.get(focus);
  if (!here?.from && !kids.has(focus)) return null;

  // Up to the first session. A loop, which only a hand-made entry could make, stops where it repeats.
  let root = focus;
  let ghost: RemixFrom | undefined;
  const seenUp = new Set([focus]);
  for (let steps = 0; steps < 64; steps++) {
    const info = infos.get(root);
    const from = info?.from;
    if (!from || seenUp.has(from.session)) break;
    seenUp.add(from.session);
    if (!infos.has(from.session)) {
      ghost = from;
      root = from.session;
      break;
    }
    root = from.session;
  }

  const nodes = new Map<string, FamilyNode>();
  const rootInfo = infos.get(root);
  // A first session the list no longer has is named from its remix's credit line; one never listed at all (a session
  // opened before the list caught up) is named plainly.
  const named = rootInfo ?? ghost ?? { title: "This session", kind: "brainstorm" as Kind };
  nodes.set(root, { id: root, title: named.title, kind: named.kind, ...(rootInfo ? { by: rootInfo.by, at: rootInfo.at } : {}), children: [], depth: 0, x: 0, listed: !!rootInfo });

  // Down, a generation at a time, keeping the path to the focus even when the family is big.
  const keep = new Set(seenUp);
  let more = 0;
  let level = [root];
  for (let depth = 1; level.length > 0; depth++) {
    const next: string[] = [];
    for (const p of level) {
      for (const id of kids.get(p) ?? []) {
        if (nodes.has(id)) continue;
        if (depth > maxDepth || (nodes.size >= maxNodes && !keep.has(id))) {
          more++;
          continue;
        }
        const info = infos.get(id);
        const parent = nodes.get(p);
        if (!info || !parent) continue;
        nodes.set(id, { id, title: info.title, kind: info.kind, by: info.by, at: info.at, carried: info.from?.cards, parent: p, children: [], depth, x: 0, listed: true });
        parent.children.push(id);
        next.push(id);
      }
    }
    level = next;
  }

  // Leaves take whole steps across; a parent sits over the middle of its first and last child.
  let slot = 0;
  let deepest = 0;
  const place = (id: string): number => {
    const n = nodes.get(id);
    if (!n) return 0;
    deepest = Math.max(deepest, n.depth);
    if (n.children.length === 0) n.x = slot++;
    else {
      const xs = n.children.map(place);
      n.x = ((xs[0] ?? 0) + (xs[xs.length - 1] ?? 0)) / 2;
    }
    return n.x;
  };
  place(root);
  return { root, nodes: [...nodes.values()], width: Math.max(1, slot), depth: deepest + 1, more };
}

/** The sessions from one up to the first, itself included. */
export function pathUp(family: Family, id: string): string[] {
  const byId = new Map(family.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  for (let n = byId.get(id); n && out.length <= family.nodes.length; n = n.parent ? byId.get(n.parent) : undefined) out.push(n.id);
  return out;
}

/** How long a new remix by someone else counts as news on the session it came from. */
export const FRESH_MS = 2 * 60_000;

/** The newest remix of this session that someone else made in the last `FRESH_MS`, if any. */
export function freshRemix(entries: Iterable<Entry<SessionInfo>>, session: string, me: string, now: number): { id: string; info: SessionInfo } | null {
  let best: { id: string; info: SessionInfo } | null = null;
  for (const r of remixesOf(entries, session)) {
    if (r.info.by.id === me || now - r.info.at > FRESH_MS || r.info.at > now + FRESH_MS) continue;
    if (!best || r.info.at > best.info.at) best = r;
  }
  return best;
}

/** Writes the carried cards into the new session's room. Throws when the room cannot be opened or written. */
export async function writeRemixCards(collab: MiniCollab, session: string, cards: readonly { id: string; card: Card }[]): Promise<void> {
  if (cards.length === 0 || !SESSION_ID.test(session)) return;
  const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
  try {
    await roomSettled(room as never);
    if (room.readOnly) throw new Error("You can only view sessions here.");
    await room.batch(cards.map((c) => ({ op: "set" as const, id: c.id, value: c.card })));
  } finally {
    room.close();
  }
}
