// Carry on from last time: a team meets again, and what it agreed last time is still to do. When a session starts on an empty
// board, Creative looks for the last one of the same kind here that has ended: one with the same title (a copy's too), else the newest. Its
// open actions (`toDo`, recapNote.ts: a meeting's Actions lane, or a card labelled Action that is not in Done) are offered in one
// line, "Last time, on 17 December: 3 actions" (LastTimeLine.tsx). The ones the Board says are done stay behind (lastTimeTasks.ts).
//
// Brought in, each is a card of the new session, in the lane it was in, with its label, the name of the person who wrote it and
// "From 17 December". Votes and their order stay behind. One entry at a fixed id (`LAST_ID`) is written with the cards, all of
// them only if nothing is there yet, so however many people press, they come once. The old session's cards then say which
// session took them up, and are not offered to another one after that.
//
// The old session is read with presence off, so nobody is shown in it. One that cannot be read offers nothing.
import { withRecord } from "./cardRecord";
import { feedbackNoteId, LIVE_KEY, livePhase, parseLiveState, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { calmOf, withoutCalm } from "./calm";
import { sourceOn } from "./cardSource";
import type { MadeCardTask } from "./cardTaskItems";
import { tasksOf } from "./cardTasks";
import { copyBase } from "./duplicate";
import { onDevice } from "./kept";
import { boardOf, fold, lastDay, LAST_ID, removalOf, roomOf, SESSION_ID, sessionProblem, validItem, type Card, type Entry, type Item, type Kind, type LastMark, type Opening, type Person, type SessionInfo } from "./model";
import { givenTitle } from "./nextSession";
import { toDo } from "./recapNote";
import { roomSettled } from "./trail";

/**
 * How many earlier sessions are looked at for one that has ended, how many actions come at most, and how many writes they are at
 * most (the mark, the cards and the links to their tasks): what the portal takes in one go, so two people's never mix.
 */
export const LAST_LIMITS = { sessions: 4, cards: 40, writes: 50 } as const;

type Rooms = Pick<MiniCollab, "room">;
export interface Earlier { session: string; info: SessionInfo }
/**
 * The actions one earlier session still has: the day it was held, and its cards as they are there, each with the task it became.
 * `done`: how many more there were that are done on the Board.
 */
export interface LastTime { session: string; title: string; at: number; cards: { id: string; card: Card; task?: MadeCardTask }[]; done?: number }

const heldAt = (s: { starts?: number; at: number }): number => s.starts ?? s.at;

/** The earlier sessions of this kind to look at, in order: those with the same title first, then the rest, newest first in both. */
export function earlierSessions(sessions: Iterable<{ id: string; value: SessionInfo }>, opening: Opening, kind: Kind, now = Date.now()): Earlier[] {
  const all = [...sessions].filter((e) => SESSION_ID.test(e.id) && sessionProblem(e.value) === null);
  const mine = all.find((e) => e.id === opening.session)?.value;
  const when = opening.starts ?? (mine ? heldAt(mine) : now), title = fold(copyBase(opening.title));
  return all.filter((e) => e.id !== opening.session && e.value.kind === kind && heldAt(e.value) < when)
    .map((e) => ({ session: e.id, info: e.value, same: fold(copyBase(e.value.title)) === title ? 1 : 0 }))
    .sort((a, b) => b.same - a.same || heldAt(b.info) - heldAt(a.info) || (a.session < b.session ? -1 : 1))
    .slice(0, LAST_LIMITS.sessions).map(({ session, info }) => ({ session, info }));
}

/** The actions in a session's entries that are still to do and that no other session listed here has taken up. */
export function openActions(entries: readonly Entry<Item>[], kind: Kind, into: string, listed: (session: string) => boolean): LastTime["cards"] {
  // What the host hid from that board stays hidden here too.
  return boardOf(withoutCalm(entries, calmOf(entries)), kind, "").lanes.flatMap(({ lane, cards }) => cards
    .filter((c) => toDo(lane, c) && !c.card.changed && !(c.card.taken && c.card.taken.session !== into && listed(c.card.taken.session)))
    .map((c) => ({ id: c.id, card: { ...c.card, lane: lane.id } })));
}

/** Look at `earlier` in order for the last session that was held and has ended, and read what it left to do; null when nothing. */
export async function readLastTime(collab: Rooms, scope: string, earlier: readonly Earlier[], into: string, listed: (session: string) => boolean, now = Date.now()): Promise<LastTime | null> {
  for (const { session, info } of earlier) {
    let room: CollabRoom<Item, unknown> | null = null;
    try {
      room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
      await roomSettled(room);
      if (room.status !== "live" || room.scope.key !== scope || !room.capabilities.canRead) return null;
      const live = parseLiveState(room.arrangement()[LIVE_KEY]), phase = livePhase(live);
      if (phase === "live" || (phase === "idle" && !(info.ends !== undefined && info.ends <= now))) continue;
      const entries = room.entries();
      // Planned, but nobody came: not the last time.
      if (!entries.some((e) => e.value.t === "card")) continue;
      const tasks = tasksOf(entries, now);
      const cards = openActions(entries, info.kind, into, listed).map((c) => { const task = tasks.get(c.id); return task?.state === "made" ? { ...c, task } : c; });
      return cards.length ? { session, title: info.title, at: live?.startedAt ?? heldAt(info), cards } : null;
    } catch { return null; } finally { room?.close(); }
  }
  return null;
}

const actionCount = (n: number): string => (n === 1 ? "1 action" : `${n} actions`);
/** The line when nothing of last time is left to bring in. */
export const LAST_ALL_DONE = "Everything from last time is done on the Board";
/** The same day a team meets twice: a date would read as another day. */
const isToday = (at: number, now: number): boolean => new Date(at).toDateString() === new Date(now).toDateString();
/** "Last time, on 17 December: 3 actions", "Earlier today: 3 actions", or "3 actions still open, 2 done on the Board" when some are; with the session's name when it is another one's (never one it was given by itself). */
export function lastTimeText(l: LastTime, title: string, now = Date.now()): string {
  if (l.cards.length === 0) return LAST_ALL_DONE;
  return `${isToday(l.at, now) ? "Earlier today" : `Last time, on ${lastDay(l.at, now)}`}${givenTitle(l.title) || fold(copyBase(l.title)) === fold(copyBase(title)) ? "" : ` (${l.title})`}: ${actionCount(l.cards.length)}${l.done ? ` still open, ${l.done} done on the Board` : ""}`;
}
/** What everyone in the session hears once the actions are there. */
export const broughtText = (m: Pick<LastMark, "at" | "cards">, now = Date.now()): string => `${actionCount(m.cards)} from ${isToday(m.at, now) ? "earlier today" : lastDay(m.at, now)} brought in.`;
export const addedText = (n: number): string => `${actionCount(n)} added`;

/** Where the card came from goes along as far as this session's people may have it (cardSource.ts); last time is never a personal session. */
const onCard = (c: Card): Pick<Card, "source"> => { const source = sourceOn(c, true); return source ? { source } : {}; };

/** A card to write, and the link to write with it: the task that was made from it. One it was made from comes along as its source. */
export interface BroughtCard { id: string; card: Card; task?: MadeCardTask }
/** The cards to write, each at an id made from where it was, so the same action is the same card whoever presses. */
export function broughtCards(l: LastTime, me: Person, at: number): BroughtCard[] {
  return l.cards.map(({ id, card: c, task }, i) => ({
    id: `l:${feedbackNoteId("creative-last", l.session, id)}`,
    // One that came along before keeps the day it was first agreed.
    card: { t: "card", text: c.text, lane: c.lane, by: c.by ?? me, at: at + i, ...(c.label ? { label: c.label } : {}), ...(c.about ? { about: c.about } : {}), ...onCard(c), ...withRecord(c), last: { at: c.last?.at ?? l.at } },
    ...(task && !task.from ? { task } : {}),
  }));
}

/** What was brought in here, or null. */
export function lastMarkOf(entries: Iterable<Entry<Item> & { pending?: boolean }>): (LastMark & { pending: boolean }) | null {
  for (const e of entries) if (e.id === LAST_ID && e.value.t === "last") return { ...e.value, pending: e.pending === true };
  return null;
}

/**
 * Say on the old session's cards that `into` took them up, or (`on` false) that it did not after all. The actions are in the new
 * session either way, so a card that cannot be marked is left as it is.
 */
export async function markTaken(collab: Rooms, scope: string, session: string, ids: readonly string[], into: string, on: boolean): Promise<void> {
  let room: CollabRoom<Item, unknown> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room);
    if (room.status !== "live" || room.scope.key !== scope || room.readOnly) return;
    for (const id of ids) {
      const c = room.get(id)?.value;
      if (c?.t !== "card" || (c.taken?.session === into) === on) continue;
      await room.patch(id, { taken: on ? { session: into } : null }, c).catch(() => undefined);
    }
  } catch { /* the old session is gone or out of reach */ } finally { room?.close(); }
}

