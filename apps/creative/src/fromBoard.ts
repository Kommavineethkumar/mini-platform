// The board comes back (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "The board comes back"). A session put on a board
// ("Put on a board") goes on living there: people add stickies to its frames and drag cards from one frame to another. With the
// lab on, Creative asks Canvas what is in the session's frames now (`board`, `work.feedback.canvas` 1.12) and works out what
// changed on the board since, by words, against the session's own cards:
//
// - added: a sticky whose words no card of the session has, and never had on this device. It would come in as a card in the lane
//   its frame is named for (the session's first lane when the frame was renamed to something that is not a lane);
// - moved: a sticky with a card's words in a frame named for another lane than the card's. The card would move there.
//
// What the session had: the words of every card this device has seen in the session (hashed, never the words), so a card someone
// deleted or rewrote here is not offered back from the board. What the person set aside: the sticky (or the move) they chose not to
// bring in, so it is not offered again. Both are kept on this device only (`mini.creative.boardback.v1`), a few sessions' worth.
//
// Pure: the hook and the sheet are BoardBack.tsx.
import { feedbackNoteId, type CollabOp, type CollabRoom, type WorkBoardNote } from "@mini/sdk";
import { cut } from "./cut";
import { untouched, type BroughtCard } from "./lastTime";
import { layoutOf, shownLane } from "./laneItems";
import { LANES, LIMITS, type Card, type Entry, type Item, type Kind, type Lane, type Person } from "./model";

/** Where what this device remembers is kept. */
export const BOARD_BACK_KEY = "mini.creative.boardback.v1";
/** At most this many sessions are remembered, each with this many card words seen and this many things set aside. */
export const BOARD_BACK_LIMITS = { sessions: 20, seen: 600, aside: 200 } as const;
/** Canvas sends at most 300 characters of a note, cut with "…": words are compared on their first 280. */
const COMPARE_CHARS = 280;

/** The words of a card or a note as they are compared: one line, lower case, without the cut mark, the first 280 characters. */
export function wordsKey(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim().replace(/…$/, "").trimEnd().toLowerCase().slice(0, COMPARE_CHARS);
}
/** What is kept of a card's words: a short hash, never the words. */
export const seenKey = (words: string): string => feedbackNoteId("creative.seen", wordsKey(words));
/** A move set aside is that sticky into that lane: moved again elsewhere, it is offered again. */
export const moveKey = (note: string, lane: string): string => `${note}>${lane}`;

export interface BoardBackAdd { note: string; text: string; lane: string; laneTitle: string }
export interface BoardBackMove { key: string; card: string; text: string; from: string; to: string; toTitle: string }
export interface BoardBackPlan { added: BoardBackAdd[]; moved: BoardBackMove[] }
/** A card of the session as compared: its entry id, words and lane. */
export interface BoardBackCard { id: string; text: string; lane: string }
/** What this device remembers of one session. */
export interface BoardBackMemory { seen: ReadonlySet<string>; aside: ReadonlySet<string> }
export const NO_MEMORY: BoardBackMemory = { seen: new Set(), aside: new Set() };

/** The count in words: "2 new cards and 1 card moved", "1 new card", "3 cards moved". */
export function boardBackWords(plan: Pick<BoardBackPlan, "added" | "moved">): string {
  const a = plan.added.length, m = plan.moved.length;
  const added = a ? `${a} new card${a === 1 ? "" : "s"}` : "";
  const moved = m ? `${m} card${m === 1 ? "" : "s"} moved` : "";
  return added && moved ? `${added} and ${moved}` : added || moved;
}

/** The session's own cards, as compared: people's cards only, not one an app wrote. */
export function sessionCardsOf(entries: Iterable<{ id: string; value: unknown }>): BoardBackCard[] {
  const out: BoardBackCard[] = [];
  for (const e of entries) {
    const v = e.value as Partial<Card> | null;
    if (v && v.t === "card" && typeof v.text === "string" && typeof v.lane === "string" && !v.fromApp) out.push({ id: e.id, text: v.text, lane: v.lane });
  }
  return out;
}

/** The session's own cards and lanes as its board has them: a card whose lane was taken off is in the lane that took its cards. */
export function sessionBoardOf(entries: readonly { id: string; value: unknown }[], kind: Kind): { cards: BoardBackCard[]; lanes: readonly Lane[] } {
  const layout = layoutOf(entries as readonly Entry<Item>[], kind);
  return { cards: sessionCardsOf(entries).map((c) => ({ ...c, lane: shownLane(layout, c.lane) })), lanes: layout.lanes };
}

