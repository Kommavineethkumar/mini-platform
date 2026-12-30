// A made app on a person's other computers (docs/design/builder-own-devices.md). Their own records, saved views, templates and layout stay
// in the app's own storage, where the app reads them; this keeps a copy in rooms of the Portal that belong to that one person,
// and brings what another computer of theirs changed back into the storage. Off until the person turns it on.
//
// The storage is the truth on each computer. What the Portal had at the last look stands beside it (`base`), so a change here, a
// change there and both at once can be told apart. A value from the Portal is only written over the exact one it was compared
// with (`compareExchange`), so what the page saves in the same moment is never lost.
import { isPersonalScope, type OwnHost, type OwnScope } from "./ownDevicesHost";
import { mergeFields } from "./collab";
import { MiniApiError } from "./errors";
import { isRecord, sameData } from "./protocol";
import { takeApart } from "./teamJoin";
import type { RecordValue } from "./teamRecords";

/** Where the app keeps what goes along, and how to hear that it changed. */
export interface OwnKept {
  /** The key prefix of its records: `<records><table>:<id>`. */
  records: string;
  /** The key prefix of what the page itself remembers: views, layout, settings. */
  settings: string;
  /** What of those stays on each computer: marks that only mean something there. */
  stays?: readonly string[];
  /** Starts of the settings that hold a list of saved views or templates (`[{id, …}]`, as text): two lists are put together one by one. */
  lists?: readonly string[];
  /** Settings that say how far something was counted (`{table: {lead: 42}}`, as text): the highest of both computers holds. */
  counts?: readonly string[];
  /** `fn` hears the storage keys that changed, by whom ever; null when some may have been missed. */
  watch?(fn: (keys: string[] | null) => void): void;
  /** Settled once what was typed a moment ago is stored. */
  stored?(): Promise<void>;
}
/** The same thing changed on two computers: what it is here now, and what this computer had made of it. */
export interface OwnClash {
  key: string;
  /** The table and record; no table for the app's layout or a setting. */
  table: string; id: string;
  field?: string;
  mine: unknown; theirs: unknown;
  /** The record as it is now, to name it. */
  value: RecordValue;
  at: number;
}
export interface OwnState {
  /** `none`: this workspace has nothing for it. `asked`: it is on elsewhere, and this computer has records of its own. */
  at: "none" | "off" | "asked" | "on";
  busy: boolean; offline: boolean;
  /** How many records, or lists of views or templates, are too large to go along. */
  large: number;
  problem?: string;
  notice?: string;
  clashes: number;
}
export interface OwnDevices {
  state(): OwnState;
  onState(cb: () => void): () => void;
  /** Turns it on, or adds this computer where it is on already. */
  start(): Promise<void>;
  /** This computer goes on by itself. What is here stays. */
  leave(): Promise<void>;
  /** For all computers: the copy on the Portal is deleted. What each computer has stays there. */
  stop(): Promise<void>;
  clashes(): OwnClash[];
  settle(key: string, keep: "mine" | "theirs"): Promise<void>;
  dismiss(): void;
  /** What waits goes out and what is new comes in, now. */
  sync(): Promise<void>;
  ready: Promise<void>;
  close(): void;
}

interface Entry { seq: number; value?: unknown }
interface Base { s: number; v: unknown }
interface Room { generation: string; head: number; entries: Map<string, Entry> }
interface Kept { on?: true; /** The round this computer said no to. */ no?: number; rooms?: Record<string, { g: string; h: number }> }
interface Saved { table: string; id: string; mine: Record<string, unknown>; at: number }
/** One kind of thing that goes along: a table's records, or the settings. */
interface Part {
  room: string; table: string; prefix: string;
  /** The entry's name and value for what is stored under a key, or null for what stays here. */
  out(name: string, raw: unknown): { id: string; value: unknown } | null;
  /** The storage key's name and value for an entry of the room, or null for what is not one. */
  into(id: string, value: unknown): { name: string; raw: unknown } | null;
  id(name: string): string | null;
}
interface Op { op: "set" | "del"; id: string; value?: unknown; ifSeq: number }

