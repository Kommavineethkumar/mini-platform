// Numbers for an app's shared records, like INV-0042 (docs/design/builder-record-numbers.md): each is given once in the workspace.
//
// `<key>.n-<table>` has an entry for every number that was given, with the record it is for. An entry is only ever made where there
// is none (`ifSeq: 0`), so of two people who add at the same moment one gets the number and the other the next. It is asked for
// straight from the Portal and never waits in a queue: a record made with no connection gets its number when it has arrived. The
// entry stays when the record goes, so no number comes twice.
import { isRecord } from "./protocol";
import type { RecordValue } from "./teamRecords";

/** How a table numbers its records: what stands before the number (`YYYY` is the year), how many digits it has at least, and the first. */
export interface NumberWords { lead: string; width: number; first: number }
/** In a record: its number, and the one its owner had for it before it was shared. The app reads the first as the field's value. */
export const NUMBER_MARK = "~:no", ASK_MARK = "~:ask";
/** The number of a record, "" while it has none. */
export const numberIn = (value: unknown): string => { const no = isRecord(value) ? value[NUMBER_MARK] : undefined; return typeof no === "string" ? no.slice(0, 40) : ""; };
/** Whether a record is the same but for its number: Mini gave it one, and nobody changed it. */
export function onlyNumbered(was: RecordValue, now: RecordValue, same: (a: unknown, b: unknown) => boolean): boolean {
  const bare = ({ [NUMBER_MARK]: _no, [ASK_MARK]: _ask, ...rest }: RecordValue) => rest;
  return numberIn(was) !== numberIn(now) && same(bare(was), bare(now));
}
/** A private record on its way to the team: its number is asked for there, for somebody else's may have it already. */
export function askNumber(value: RecordValue): RecordValue {
  if (!(NUMBER_MARK in value)) return value;
  const { [NUMBER_MARK]: no, ...rest } = value;
  return { ...rest, [ASK_MARK]: no };
}

export interface NumberRow { id: string; value: RecordValue; /** The Portal has it. */ sent: boolean; /** This person added it. */ own: boolean }
export interface TeamNumbersDeps {
  key: string;
  tables: Readonly<Record<string, NumberWords>>;
  request<R>(method: string, path: string, body?: unknown): Promise<R>;
  path(room: string, action?: string): string;
  /** The shared records of a table as they are now; null until they are here. */
  rows(table: string): NumberRow[] | null;
  /** A change can go out now and this person may add records. */
  open(): boolean;
  /** This person may change what others added. */
  edits(): boolean;
  write(table: string, moves: readonly { id: string; value: RecordValue; base: RecordValue }[]): Promise<void>;
  /** How long somebody else's record is left to them, in ms. */
  leave?: number;
}
export interface TeamNumbers {
  /** The rooms the numbers are in, for whoever deletes or forgets the records. */
  rooms: readonly string[];
  /** The records, the connection or what this person may do changed. */
  look(): void;
  reset(): void;
  close(): void;
}

/** One request takes 50 changes (crates/mini-portal/src/service/collab.rs), and a room 2,000 entries: the oldest are put together before that. */
const AT_ONCE = 50, MANY = 1500, KEEP = 500;
const SOON_MS = 150, RETRY_MS = 30_000, TRIES = 8;

interface Claim { key: string; lead: string; n: number; record: string; seq: number }
interface Claims { all: Claim[]; /** The first number each record got. */ of: Map<string, Claim>; low: Map<string, { n: number; seq: number }> }

const enc = (lead: string) => Array.from(lead, (c) => (/[A-Za-z0-9]/.test(c) ? c : `_${(c.codePointAt(0) ?? 0).toString(36)}_`)).join("");
const claimKey = (lead: string, n: number) => `n-${enc(lead)}-${n}`;
const lowKey = (lead: string) => `low-${enc(lead)}`;
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

