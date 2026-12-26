// Which session cards sent from another app may go into, in the order the sheet lists them (AddToSession.tsx): the one open in
// Creative, those on now, then the rest by how near their time is, so the last one held and the next one planned both come early.
// And a look into the one chosen, before anything is added: whether this person can write there, whether it has ended, and which
// lanes it has now. Presence is off, so looking shows nobody in it.
import { LIVE_KEY, livePhase, parseLiveState, type MiniCollab } from "@mini/sdk";
import { layoutOf } from "./laneItems";
import { isKind, roomOf, validItem, type Entry, type Item, type Kind, type Lane, type Listed, type Opening, type SessionList } from "./model";
import { ME } from "./rooms";
import { roomSettled } from "./trail";

/** How many sessions show before "Show more", and how many more each press shows. */
export const CHOICES = { first: 4, more: 8 } as const;
export interface Choice extends Listed { open: boolean; now: boolean }

/** `open` is there even when the list does not know it yet (opened by a link, or view only). */
export function sessionChoices(list: SessionList, open: Opening | null, now: number): Choice[] {
  const near = (r: Listed) => Math.abs((r.starts ?? r.at) - now);
  const on = new Set(list.now.map((r) => r.session));
  const rest = [...list.next, ...list.earlier].sort((a, b) => near(a) - near(b) || a.session.localeCompare(b.session));
  const all = [...list.now, ...rest].map((r): Choice => ({ ...r, open: r.session === open?.session, now: on.has(r.session) }));
  if (open && !all.some((c) => c.open)) all.push({ ...open, by: ME, at: now, open: true, now: false });
  return [...all.filter((c) => c.open), ...all.filter((c) => !c.open)];
}
/** What is chosen when the sheet opens: the session open now, else one that is on, else a new one (null). */
export const firstChoice = (choices: readonly Choice[]): string | null => choices.find((c) => c.open)?.session ?? choices.find((c) => c.now)?.session ?? null;

/** `kind`: what it is now, which is the kind it was started as while it runs. `lanes`: the ones on its board, where people changed them. */
export type Peek = { state: "ok" | "view" | "gone"; ended?: boolean; kind?: Kind; lanes?: (kind: Kind) => readonly Lane[] };
export async function peekSession(collab: Pick<MiniCollab, "room"> | undefined, scope: string, session: string): Promise<Peek> {
  if (!collab) return { state: "ok" };
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    if (room.scope.key !== scope || room.status === "closed" || room.status === "access-removed" || !room.capabilities.canRead) return { state: "gone" };
    const live = parseLiveState(room.arrangement()[LIVE_KEY]), phase = livePhase(live), changed: Entry<Item>[] = ([...room.entries()] as Entry<Item>[]).filter((e) => e.value.t === "lane");
    return { state: room.readOnly ? "view" : "ok", ...(phase === "ended" ? { ended: true } : {}), ...(phase === "live" && live && isKind(live.kind) ? { kind: live.kind } : {}), ...(changed.length ? { lanes: (kind: Kind) => layoutOf(changed, kind).lanes } : {}) };
  } catch {
    // It could not be looked into; the session itself says so if it cannot be opened either.
    return { state: "ok" };
  } finally { room?.close(); }
}
