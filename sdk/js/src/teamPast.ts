// What the shared records of a built app were before (docs/design/builder-team-data.md, "What a record was before"): who changed
// what and when, and what goes back. The Portal keeps it (crates/mini-portal/src/service/collab_past.rs); a Portal from before that
// says nothing of it, and then the app offers none. Putting something back is an ordinary change to the record as it is now, so a
// teammate's newer change to another field stays, and one to the same field is never written over without a word.
import { stepsTold } from "@mini/types/recordSteps";
import { timesHere } from "@mini/types/recordTimes";
import { isRecord, sameData } from "./protocol";
import type { RecordValue } from "./teamRecords";

/** `back`: put back, a record or some of its fields. */
export type PastKind = "add" | "edit" | "gone" | "back";
export interface PastChange {
  table: string; id: string;
  /** Where it stands among the changes to its table: a later one is higher. */
  seq: number;
  kind: PastKind;
  by: { id: string; name: string }; mine: boolean;
  /** Someone who went on with a record made one change: when they began, and when they were done. */
  began: number; at: number;
  /** The record before and after it; null where it was not there. */
  before: RecordValue | null; after: RecordValue | null;
  /** The record before it as it is kept, where the app reads it another way: an update gave a field another name. */
  kept?: RecordValue | null;
  /** What was done of the steps before it is finished, in words: they are no field of the app. */
  steps?: string[];
}
export interface PastPage { changes: PastChange[]; /** There is more: ask again for what was before this one. */ before?: number; /** How long it is kept. */ days: number }
/** What goes back: `value` is the whole record, `base` the record as it is now, or null for one that is gone. */
export interface PastPut { id: string; value: RecordValue; base: RecordValue | null }
export interface TeamPast {
  read(q: { table: string; id?: string; gone?: boolean; before?: number }): Promise<PastPage>;
  /** Settles once the app shows it too. `left`: what someone else changed or put back first. */
  putBack(table: string, puts: PastPut[]): Promise<{ done: string[]; left: string[] }>;
  /** What a record was before goes for good. */
  forget(table: string, id: string): Promise<void>;
}

/** What it needs of the shared records it belongs to (teamRecords.ts). */
export interface PastOf {
  me(): string;
  nameOf(id: string): string;
  ask(method: string, table: string, action: string, query: Record<string, string>, body?: unknown): Promise<unknown>;
  /** Throws, in words for the person, where this table cannot be changed now. */
  writable(table: string): void;
  /** Waits until the app has these: each record's place after the change. */
  shown(table: string, at: [id: string, seq: number][]): Promise<void>;
  why(code: string): string;
  /** A record as it goes to the Portal, with the moment of each time (teamTimes.ts). */
  sent(table: string, id: string, value: RecordValue): RecordValue;
}

/** The most the Portal takes at once. */
const AT_ONCE = 50;
const KINDS: readonly string[] = ["add", "edit", "gone", "back"];
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function teamPast(of: PastOf): TeamPast {
  return {
    async read({ table, id, gone, before }) {
      const r = await of.ask("GET", table, "/past", { ...(id === undefined ? {} : { id }), ...(gone ? { gone: "1" } : {}), ...(before ? { before: String(before) } : {}) });
      const said = isRecord(r) ? r : {}, names = isRecord(said.names) ? said.names : {};
      const changes = (Array.isArray(said.changes) ? said.changes : []).flatMap((c): PastChange[] => {
        if (!isRecord(c) || typeof c.id !== "string" || !KINDS.includes(String(c.kind))) return [];
        const by = typeof c.by === "string" ? c.by : "", name = names[by];
        const steps = isRecord(c.before) && isRecord(c.after) ? stepsTold(c.before, c.after) : [];
        return [{
          table, id: c.id, seq: num(c.seq), kind: c.kind as PastKind, mine: by !== "" && by === of.me(),
          by: { id: by, name: (typeof name === "string" && name.trim()) || of.nameOf(by) || "Someone" }, began: num(c.began), at: num(c.at),
          before: isRecord(c.before) ? timesHere(c.before) : null, after: isRecord(c.after) ? timesHere(c.after) : null,
          ...(steps.length ? { steps } : {}),
        }];
      });
      return { changes, days: num(said.days) || 90, ...(num(said.before) ? { before: num(said.before) } : {}) };
    },
    async putBack(table, puts) {
      of.writable(table);
      const done: string[] = [], left: string[] = [], session = `back_${Math.random().toString(36).slice(2)}`;
      for (let i = 0; i < puts.length; i += AT_ONCE) {
        const part = puts.slice(i, i + AT_ONCE);
        const r = await of.ask("POST", table, "/ops", {}, { session, ops: part.map((p) => ({ op: "set", id: p.id, value: of.sent(table, p.id, p.value), back: true, ...(p.base ? { base: of.sent(table, p.id, p.base) } : { ifSeq: 0 }) })) });
        const said = isRecord(r) ? r : {}, applied = (Array.isArray(said.applied) ? said.applied : []).filter(isRecord);
        for (const no of Array.isArray(said.rejected) ? said.rejected : []) {
          const code = isRecord(no) ? String(no.code) : "";
          if (code !== "conflict") { if (applied.length || done.length) break; throw new Error(of.why(code)); }
        }
        const held = applied.flatMap((a): [string, number][] => { const p = part[num(a.i)]; return p ? [[p.id, num(a.seq)]] : []; });
        done.push(...held.map(([id]) => id));
        left.push(...part.map((p) => p.id).filter((id) => !held.some(([h]) => h === id)));
        await of.shown(table, held);
      }
      return { done, left };
    },
    async forget(table, id) { await of.ask("DELETE", table, "/past", { id }); },
  };
}

