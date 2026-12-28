// What the rooms beside an app's shared records have in common (teamKept.ts, teamReports.ts): opened when it is first asked for, not
// with the app, and an entry belongs to whoever made it.
import type { CollabRoom } from "./collab";
import { atLeast, isOwn, type TeamLevel } from "./teamRoles";

export type BesideValue = Record<string, unknown>;
export interface TeamBesideHost {
  open(): Promise<CollabRoom<BesideValue, unknown>>;
  /** The shared records are open here. */
  on(): boolean;
  offline(): boolean;
  level(): TeamLevel;
  me(): { id: string; name: string };
  nameOf(id: string): string;
  words: { offline: string; closed: string };
}

/** `many`: what is in the room. `readOnly`: what somebody reads who may not change one. */
export function teamBeside(host: TeamBesideHost, many: string, readOnly: string) {
  let room: Promise<CollabRoom<BesideValue, unknown>> | null = null, now: CollabRoom<BesideValue, unknown> | null = null;
  const subs = new Set<() => void>();
  const tell = () => { for (const cb of [...subs]) { try { cb(); } catch (e) { console.error(`[mini] shared ${many} listener failed`, e); } } };
  const opened = () => {
    if (!host.on()) return Promise.reject(new Error(host.words.closed));
    if (room) return room;
    const mine: Promise<CollabRoom<BesideValue, unknown>> = host.open().then((r) => {
      if (room !== mine) { r.close(); throw new Error(host.words.closed); }
      now = r;
      r.subscribe("change", tell);
      r.subscribe("access", tell);
      r.subscribe("status", tell);
      return r;
    });
    room = mine;
    // Tried again the next time somebody looks.
    mine.catch(() => { if (room === mine) room = null; });
    return mine;
  };
  const makerOf = (e: { value: BesideValue; by: string }) => (typeof e.value.addedById === "string" ? e.value.addedById : e.by);
  const may = (id?: string) => {
    if (!host.on() || now?.readOnly || !atLeast(host.level(), "add")) return false;
    const there = id === undefined ? undefined : now?.get(id);
    return !there || atLeast(host.level(), "edit") || isOwn(there.value, there.by, host.me().id);
  };
  return {
    may,
    /** Whether `r` is the room of now. */
    is: (r: CollabRoom<BesideValue, unknown>) => now === r,
    /** The room, for a change to `id`: rejects, in words for the person, when they may not make it or it could not go out. */
    async ready(id: string) {
      const r = await opened();
      if (!may(id)) throw new Error(readOnly);
      if (host.offline() || r.status !== "live") throw new Error(host.words.offline);
      return r;
    },
    /** Oldest first. `pending`: this device's own change is still on its way. */
    async list() {
      const r = await opened();
      return r.entries().filter((e) => !!e.value && typeof e.value === "object").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
        .map((e) => ({ id: e.id, value: e.value as unknown, by: host.nameOf(makerOf(e)), mine: makerOf(e) === host.me().id, rev: Number.isSafeInteger(e.seq) ? e.seq : 0, pending: !!e.pending }));
    },
    /** `value` as it is kept. Whose it is stays with it when somebody else changes it: the Portal goes by that too. */
    owned(r: CollabRoom<BesideValue, unknown>, id: string, value: object, limit: { rows: number; bytes: number; full: string; large: string }): BesideValue {
      const there = r.get(id);
      const next: BesideValue = { ...value, addedById: there ? makerOf(there) : host.me().id };
      if (new TextEncoder().encode(JSON.stringify(next)).length > limit.bytes) throw new Error(limit.large);
      if (!there && r.entries().length >= limit.rows) throw new Error(limit.full);
      return next;
    },
    onChange(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; },
    reset() {
      const open = now;
      room = null; now = null;
      open?.close();
      tell();
    },
  };
}