export function teamNumbers(d: TeamNumbersDeps): TeamNumbers {
  const names = Object.keys(d.tables), roomOf = (table: string) => `${d.key}.n-${table}`, leave = d.leave ?? 6000 + Math.random() * 4000;
  let closed = false, turn = 0, soon: ReturnType<typeof setTimeout> | null = null, later: ReturnType<typeof setTimeout> | null = null, chain: Promise<unknown> = Promise.resolve();
  /** When somebody else's record was first seen without a number. */
  const since = new Map<string, number>();
  const text = (w: NumberWords, lead: string, n: number) => `${lead}${String(n).padStart(w.width, "0")}`;
  const read = (no: unknown): { lead: string; n: number } | null => {
    const m = /^(.*?)(\d{1,12})$/s.exec(typeof no === "string" ? no : "");
    return m ? { lead: m[1] ?? "", n: Number(m[2]) } : null;
  };
  const made = (r: NumberRow) => (typeof r.value.createdAt === "number" ? r.value.createdAt : 0);

  async function claims(table: string): Promise<Claims> {
    const r = await d.request<unknown>("GET", d.path(roomOf(table))), doc = isRecord(r) && isRecord(r.doc) ? r.doc : r;
    const out: Claims = { all: [], of: new Map(), low: new Map() };
    for (const [key, e] of Object.entries(isRecord(doc) && isRecord(doc.entries) ? doc.entries : {})) {
      if (!isRecord(e) || e.tomb === true || !isRecord(e.value)) continue;
      const { lead, n, r: record } = e.value, seq = typeof e.seq === "number" ? e.seq : 0;
      if (typeof lead !== "string" || typeof n !== "number" || !Number.isSafeInteger(n)) continue;
      if (key === lowKey(lead)) { out.low.set(lead, { n, seq }); continue; }
      if (typeof record !== "string" || key !== claimKey(lead, n)) continue;
      const claim = { key, lead, n, record, seq }, first = out.of.get(record);
      out.all.push(claim);
      if (!first || seq < first.seq) out.of.set(record, claim);
    }
    return out;
  }
  /** Which of these the Portal took. */
  async function send(table: string, ops: readonly Record<string, unknown>[]): Promise<Set<number>> {
    const r = await d.request<Record<string, unknown>>("POST", d.path(roomOf(table), "/ops"), { session: `number_${Math.random().toString(36).slice(2)}`, ops });
    return new Set((Array.isArray(r.applied) ? r.applied : []).flatMap((a) => (isRecord(a) && typeof a.i === "number" ? [a.i] : [])));
  }

  /** The records that this person sees to now: their own, and others' that nobody saw to for a while. */
  function due(table: string): { now: NumberRow[]; wait: number } {
    const can = d.edits(), at = Date.now(), now: NumberRow[] = [];
    let wait = Number.POSITIVE_INFINITY;
    for (const r of d.rows(table) ?? []) {
      const k = `${table}/${r.id}`;
      if (numberIn(r.value) || !r.sent) { since.delete(k); continue; }
      if (r.own) { now.push(r); continue; }
      if (!can) continue;
      const first = since.get(k) ?? at;
      since.set(k, first);
      if (at - first >= leave) now.push(r); else wait = Math.min(wait, first + leave - at);
    }
    return { now: now.sort((a, b) => made(a) - made(b) || (a.id < b.id ? -1 : 1)), wait };
  }

  /** Numbers for the records of a table that have none. Rejects when the Portal cannot be asked. */
  async function give(table: string, w: NumberWords, mine: number): Promise<void> {
    const over = () => closed || mine !== turn || !d.open();
    for (let i = 0; i < TRIES && !over(); i++) {
      const todo = due(table).now.slice(0, AT_ONCE);
      if (!todo.length) return;
      let there = await claims(table);
      if (there.all.length + AT_ONCE > MANY + KEEP - AT_ONCE && d.edits()) { await tidy(table, there); there = await claims(table); }
      if (over()) return;
      const high = new Map<string, number>(), up = (lead: string, n: number) => high.set(lead, Math.max(high.get(lead) ?? 0, n));
      const taken = new Set<string>();
      for (const c of there.all) { up(c.lead, c.n); taken.add(c.key); }
      for (const [lead, { n }] of there.low) up(lead, n);
      for (const r of d.rows(table) ?? []) { const at = read(numberIn(r.value)); if (at) { up(at.lead, at.n); taken.add(claimKey(at.lead, at.n)); } }
      const ops: Record<string, unknown>[] = [], asked: Claim[] = [];
      const claim = (record: string, lead: string, n: number) => {
        const key = claimKey(lead, n);
        up(lead, n); taken.add(key);
        ops.push({ op: "set", id: key, value: { lead, n, r: record }, ifSeq: 0 });
        return { key, lead, n, record, seq: 0 };
      };
      const without = todo.filter((r) => !there.of.has(r.id)), rest: NumberRow[] = [];
      // The numbers people had for their own come first, so that none of them goes to a record that had none.
      for (const r of without) {
        const own = read(r.value[ASK_MARK]);
        if (own && own.n > (there.low.get(own.lead)?.n ?? 0) && !taken.has(claimKey(own.lead, own.n))) asked.push(claim(r.id, own.lead, own.n)); else rest.push(r);
      }
      for (const r of rest) {
        const lead = w.lead.replace("YYYY", String(new Date(made(r) || Date.now()).getFullYear()));
        claim(r.id, lead, Math.max((high.get(lead) ?? 0) + 1, w.first));
      }
      if (ops.length) {
        const took = await send(table, ops);
        // What is there now decides, also for a record that two devices saw to at once: the first number it got is its own.
        there = await claims(table);
        const spare = ops.flatMap((op, at) => {
          const v = op.value as { lead: string; n: number; r: string }, first = there.of.get(v.r);
          // A number from before that was put together with others while this one asked for it may have been somebody's.
          const old = asked.some((a) => a.key === op.id) && (there.low.get(v.lead)?.n ?? 0) >= v.n;
          if (old && first?.key === op.id) there.of.delete(v.r);
          return took.has(at) && (old || (first && first.key !== op.id)) ? [{ op: "del", id: op.id }] : [];
        });
        if (spare.length) await send(table, spare);
      }
      if (over()) return;
      const now = new Map((d.rows(table) ?? []).map((r) => [r.id, r]));
      const moves = todo.flatMap(({ id }) => {
        const c = there.of.get(id), r = now.get(id);
        if (!c || !r || numberIn(r.value)) return [];
        const { [ASK_MARK]: _ask, ...value } = r.value;
        return [{ id, value: { ...value, [NUMBER_MARK]: text(w, c.lead, c.n) }, base: r.value }];
      });
      if (moves.length) await d.write(table, moves);
      // Others are adding at this very moment.
      if (moves.length < todo.length) await pause(40 + Math.random() * 160 * (i + 1));
    }
    if (due(table).now.length && !over()) throw new Error("busy");
    if (!over() && d.edits()) { const there = await claims(table); if (there.all.length > MANY) await tidy(table, there); }
  }

  /** The oldest entries become one that says how far the numbers went. Only of records that have their number, or are gone. */
  async function tidy(table: string, there: Claims): Promise<void> {
    const rows = new Map((d.rows(table) ?? []).map((r) => [r.id, r])), w = d.tables[table] as NumberWords;
    const old = [...there.all].sort((a, b) => a.seq - b.seq).slice(0, Math.max(0, there.all.length - KEEP)).filter((c) => { const r = rows.get(c.record); return !r || numberIn(r.value) === text(w, c.lead, c.n); });
    const low = new Map<string, number>();
    for (const c of old) low.set(c.lead, Math.max(low.get(c.lead) ?? there.low.get(c.lead)?.n ?? 0, c.n));
    const says = [...low].map(([lead, n]) => ({ op: "set", id: lowKey(lead), value: { lead, n }, ifSeq: there.low.get(lead)?.seq ?? 0 }));
    // Without that word, the numbers of what goes would come again.
    for (let i = 0; i < says.length; i += AT_ONCE) { const part = says.slice(i, i + AT_ONCE); if ((await send(table, part)).size !== part.length) return; }
    for (let i = 0; i < old.length; i += AT_ONCE) await send(table, old.slice(i, i + AT_ONCE).map((c) => ({ op: "del", id: c.key })));
  }

  const again = (ms: number) => { if (later || closed) return; later = setTimeout(() => { later = null; look(); }, ms); };
  function look() {
    if (closed || soon || !names.length || !d.open()) return;
    // Mostly every record has its number, and then nothing is asked of anyone.
    let wait = Number.POSITIVE_INFINITY, any = false;
    for (const t of names) { const x = due(t); any ||= x.now.length > 0; wait = Math.min(wait, x.wait); }
    if (Number.isFinite(wait)) again(wait + 20);
    if (!any) return;
    soon = setTimeout(() => {
      soon = null;
      const mine = turn;
      chain = chain.then(async () => {
        for (const t of names) await give(t, d.tables[t] as NumberWords, mine);
      }).catch(() => again(RETRY_MS));
    }, SOON_MS);
  }
  const reset = () => { turn++; since.clear(); if (soon) clearTimeout(soon); if (later) clearTimeout(later); soon = null; later = null; };
  return { rooms: names.map(roomOf), look, reset, close() { closed = true; reset(); } };
}
