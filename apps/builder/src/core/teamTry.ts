// Trying an app that is still being made together (docs/design/builder-team-apps.md, "Trying it together"): what each person adds to the
// app's records while they try it is there for everyone who tries it, as it will be once a workspace shares the finished app's records
// (docs/design/builder-team-data.md). These are trial records in a room of Builder's own; nobody's own records are read or written.
//
// The app was written by a teammate and runs in Builder's sealed frame. It can only ask for a record of a table that its page declares to be
// kept or dropped, and `tryTogether` below decides: how large, how many and how often. It learns nothing but these records and the first
// names of those who are trying it.
import type { CollabPeer, CollabRoom, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { snapshotSha } from "./app/history";
import type { TableSpec } from "./app/records";
import { isRecord, line, readPart, type TeamPart } from "./teamText";

/** Enough to try an app with, and small beside what a room holds. */
export const TRY_LIMITS = { records: 300, bytes: 8 * 1024, writes: 40, everyMs: 10_000 };

export type TryValue = Record<string, unknown>;
/** A record as the app's page keeps it (app/records.ts `AppRecord`). */
export type TryRecord = TryValue & { id: string };
export interface TryChange { table: string; id: string; record: TryRecord | null }
/** A part that someone else has selected, for as long as they have. `hue`: theirs in every room. */
export interface TeamPoint extends TeamPart { by: string; hue: number }
export interface TeamTry {
  canWrite(): boolean;
  /** Mini has no connection: what is added waits here. */
  offline(): boolean;
  /** How many records there are. */
  count(): number;
  /** Who else is trying it now, by name. */
  others(): string[];
  /** Says which part of version `version` this person has selected, to those who are trying it now. It is never kept. */
  point(part: TeamPart | undefined, version: string): void;
  /** What the others have selected in that version, one part each. */
  points(version: string): TeamPoint[];
  me: { id: string; name: string };
  /** Everything there is, for a page that starts. */
  all(): TryChange[];
  /** What there is of one record now. */
  now(table: string, id: string): TryChange;
  /** `ownMine`: the table has a field of its own called `mine`. `from`: the record as the page had it, which a teammate may have changed since. */
  put(table: string, record: TryRecord, ownMine?: boolean, from?: TryRecord): Promise<void>;
  drop(table: string, id: string): Promise<void>;
  /** Takes away what everyone added. */
  clear(): Promise<void>;
  /** What others changed, or what became of a change of one's own beside theirs; no changes: who is here, or what the person may do, is different. */
  onChange(f: (changes: TryChange[]) => void): () => void;
  close(): void;
}

const ID = /^try~([a-z][a-z0-9_]{0,31})~([^~\p{Cc}]{1,80})$/u;
const FULL = `This is only to try the app out: it holds ${TRY_LIMITS.records} records. Clear them, then go on.`;
const size = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** Object keys in the order that a page or a room gives them say nothing. */
const flat = (v: TryValue): string => JSON.stringify(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
const problem = (id: string, v: unknown): string | null => (ID.test(id) && isRecord(v) && size(v) <= TRY_LIMITS.bytes ? null : "not a trial record");

const slug = (key: string): string => (key.split("~")[1] ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
/** By app and maker, so that the records stay when the maker shows a newer version. */
const roomOf = async (key: string): Promise<string> => `team-try-${slug(key)}-${(await snapshotSha(key)).slice(0, 12)}`;

type Collab = Pick<MiniCollab, "scope" | "room">;
type Room = CollabRoom<TryValue, never>;
const open = async (collab: Collab, key: string, presence: boolean): Promise<Room> =>
  collab.room<TryValue, never>(await roomOf(key), { scope: "team", ...(presence ? {} : { presenceMs: 0 }), maxEntryBytes: TRY_LIMITS.bytes * 2, validate: problem });

/** Takes the trial records of an app away with the app. */
export async function dropTry(collab: Collab, key: string, wait: (room: Room) => Promise<void>): Promise<void> {
  const room = await open(collab, key, false);
  try { await wait(room); await clear(room); } finally { room.close(); }
}
const clear = async (room: Room): Promise<void> => { const all = room.entries(); if (all.length) await room.batch(all.map((e) => ({ op: "del" as const, id: e.id }))); };

const said = (e: unknown): Error => {
  const { collabCode, code: base } = (e ?? {}) as { collabCode?: unknown; code?: unknown }, code = String(collabCode ?? base ?? "");
  if (code === "collab_conflict") return new Error("A teammate changed this at the same moment, so theirs was kept.");
  if (code === "collab_forbidden") return new Error("You can look at what your team adds, but not change it.");
  if (code === "collab_too_large") return new Error(FULL);
  return new Error("Your team didn't get this change. Check your connection and try again.");
};

export async function openTeamTry(collab: Collab, key: string, wait: (room: Room) => Promise<void>): Promise<TeamTry> {
  const self = collab.scope().self, me = { id: self?.id ?? "", name: line(self?.name, 60) || "You" };
  const room = await open(collab, key, true);
  await wait(room);
  const nameOf = (id: string) => { const m = ID.exec(id); return m ? { table: m[1], id: m[2] } : undefined; };
  /** What the page has of each record: a change that brings nothing else is its own coming back. */
  const given = new Map<string, string>();
  const record = (e: CollabEntry<TryValue>, id: string): TryRecord => ({ ...e.value, ...(typeof e.value.addedById === "string" && !("mine" in e.value) ? { mine: e.value.addedById === me.id } : {}), id, updatedAt: e.at });
  const news = (): TryChange[] => {
    const out: TryChange[] = [], left = new Set(given.keys());
    for (const e of room.entries()) {
      const at = nameOf(e.id), now = flat(e.value);
      left.delete(e.id);
      if (!at || given.get(e.id) === now) continue;
      given.set(e.id, now);
      out.push({ ...at, record: record(e, at.id) });
    }
    for (const id of left) { given.delete(id); const at = nameOf(id); if (at) out.push({ ...at, record: null }); }
    return out;
  };
  // What is new is worked out once, for everyone who listens here: the app's page and the screen around it.
  const hearing = new Set<(list: TryChange[]) => void>(), say = (list: TryChange[]) => { for (const f of [...hearing]) f(list); };
  const off = [...(["change", "replaced"] as const).map((t) => room.subscribe(t, () => say(news()))), ...(["presence", "access", "status"] as const).map((t) => room.subscribe(t, () => say([])))];
  let writes: number[] = [];
  const mayWrite = () => {
    if (!room.capabilities.canWrite) throw said({ collabCode: "collab_forbidden" });
    const now = Date.now();
    writes = writes.filter((t) => now - t < TRY_LIMITS.everyMs);
    if (writes.length >= TRY_LIMITS.writes) throw new Error("The app changes its records too often to be tried together. Your team didn't get this change.");
    writes.push(now);
  };
  const peers = (): readonly CollabPeer[] => room.freshPresence?.() ?? room.presence?.() ?? [];
  let saidPoint = "null";
  const others = (list: readonly CollabPeer[]) => [...new Map(list.filter((p) => p.id !== me.id).map((p) => [p.id, line(p.name, 60) || "A teammate"])).values()].sort((a, b) => a.localeCompare(b));
  return {
    me,
    canWrite: () => room.capabilities.canWrite,
    offline: () => room.status === "offline",
    count: () => room.entries().length,
    others: () => others(peers()),
    point(part, version) {
      const next = part ? { at: { label: part.label, path: part.path, version } } : null;
      if (JSON.stringify(next) === saidPoint) return;
      saidPoint = JSON.stringify(next);
      room.setPresence?.({ live: next });
    },
    points(version) {
      const out = new Map<string, TeamPoint>();
      for (const p of peers()) {
        const at = p.id !== me.id && isRecord(p.live?.at) && p.live.at.version === version ? readPart(p.live.at) : undefined;
        if (at) out.set(p.id, { ...at, by: line(p.name, 60) || "A teammate", hue: p.hue });
      }
      return [...out.values()].sort((a, b) => a.by.localeCompare(b.by));
    },
    all() { given.clear(); return news(); },
    now(table, id) {
      const at = `try~${table}~${id}`, e = room.get(at);
      if (e) given.set(at, flat(e.value)); else given.delete(at);
      return { table, id, record: e ? record(e, id) : null };
    },
    async put(table, { id, updatedAt: _at, mine, ...rest }, ownMine, from) {
      const at = `try~${table}~${id}`, old = room.get(at)?.value, { id: _id, updatedAt: _was, mine: wasMine, ...before }: Partial<TryRecord> = from ?? {};
      /** Theirs since then stays beside it: only what was changed here counts. */
      const base = from ? { ...before, ...(ownMine && wasMine !== undefined ? { mine: wasMine } : {}) } : old;
      // As in the finished app: who added a record goes with it, and `mine` is worked out by each page, unless the app has a field of that name.
      const by = old && "addedBy" in old ? { addedBy: old.addedBy, ...("addedById" in old ? { addedById: old.addedById } : {}) } : { addedBy: me.name, addedById: me.id };
      const signed = "addedBy" in rest ? rest : { ...rest, ...by };
      const value = ownMine ? { ...signed, mine } : signed;
      if (!ID.test(at)) throw new Error("This record can't be shared while the app is tried together.");
      if (size(value) > TRY_LIMITS.bytes) throw new Error("This is too long to share while the app is tried together.");
      if (old && flat(old) === flat(value)) { given.set(at, flat(value)); return; }
      if (!old && room.entries().length >= TRY_LIMITS.records) throw new Error(FULL);
      mayWrite();
      given.set(at, flat(value));
      try { await room.update(at, value, old ? { base } : {}); } catch (e) { given.delete(at); throw said(e); }
    },
    async drop(table, id) {
      const at = `try~${table}~${id}`;
      if (!room.get(at)) return;
      mayWrite();
      given.delete(at);
      try { await room.remove(at); } catch (e) { throw said(e); }
    },
    async clear() { try { await clear(room); } catch (e) { throw said(e); } },
    onChange(f) {
      hearing.add(f);
      return () => { hearing.delete(f); };
    },
    close() { hearing.clear(); for (const o of off) o(); room.close(); },
  };
}

/** What the app's page asks for, and what it is told: the host's side of `bootTogether`. `tell` is told why a change did not go. */
export function serveTry(live: TeamTry, specs: readonly Pick<TableSpec, "name" | "fields">[], send: (type: string, body: Record<string, unknown>) => void, tell: (why: string) => void) {
  const tables = new Map(specs.map((t) => [t.name, t.fields.some((f) => f.name === "mine")]));
  const known = (list: TryChange[]) => list.filter((c) => tables.has(c.table));
  const people = () => [{ name: live.me.name, me: true }, ...live.others().map((name) => ({ name, me: false }))];
  const refuse = (table: string, id: string) => (e: unknown) => {
    tell(e instanceof Error ? e.message : "Your team didn't get this change.");
    // The page shows it already: it gets what the team has instead.
    send("try-changes", { list: [live.now(table, id)] });
  };
  const off = live.onChange((list) => { const mine = known(list); if (mine.length) send("try-changes", { list: mine }); else send("try-people", { people: people() }); });
  return {
    /** A message from the page. */
    hear(e: Record<string, unknown>) {
      if (e.type === "try-open") { send("try-rows", { list: known(live.all()), people: people() }); return; }
      const table = typeof e.table === "string" && tables.has(e.table) ? e.table : undefined;
      if (!table) return;
      if (e.type === "try-put" && isRecord(e.record) && typeof e.record.id === "string") { const r = e.record as TryRecord; live.put(table, r, tables.get(table), isRecord(e.from) ? e.from as TryRecord : undefined).catch(refuse(table, r.id)); }
      if (e.type === "try-drop" && typeof e.id === "string") live.drop(table, e.id).catch(refuse(table, e.id));
    },
    stop: off,
  };
}

interface FrameStore { flush(): Promise<void>; [k: string]: unknown }
type Hear = (table?: string, id?: string, record?: unknown) => void;
/**
 * Runs inside the preview frame, from its source text, so it closes over nothing. Answers with the `share` of runtime.ts `AppHost`: the
 * store that the app's `mini.table` works over while it is tried together. Changes go to Builder and come from it, over the preview channel.
 */
export function bootTogether(win: Window, cfg: { channel: string; me: { id: string; name: string }; waitMs: number }) {
  const rows = new Map<string, Map<string, TryRecord>>();
  let people: { name: string; me: boolean }[] = [{ name: cfg.me.name, me: true }];
  let hear: Hear | null = null;
  let ready = () => {};
  const here = new Promise<void>((done) => { ready = done; });
  const of = (table: string) => { const m = rows.get(table) ?? new Map<string, TryRecord>(); rows.set(table, m); return m; };
  const post = (m: Record<string, unknown>) => { try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ } };
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
    if (Array.isArray(d.people)) people = d.people;
    if (d.type === "try-rows") rows.clear();
    if (d.type !== "try-rows" && d.type !== "try-changes") return;
    for (const c of (Array.isArray(d.list) ? d.list : []) as TryChange[]) {
      if (c.record) of(c.table).set(c.id, c.record); else of(c.table).delete(c.id);
      if (d.type === "try-changes") hear?.(c.table, c.id, c.record);
    }
    if (d.type === "try-rows") { ready(); hear?.(); }
  });
  return async (own: FrameStore) => {
    post({ type: "try-open" });
    await Promise.race([here, new Promise((done) => win.setTimeout(done, cfg.waitMs))]);
    return {
      ...own,
      load: async (table: string) => Array.from(of(table).values()),
      put: (table: string, record: TryRecord, from?: TryRecord) => {
        const fresh = !of(table).has(record.id) && !("addedBy" in record);
        const kept = fresh ? { ...record, addedBy: cfg.me.name, addedById: cfg.me.id, ...("mine" in record ? {} : { mine: true }) } : record;
        of(table).set(record.id, kept);
        post({ type: "try-put", table, record, ...(from ? { from } : {}) });
        // The page is told who added it a moment later, as it would be by the finished app.
        if (fresh) queueMicrotask(() => { if (of(table).get(record.id) === kept) hear?.(table, record.id, kept); });
      },
      drop: (table: string, id: string) => { of(table).delete(id); post({ type: "try-drop", table, id }); },
      people: () => people,
      watch: (fn: Hear) => { hear = fn; },
    };
  };
}
