// Waiting for you: what a row on the list of sessions says is new or waits in that session, in one short line at most. The most
// personal thing comes first and is the only one said:
//
//     Ben mentioned you                  a comment (Comment pins, Labs) not read on this device, nor answered since
//     Asha asked you to look at 2 things until you answered them (askLook.ts)
//     2 answers in since you looked      from people you asked to look
//     Your question was answered         since you last had the session open
//     2 questions open                   asked by others, or by Builder, and not answered by anyone
//     4 new cards since you looked       written by others
//     3 decided, 5 actions               what it came to, quietly, when nothing above waits there (`resultOf`)
//     12 cards                           when it has come to nothing yet
//
// What you wrote yourself never counts. A line never quotes a card. When you last had a session open is kept on this device
// (`markLooked`); a trace you left from another one, a card, a vote or an answer of yours, moves that on.
//
// The newest few sessions are read (`readWaiting`) as feedbackLink.ts reads them: each room opened with presence off, so nobody is
// shown in it, and closed again; two at a time, and never while the list is out of sight. A session that cannot be read says
// nothing. Pure but for `readWaiting`, which is handed the rooms.
import type { MiniCollab } from "@mini/sdk";
import { openIn, questionsOf } from "./answers";
import { lastSeen } from "./catchUp";
import { onDevice } from "./kept";
import type { Landing } from "./landing";
import { answersSince, answersText, askedText, looksOf } from "./askLook";
import { boardOf, isTask, roomOf, validItem, type Entry, type Item, type Kind, type Listed, type SessionList } from "./model";
import { pinsRoomOf, readSeen, threadsOf, validPin, type PinEntry, type PinItem } from "./pins";
import { ME } from "./rooms";
import { downOf, roundOf, withoutDown } from "./round";
import { roomSettled } from "./trail";

/** At most this many sessions are read, the newest. */
export const WAITING_SESSIONS = 8;
/** How many are read at the same time. */
const AT_ONCE = 2;

/** The line, and where in the session it is about, when that is one place (landing.ts). */
export interface Waiting { text: string; to?: Landing; /** Nothing waits: the line says what the session came to. */ quiet?: true }

