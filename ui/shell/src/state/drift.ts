// Rooms that drift (lab `labs.drift`; rooms-spec.html "Beyond v1: rooms that drift"): the Room list ordered by Recency
// (today's order) or by Pull, where rooms that need you or that you keep coming back to float up, each moved row saying
// why in one plain line.
//
// This file is the pure part: what pulls on a room, from facts the shell already holds on this device (a pending approval,
// an Agent run waiting on you, an unread reply in one of the room's rows, a Schedule event that names the room and is due,
// the room's own visits today), the Pull order (placed rooms keep their slots), the "why here" line, and holding an order
// still while the person is at the list. No signals, no storage, no model and nothing sent: the shell's side is
// state/driftStore.ts, the sidebar part frame/sidebar/DriftOrder.tsx.
import type { ApprovalRequest } from "@mini/types";
import type { MiseEvent } from "./mise";
import { titleFitsRoom } from "./mise";
import { isPrivate, roomOfEntry, type Room } from "./rooms";
import type { SbEntry } from "./sidebarModel";

export type DriftSort = "recent" | "pull";
export const isDriftSort = (v: unknown): v is DriftSort => v === "recent" || v === "pull";

/** Visits today before a room counts as one you keep coming back to. */
export const RETURNS_MIN = 3;
/** A Schedule event pulls its room from this long before it starts… */
export const DUE_AHEAD_MS = 60 * 60_000;
/** …until this long after it started. */
export const DUE_AFTER_MS = 15 * 60_000;
/** Away from the list (pointer and focus elsewhere, or the window hidden) this long, and the order may change again. */
export const AWAY_MS = 20_000;

/** What pulls on one room. Counts only: never a row's title, never anything of a private row. */
export interface RoomPull {
  /** Pending approvals that belong to the room (by its Agent run, or the one room that shows the asking app). */
  approvals: number;
  /** Runs in the room waiting on you that no approval above already counts. */
  waiting: number;
  /** Rows of the room with something unread (a reply), not the chat of a run counted above. */
  replies: number;
  /** The soonest Schedule event that names the room and is due now. */
  due: { title: string; start: number } | null;
  /** The room's visits today. */
  returns: number;
}

export type PullRequest = Pick<ApprovalRequest, "id" | "status" | "actor" | "appId" | "expiresAt">;

export interface DriftWorld {
  now: number;
  rooms: readonly Room[];
  /** The sidebar's live rows. */
  entries: readonly SbEntry[];
  /** Approval requests the shell holds. */
  requests: readonly PullRequest[];
  /** Schedule events another lab already read (Mise en place, The next thing). */
  events: readonly MiseEvent[];
}

const noPull = (): RoomPull => ({ approvals: 0, waiting: 0, replies: 0, due: null, returns: 0 });

/** A run row that waits on the person: an agent run that is not loading (the Agent's "Needs your approval"). */
export const isWaitingRun = (e: SbEntry) => e.kind === "run" && !!e.state?.agent && !e.state.loading;

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const keyOf = (appId: string, id: string) => `${appId}\u001f${id}`;

/** The room a row belongs to: its own, else its parent's (a run under a chat). */
function roomOfRow(rooms: readonly Room[], e: SbEntry, byKey: ReadonlyMap<string, SbEntry>): Room | null {
  const own = roomOfEntry(rooms, e);
  if (own || !e.parentId) return own;
  const parent = byKey.get(keyOf(e.appId, e.parentId));
  return roomOfEntry(rooms, parent ?? { ...e, id: e.parentId, group: undefined });
}

/** Rooms whose panes show an app. */
const roomsShowing = (rooms: readonly Room[], appId: string) =>
  rooms.filter((r) => (r.layout.panes ?? []).some((p) => p.appId === appId) || r.layout.dock?.appId === appId);

/** What pulls on every room, by room id. */
export function pullFacts(w: DriftWorld): Map<string, RoomPull> {
  const out = new Map<string, RoomPull>(w.rooms.map((r) => [r.id, noPull()] as const));
  const at = (r: Room): RoomPull => { let p = out.get(r.id); if (!p) { p = noPull(); out.set(r.id, p); } return p; };
  const live = w.entries.filter((e) => !isPrivate(e));
  const byKey = new Map(live.map((e) => [keyOf(e.appId, e.id), e] as const));
  // Runs an approval already counts, and chats whose run is counted (the Agent marks those unread too).
  const counted = new Set<string>();
  const parents = new Set<string>();
  const countRun = (e: SbEntry) => { counted.add(keyOf(e.appId, e.id)); if (e.parentId) parents.add(keyOf(e.appId, e.parentId)); };

  for (const q of w.requests) {
    if (q.status !== "pending" || (q.expiresAt && q.expiresAt <= w.now)) continue;
    let room: Room | null = null;
    if (q.actor.kind === "agent") {
      const { appId, runId } = q.actor;
      const run = byKey.get(keyOf(appId, `run:${runId}`)) ?? byKey.get(keyOf(appId, runId));
      if (run) { room = roomOfRow(w.rooms, run, byKey); countRun(run); }
    }
    if (!room) {
      const appId = q.appId ?? (q.actor.kind === "agent" || q.actor.kind === "app" ? q.actor.appId : undefined);
      const showing = appId ? roomsShowing(w.rooms, appId) : [];
      // Only when exactly one room shows the asking app: a guess between two rooms would put the ask in the wrong one.
      if (showing.length === 1) room = showing[0] ?? null;
    }
    if (room) at(room).approvals++;
  }
  for (const e of live) {
    if (!isWaitingRun(e) || counted.has(keyOf(e.appId, e.id))) continue;
    const room = roomOfRow(w.rooms, e, byKey);
    if (!room) continue;
    at(room).waiting++;
    countRun(e);
  }
  for (const e of live) {
    if (!e.state?.unread || e.kind === "run" || parents.has(keyOf(e.appId, e.id))) continue;
    const room = roomOfRow(w.rooms, e, byKey);
    if (room) at(room).replies++;
  }
  for (const r of w.rooms) {
    const p = at(r);
    for (const ev of w.events) {
      if (ev.private || ev.start > w.now + DUE_AHEAD_MS || ev.start < w.now - DUE_AFTER_MS || !titleFitsRoom(ev.title, r.name)) continue;
      if (!p.due || ev.start < p.due.start) p.due = { title: ev.title, start: ev.start };
    }
    const today = startOfDay(w.now);
    p.returns = r.visits.filter((t) => t >= today && t <= w.now).length;
  }
  return out;
}