const noKey = (session: string) => `creative.last.${session}`;
/** Whether this person put the line away for this session, on this device. */
export function putAway(session: string): boolean {
  return onDevice.getItem(noKey(session)) === "no";
}
export function putAwayNow(session: string): void {
  onDevice.setItem(noKey(session), "no");
}

/** The cards of one step (a pasted list, last time's actions) that nobody has changed or answered since, as writes that take them off. */
export function untouched(r: Pick<CollabRoom<Item, unknown>, "entries" | "get">, made: readonly BroughtCard[], me: string): { ops: { op: "del"; id: string }[]; ids: string[]; kept: number } {
  const entries = r.entries(), ops: { op: "del"; id: string }[] = [], ids: string[] = [];
  let kept = 0;
  for (const { id, card, task } of made) {
    // The link to its task that came with a card is no answer to it; one made here since is.
    const answers = (v: Item | undefined) => v !== undefined && (v.t === "asklook" || (v.t === "task" ? v.state !== "made" || v.task !== task?.task : v.t !== "card" && "by" in v && v.by?.id !== me));
    const now = r.get(id)?.value;
    if (now?.t !== "card") continue;
    const gone = removalOf(entries, id);
    const answered = gone.some((o) => answers(r.get(o.id)?.value));
    if (answered || now.text !== card.text || now.lane !== card.lane || (now.label ?? null) !== (card.label ?? null)) kept++;
    else { ops.push(...gone); ids.push(id); }
  }
  return { ops, ids, kept };
}