export interface WaitingIn {
  entries: readonly Entry<Item>[];
  /** The session's comments; none while Comment pins is off. */
  pins?: readonly PinEntry<unknown>[];
  /** When this person last read each thread, on this device. */
  read?: Readonly<Record<string, number>>;
  kind: Kind; me: string;
  /** When this person last had the session open on this device, or null. */
  looked: number | null;
  now: number;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** When this person was last in the session: open on this device, or the latest thing they wrote there. Null: never. */
function lastThere(entries: readonly Entry<Item>[], me: string, looked: number | null): number | null {
  let at = looked;
  for (const { value } of entries) {
    if (value.t === "asklook" && value.to.id === me && value.answer && (at === null || value.answer.at > at)) at = value.answer.at;
    // Someone's action brought in from last time carries their name, but they may not have been here yet.
    if (!("by" in value) || value.by?.id !== me || (value.t === "card" && value.last)) continue;
    const wrote = Math.max(value.at, value.t === "answer" ? value.edited ?? 0 : 0);
    if (at === null || wrote > at) at = wrote;
  }
  return at;
}

/** The newest comment that mentions this person, unread, in an open thread they have not written in since. */
function mention(pins: readonly PinEntry<unknown>[], me: string, read: Readonly<Record<string, number>>): Waiting | null {
  let best: { at: number; name: string; to: Landing } | null = null;
  for (const t of threadsOf(pins, me, read)) {
    if (t.done || !t.forMe) continue;
    const wrote = Math.max(read[t.id] ?? 0, ...t.messages.filter((m) => m.by.id === me).map((m) => m.at));
    for (const m of t.messages) {
      if (m.by.id === me || m.at <= wrote || !m.to.some((p) => p.id === me) || (best && best.at >= m.at)) continue;
      best = { at: m.at, name: m.by.name, to: { pin: t.id, on: t.on } };
    }
  }
  return best && { text: `${best.name} mentioned you`, to: best.to };
}

/** What waits in one session for this person; null when nothing does. */
export function waitingIn({ entries, pins = [], read = {}, kind, me, looked, now }: WaitingIn): Waiting | null {
  const mentioned = mention(pins, me, read);
  if (mentioned) return mentioned;
  const since = lastThere(entries, me, looked);
  // Cards face down in a writing round (Labs) are not read yet by anyone but their writer: no question of theirs is open.
  const up = withoutDown([...entries], downOf(entries, roundOf(entries), me, now));
  const looks = looksOf(up, me), first = looks.mine[0]?.value;
  if (first) return { text: askedText(looks.mine), ...(first.card ? { to: { card: first.card } } : {}) };
  const came = since === null ? [] : answersSince(looks, me, since), seen = came.find((l) => l.value.card)?.value.card;
  if (came.length) return { text: answersText(came.length), ...(seen ? { to: { card: seen } } : {}) };
  const q = questionsOf(up, kind, me);
  const cards = entries.filter((e): e is Entry<Extract<Item, { t: "card" }>> => e.value.t === "card");
  const answered: { card: string; at: number }[] = [];
  for (const { id, value } of cards) {
    if (value.by?.id !== me || !q.asks.has(id)) continue;
    const at = Math.max(0, ...(q.answers.get(id) ?? []).filter((a) => !a.mine).map((a) => a.value.at));
    if (since !== null && at > since) answered.push({ card: id, at });
  }
  const newest = answered.sort((a, b) => b.at - a.at)[0];
  if (newest) return { text: answered.length === 1 ? "Your question was answered" : `${answered.length} of your questions were answered`, to: { card: newest.card } };
  const theirs = cards.filter((e) => e.value.by?.id !== me).sort((a, b) => a.value.at - b.value.at);
  const open = openIn(q, theirs), ask = theirs.find((e) => openIn(q, [e]) > 0);
  if (ask) return { text: count(open, "question open", "questions open"), to: { card: ask.id } };
  const fresh = since === null ? 0 : theirs.filter((e) => e.value.at > since).length;
  if (fresh > 0) return { text: `${count(fresh, "new card", "new cards")} since you looked` };
  // Cards still face down are nobody's result yet.
  const result = resultOf(up, kind, me);
  return result ? { text: result, quiet: true } : null;
}

/** What a session came to, in one short line: "3 decided, 5 actions", "4 actions", "2 done, 3 to build", "4 to change, 6 work well";
 *  how many cards it has when none of its lanes says so yet, and null when it has none. */
export function resultOf(entries: readonly Entry<Item>[], kind: Kind, me: string): string | null {
  const board = boardOf(entries, kind, me);
  if (board.cards === 0) return null;
  const lane = (id: string) => board.lanes.find((l) => l.lane.id === id)?.cards ?? [];
  // On a brainstorm, a decision that asks for something is a decision: it is counted once.
  const actions = board.lanes.reduce((n, { lane: l, cards }) => n + (kind === "brainstorm" && l.id === "decided" ? 0 : cards.filter((c) => isTask(l, c.card)).length), 0);
  const n = (many: number, words: string) => (many > 0 ? `${many} ${words}` : "");
  const said = {
    meeting: [n(actions, actions === 1 ? "action" : "actions")],
    brainstorm: [n(lane("decided").length, "decided"), n(actions, actions === 1 ? "action" : "actions")],
    build: [n(lane("done").length, "done"), n(lane("doing").length, "being built"), n(lane("todo").length, "to build")],
    review: [n(lane("change").length, "to change"), n(lane("question").length, lane("question").length === 1 ? "question" : "questions"), n(lane("good").length, lane("good").length === 1 ? "works well" : "work well")],
  }[kind].filter(Boolean).slice(0, 2);
  return said.join(", ") || count(board.cards, "card", "cards");
}

// ------------------------------------------------------------------ when this person last looked

const KEY = (scope: string, session: string) => `creative.looked.${scope}.${session}`;
/** When this person last had the session open on this device (Catch up, Labs, may have kept it too), or null. */
export function lookedAt(scope: string, session: string): number | null {
  const own = Number(onDevice.getItem(KEY(scope, session)));
  return Math.max(Number.isFinite(own) ? own : 0, lastSeen(scope, session) ?? 0) || null;
}
export function markLooked(scope: string, session: string, at = Date.now()): void {
  onDevice.setItem(KEY(scope, session), String(Math.round(at)));
}

// ------------------------------------------------------------------ reading

/** The sessions worth reading: the ones on now, then the newest, by when they started or were made. */
export function newestSessions(list: SessionList, now: number, max = WAITING_SESSIONS): Listed[] {
  const when = (r: Listed) => (r.starts !== undefined && r.starts <= now ? r.starts : r.at);
  return [...list.now, ...[...list.next, ...list.earlier].sort((a, b) => when(b) - when(a) || a.session.localeCompare(b.session))].slice(0, max);
}

export interface WaitingPane {
  collab: MiniCollab | undefined;
  /** The workspace the list is of: a room of any other is left alone. */
  scope: string;
  /** Comment pins (Labs) is on, so mentions are read too. */
  pins: boolean;
  /** Reading stops here: the list went out of sight, or is gone. */
  stop: () => boolean;
}

async function entriesOf<T>(pane: WaitingPane, name: string, validate: (id: string, v: unknown) => string | null) {
  if (!pane.collab) return null;
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    // Presence off: looking at the list must never show this person in a session.
    room = await pane.collab.room<T, unknown>(name, { validate, presenceMs: 0 });
    if (room.scope.key !== pane.scope) return null;
    await roomSettled(room as never);
    if (room.status === "loading" || room.status === "closed" || room.status === "access-removed") return null;
    return { entries: room.entries().map((e) => ({ id: e.id, value: e.value as T })), me: (room.scope.self ?? ME).id };
  } catch {
    return null;
  } finally {
    room?.close();
  }
}

/** What waits in each of these sessions, for those that could be read before `stop`: null where nothing does. */
export async function readWaiting(rows: readonly Pick<Listed, "session" | "kind">[], pane: WaitingPane, clock: () => number = Date.now): Promise<Map<string, Waiting | null>> {
  const out = new Map<string, Waiting | null>();
  const todo = rows.slice(0, WAITING_SESSIONS);
  const worker = async () => {
    for (let row = todo.shift(); row && !pane.stop(); row = todo.shift()) {
      const { session, kind } = row;
      const board = await entriesOf<Item>(pane, roomOf(session), validItem);
      if (!board) continue;
      const pins = pane.pins && !pane.stop() ? await entriesOf<PinItem>(pane, pinsRoomOf(session), validPin) : null;
      out.set(session, waitingIn({ entries: board.entries, pins: pins?.entries, read: readSeen(session), kind, me: board.me, looked: lookedAt(pane.scope, session), now: clock() }));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return out;
}
