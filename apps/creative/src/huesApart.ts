// Two people in one session never look the same while there is a colour to spare. A person's presence colour comes from
// their id, one of eight, so four people already share one more often than not, and Faces (faces.ts) tells people apart by
// it. Here the second to come takes a colour nobody else here has. Someone's colour never changes while you look at them.
import type { CollabPeer } from "@mini/sdk";

const HUES = 8;
type Subscribe = (type: string, cb: (e: unknown) => void) => () => void;
interface Peopled { presence?: () => CollabPeer[]; freshPresence?: () => CollabPeer[]; subscribe?: Subscribe; scope?: { self?: { id: string } | null } }

/**
 * `peers` with a colour of their own each, kept in `held` (person to colour) so it stays while they are here and when they
 * come back. New people are gone through by id, so windows that see the same people come at once agree. From the ninth
 * person on, colours are shared as evenly as they can be.
 */
export function huesApart(peers: readonly Pick<CollabPeer, "id" | "hue">[], held: Map<string, number>): void {
  const here = new Map(peers.map((p) => [p.id, ((p.hue % HUES) + HUES) % HUES] as const));
  const used = new Array<number>(HUES).fill(0);
  const take = (id: string, hue: number) => { held.set(id, hue); used[hue] = (used[hue] ?? 0) + 1; };
  const waiting: string[] = [];
  for (const id of here.keys()) { const h = held.get(id); if (h === undefined) waiting.push(id); else used[h] = (used[h] ?? 0) + 1; }
  for (const id of waiting.sort()) {
    const own = here.get(id) ?? 0, least = Math.min(...used);
    let hue = own;
    for (let i = 0; i < HUES && (used[hue] ?? 0) > least; i++) hue = (hue + 1) % HUES;
    take(id, hue);
  }
}

const done = new WeakSet<object>();

/** Has every reader of `room`'s people see them with colours apart: its presence, its events, and what is built on them. */
export function keepHuesApart<R extends object>(room: R): R {
  const r = room as Peopled;
  if (done.has(room) || !r.presence || !r.subscribe) return room;
  done.add(room);
  const held = new Map<string, number>(), copies = new WeakMap<CollabPeer, CollabPeer>();
  const read = r.presence.bind(room), fresh = r.freshPresence?.bind(room), listen = r.subscribe.bind(room);
  const apart = (list: readonly CollabPeer[] | undefined): CollabPeer[] => (list ?? []).map((p) => {
    const hue = held.get(p.id);
    if (hue === undefined || hue === p.hue) return p;
    let copy = copies.get(p);
    if (!copy) { copy = { ...p, hue }; copies.set(p, copy); }
    return copy;
  });
  const settle = () => { const peers = read(); huesApart(peers, held); return peers; };
  r.presence = () => apart(settle());
  if (fresh) r.freshPresence = () => { settle(); return apart(fresh()); };
  r.subscribe = (type, cb) => (type !== "presence" ? listen(type, cb) : listen(type, (e) => {
    settle();
    const ev = e as { peers?: CollabPeer[]; joined?: CollabPeer[]; left?: CollabPeer[] } | undefined;
    cb(ev && typeof ev === "object" ? { ...ev, peers: apart(ev.peers), joined: apart(ev.joined), left: apart(ev.left) } : e);
  }));
  return room;
}
