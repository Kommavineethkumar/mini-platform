// A session room as the board sees it: who is here, without every pointer move.
//
// A room's presence changes on every heartbeat and every pointer move of every person. In a session of a hundred people
// that is hundreds of changes a second, and each one used to redraw the whole board, though the board only shows who
// is here (a face, a colour, a raised hand), never where a pointer is. `calmPresence` puts a thin view over the room
// that hands on a presence change only when one of those things changed, and keeps each person the same object until
// they do, so memoised parts of the screen stay as they are.
//
// What is left out is `cursor` (where the pointer is) and `at` (when the last heartbeat came). Joining, leaving, a name
// or colour, a selection, what someone is editing and what they share under `live` still come through at once. The
// board takes the `people` level, which also leaves out the `live` keys that change many times a minute in a crowd:
// the live session's own signal (hands, reactions) and any key a part of Creative gives to `keepOffBoard`. Those parts
// take the `signals` level instead, which keeps every `live` key.
//
// A part of Creative that draws pointers reads the room it was given (`rawRoom`), not either view, and draws them
// outside the board's render, a frame at a time: a peer object from a view keeps the pointer it had when it last
// changed in some other way.
import type { CollabPeerLike } from "@mini/kit";

type Cb = (e: unknown) => void;

/** The part of a room this view changes. Everything else is the room's own. */
export interface PresenceRoom {
  presence(): readonly CollabPeerLike[];
  freshPresence?(): readonly CollabPeerLike[];
  subscribe(type: string, cb: Cb): () => void;
}

const RAW = Symbol("calmPresence.raw");

/**
 * How much of presence a view hands on. `signals`: everything but pointers and heartbeats, for the live session and
 * the play layer, which show hands, reactions and waves. `people`: that, less the `live` keys kept off the board.
 */
export type CalmLevel = "signals" | "people";

/** What of a person a view at `level` shows. Two peers with the same key look the same there. */
export function peerKey(p: CollabPeerLike, level: CalmLevel = "signals"): string {
  // A room keeps a peer's object until that peer changes, so a key is worked out once per object, not per event.
  const memo = keyMemo[level];
  const had = memo.get(p);
  if (had !== undefined) return had;
  const key = keyOf(p, level);
  memo.set(p, key);
  return key;
}

const keyMemo: Record<CalmLevel, WeakMap<object, string>> = { signals: new WeakMap(), people: new WeakMap() };

/** `live` keys the board never shows: the live session's own signal, and whatever `keepOffBoard` adds. */
const offBoard = new Set<string>(["mini.live"]);

/**
 * Keep these `live` keys off the board: a change to one of them no longer redraws it. For something a person shares
 * often (a wave, a note being typed, a stroke), read by a part that takes the `signals` view. Call it once, at load.
 */
export function keepOffBoard(...keys: string[]): void {
  let added = false;
  for (const k of keys) if (!offBoard.has(k)) { offBoard.add(k); added = true; }
  if (added) keyMemo.people = new WeakMap();
}

function keyOf(p: CollabPeerLike, level: CalmLevel): string {
  const { cursor: _c, at: _a, ...rest } = p as CollabPeerLike & { cursor?: unknown; at?: unknown; live?: unknown };
  const live = (rest as { live?: unknown }).live;
  if (level === "people" && live && typeof live === "object") {
    const kept = Object.fromEntries(Object.entries(live).filter(([k]) => !offBoard.has(k)));
    (rest as { live?: unknown }).live = Object.keys(kept).length ? kept : undefined;
  }
  return stable(rest);
}

