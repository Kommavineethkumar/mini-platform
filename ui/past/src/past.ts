// What a team's shared items were before: earlier versions of an item, and the ones somebody deleted, with a way back.
// docs/design/shared-history.md.
//
// The portal keeps the newest value of every entry and nothing else, so a teammate's edit or delete is the end of what was
// there. An app that shares items keeps their past itself, in a second room beside the one the items are in (`<room>-past`,
// same place, same members): the items' own room, and every older version of the app that reads it, know nothing of it.
//
//   v.<id>  a version: the item as somebody left it (`edit`), or as it stood before their edit when no version held that (`was`)
//   g.<id>  a deleted item, as it was
//
// Each entry is written by the person whose edit or delete it is, so who and when are the portal's own stamp; one that names
// somebody else is not shown. One sitting at an item is one version, written again as it goes on. Everything here can be missing
// (an older Mini edited, someone was offline, room was needed): it never stands in the way of an edit, only of a delete that says
// it can be undone. View-free; usePast.ts opens it and DeletedShared.tsx draws the deleted ones.
import type { CollabRoom } from "@mini/sdk";

export interface Author { id: string; name: string }
export interface PastValue<T> { v: 1; kind: "was" | "edit" | "gone"; /** The item it is of. */ of: string; value: T; by: Author; at: number }
export type PastRoom<T> = CollabRoom<PastValue<T>, unknown>;

export interface PastLimits {
  /** Versions kept of one item. */
  versions: number;
  /** Entries and bytes in the room: well inside the portal's 2000 and 4 MB, and little enough to load. */
  entries: number; bytes: number;
  /** One entry, the portal's own most. */
  entryBytes: number;
  /** An edit this long after the person's last one starts a new version, and so does one this long after the first. */
  sittingMs: number; longestMs: number;
  /** Once somebody else changed the item in between, a sitting this old ends: what they wrote gets a version of its own. */
  turnMs: number;
  /** The newest state of a sitting is written once typing has rested this long. */
  restMs: number;
  /** How long a deleted item can be brought back. */
  keepMs: number;
}
export const PAST_LIMITS: PastLimits = {
  versions: 20, entries: 600, bytes: 2 * 1024 * 1024, entryBytes: 64 * 1024,
  sittingMs: 10 * 60_000, longestMs: 60 * 60_000, turnMs: 5 * 60_000, restMs: 6_000, keepMs: 30 * 86_400_000,
};
/** What an entry costs the room beside its JSON. */
const OVERHEAD = 160;
const MAX_NAME = 80;

export interface Version<T> { id: string; value: T; by: Author; mine: boolean; at: number; /** The item before this person's edit, not after it. */ before: boolean }
export interface Gone<T> { id: string; of: string; value: T; by: Author; mine: boolean; at: number }

/** What a delete says when no copy could be kept, so nothing was deleted. */
export const NOT_KEPT = "A copy to bring back could not be kept, so nothing was deleted. Try again in a moment.";

export const pastRoomName = (room: string): string => `${room}-past`;

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const UTF8 = new TextEncoder();
const bytesOf = (v: unknown): number => UTF8.encode(JSON.stringify(v)).length + OVERHEAD;
const freshId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The room's check of an entry, for what goes out as for what comes in. `valid`: why a value is no item of the app, or null. */
export const pastProblem = (valid: (id: string, value: unknown) => string | null) => (id: string, value: unknown): string | null => {
  if (!isRec(value) || value.v !== 1 || !/^[vg]\.[a-z0-9]{8,40}$/.test(id)) return "not a kept version";
  if (typeof value.of !== "string" || !value.of || value.of.length > 256) return "no item it is of";
  if ((id[0] === "g") !== (value.kind === "gone") || (value.kind !== "gone" && value.kind !== "was" && value.kind !== "edit")) return "not a kind of version";
  if (!isRec(value.by) || typeof value.by.id !== "string" || !value.by.id || typeof value.by.name !== "string" || value.by.name.length > 400) return "nobody it is by";
  if (typeof value.at !== "number" || !Number.isFinite(value.at) || value.at < 0) return "no time";
  return valid(value.of, value.value);
};

export interface Past<T> {
  /** Read the past: the room is only opened once it is needed. False when it could not be. */
  open(): Promise<boolean>;
  readonly state: "closed" | "opening" | "ready" | "failed";
  /** This person may write here, so an edit is kept and an item can be brought back. */
  readonly canWrite: boolean;
  /** The kept versions of an item, oldest first. */
  versions(of: string): Version<T>[];
  /** What was deleted and can still be brought back, newest first. `there`: the item is in its room (again). */
  deleted(there: (of: string) => boolean): Gone<T>[];
  /** This person changed an item, and it is saved. `before` is undefined for a new one. Never throws, never waited for. */
  edited(of: string, before: T | undefined, after: T): void;
  /** The next edit is a new version, however soon it comes: before an earlier version is put back. */
  mark(of: string): Promise<void>;
  /** Write now what waits for typing to rest: before the item, or the app, is left. */
  settle(): Promise<void>;
  /** Whether a copy of this fits, so a delete can say that it can be undone. */
  fits(of: string, value: T): boolean;
  /** Keep an item about to be deleted. It rejects when no copy was kept: then do not delete. */
  keep(of: string, value: T): Promise<void>;
  /** The item is there again, or was not deleted after all. */
  back(of: string): Promise<void>;
  /** Remove everything kept of an item, for everyone. */
  forget(of: string): Promise<void>;
  /** Remove everything kept of every item, for everyone: what they were in is not shared any more. */
  empty(): Promise<void>;
  subscribe(cb: () => void): () => void;
  close(): void;
}