const MOST_ROWS = 2000, MOST_BYTES = 64 * 1024 - 512, OPS = 50, OPS_BYTES = 600 * 1024, TRIES = 6, CLASHES = 100;
const SOON_MS = 1200, AGAIN_MS = [5_000, 20_000, 60_000, 300_000], ROOM_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const OFFLINE = "Mini cannot reach your workspace now. Try again when you are connected.";
const FULL = "This app has more in it than can be kept on your other computers.";
const ON = "on", SETTING = "s:", VIEW_TIME = "updatedAt";
/** Among what is to be looked at: the room itself changed. */
const THERE = "";
const nameOf = (p: Part) => (id: string) => p.into(id, { v: 0 })?.name ?? id;
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v) ?? "").length;
const isRow = (v: unknown): v is RecordValue => isRecord(v) && !Array.isArray(v);
/** When it was changed says nothing about what it is. */
const bare = (v: unknown): unknown => { if (!isRow(v)) return v; const { [VIEW_TIME]: _, ...rest } = v; return rest; };
const same = (a: unknown, b: unknown) => sameData(bare(a), bare(b));
const parsed = (v: unknown): unknown => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return undefined; } };
const refusal = (e: unknown, status: number) => e instanceof MiniApiError && e.status === status;

/** What two computers made of one record. `fields`: what both changed; there the other's stays until the person says. */
function joinRows(base: RecordValue | undefined, mine: RecordValue, theirs: RecordValue): { value: RecordValue; fields: string[] } {
  const strip = (v: RecordValue) => bare(v) as RecordValue;
  const made = strip(mine), now = strip(theirs);
  // Added on both by themselves: when each was made is no question.
  if (!base && "createdAt" in now) made.createdAt = now.createdAt;
  const { send, fields } = takeApart(base ? strip(base) : {}, made, now);
  return { value: { ...(send ?? now), [VIEW_TIME]: Math.max(Number(mine[VIEW_TIME]) || 0, Number(theirs[VIEW_TIME]) || 0) + 1 }, fields };
}
/** Two lists of saved views or templates, one by one. A view that both changed stays as the other computer has it. */
function joinLists(base: unknown, mine: unknown, theirs: unknown): { value: unknown; lost: boolean } | null {
  const list = (v: unknown) => { const l = parsed(v); return Array.isArray(l) && l.every((x) => isRecord(x) && typeof x.id === "string") ? (l as { id: string }[]) : null; };
  const was = list(base) ?? [], here = list(mine), there = list(theirs);
  if (!here || !there) return null;
  const find = (l: { id: string }[], id: string) => l.find((x) => x.id === id);
  let lost = false;
  const out: { id: string }[] = [];
  for (const id of [...new Set([...there, ...here].map((x) => x.id))]) {
    const b = find(was, id), m = find(here, id), t = find(there, id);
    if (m && t) { if (!same(m, t) && !same(m, b) && !same(t, b)) lost = true; out.push(same(t, b) ? m : t); }
    // Gone on one computer: gone, unless the other changed it since.
    else if (!b || !same(m ?? t, b)) out.push((m ?? t) as { id: string });
  }
  return { value: JSON.stringify(out), lost };
}
/** Two counts of the same things: the higher of each, so that no number is given again. */
function furthest(mine: unknown, theirs: unknown): unknown {
  if (isRow(mine) && isRow(theirs)) return Object.fromEntries([...new Set([...Object.keys(theirs), ...Object.keys(mine)])].map((k) => [k, furthest(mine[k], theirs[k])]));
  return typeof mine === "number" && typeof theirs === "number" ? Math.max(mine, theirs) : (theirs ?? mine);
}
/** A setting that both computers changed. An object is put together field by field where they do not disagree. */
function joinSettings(base: unknown, mine: unknown, theirs: unknown, lists: boolean): { value: unknown; lost: boolean } {
  const views = lists ? joinLists(base, mine, theirs) : null;
  if (views) return views;
  const b = parsed(base), m = parsed(mine), t = parsed(theirs);
  if (isRow(b) && isRow(m) && isRow(t)) { const all = mergeFields(b, m, t); if (all.ok) return { value: JSON.stringify(all.value), lost: false }; }
  return { value: theirs, lost: true };
}

