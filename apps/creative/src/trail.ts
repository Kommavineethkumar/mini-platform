// Trail (Labs, Creative setting `labsTrail`, off by default; docs/design/trail.md). Work remembers every app it passed
// through. A session started from what Canvas or Builder sent keeps, on this device, the trail that came with it and its
// sender as the last stop; the session shows that path under its title, and Put on a board or Make an app from this carries
// it onward. Off, Creative reads no trail, keeps none and sends none.
import { useEffect, useMemo } from "preact/hooks";
import { arrivedTrail, readTrailBook, useTrailHere, type TrailBackCheck, type TrailEntry, type TrailHere, type TrailStop } from "@mini/kit";
import { mini, serveWorkHere, workHereOf, workHereSource, type CollabRoom, type LinkProvider, type MiniLink, type WorkHere } from "@mini/sdk";
import { HANDOFF_KEY, readBack, TAKE_LIMITS } from "./handoff";
import { isKind, LIMITS, SESSION_ID } from "./model";

/** Creative's own Labs switch (manifest setting `labsTrail`, off by default). */
export const TRAIL_SETTING = "labsTrail";
export const trailLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[TRAIL_SETTING] === true;

/** Where this device keeps the trail each session started from a hand-off came with, by session id. */
export const TRAIL_BOOK_KEY = "mini.creative.trails.v1";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The way back to a stop, by the rules Creative already uses: a session as `parseParams` opens it (an id, a title and a
 * kind), and a Canvas link or a Builder app as a hand-off's own `back` is read (handoff.ts).
 */
export const checkBack: TrailBackCheck = (from, v) => {
  if (from === "creative") {
    const b = rec(v);
    if (!b || typeof b.session !== "string" || !SESSION_ID.test(b.session) || typeof b.title !== "string" || !isKind(b.kind)) return undefined;
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
    const title = b.title.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim().slice(0, LIMITS.title);
    return { session: b.session, title: title || "Session", kind: b.kind };
  }
  return readBack(from, v)?.params;
};

/** The trail a "Start a session about this" came with, its sender last; null when the params carry no hand-off. */
export function sessionTrail(params: unknown): TrailStop[] | null {
  const p = rec(params);
  return p && HANDOFF_KEY in p ? arrivedTrail(p[HANDOFF_KEY], checkBack, TAKE_LIMITS.title) : null;
}

export const readBook = (stored: unknown): TrailEntry[] => readTrailBook(stored, checkBack);

// ------------------------------------------------------------------ who is there now (docs/design/trail.md "Who is there now")

/** What `sessionHere` reads of a session's room: its state and the presence it already holds. */
export type HereRoom = Pick<CollabRoom<unknown, unknown>, "status" | "presence" | "freshPresence" | "scope">;

/** The session rooms this Creative has open right now, by session id: the only places it can say who is in. */
const openRooms = new Map<string, HereRoom>();

/** A session screen says its room is open (and, by the function it gets back, that it closed). */
export function keepOpenRoom(session: string, room: HereRoom): () => void {
  openRooms.set(session, room);
  return () => { if (openRooms.get(session) === room) openRooms.delete(session); };
}

/**
 * The entries of a session's room when a session screen here has it open (Feedback comes home reads its cards from it rather
 * than opening the room a second time). Null otherwise, or while it is still loading.
 */
export function openRoomEntries(session: string): { id: string; value: unknown }[] | null {
  const r = openRooms.get(session) as (HereRoom & { entries?: () => { id: string; value: unknown }[] }) | undefined;
  if (!r || typeof r.entries !== "function" || r.status === "loading" || r.status === "closed" || r.status === "access-removed") return null;
  try { return r.entries(); } catch { return null; }
}

/**
 * The room of a session a session screen here has open, for Closing the loop to mark a card in it rather than open the room a
 * second time. Undefined otherwise, or while it is still loading.
 */
export function openRoomOf(session: string): HereRoom | undefined {
  const r = openRooms.get(session);
  return !r || r.status === "loading" || r.status === "closed" || r.status === "access-removed" ? undefined : r;
}

/**
 * Who else is in this stop's session now (`work.here.creative`), from the presence of the session's room when this Creative
 * has it open. The way back is read again by Creative's own rule first. Null (nobody, as far as anyone asking can tell) for a
 * way back Creative would not open and for a session not open here: Creative never opens a room just to look, which would put
 * the person in it. The person asking is never counted; several windows of one person are one.
 */
export function sessionHere(back: unknown, rooms: ReadonlyMap<string, HereRoom>, now: number): WorkHere | null {
  const b = checkBack("creative", back);
  const r = b && typeof b.session === "string" ? rooms.get(b.session) : undefined;
  if (!r || r.status === "loading" || r.status === "closed" || r.status === "access-removed") return null;
  return workHereOf(r.freshPresence?.() ?? r.presence(), r.scope.self?.id, now);
}

/** Wait for a room that is still loading, at most `ms` (Feedback comes home, Keeping the session in step). */
export function roomSettled(room: { status: string; subscribe(type: "status", cb: (e: { status: string }) => void): () => void }, ms = 1500): Promise<void> {
  if (room.status !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const timer = setTimeout(() => { off(); resolve(); }, ms);
    off = room.subscribe("status", ({ status }) => { if (status !== "loading") { clearTimeout(timer); off(); resolve(); } });
  });
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };
const activeApi = () => { try { return (mini as { onActive?: (cb: (active: boolean) => void) => () => void }).onActive; } catch { return undefined; } };

/** Serve `work.here.creative` while the lab is on, from the session rooms open here. Off, nothing answers. */
export function useServeSessionHere(on: boolean): void {
  useEffect(() => {
    const link = linkApi();
    if (!on || !link) return;
    let served: LinkProvider | null = null;
    try { served = serveWorkHere(link, "creative", (back) => sessionHere(back, openRooms, Date.now())); } catch { return; }
    return () => served?.close();
  }, [on]);
}

/** Who is at each stop of a trail now, asked of Canvas and Creative while the trail is on screen. Off or empty: nothing is asked. */
export function useStopsHere(stops: readonly TrailStop[] | null | undefined, on: boolean): (TrailHere | undefined)[] {
  const source = useMemo(() => { const link = linkApi(); return on && link ? workHereSource(link) : null; }, [on]);
  return useTrailHere(on ? stops : null, source, { onActive: activeApi() });
}