export interface PastField { name: string; type: string; /** What the app calls it. */ label?: string; table?: string; /** What else in the record belongs to it: the names it had before. */ also?: readonly string[] }
const same = (a: unknown, b: unknown) => sameData(a ?? null, b ?? null);
/** The fields that are not the same in both, in the app's own order. What the app does not show is not told. */
export const changedFields = (a: RecordValue | null, b: RecordValue | null, fields: readonly PastField[]): PastField[] => fields.filter((f) => !same(a?.[f.name], b?.[f.name]));

export interface PutField {
  field: PastField; now: unknown; was: unknown;
  /** Goes back unless the person says otherwise: nobody else has changed it since. */
  on: boolean;
  /** Who changed it since. */
  since?: { name: string; mine: boolean };
  /** Not part of this change: it only was different then as well. */
  wider: boolean;
}
/**
 * What would go back for a record to be as it was before `c`. Someone else's newer change stays unless the person ticks it.
 * `later`: the changes to this record after `c`, newest first.
 */
export function putFields(c: PastChange, now: RecordValue, later: readonly PastChange[], fields: readonly PastField[]): PutField[] {
  const was = c.before;
  if (!was) return [];
  return changedFields(was, now, fields).map((field) => {
    const k = field.name, wider = same(was[k], c.after?.[k]), last = later.find((l) => l.seq > c.seq && !same(l.before?.[k], l.after?.[k]));
    const holds = !wider && same(now[k], c.after?.[k]);
    const own = !!last && (last.mine || last.by.id === c.by.id);
    return { field, now: now[k], was: was[k], wider, on: holds || (wider && own), ...(!holds && last ? { since: { name: last.by.name, mine: last.mine } } : {}) };
  });
}
/** The record as it is now with these fields as they were. */
export function putValue(now: RecordValue, was: RecordValue, fields: readonly PastField[]): RecordValue {
  const value = { ...now };
  for (const k of fields.flatMap((f) => [f.name, ...(f.also ?? [])])) { if (k in was) value[k] = was[k]; else delete value[k]; }
  return value;
}

/** This many of the same by one person, one soon after the other, is one thing they did. */
export const MANY = 4;
const SOON_MS = 2 * 60_000;
export type PastRow = { one: PastChange } | { all: PastChange[] };
/** Newest first, what one person did to many records of a table in one go told once: "Asha removed 40 leads". */
export function rowsOf(changes: readonly PastChange[]): PastRow[] {
  const runs: PastChange[][] = [];
  for (const c of changes) {
    const run = runs.at(-1), last = run?.at(-1);
    if (run && last && last.table === c.table && last.kind === c.kind && last.by.id === c.by.id && last.began - c.at < SOON_MS && !run.some((r) => r.id === c.id)) run.push(c); else runs.push([c]);
  }
  return runs.flatMap((r): PastRow[] => (r.length >= MANY ? [{ all: r }] : r.map((one) => ({ one }))));
}

/** The past of one record or of whole tables, read from the newest on, a page at a time. */
export function pastReader(past: Pick<TeamPast, "read">, tables: readonly string[], q: { id?: string; gone?: boolean }) {
  interface Part { table: string; rows: PastChange[]; before?: number; begun: boolean }
  const parts: Part[] = tables.map((table) => ({ table, rows: [], begun: false }));
  let days = 90;
  const open = (p: Part) => !p.begun || p.before !== undefined;
  const oldest = (p: Part) => p.rows.at(-1)?.at ?? Number.POSITIVE_INFINITY;
  /** Older than this there may be something of a table that was not read yet. */
  const horizon = () => Math.max(Number.NEGATIVE_INFINITY, ...parts.filter(open).map(oldest));
  const rows = () => parts.flatMap((p) => p.rows).filter((c) => c.at >= horizon()).sort((a, b) => b.at - a.at || b.seq - a.seq);
  const next = async (p: Part) => {
    const page = await past.read({ table: p.table, ...q, ...(p.before === undefined ? {} : { before: p.before }) });
    p.begun = true; days = page.days; p.before = page.before; p.rows = [...p.rows, ...page.changes];
  };
  return {
    rows, begun: () => parts.every((p) => p.begun), more: () => parts.some(open), days: () => days,
    /** Go on until there are this many more to show, or no more at all. */
    async further(count: number) {
      const had = rows().length;
      for (let i = 0; i < 20 && parts.some(open) && rows().length < had + count; i++) { const far = horizon(); await Promise.all(parts.filter((p) => open(p) && oldest(p) === far).map(next)); }
    },
    /** What happened since is put before what is here already. */
    async fresh() {
      await Promise.all(parts.map(async (p) => {
        const page = await past.read({ table: p.table, ...q });
        days = page.days;
        const from = page.changes.at(-1)?.seq ?? 0, joined = page.before !== undefined && p.rows.some((r) => r.seq >= from);
        // Too much happened to join on to what was read, or this is all there is: go on from here.
        if (!joined) { p.rows = page.changes; p.before = page.before; p.begun = true; return; }
        // A change that went on since stands with the new ones, and what came back is not among the removed.
        const old = p.rows.filter((r) => r.seq < from && !page.changes.some((c) => c.id === r.id && c.began === r.began));
        p.rows = [...page.changes, ...old];
      }));
    },
  };
}
export type PastReader = ReturnType<typeof pastReader>;