export function openOwnDevices(host: OwnHost, o: { key: string; tables: readonly string[]; kept: OwnKept }): OwnDevices {
  const { kv } = host, { kept } = o, subs = new Set<() => void>(), offs: (() => void)[] = [];
  const session = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const setRoom = `own.${o.key}.set`;
  const parts: Part[] = [
    ...o.tables.map((table): Part => ({
      room: `own.${o.key}.t-${table}`, table, prefix: `${kept.records}${table}:`, id: (name) => name,
      out: (name, raw) => { if (!isRow(raw)) return null; const { id: _, ...value } = raw; return { id: name, value }; },
      into: (id, value) => (isRow(value) ? { name: id, raw: { ...value, id } } : null),
    })),
    {
      room: setRoom, table: "", prefix: kept.settings, id: (name) => (kept.stays?.includes(name) ? null : SETTING + name),
      out: (name, raw) => (kept.stays?.includes(name) ? null : { id: SETTING + name, value: { v: raw } }),
      into: (id, value) => { const name = id.slice(SETTING.length); return id.startsWith(SETTING) && isRecord(value) && "v" in value && !kept.stays?.includes(name) ? { name, raw: value.v } : null; },
    },
  ];
  const able = !!kv.compareExchange && parts.every((p) => ROOM_NAME.test(p.room));

  let scope: OwnScope | null = null, workspace = "", mem: Kept = {}, at: OwnState["at"] = "none", round = 0;
  let busy = false, offline = false, closed = false, visible = true, problem: string | undefined, notice: string | undefined, failed = 0;
  let saved: Saved[] = [], shown = new Map<string, RecordValue>(), timer: ReturnType<typeof setTimeout> | null = null, goes = 0, back: ReturnType<typeof setTimeout> | null = null;
  const rooms = new Map<string, Room>(), large = new Map<string, Set<string>>();
  /** What is to be looked at: null for everything of a part. */
  const due = new Map<Part, Set<string> | null>();
  const call = () => { for (const cb of [...subs]) { try { cb(); } catch (e) { console.error("[mini] own devices listener failed", e); } } };

  const home = () => `own/v1/${o.key}/${scope?.key}/${scope?.self}`;
  const baseAt = (p: Part, id = "") => `${home()}/b/${p.room}/${id}`;
  const url = (room: string, action = "", extra: Record<string, string> = {}) => {
    const q = new URLSearchParams(extra);
    if (scope?.account) q.set("account", scope.account);
    if (scope?.orgId) q.set("org", scope.orgId);
    return `/api/v1/collab/person/${encodeURIComponent(scope?.workspaceId ?? "")}/${encodeURIComponent(room)}${action}?${q}`;
  };

  // ---- the storage
  const readAll = async (prefix: string): Promise<Map<string, unknown>> => {
    if (kv.getPrefix) {
      const rows = await kv.getPrefix(prefix, MOST_ROWS, workspace);
      if (rows.length < MOST_ROWS) return new Map(rows.map((r) => [r.key.slice(prefix.length), r.value]));
    }
    const keys = await kv.list(prefix, workspace);
    return readSome(prefix, keys.map((k) => k.slice(prefix.length)));
  };
  const readSome = async (prefix: string, names: readonly string[]): Promise<Map<string, unknown>> => {
    const out = new Map<string, unknown>();
    for (let i = 0; i < names.length; i += 500) {
      const part = names.slice(i, i + 500).map((n) => prefix + n);
      const got = kv.getMany ? await kv.getMany(part, workspace) : Object.fromEntries(await Promise.all(part.map(async (k) => [k, await kv.get(k, workspace)] as const)));
      for (const k of part) if (got[k] !== undefined) out.set(k.slice(prefix.length), got[k]);
    }
    return out;
  };
  /** False: it is not what it was any more, so it is compared again. */
  const swap = async (k: string, was: unknown, next: unknown): Promise<boolean> => {
    const done = await kv.compareExchange?.(k, was, next, workspace);
    if (done === undefined) throw new Error("Update Mini to use this on your other computers.");
    return done;
  };
  const several = async <T>(all: readonly T[], fn: (x: T) => Promise<unknown>) => { for (let i = 0; i < all.length; i += 8) await Promise.all(all.slice(i, i + 8).map(fn)); };
  const keepMem = async (next: Kept) => { mem = next; await kv.set(home(), mem, workspace); };
  const keepClashes = async (next: Saved[]) => { saved = next.slice(-CLASHES); await kv.set(`${home()}/clash`, saved, workspace); };
  const forget = async (p: Part) => { await several([...(await readAll(baseAt(p))).keys()], (id) => kv.delete(baseAt(p, id), workspace)); };

  // ---- the Portal
  const ask = async <R>(method: string, path: string, body?: unknown): Promise<R> => {
    if (!host.request) throw new MiniApiError("network_error", "No host connection.");
    return host.request<R>(method, path, body);
  };
  /** Brings what is known of a room up to date. The ids that changed; null when all of it is to be looked at. */
  const pull = async (room: string): Promise<Set<string> | null> => {
    const had = rooms.get(room);
    const r = await ask<Record<string, unknown>>("GET", url(room, "", had ? { since: String(had.head) } : {}));
    const doc = isRecord(r.doc) ? r.doc : r, head = Number(r.head ?? doc.head) || 0, generation = String(r.roomGeneration ?? "");
    if (had && had.generation === generation && head >= had.head && Array.isArray(r.ops)) {
      const ids = new Set<string>();
      for (const op of r.ops) if (isRecord(op) && typeof op.id === "string") { ids.add(op.id); had.entries.set(op.id, { seq: Number(op.seq) || 0, ...(op.op === "set" ? { value: op.value } : {}) }); }
      had.head = head;
      return ids;
    }
    const entries = new Map<string, Entry>();
    for (const [id, e] of Object.entries(isRecord(doc.entries) ? doc.entries : {})) if (isRecord(e)) entries.set(id, { seq: Number(e.seq) || 0, ...(e.tomb ? {} : { value: e.value }) });
    rooms.set(room, { generation, head, entries });
    return null;
  };
  const send = async (room: Room, name: string, ops: Op[], done: (op: Op, seq: number) => void): Promise<boolean> => {
    const r = await ask<{ head?: number; roomGeneration?: string; applied?: { i: number; seq: number }[]; rejected?: { i: number; code: string; current?: unknown }[] }>("POST", url(name, "/ops"), { session, ops });
    for (const a of r.applied ?? []) {
      const op = ops[a.i];
      if (!op) continue;
      room.entries.set(op.id, { seq: a.seq, ...(op.op === "set" ? { value: op.value } : {}) });
      done(op, a.seq);
    }
    if (typeof r.roomGeneration === "string") room.generation = r.roomGeneration;
    const refused = r.rejected ?? [], other = refused.find((x) => x.code !== "conflict" && x.code !== "room_changed");
    if (other) throw new Error("Some of it could not be sent to your other computers. Update Mini and try again.");
    // Somebody else's numbers may stand between: the next look asks from where this one was.
    return refused.length === 0;
  };

  // ---- one part
  async function part(p: Part, touched: Set<string> | null): Promise<void> {
    let ids = touched, all = touched === null;
    let returned = 0, stayed = 0;
    const lost: Saved[] = [];
    await kept.stored?.().catch(() => {});
    // What came in is told as a change here too: where all is as it was at the last look, there is nothing to ask the Portal.
    if (touched && !touched.has(THERE) && rooms.has(p.room)) {
      const names = [...touched], [here, bases] = await Promise.all([readSome(p.prefix, names.map(nameOf(p))), readSome(baseAt(p), names)]);
      if (names.every((id) => { const name = nameOf(p)(id), b = bases.get(id), l = here.has(name) ? p.out(name, here.get(name)) : null; return l ? isRecord(b) && same(l.value, b.v) : !b; })) return;
    }
    for (let go = 0; ; go++) {
      if (go >= TRIES) throw new MiniApiError("network_error", "Too much changes at once.");
      if (all || !rooms.has(p.room)) rooms.delete(p.room);
      const fresh = await pull(p.room);
      const room = rooms.get(p.room) as Room, was = mem.rooms?.[p.room];
      if (fresh === null) all = true;
      // The room was deleted, or came back from a backup: what stood in it before says nothing about it now.
      if (was && (was.g !== room.generation || was.h > room.head)) { await forget(p); all = true; }
      if (!all) ids = new Set([...(ids ?? []), ...(fresh ?? [])]);
      const look = all ? null : [...(ids ?? [])].filter((id) => id !== THERE);
      const [here, bases] = look
        ? await Promise.all([readSome(p.prefix, look.map(nameOf(p))), readSome(baseAt(p), look)])
        : await Promise.all([readAll(p.prefix), readAll(baseAt(p))]);
      if (p.table && here.size > MOST_ROWS) throw new Error(FULL);
      const mine = new Map<string, { name: string; raw: unknown; value: unknown }>();
      for (const [name, raw] of here) { const e = p.out(name, raw); if (e) mine.set(e.id, { name, raw, value: e.value }); }
      const big = look ? (large.get(p.room) ?? new Set<string>()) : new Set<string>();
      large.set(p.room, big);

      const ops: Op[] = [], keep = new Map<string, Base | null>(), names = new Set(look ?? [...mine.keys(), ...room.entries.keys(), ...bases.keys()]);
      let again = false;
      const bring = async (id: string, value: unknown, seq: number, raw?: unknown): Promise<boolean> => {
        const next = p.into(id, value);
        if (!next) return true;
        // The page tells a change of somebody else's by its time (saving.ts), so that is never the same.
        if (isRow(next.raw) && isRow(raw) && next.raw[VIEW_TIME] === raw[VIEW_TIME]) next.raw = { ...next.raw, [VIEW_TIME]: (Number(raw[VIEW_TIME]) || 0) + 1 };
        const done = await swap(p.prefix + next.name, raw, next.raw);
        if (done) keep.set(id, { s: seq, v: room.entries.get(id)?.value }); else again = true;
        return done;
      };
      await several([...names], async (id) => {
        if (!p.into(id, p.table ? {} : { v: 0 })) return;
        const l = mine.get(id), entry = room.entries.get(id), r = entry && "value" in entry ? entry : undefined, saidBase = bases.get(id), b = isRecord(saidBase) ? (saidBase as unknown as Base) : undefined;
        const set = (value: unknown) => { if (bytes(value) > MOST_BYTES) { big.add(id); return; } big.delete(id); ops.push({ op: "set", id, value, ifSeq: r?.seq ?? 0 }); };
        if (l && r) {
          if (same(l.value, r.value)) { big.delete(id); if (!b || !same(b.v, r.value) || b.s !== r.seq) keep.set(id, { s: r.seq, v: r.value }); return; }
          if (b && same(l.value, b.v)) { await bring(id, r.value, r.seq, l.raw); return; }
          if (b && same(r.value, b.v)) { set(l.value); return; }
          // Changed on both since they last agreed.
          if (p.table) {
            const { value, fields } = joinRows(b?.v as RecordValue | undefined, l.value as RecordValue, r.value as RecordValue);
            if (!(await bring(id, value, r.seq, l.raw))) return;
            if (fields.length) lost.push({ table: p.table, id, mine: Object.fromEntries(fields.map((f) => [f, (l.value as RecordValue)[f]])), at: Date.now() });
            if (!same(value, r.value)) set(value);
          } else {
            const { value, lost: gone } = kept.counts?.includes(l.name) ? { value: JSON.stringify(furthest(parsed((l.value as { v: unknown }).v), parsed((r.value as { v: unknown }).v))), lost: false } : joinSettings((b?.v as { v?: unknown } | undefined)?.v, (l.value as { v: unknown }).v, (r.value as { v: unknown }).v, !!kept.lists?.some((x) => l.name.startsWith(x)));
            if (!(await bring(id, { v: value }, r.seq, l.raw))) return;
            // Two computers that never met: the layout of the ones that are on is what the person asked for.
            if (gone && b) lost.push({ table: "", id, mine: { v: (l.value as { v: unknown }).v }, at: Date.now() });
            if (!same({ v: value }, r.value)) set({ v: value });
          }
          return;
        }
        if (l) {
          // Removed there. What was changed here since stays, and goes back.
          if (b && entry) {
            if (same(l.value, b.v)) { if (await swap(p.prefix + l.name, l.raw, undefined)) keep.set(id, null); else again = true; return; }
            if (p.table) stayed++;
          }
          set(l.value);
          return;
        }
        if (r) {
          if (b && same(r.value, b.v)) { ops.push({ op: "del", id, ifSeq: r.seq }); return; }
          if (await bring(id, r.value, r.seq) && b && p.table) returned++;
          return;
        }
        if (b) keep.set(id, null);
        big.delete(id);
      });
      const store = async () => {
        const puts = [...keep].filter((x): x is [string, Base] => x[1] !== null), gone = [...keep].filter(([, v]) => v === null);
        if (kv.setMany) for (let i = 0; i < puts.length; i += 100) await kv.setMany(Object.fromEntries(puts.slice(i, i + 100).map(([id, v]) => [baseAt(p, id), v])), workspace);
        else await several(puts, ([id, v]) => kv.set(baseAt(p, id), v, workspace));
        await several(gone, ([id]) => kv.delete(baseAt(p, id), workspace));
        keep.clear();
      };
      // What came in is kept before anything goes out: after a break in between, both sides are compared again.
      await store();
      if (lost.length) { const now = lost.splice(0); await keepClashes([...saved.filter((c) => !now.some((x) => x.table === c.table && x.id === c.id)), ...now.map((x) => ({ ...x, mine: { ...saved.find((c) => c.table === x.table && c.id === x.id)?.mine, ...x.mine } }))]); }
      while (ops.length) {
        const some: Op[] = [];
        for (let size = 0; ops.length && some.length < OPS; ) { size += bytes(ops[0]); if (some.length && size > OPS_BYTES) break; some.push(ops.shift() as Op); }
        if (!(await send(room, p.room, some, (op, seq) => keep.set(op.id, op.op === "set" ? { s: seq, v: op.value } : null)))) again = true;
        await store();
      }
      // `room.head` stays where the last look was: what others wrote since comes with the next one.
      if (mem.rooms?.[p.room]?.g !== room.generation || mem.rooms[p.room]?.h !== room.head) await keepMem({ ...mem, rooms: { ...mem.rooms, [p.room]: { g: room.generation, h: room.head } } });
      if (!again) break;
    }
    const say = (n: number, one: string, many: string) => (n ? [n === 1 ? one : `${n} ${many}`] : []);
    const words = [...say(returned, "A record you removed here was changed on your other computer, so it is back.", "records you removed here were changed on your other computer, so they are back."), ...say(stayed, "A record you changed here was removed on your other computer. It is kept.", "records you changed here were removed on your other computer. They are kept.")];
    if (words.length) notice = words.join(" ");
  }

  // ---- when it runs
  let running: Promise<unknown> = Promise.resolve();
  const step = <T>(fn: () => Promise<T>): Promise<T> => { const run = running.then(fn, fn); running = run.catch(() => {}); return run; };
  const count = async () => { let n = 0; for (const p of parts) if (p.table) n += (await kv.list(p.prefix, workspace)).length; return n; };
  const everything = () => { for (const p of parts) due.set(p, null); };
  const plan = (p: Part, ids: Set<string> | null) => { const had = due.get(p); due.set(p, ids === null || had === null ? null : new Set([...(had ?? []), ...ids])); };
  const later = (ms = SOON_MS) => { const when = Date.now() + ms; if (closed || at !== "on" || (timer && when >= goes)) return; if (timer) clearTimeout(timer); goes = when; timer = setTimeout(() => { timer = null; void step(run).catch(() => {}); }, ms); };
  const again = () => { if (closed || back || !visible) return; back = setTimeout(() => { back = null; void step(async () => { await settle(); await run(); }).catch(() => {}); }, AGAIN_MS[Math.min(failed++, AGAIN_MS.length - 1)]); };
  const heard = (e: unknown): boolean => {
    if (e instanceof MiniApiError && (e.code === "network_error" || (e.status ?? 0) >= 500 || e.status === 429)) { offline = true; again(); return true; }
    return false;
  };
  /** Sends and brings what is due. */
  async function run(): Promise<void> {
    if (closed || at !== "on" || !due.size) return;
    const fresh = [...due.values()].some((v) => v === null);
    if (fresh) { busy = true; call(); }
    try {
      for (const [p, ids] of [...due]) {
        due.delete(p);
        try { await part(p, ids); } catch (e) { plan(p, ids); throw e; }
        if (closed) return;
      }
      offline = false; failed = 0; problem = undefined;
    } catch (e) {
      if (!heard(e)) {
        if (refusal(e, 404) || refusal(e, 403)) { at = "none"; }
        else problem = refusal(e, 413) ? FULL : e instanceof Error ? e.message : String(e);
      }
      throw e;
    } finally {
      busy = false;
      await name().catch(() => {});
      call();
    }
  }
  /** The records that a question is about, as they are now. */
  const name = async () => {
    const next = new Map<string, RecordValue>();
    for (const c of saved) { const p = parts.find((x) => x.table === c.table), k = c.table ? c.id : c.id.slice(SETTING.length); const v = p && (await kv.get(p.prefix + k, workspace)); next.set(`${c.table}/${c.id}`, c.table ? (isRow(v) ? v : {}) : { v }); }
    shown = next;
  };
  const marker = () => { const v = rooms.get(setRoom)?.entries.get(ON)?.value; return isRecord(v) && typeof v.at === "number" ? v.at : 0; };
  /** Whether it is on, here and elsewhere. */
  async function settle(): Promise<void> {
    if (closed || !scope) return;
    const was = at;
    try { rooms.delete(setRoom); await pull(setRoom); offline = false; }
    catch (e) {
      if (heard(e)) at = mem.on ? "on" : "none"; else at = "none";
      call();
      return;
    }
    round = marker();
    if (round && mem.on) at = "on";
    else if (round) {
      // Nothing of this computer's own could be mixed up: the person finds here what they left on the other one.
      if (!(await count())) { await keepMem({ on: true }); at = "on"; notice = "These are the records you use on your other computers."; }
      else at = mem.no === round ? "off" : "asked";
    } else {
      if (mem.on) { await keepMem({}); for (const p of parts) await forget(p); notice = "You turned this off for your other computers. What is here stays here."; }
      at = "off";
    }
    if (at === "on" && was !== "on") everything();
    call();
  }
  const enter = async () => {
    const s = host.scope();
    scope = isPersonalScope(s) || !able ? null : s;
    rooms.clear(); large.clear(); due.clear(); mem = {}; saved = []; shown.clear(); at = "none"; notice = undefined; problem = undefined; offline = false;
    if (!scope) { call(); return; }
    workspace = host.workspace();
    const [k, c] = await Promise.all([kv.get(home(), workspace), kv.get(`${home()}/clash`, workspace)]);
    if (isRecord(k)) mem = k as Kept;
    if (Array.isArray(c)) saved = c.filter((x): x is Saved => isRecord(x) && typeof x.table === "string" && typeof x.id === "string" && isRecord(x.mine) && typeof x.at === "number");
    await settle();
    await run();
  };
  const look = () => { if (scope) void step(async () => { if (closed) return; await settle(); if (at === "on") everything(); await run(); }).catch(() => {}); };

  const offScope = host.onScope?.(() => { const s = host.scope(); if (isPersonalScope(s) ? scope : `${s.key}/${s.self}` !== `${scope?.key}/${scope?.self}`) void step(enter).catch(() => {}); });
  if (offScope) offs.push(offScope);
  const offOps = host.onRoom?.((room, from) => {
    if (from === session || at === "none") return;
    if (room === setRoom) { void step(async () => { await settle(); const p = parts.find((x) => x.room === setRoom); if (p && at === "on") plan(p, null); await run(); }).catch(() => {}); return; }
    const p = parts.find((x) => x.room === room);
    if (p && at === "on") { plan(p, new Set([THERE])); later(150); }
  });
  if (offOps) offs.push(offOps);
  const offBack = host.onBack?.(look);
  if (offBack) offs.push(offBack);
  const offVisible = host.onVisibility?.((v) => { visible = v; if (!v && back) { clearTimeout(back); back = null; } if (v && offline) look(); });
  if (offVisible) offs.push(offVisible);
  kept.watch?.((keys) => {
    if (at !== "on") return;
    if (keys === null) { everything(); later(); return; }
    let any = false;
    for (const k of keys) {
      const p = parts.find((x) => k.startsWith(x.prefix)), id = p?.id(k.slice(p.prefix.length));
      if (p && id) { plan(p, new Set([id])); any = true; }
    }
    if (any) later();
  });

  const ready = able ? step(enter).catch(() => {}) : Promise.resolve();
  const all = async () => { everything(); await run(); };
  const need = () => { if (!scope || at === "none") throw new Error(offline ? OFFLINE : "This works in a workspace of your organization."); };
  const plain = (e: unknown): Error => (e instanceof MiniApiError && (e.code === "network_error" || (e.status ?? 0) >= 500) ? new Error(OFFLINE) : refusal(e, 413) ? new Error(FULL) : e instanceof Error ? e : new Error(String(e)));

  return {
    ready,
    state: () => ({ at, busy, offline, large: [...large.values()].reduce((n, s) => n + s.size, 0), clashes: clashes().length, ...(problem ? { problem } : {}), ...(notice ? { notice } : {}) }),
    onState(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    start: () => step(async () => {
      need();
      await settle();
      need();
      if (at === "on") return;
      for (const p of parts) if (p.table && (await kv.list(p.prefix, workspace)).length > MOST_ROWS) throw new Error(FULL);
      const first = !round, now = Date.now();
      try {
        if (first) {
          // What an earlier round left is not mixed in.
          for (const p of parts) { await ask("DELETE", url(p.room)); rooms.delete(p.room); await forget(p); }
          const made = await ask<{ rejected?: unknown[] }>("POST", url(setRoom, "/ops"), { session, ops: [{ op: "set", id: ON, value: { at: now } }] });
          if (made.rejected?.length) throw new Error("That did not work. Try again.");
          round = now;
        }
        await keepMem({ ...(first ? {} : { rooms: mem.rooms }), on: true });
        at = "on"; notice = undefined;
        await all();
      } catch (e) {
        // With no connection it goes on by itself later. What does not fit is not half there.
        if ((at as string) === "on" && offline) return;
        if (refusal(e, 413) || !(e instanceof MiniApiError)) { await end(first).catch(() => {}); problem = undefined; call(); }
        throw plain(e);
      }
    }),
    leave: () => step(async () => { need(); await keepMem({ ...mem, on: undefined, no: round } as Kept); at = "off"; due.clear(); notice = undefined; call(); }),
    stop: () => step(async () => { need(); try { await end(true); } catch (e) { throw plain(e); } call(); }),
    clashes,
    settle: (key, keep) => step(async () => {
      const [c, field] = find(key);
      if (!c) return;
      if (keep === "mine") {
        const p = parts.find((x) => x.table === c.table), k = p ? p.prefix + (c.table ? c.id : c.id.slice(SETTING.length)) : "";
        for (let go = 0; ; go++) {
          const now = await kv.get(k, workspace);
          if (c.table && !isRow(now)) break;
          if (await swap(k, now, c.table ? { ...(now as RecordValue), [field]: c.mine[field], [VIEW_TIME]: Date.now() } : c.mine.v)) break;
          if (go > TRIES) throw new Error("That did not work. Try again.");
        }
        if (p) plan(p, new Set([c.id]));
      }
      const { [field]: _, ...rest } = c.mine;
      await keepClashes(saved.flatMap((x) => (x !== c ? [x] : Object.keys(rest).length ? [{ ...x, mine: rest }] : [])));
      await name();
      call();
      await run().catch(() => {});
    }),
    dismiss() { notice = undefined; call(); },
    sync: () => step(async () => { await settle(); if (at === "on") await all(); }),
    close() { closed = true; for (const t of [timer, back]) if (t) clearTimeout(t); for (const off of offs) off(); subs.clear(); },
  };

  function clashes(): OwnClash[] {
    return saved.flatMap((c) => {
      const now = shown.get(`${c.table}/${c.id}`);
      if (!now) return [];
      return Object.entries(c.mine).filter(([f, v]) => !sameData(now[f] ?? null, v ?? null)).map(([f, mine]) => ({ key: JSON.stringify([c.table, c.id, f]), table: c.table, id: c.id, ...(c.table ? { field: f } : {}), mine, theirs: now[f], value: now, at: c.at }));
    });
  }
  function find(key: string): [Saved | undefined, string] {
    const [t, id, f] = parsed(key) as string[];
    return [saved.find((c) => c.table === t && c.id === id && f !== undefined && f in c.mine), f ?? ""];
  }
  /** Turned off here; `everywhere`: the mark goes first, so no other computer sends anything into a room that is being deleted. */
  async function end(everywhere: boolean) {
    if (everywhere) {
      if (round || at === "on") await ask("POST", url(setRoom, "/ops"), { session, ops: [{ op: "del", id: ON }] });
      for (const p of parts) await ask("DELETE", url(p.room));
    }
    rooms.clear(); due.clear();
    await keepMem({});
    if (everywhere) for (const p of parts) await forget(p);
    round = 0; at = "off"; notice = undefined;
  }
}