/** What changed on the board, in the order of the session's lanes, each lane's newest last. */
export function boardBackPlan(notes: readonly WorkBoardNote[], cards: readonly BoardBackCard[], kind: Kind, memory: BoardBackMemory = NO_MEMORY, lanes: readonly Lane[] = LANES[kind]): BoardBackPlan {
  const first = lanes[0];
  if (!first) return { added: [], moved: [] };
  const laneOf = new Map(lanes.map((l) => [wordsKey(l.title), l]));
  const pools = new Map<string, BoardBackCard[]>();
  for (const c of cards) { const k = wordsKey(c.text); if (!k) continue; const p = pools.get(k); if (p) p.push(c); else pools.set(k, [c]); }
  const added: BoardBackAdd[] = [], moved: BoardBackMove[] = [];
  const addedWords = new Set<string>();
  // Oldest written first, so the cards that come in keep the order people wrote them on the board.
  for (const n of [...notes].sort((a, b) => a.at - b.at)) {
    const k = wordsKey(n.text);
    if (!k) continue;
    const lane = laneOf.get(wordsKey(n.lane));
    const pool = pools.get(k);
    if (pool?.length) {
      // The same words in the same lane first: two cards alike, one moved, is one move.
      const i = lane ? Math.max(0, pool.findIndex((c) => c.lane === lane.id)) : 0;
      const [card] = pool.splice(i, 1);
      if (card && lane && card.lane !== lane.id && !memory.aside.has(moveKey(n.id, lane.id))) {
        moved.push({ key: moveKey(n.id, lane.id), card: card.id, text: card.text, from: card.lane, to: lane.id, toTitle: lane.title });
      }
      continue;
    }
    if (memory.seen.has(seenKey(n.text)) || memory.aside.has(n.id) || addedWords.has(k)) continue;
    addedWords.add(k);
    const into = lane ?? first;
    added.push({ note: n.id, text: cut(n.text, LIMITS.text), lane: into.id, laneTitle: into.title });
  }
  const order = new Map(lanes.map((l, i) => [l.id, i]));
  const byLane = <T>(at: (x: T) => string) => (a: T, b: T) => (order.get(at(a)) ?? 0) - (order.get(at(b)) ?? 0);
  return { added: added.sort(byLane((x) => x.lane)), moved: moved.sort(byLane((x) => x.to)) };
}

/** The card a sticky comes in as: the same one for everybody, so two people who bring it in at the same moment make one card. */
export const broughtId = (note: string): string => `b:${feedbackNoteId("creative-board", note)}`;

/** The writes that bring in what was picked, and what they made and moved, for the way back (`takeBackOps`). A move goes with the card as
 *  it was read, so words somebody writes on it at the same moment stay. */
export function bringInOps(
  plan: BoardBackPlan, picked: ReadonlySet<string>, current: (id: string) => Item | undefined, by: Person, now: number, idOf: (note: string) => string = broughtId,
): { ops: CollabOp<Item, unknown>[]; added: BroughtCard[]; moved: BoardBackMove[] } {
  const ops: CollabOp<Item, unknown>[] = [], added: BroughtCard[] = [], moved: BoardBackMove[] = [];
  let at = now;
  for (const a of plan.added) {
    if (!picked.has(a.note)) continue;
    const id = idOf(a.note);
    // One millisecond apart, so the new cards keep the board's order in a lane ordered by when cards were written.
    const card: Card = { t: "card", text: a.text, lane: a.lane, by, at: at++ };
    ops.push({ op: "set", id, value: card });
    added.push({ id, card });
  }
  for (const m of plan.moved) {
    if (!picked.has(m.key)) continue;
    const was = current(m.card);
    if (was?.t !== "card" || was.lane !== m.from) continue;
    ops.push({ op: "set", id: m.card, value: { ...was, lane: m.to }, base: was });
    moved.push(m);
  }
  return { ops, added, moved };
}

/** Taking a bring-in back (one step, undo.tsx `restore`): a new card nobody has changed or answered since goes, and a card still in the
 *  lane it was moved to goes back to its own. `kept` counts the ones that stay because of what someone did since. */
export function takeBackOps(r: Pick<CollabRoom<Item, unknown>, "entries" | "get">, done: { added: readonly BroughtCard[]; moved: readonly BoardBackMove[] }, me: string): { ops: CollabOp<Item, unknown>[]; kept: number } {
  // One that somebody else brought in at the same moment is theirs too.
  const mine = done.added.filter((c) => { const v = r.get(c.id)?.value; return v?.t !== "card" || v.by?.id === me; });
  const news = untouched(r, mine, me);
  const ops: CollabOp<Item, unknown>[] = [...news.ops];
  let kept = news.kept + done.added.length - mine.length;
  for (const m of done.moved) {
    const now = r.get(m.card)?.value;
    if (now?.t !== "card") continue;
    if (now.lane === m.to) ops.push({ op: "set", id: m.card, value: { ...now, lane: m.from }, base: now });
    else if (now.lane !== m.from) kept++;
  }
  return { ops, kept };
}

/** What is kept, read strictly: well-formed sessions only, each once, the newest last. */
export function readBoardBack(stored: unknown): Map<string, { seen: string[]; aside: string[] }> {
  const out = new Map<string, { seen: string[]; aside: string[] }>();
  const list = stored && typeof stored === "object" && Array.isArray((stored as { sessions?: unknown }).sessions) ? (stored as { sessions: unknown[] }).sessions : [];
  const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 140).slice(-max) : []);
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    if (typeof o.session !== "string" || !o.session || o.session.length > LIMITS.id) continue;
    out.delete(o.session);
    out.set(o.session, { seen: strings(o.seen, BOARD_BACK_LIMITS.seen), aside: strings(o.aside, BOARD_BACK_LIMITS.aside) });
  }
  return out;
}

/** The kept value with `session` remembered as given, the newest last, a few sessions only. */
export function keepBoardBack(stored: unknown, session: string, seen: Iterable<string>, aside: Iterable<string>): { v: 1; sessions: { session: string; seen: string[]; aside: string[] }[] } {
  const all = readBoardBack(stored);
  all.delete(session);
  all.set(session, { seen: [...new Set(seen)].slice(-BOARD_BACK_LIMITS.seen), aside: [...new Set(aside)].slice(-BOARD_BACK_LIMITS.aside) });
  const sessions = [...all].map(([s, m]) => ({ session: s, ...m })).slice(-BOARD_BACK_LIMITS.sessions);
  return { v: 1, sessions };
}