interface Sitting<T> { key: string; first: number; last: number; value: T; written: T | undefined; timer?: ReturnType<typeof setTimeout> }

export function createPast<T>({ room: opens, self, same, limits = PAST_LIMITS, now = Date.now }: {
  /** Opens the room of the past, with `pastProblem` as its check and `entryBytes` as its most for an entry. */
  room: () => Promise<PastRoom<T>>;
  self: Author;
  /** Two values that need no version between them. */
  same: (a: T, b: T) => boolean;
  limits?: PastLimits; now?: () => number;
}): Past<T> {
  const me: Author = { id: self.id, name: self.name.slice(0, MAX_NAME) };
  const sittings = new Map<string, Sitting<T>>(), listeners = new Set<() => void>();
  let room: PastRoom<T> | null = null, opening: Promise<boolean> | null = null, state: Past<T>["state"] = "closed", closed = false;
  // One write after another: each looks at what the ones before it left.
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <R>(job: () => Promise<R>): Promise<R> => { const run = line.then(job); line = run.catch(() => {}); return run; };
  const tell = () => { for (const cb of listeners) cb(); };

  const open = (): Promise<boolean> => {
    if (room && room.status !== "closed") return Promise.resolve(true);
    if (closed) return Promise.resolve(false);
    if (opening) return opening;
    state = "opening"; tell();
    opening = opens().then((r) => {
      if (closed) { r.close(); return false; }
      room = r; state = "ready";
      r.subscribe("change", tell); r.subscribe("access", tell); r.subscribe("status", tell);
      // What the portal would not keep is only a version less; heard here, so Mini does not tell the person of it.
      r.subscribe("refused", () => {}); r.subscribe("conflict", () => {});
      r.subscribe("unsent", () => void r.discardUnsent().catch(() => {}));
      return true;
    }, () => { state = "failed"; return false; }).finally(() => { opening = null; tell(); });
    return opening;
  };

  interface Row { id: string; value: PastValue<T>; at: number; seq: number; mine: boolean }
  /** What can be believed: written by the person it names. Oldest first, in the portal's own order; what waits to be sent is last. */
  const rows = (kind: "v" | "g"): Row[] => { let last = 0; return (room && room.status !== "closed" && room.status !== "access-removed" ? room.entries() : [])
    .filter((e) => e.id[0] === kind && (!e.by || e.by === e.value.by.id))
    .sort((a, b) => Number(!!a.pending) - Number(!!b.pending) || a.seq - b.seq)
    // Two computers' clocks may differ by a little: a time never runs back.
    .map((e) => { last = Math.max(last, e.pending || !e.at ? e.value.at : e.at); return { id: e.id, value: e.value, at: last, seq: e.seq, mine: e.value.by.id === me.id }; }); };
  const versionRows = (of: string): Row[] => rows("v").filter((r) => r.value.of === of);

  /** The entries to let go so that `more` bytes in `fresh` new entries fit: old deleted ones, then more versions than an item keeps, then the oldest versions, then the oldest deleted ones. */
  const crowd = (fresh: number, more: number, of?: string): string[] => {
    if (!room) return [];
    const drop = new Set<string>(), t = now(), sizes = new Map(room.entries().map((e) => [e.id, bytesOf(e.value)]));
    let bytes = more, count = fresh;
    for (const n of sizes.values()) { bytes += n; count++; }
    const go = (id: string) => { if (drop.has(id)) return; drop.add(id); bytes -= sizes.get(id) ?? 0; count--; };
    const gone = rows("g"), versions = rows("v"), known = new Set([...gone, ...versions].map((r) => r.id));
    // One that names somebody else as its writer is shown to nobody.
    for (const id of sizes.keys()) if (!known.has(id)) go(id);
    for (const r of gone) if (t - r.at > limits.keepMs) go(r.id);
    const per = new Map<string, Row[]>();
    for (const r of versions) per.set(r.value.of, [...(per.get(r.value.of) ?? []), r]);
    for (const [item, list] of per) for (const r of list.slice(0, Math.max(0, list.length + (item === of ? fresh : 0) - limits.versions))) go(r.id);
    const open = new Set([...sittings.values()].map((s) => s.key));
    for (const r of [...versions.filter((v) => !open.has(v.id)), ...gone]) { if (bytes <= limits.bytes && count <= limits.entries) break; go(r.id); }
    return [...drop];
  };

  const write = async (id: string, value: PastValue<T>): Promise<void> => {
    const r = room;
    if (!r || r.readOnly) throw new Error(NOT_KEPT);
    const had = r.get(id), drop = crowd(had ? 0 : 1, bytesOf(value) - (had ? bytesOf(had.value) : 0), value.of).filter((x) => x !== id);
    // Fifty changes go in one request; what is left over goes with the next version.
    if (drop.length) await r.batch(drop.slice(0, 49).map((x) => ({ op: "del" as const, id: x }))).catch(() => {});
    await r.update(id, value);
  };
  const fits = (of: string, value: T): boolean => bytesOf({ v: 1, kind: "gone", of, value, by: me, at: now() }) <= limits.entryBytes;
  const versionOf = (kind: "was" | "edit", of: string, value: T, at: number): PastValue<T> => ({ v: 1, kind, of, value, by: me, at });

  const put = (of: string, s: Sitting<T>): Promise<void> => {
    clearTimeout(s.timer); s.timer = undefined;
    return inLine(async () => {
      const value = s.value;
      if ((s.written !== undefined && same(s.written, value)) || !fits(of, value)) return;
      if (!await open()) return;
      await write(s.key, versionOf("edit", of, value, s.last));
      s.written = value;
    }).catch(() => {});
  };

  return {
    open,
    get state() { return state; },
    get canWrite() { return !!room && !room.readOnly && room.status !== "closed"; },
    versions: (of) => versionRows(of).map((r) => ({ id: r.id, value: r.value.value, by: r.value.by, mine: r.mine, at: r.at, before: r.value.kind === "was" })),
    deleted(there) {
      const out = new Map<string, Gone<T>>(), t = now();
      for (const r of rows("g").reverse()) if (t - r.at <= limits.keepMs && !out.has(r.value.of) && !there(r.value.of)) out.set(r.value.of, { id: r.id, of: r.value.of, value: r.value.value, by: r.value.by, mine: r.mine, at: r.at });
      return [...out.values()];
    },
    edited(of, before, after) {
      if (closed || (before !== undefined && same(before, after))) return;
      const t = now();
      let s = sittings.get(of);
      if (!s || t - s.last > limits.sittingMs || t - s.first > limits.longestMs || (t - s.first > limits.turnMs && before !== undefined && !same(s.value, before))) {
        if (s) void put(of, s);
        s = { key: `v.${freshId()}`, first: t, last: t, value: after, written: undefined };
        sittings.set(of, s);
        // What it was before is written at once, unless a version already holds just that: it is what the edit takes away.
        if (before !== undefined && fits(of, before)) void inLine(async () => {
          if (!await open()) return;
          const latest = versionRows(of).at(-1);
          if (latest && same(latest.value.value, before)) return;
          await write(`v.${freshId()}`, versionOf("was", of, before, t));
        }).catch(() => {});
      }
      const sitting = s;
      sitting.last = t; sitting.value = after;
      sitting.timer ??= setTimeout(function rest() {
        const left = sitting.last + limits.restMs - now();
        if (left > 0) sitting.timer = setTimeout(rest, left); else void put(of, sitting);
      }, limits.restMs);
    },
    async mark(of) { const s = sittings.get(of); if (!s) return; sittings.delete(of); await put(of, s); },
    async settle() { await Promise.all([...sittings].map(([of, s]) => (s.timer ? put(of, s) : undefined))); await line; },
    fits,
    async keep(of, value) {
      if (!fits(of, value)) throw new Error(NOT_KEPT);
      const s = sittings.get(of);
      if (s) { clearTimeout(s.timer); sittings.delete(of); }
      await inLine(async () => {
        if (!await open()) throw new Error(NOT_KEPT);
        try { await write(`g.${freshId()}`, { v: 1, kind: "gone", of, value, by: me, at: now() }); } catch { throw new Error(NOT_KEPT); }
      });
    },
    async back(of) {
      await inLine(async () => {
        const ids = rows("g").filter((r) => r.value.of === of).map((r) => r.id);
        if (room && !room.readOnly && ids.length) await room.batch(ids.slice(0, 50).map((id) => ({ op: "del" as const, id })));
      }).catch(() => {});
    },
    async forget(of) {
      const s = sittings.get(of);
      if (s) { clearTimeout(s.timer); sittings.delete(of); }
      await inLine(async () => {
        if (!await open() || !room) throw new Error("What was kept of it could not be read. Try again.");
        const ids = room.entries().filter((e) => e.value.of === of).map((e) => e.id);
        for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id })));
      });
    },
    async empty() {
      for (const s of sittings.values()) clearTimeout(s.timer);
      sittings.clear();
      await inLine(async () => {
        if (!await open() || !room) throw new Error("What was kept could not be read. Try again.");
        const ids = room.entries().map((e) => e.id);
        for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id })));
      });
    },
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    close() {
      // What waits is handed over first; the room sends what it was given before it was closed.
      const last = room ? Promise.all([...sittings].map(([of, s]) => (s.timer ? put(of, s) : undefined))) : Promise.resolve();
      for (const s of sittings.values()) clearTimeout(s.timer);
      closed = true; listeners.clear();
      void last.then(() => line).then(() => { room?.close(); state = "closed"; });
    },
  };
}