/** JSON with every object's keys in order, so two equal values always read the same. */
function stable(x: unknown): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x) ?? "null";
  if (Array.isArray(x)) return `[${x.map(stable).join(",")}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}

/**
 * Keeps one object per presence session for as long as it looks the same. `settle` returns the stable list for the
 * room's current peers, and whether anything the board shows changed since the last call.
 */
export function peerSettler(level: CalmLevel = "signals") {
  const held = new Map<string, { key: string; peer: CollabPeerLike }>();
  let list: CollabPeerLike[] = [];
  const one = (p: CollabPeerLike, seen?: Set<string>): CollabPeerLike => {
    const id = p.session ?? `id:${p.id}`;
    seen?.add(id);
    const key = peerKey(p, level);
    const had = held.get(id);
    if (had && had.key === key) return had.peer;
    held.set(id, { key, peer: p });
    return p;
  };
  return {
    settle(peers: readonly CollabPeerLike[]): { list: CollabPeerLike[]; changed: boolean } {
      const seen = new Set<string>();
      const next = peers.map((p) => one(p, seen));
      for (const id of [...held.keys()]) if (!seen.has(id)) held.delete(id);
      const changed = next.length !== list.length || next.some((p, i) => p !== list[i]);
      if (changed) list = next;
      return { list, changed };
    },
    /** The same objects for a list read some other way (fresh presence), without moving the settled list. */
    map(peers: readonly CollabPeerLike[]): CollabPeerLike[] {
      return peers.map((p) => {
        const had = held.get(p.session ?? `id:${p.id}`);
        return had && had.key === peerKey(p, level) ? had.peer : p;
      });
    },
    get list() { return list; },
  };
}

/** The room behind a calm view, or the room itself. */
export function rawRoom<R extends object>(room: R): R {
  return ((room as { [RAW]?: R })[RAW]) ?? room;
}

const views: Record<CalmLevel, WeakMap<object, object>> = { signals: new WeakMap(), people: new WeakMap() };

/**
 * The calm view of `room` at `level`: the same room in every way but presence. One view per room and level, so it can
 * be compared by identity like the room itself.
 */
export function calmPresence<R extends PresenceRoom>(room: R, level: CalmLevel = "signals"): R {
  const base = rawRoom(room);
  const had = views[level].get(base);
  if (had) return had as R;
  room = base;
  const settler = peerSettler(level);
  settler.settle(room.presence());
  const subs = new Set<Cb>();
  let off: (() => void) | null = null;
  const hear = (e: unknown) => {
    const { list, changed } = settler.settle(room.presence());
    if (!changed) return;
    const ev = (e && typeof e === "object" ? e : {}) as { joined?: CollabPeerLike[]; left?: CollabPeerLike[] };
    const out = { peers: list, joined: settler.map(ev.joined ?? []), left: ev.left ?? [] };
    for (const cb of [...subs]) cb(out);
  };
  const bound = new Map<PropertyKey, unknown>();
  const own: Partial<Record<PropertyKey, unknown>> = {
    // While someone listens, the list moves only with the events they hear, so nobody reads a change they were not told of.
    presence: () => (off ? settler.list : settler.settle(room.presence()).list),
    freshPresence: () => settler.map(room.freshPresence?.() ?? room.presence()),
    subscribe: (type: string, cb: Cb) => {
      if (type !== "presence") return room.subscribe(type, cb);
      subs.add(cb);
      off ??= room.subscribe("presence", hear);
      return () => {
        subs.delete(cb);
        if (!subs.size && off) { off(); off = null; }
      };
    },
    [RAW]: room,
  };
  const view = new Proxy(room, {
    get(target, p) {
      if (p in own) return own[p];
      const v = Reflect.get(target, p, target);
      if (typeof v !== "function") return v;
      let f = bound.get(p);
      if (!f || (f as { orig?: unknown }).orig !== v) {
        f = Object.assign((...args: unknown[]) => (v as (...a: unknown[]) => unknown).apply(target, args), { orig: v });
        bound.set(p, f);
      }
      return f;
    },
    has(target, p) { return p in own || Reflect.has(target, p); },
  });
  views[level].set(room, view);
  return view;
}

/** `next`, or `prev` when the two maps hold the same entries, so a map passed down as a prop keeps its identity. */
export function sameMapOr<K, V>(prev: ReadonlyMap<K, V> | null | undefined, next: ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  if (!prev || prev.size !== next.size) return next;
  for (const [k, v] of next) if (!prev.has(k) || prev.get(k) !== v) return next;
  return prev;
}
