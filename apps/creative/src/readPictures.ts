// Reading the boards behind the pictures on the gallery of sessions (boardPicture.ts), for the pictures that are in sight alone.
//
// A room is opened with presence off, so nobody is shown in a session because its picture was drawn, read once and closed; two at a
// time, and never while the list is out of sight. A picture is kept while Creative is open, not on the device: it holds people's
// words. One is read again when the person has been in the session since, after a while, when cards that lie face down turn over,
// and every few seconds for a session that is on now.
import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { mini, type MiniCollab } from "@mini/sdk";
import { pictureOf, type BoardPicture } from "./boardPicture";
import { askedOut, calmOf, mayJoin } from "./calm";
import { doorSide } from "./door";
import { roomOf, validItem, type Entry, type Item, type Kind } from "./model";
import { ME } from "./rooms";
import { roomSettled } from "./trail";
import { lookedAt } from "./waitingFor";

/** null: the board could not be read. */
export interface ReadPicture { at: number; picture: BoardPicture | null }

const READ_AT_ONCE = 2;
/** A picture this old is read again when it comes back into sight. */
export const STALE_MS = 60_000;
/** A session on now is drawn again this often while its picture is in sight. */
export const LIVE_MS = 12_000;
const KEPT_MOST = 150;

const known = new Map<string, ReadPicture>();
const keyOf = (scope: string, session: string) => `${scope}\n${session}`;
/** For tests: as if Creative had just been opened. */
export const forgetPictures = (): void => { known.clear(); };

const waiting: (() => Promise<void>)[] = [];
let busy = 0;
function next(): void {
  while (busy < READ_AT_ONCE) {
    const job = waiting.shift();
    if (!job) return;
    busy++;
    void job().finally(() => { busy--; next(); });
  }
}
/** Waits for a free place; `gone` leaves the line. */
function inLine(job: () => Promise<void>): () => void {
  waiting.push(job);
  next();
  return () => { const i = waiting.indexOf(job); if (i >= 0) waiting.splice(i, 1); };
}

export async function readPicture(collab: MiniCollab | undefined, scope: string, session: string, kind: Kind, now = Date.now): Promise<BoardPicture | null> {
  if (!collab) return null;
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    if (room.scope.key !== scope) return null;
    await roomSettled(room as never);
    if (room.status === "loading" || room.status === "closed" || room.status === "access-removed") return null;
    const entries = room.entries().map((e) => ({ id: e.id, value: e.value })) as Entry<Item>[];
    // Offline, a session that was never read here looks empty: that is not what its board is.
    if (entries.length === 0 && room.status !== "live" && room.scope.kind !== "personal") return null;
    // Closed to this person, or asked to knock first: the board does not show before they are in.
    const me = (room.scope.self ?? ME).id, calm = calmOf(entries);
    if (askedOut(calm, me) || !mayJoin(calm, me, null)) return null;
    if (doorSide(me, null, null, (room.presence?.() ?? []) as Parameters<typeof doorSide>[3], now()).kind === "outside") return null;
    return pictureOf(entries, kind, now(), room.arrangement?.());
  } catch {
    return null;
  } finally {
    room?.close();
  }
}

const outOfSight = () => frameHidden() || document.visibilityState === "hidden";

/** The picture of one session, once `el` has come into sight. Undefined until it has been read. */
export function usePicture(el: RefObject<Element>, o: { scope: string | undefined; session: string; kind: Kind; live: boolean }): ReadPicture | undefined {
  const { scope, session, kind, live } = o, key = scope ? keyOf(scope, session) : "";
  const [, again] = useState(0);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const at = el.current;
    if (!at || typeof IntersectionObserver !== "function") { setSeen(true); return; }
    const io = new IntersectionObserver((es) => { for (const e of es) setSeen(e.isIntersecting); }, { rootMargin: "160px" });
    io.observe(at);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!scope || !seen) return;
    let gone = false, leave = () => {}, timer: ReturnType<typeof setTimeout> | undefined;
    const due = (): number => {
      const have = known.get(key);
      if (!have || have.at <= (lookedAt(scope, session) ?? 0)) return 0;
      const age = Date.now() - have.at, turns = have.picture?.until === undefined ? Infinity : have.picture.until + 250 - Date.now();
      return Math.max(0, Math.min((live ? LIVE_MS : STALE_MS) - age, turns));
    };
    const plan = () => {
      clearTimeout(timer);
      if (gone) return;
      const have = known.get(key), wait = due();
      // Only what moves is looked at again by itself; the rest when it comes back into sight.
      if (wait === 0 || live || have?.picture?.until !== undefined) timer = setTimeout(read, Math.max(wait, 0));
    };
    const read = () => {
      if (gone || outOfSight()) return;
      leave();
      leave = inLine(async () => {
        if (gone) return;
        const at = Date.now(), picture = await readPicture((mini as { collab?: MiniCollab }).collab, scope, session, kind);
        // One that could not be read this time keeps what was drawn before.
        const before = known.get(key)?.picture ?? null;
        known.delete(key);
        known.set(key, { at, picture: picture ?? before });
        for (const k of known.keys()) { if (known.size <= KEPT_MOST) break; known.delete(k); }
        if (!gone) { again((n) => n + 1); plan(); }
      });
    };
    plan();
    let off: (() => void) | undefined;
    try { off = mini.onActive((active) => { if (active) setTimeout(plan, 0); }); } catch { /* a host that does not say */ }
    return () => { gone = true; clearTimeout(timer); leave(); off?.(); };
  }, [key, kind, live, seen]);
  return key ? known.get(key) : undefined;
}
