// Small things a team keeps beside its shared records (docs/design/builder-app-views.md, "For the team"), one room for each kind:
// `<key>.views` for the saved views of an app made in Builder. An entry says what to show, never a record or a number from one, so
// who may see the records decides what anyone reads through it. The Portal holds such a room to the app's levels like every other
// (crates/mini-portal/src/service/collab_roles.rs): who only looks reads it, who may add makes and changes their own.
//
// Opened when it is first asked for, not with the app. Changes go out now or not at all, so that something nobody else can see is
// never taken for a shared one.
import type { CollabRoom } from "./collab";
import { atLeast, isOwn, type TeamLevel } from "./teamRoles";

type Value = Record<string, unknown>;
export interface KeptThing { id: string; value: unknown; /** Who made it. */ by: string; mine: boolean; /** Which version of it this is: given back when it is changed. */ rev: number }
export interface TeamKept {
  /** Oldest first. Waits for the Portal's answer the first time; offline, what this device has. */
  list(): Promise<KeptThing[]>;
  /** `rev`: the version it was changed from; 0 for a new one. Rejects, in words for the person, when it did not hold. */
  save(id: string, value: object, rev?: number): Promise<void>;
  remove(id: string, rev?: number): Promise<void>;
  /** Whether this person may make one, or change this one. */
  may(id?: string): boolean;
  onChange(cb: () => void): () => void;
}
export interface TeamKeptHost {
  /** What one is called, and how many there may be of what size. */
  what: { one: string; many: string; rows: number; bytes: number };
  open(): Promise<CollabRoom<Value, unknown>>;
  /** One change straight to the Portal, never through the queue for offline work. The code of the refusal, or nothing. */
  send(op: { op: "set"; id: string; value: Value; ifSeq: number } | { op: "del"; id: string; ifSeq?: number }): Promise<string | undefined>;
  /** The shared records are open here. */
  on(): boolean;
  offline(): boolean;
  level(): TeamLevel;
  me(): { id: string; name: string };
  nameOf(id: string): string;
  words: { offline: string; closed: string };
}

export function teamKept(host: TeamKeptHost): TeamKept & { reset(): void } {
  const { one, many, rows, bytes } = host.what, readOnly = `You can use this ${one} but not change it.`;
  let room: Promise<CollabRoom<Value, unknown>> | null = null, now: CollabRoom<Value, unknown> | null = null;
  const subs = new Set<() => void>();
  const tell = () => { for (const cb of [...subs]) { try { cb(); } catch (e) { console.error(`[mini] shared ${many} listener failed`, e); } } };
  const opened = () => {
    if (!host.on()) return Promise.reject(new Error(host.words.closed));
    if (room) return room;
    const mine: Promise<CollabRoom<Value, unknown>> = host.open().then((r) => {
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
  const makerOf = (e: { value: Value; by: string }) => (typeof e.value.addedById === "string" ? e.value.addedById : e.by);
  const may = (id?: string) => {
    if (!host.on() || now?.readOnly || !atLeast(host.level(), "add")) return false;
    const there = id === undefined ? undefined : now?.get(id);
    return !there || atLeast(host.level(), "edit") || isOwn(there.value, there.by, host.me().id);
  };
  const ready = async (id: string) => {
    const r = await opened();
    if (!may(id)) throw new Error(readOnly);
    if (host.offline() || r.status !== "live") throw new Error(host.words.offline);
    return r;
  };
  /** Until the room shows it too: what is asked next is about what is there now. */
  const send = async (r: CollabRoom<Value, unknown>, op: Parameters<TeamKeptHost["send"]>[0]) => {
    const seq = r.get(op.id)?.seq ?? 0, code = await host.send(op);
    if (code) throw new Error(code === "conflict" ? `Someone else changed this ${one} first, so yours was not saved. Look at theirs, then change it again.` : code === "forbidden" || code === "not_yours" ? readOnly : "The change was not saved. Try again.");
    for (let i = 0; i < 40 && now === r && (op.op === "del" ? !!r.get(op.id) : (r.get(op.id)?.seq ?? 0) <= seq); i++) await new Promise((done) => setTimeout(done, 50));
  };
  return {
    may,
    async list() {
      const r = await opened();
      return r.entries().filter((e) => !!e.value && typeof e.value === "object").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
        .map((e) => ({ id: e.id, value: e.value, by: host.nameOf(makerOf(e)), mine: makerOf(e) === host.me().id, rev: Number.isSafeInteger(e.seq) ? e.seq : 0 }));
    },
    async save(id, value, rev = 0) {
      const r = await ready(id);
      // Whose it is stays with it when somebody else changes it: the Portal goes by that too.
      const there = r.get(id);
      const next: Value = { ...value, addedById: there ? makerOf(there) : host.me().id };
      if (new TextEncoder().encode(JSON.stringify(next)).length > bytes) throw new Error(`This ${one} holds too much to share.`);
      if (!there && r.entries().length >= rows) throw new Error(`There is room for ${rows} shared ${many}. Remove one nobody needs.`);
      await send(r, { op: "set", id, value: next, ifSeq: rev });
    },
    async remove(id, rev) {
      const r = await ready(id);
      if (!r.get(id)) return;
      await send(r, { op: "del", id, ...(rev ? { ifSeq: rev } : {}) });
    },
    onChange(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    reset() {
      const open = now;
      room = null; now = null;
      open?.close();
      tell();
    },
  };
}
