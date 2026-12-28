// The room of a table of shared records, with every time on this person's clock (sdk/types/recordTimes.ts says how they are kept).
// Everything above it (the page, "What changed", questions after a clash) sees one clock and never what stands beside a time.
import { recordTimes, writtenElsewhere } from "@mini/types/recordTimes";
import type { CollabEntry } from "@mini/types";
import type { CollabEvents, CollabRoom } from "./collab";
import { CollabConflictError } from "./errors";
import { isRecord } from "./protocol";
import type { RecordValue } from "./teamRecords";

type Room = CollabRoom<RecordValue, unknown>;
type Entry = CollabEntry<RecordValue>;

/**
 * A table's room as it is used here. `sentAs`: a record as it goes to the Portal, for a change that does not go through the room.
 * `written`: the times of a record that a teammate wrote on another clock, as they had them, to say whose time is whose.
 */
export interface TimedRoom extends Room { sentAs(id: string, value: RecordValue): RecordValue; written(id: string): Record<string, string> | null; /** Some record here has such a time. */ abroad(): boolean }

export function onThisClock(room: Room): TimedRoom {
  const times = recordTimes();
  const here = <V>(id: string, v: V): V => (isRecord(v) ? (times.here(id, v) as V) : v), sent = <V>(id: string, v: V): V => (isRecord(v) ? (times.sent(id, v) as V) : v);
  const entry = <E extends Entry | undefined>(e: E): E => { if (!e) return e; const value = here(e.id, e.value); return value === e.value ? e : { ...e, value }; };
  /** A change that waits, or was not taken: all that it holds of the record. */
  const write = <W extends { id: string; op?: string }>(w: W): W => (w.op === "arr" ? w : { ...w, ...Object.fromEntries((["value", "base", "was"] as const).flatMap((k) => (k in w ? [[k, here(w.id, (w as Record<string, unknown>)[k])]] : []))) });
  /** Kept for each record: the line above the app asks after every change. */
  const looked = new WeakMap<object, Record<string, string> | null>();
  const elsewhere = (v: unknown) => { if (!isRecord(v)) return null; let w = looked.get(v); if (w === undefined) looked.set(v, (w = writtenElsewhere(v))); return w; };
  const failed = (e: unknown): never => { throw e instanceof CollabConflictError ? new CollabConflictError(entry(e.current as Entry), e.message) : e; };
  const events: { [K in keyof CollabEvents<RecordValue, unknown>]?: (e: CollabEvents<RecordValue, unknown>[K]) => CollabEvents<RecordValue, unknown>[K] } = {
    change: (e) => ({ ...e, entries: e.entries.map(entry) }),
    conflict: (e) => ({ ...e, mine: here(e.id, e.mine), theirs: entry(e.theirs) }),
    unsent: (e) => ({ ...e, writes: e.writes.map(write) }),
    refused: (e) => ({ ...e, writes: e.writes.map(write) }),
  };
  const own: Partial<TimedRoom> = {
    get: (id) => entry(room.get(id)),
    entries: () => room.entries().map(entry),
    view: () => { const v = room.view(); return { ...v, entries: v.entries.map(entry) }; },
    update: (id, value, o) => room.update(id, sent(id, value), o?.base ? { ...o, base: sent(id, o.base) } : o).then(entry, failed),
    patch: (id, fields, base) => room.patch(id, sent(id, fields as RecordValue), sent(id, base)).then(entry, failed),
    batch: (ops, options) => room.batch(ops.map((o) => (o.op === "set" ? { ...o, value: sent(o.id, o.value), ...(o.base ? { base: sent(o.id, o.base) } : {}) } : o)), options).catch(failed),
    unsent: () => room.unsent().map(write),
    waiting: () => room.waiting().map(write),
    subscribe: (type, cb) => { const turn = events[type]; return room.subscribe(type, turn ? (e) => cb(turn(e)) : cb); },
    sentAs: sent,
    written: (id) => elsewhere(room.get(id)?.value),
    abroad: () => room.entries().some((e) => elsewhere(e.value) !== null),
  };
  return new Proxy(room, { get: (at, key) => { const mine = (own as Record<PropertyKey, unknown>)[key]; if (mine) return mine; const v = Reflect.get(at, key, at) as unknown; return typeof v === "function" ? v.bind(at) : v; } }) as TimedRoom;
}