/** The room needs you: an approval, a run waiting, a reply or something due. */
export const needsYou = (p: RoomPull) => p.approvals + p.waiting + p.replies > 0 || !!p.due;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const minutes = (n: number) => plural(n, "minute", "minutes");

/** When an event is, in a few words: "in 10 minutes", "now", "15 minutes ago". */
export function dueWhen(start: number, now: number): string {
  const d = Math.round((start - now) / 60_000);
  return d > 0 ? `in ${minutes(d)}` : d === 0 ? "now" : `${minutes(-d)} ago`;
}

/** The plain "why here" line of a room, or "" when nothing pulls on it. */
export function pullReason(p: RoomPull, now: number): string {
  const parts = [
    p.approvals ? plural(p.approvals, "approval", "approvals") : "",
    p.waiting ? plural(p.waiting, "run", "runs") : "",
    p.replies ? plural(p.replies, "reply", "replies") : "",
  ].filter(Boolean);
  if (parts.length) return `Waiting on you: ${parts.join(", ")}`;
  if (p.due) {
    const d = Math.round((p.due.start - now) / 60_000);
    return `${p.due.title} ${d >= 0 ? "starts" : "started"} ${dueWhen(p.due.start, now)}`;
  }
  if (p.returns >= RETURNS_MIN) return `You came back ${p.returns} times today`;
  return "";
}

/** Higher first: needing you, then how much (approvals and runs, something due, replies), then coming back. */
function compare(a: RoomPull, b: RoomPull): number {
  const tier = (p: RoomPull) => (needsYou(p) ? 2 : p.returns >= RETURNS_MIN ? 1 : 0);
  return tier(b) - tier(a)
    || (b.approvals + b.waiting) - (a.approvals + a.waiting)
    || (a.due ? a.due.start : Infinity) - (b.due ? b.due.start : Infinity)
    || b.replies - a.replies
    || (tier(a) === 1 ? b.returns - a.returns : 0);
}

export interface PullPlan {
  /** Room ids in the order to draw. */
  ids: string[];
  /** The "why here" line of each room that moved up from its Recency place. */
  why: Record<string, string>;
}

/**
 * The Pull order of `recency` (rooms already in Recency order). Placed rooms keep their slots; every other slot is filled by
 * the remaining rooms, the strongest pull first and Recency between equals. A room that moved up says why.
 */
export function pullOrder(recency: readonly Room[], facts: ReadonlyMap<string, RoomPull>, now: number): PullPlan {
  const of = (r: Room) => facts.get(r.id) ?? noPull();
  const free = recency.filter((r) => !r.pinned);
  // Array.prototype.sort is stable, so equal pull keeps Recency order.
  const pulled = [...free].sort((a, b) => compare(of(a), of(b)));
  let k = 0;
  const ids = recency.map((r) => (r.pinned ? r.id : (pulled[k++] ?? r).id));
  const why: Record<string, string> = {};
  ids.forEach((id, i) => {
    const was = recency.findIndex((r) => r.id === id);
    const r = recency[was];
    if (!r || i >= was) return;
    const line = pullReason(of(r), now);
    if (line) why[id] = line;
  });
  return { ids, why };
}

/** Recency order: the ids as given, no lines. */
export const recencyPlan = (recency: readonly Room[]): PullPlan => ({ ids: recency.map((r) => r.id), why: {} });

/**
 * Hold an order still: the rows already drawn keep their order, a row that is gone leaves, and a row that is new goes in
 * at its place in `fresh` (so the room you just left comes back where Recency or Pull puts it). Lines of held rows stay.
 */
export function holdOrder(prev: PullPlan, fresh: PullPlan): PullPlan {
  const present = new Set(fresh.ids);
  const ids = prev.ids.filter((id) => present.has(id));
  const had = new Set(ids);
  fresh.ids.forEach((id, i) => { if (!had.has(id)) ids.splice(Math.min(i, ids.length), 0, id); });
  const why: Record<string, string> = {};
  for (const id of ids) {
    const line = had.has(id) ? prev.why[id] : fresh.why[id];
    if (line) why[id] = line;
  }
  return { ids, why };
}

/**
 * The rooms to place, in order, when the person moves room `id` one step (`dir`) in the order they see: every room above it
 * and the room itself, so the visible order up to it holds. `pinnedAbove` are placed rooms not in the list (the room you
 * are in), kept placed at the front.
 */
export function placeInView(visible: readonly string[], id: string, dir: -1 | 1, pinnedAbove: readonly string[] = []): string[] | null {
  const at = visible.indexOf(id);
  const to = at + dir;
  if (at < 0 || to < 0 || to >= visible.length) return null;
  const next = [...visible];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return [...pinnedAbove, ...next.slice(0, to + 1)];
}
