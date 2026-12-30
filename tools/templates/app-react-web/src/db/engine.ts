// The database: tables held in memory, saved to Mini's storage in pieces. Keep this file as it is; your tables are in schema.ts.
//
// A piece holds about 32 KB of rows and is never changed once stored: a save stores the changed pieces under new names, then swaps
// one small record, the head, which lists the pieces that make up the database. Stopping at any point leaves the old head with all
// its pieces. The swap happens only while the head is still the one this window knows. If another window or the app's worker was
// first, this one takes the newer data, runs its own waiting changes on top, and saves again.

/** A mistake to tell the person about, in plain words. `code` is what Mini gives whoever called an action: without one it reads as a fault
 *  of this app, and with `invalid_input` they can mend what they asked. */
export class Problem extends Error { code = "invalid_input"; }
/** Nothing is wrong with what was asked: the stored data does not allow it now. */
export class Refused extends Problem { override code = "conflict"; }
/** More data than an action has room for. The page has. */
export class NoRoom extends Refused {}

export type Row = { id: string };
type Field<R> = Extract<keyof R, string>;
export interface TableDef<R extends Row> {
  /** Fields that may not be empty. */
  needs?: Field<R>[];
  /** Fields no two rows may share. Looking one up is instant. */
  unique?: Field<R>[];
  /** Fields that `where` finds without looking at every row. */
  index?: Field<R>[];
  /** Fields that `words` looks in. */
  search?: Field<R>[];
  /** What a row gets for a field it was made without, such as one that a new version adds. */
  defaults?: Partial<R>;
}
export const table = <R extends Row>(def: TableDef<R> = {}): TableDef<R> => def;
type Tables = Record<string, TableDef<any>>;
type RowOf<D> = D extends TableDef<infer R> ? R : never;

export interface Find<R> {
  /** Every word must be in one of the `search` fields. Capitals and accents make no difference. */
  words?: string;
  /** Exact values, such as `{ place: "Shelf 4" }`. `undefined` asks for nothing, null for rows where it is empty. */
  where?: Partial<R>;
  filter?: (row: R) => boolean;
  /** A field, or a field with a minus in front for the other way round. Empty values come last. */
  sort?: Field<R> | `-${Field<R>}`;
  limit?: number;
  offset?: number;
}
export interface Reader<R extends Row> {
  readonly count: number;
  get(id: string): R | undefined;
  /** The rows asked for (`limit` and `offset`), and how many match in all. */
  find(ask?: Find<R>): { rows: R[]; total: number };
  /** Every row, in no promised order. */
  all(): Iterable<R>;
}
export interface Writer<R extends Row> extends Reader<R> {
  /** Adds a row and returns it with its new id. */
  insert(row: Omit<R, "id"> & { id?: string }): R;
  update(id: string, change: Partial<Omit<R, "id">>): R;
  remove(id: string): void;
}
export type Readers<T extends Tables> = { readonly [K in keyof T]: Reader<RowOf<T[K]>> };
export type Writers<T extends Tables> = { readonly [K in keyof T]: Writer<RowOf<T[K]>> };
export interface Schema<T extends Tables> {
  /** Raise it when the tables change in a way `defaults` cannot cover, and add the step to `upgrade`. */
  version: number;
  tables: T;
  /** `{ 2: (t) => … }` turns version 1's rows into version 2's. It runs once, when the new version first opens the data. */
  upgrade?: Record<number, (t: Writers<T>) => void>;
}

export interface Status {
  state: "saved" | "saving" | "failed";
  /** Changes that are on the screen and not stored yet. */
  waiting: number;
  message?: string;
  /** Changes that no longer fit after another window's, and were left out. Show them until the person has read them. */
  left: { name: string; message: string }[];
}

type Entries = Record<string, unknown>;
/** Where the pieces are kept (kv.ts). Any call may fail. */
export interface Store {
  /** The values that exist. */
  get(keys: string[]): Promise<Entries>;
  put(entries: Entries): Promise<void>;
  /** All of it or nothing, and only while `key` holds `expected` (undefined: nothing). False when it holds something else. */
  swap(key: string, expected: unknown, entries: Entries, remove: string[]): Promise<boolean>;
  list(prefix: string): Promise<string[]>;
  remove(keys: string[]): Promise<void>;
}

interface Head { schema: number; id: string; /** The last saves, so a window whose answer was lost sees that its save got through. */ saves: string[]; tables: Record<string, [key: string, size: number, rows: number][]> }
interface Stored { c: string[]; r: unknown[][] }
interface Piece<R extends Row = any> { key?: string; /** Being stored under this name now. */ sent?: string; changed: boolean; rows: Map<string, R>; size: number }
interface Write { seq: number; name: string; seed: string; run: (t: any) => unknown }
interface Try { id: string; seq: number; head: Head; entries: Entries; gone: string[]; pieces: Piece[] }

const PREFIX = "db.", HEAD = "db.head", PIECE = 32_000, MAX_ROW = 400_000, BATCH = 2_000_000, READ = 700_000, OLD_MS = 3_600_000;
/** What an action has room for: Mini gives a worker 64 MB, and a row there takes about 400 bytes and twice its size. */
const LEAN_ROOM = 48_000_000, LEAN_UPGRADE = 22_000_000;
const PLAIN = /^[\x00-\x7f]*$/;
/** Bytes, near enough to keep every request inside its limit. */
const sizeOf = (json: string) => (PLAIN.test(json) ? json.length : json.length * 3);
const weigh = (row: Row) => sizeOf(JSON.stringify(Object.values(row)));
const fold = (v: unknown) => { const s = String(v ?? "").toLowerCase(); return PLAIN.test(s) ? s : s.normalize("NFD").replace(/\p{M}/gu, ""); };
const stamp = () => Date.now().toString(36).padStart(9, "0") + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("");
const plain = (v: unknown): boolean => v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (Array.isArray(v) ? v.every(plain) : typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype && Object.values(v!).every((x) => x === undefined || plain(x)));

/** Which rows have a value in one field. Most values of a `unique` field have one row, so that one is kept without a set around it. */
class Lookup {
  private seen = new Map<unknown, string | Set<string>>();
  get(v: unknown): Iterable<string> { const ids = this.seen.get(v ?? null); return ids === undefined ? [] : typeof ids === "string" ? [ids] : ids; }
  add(v: unknown, id: string) {
    const ids = this.seen.get((v ??= null));
    if (ids === undefined) this.seen.set(v, id); else if (typeof ids !== "string") ids.add(id); else if (ids !== id) this.seen.set(v, new Set([ids, id]));
  }
  remove(v: unknown, id: string) {
    const ids = this.seen.get((v ??= null));
    if (ids === id) this.seen.delete(v); else if (typeof ids === "object" && ids.delete(id) && !ids.size) this.seen.delete(v);
  }
}

class Table<R extends Row> implements Reader<R> {
  readonly name: string;
  readonly def: TableDef<R>;
  pieces = new Set<Piece<R>>();
  private at = new Map<string, Piece<R>>();
  /** New rows go here while it has room. */
  private open?: Piece<R>;
  /** Made when first asked for, as are the texts to search and the orders. */
  private lookups = new Map<string, Lookup>();
  private texts?: Map<string, string>;
  private sorted = new Map<string, R[]>();

  constructor(name: string, def: TableDef<R>, lean: boolean) { this.name = name; this.def = def; if (!lean) this.texts = new Map(); }

  get count() { return this.at.size; }
  get = (id: string) => this.at.get(id)?.rows.get(id);
  *all(): Iterable<R> { for (const p of this.pieces) yield* p.rows.values(); }

  find = (ask: Find<R> = {}): { rows: R[]; total: number } => {
    const { where, filter, sort, offset = 0, limit = Infinity } = ask;
    const words = fold(ask.words).split(/\s+/).filter(Boolean);
    if (words.length && !this.def.search?.length) throw new Error(`Name the fields to look in under \`search\` for the table ${this.name}.`);
    const exact = (Object.entries(where ?? {}) as [Field<R>, unknown][]).filter(([, v]) => v !== undefined);
    const quick = exact.find(([f]) => this.def.unique?.includes(f) || this.def.index?.includes(f));
    let from: Iterable<R>;
    if (quick) {
      const some = Array.from(this.lookup(quick[0]).get(quick[1]), (id) => this.get(id)!);
      from = sort ? some.sort(this.order(sort)) : some;
    } else from = sort ? this.inOrder(sort) : this.all();
    const rows: R[] = [];
    let total = 0;
    each: for (const row of from) {
      for (const [f, v] of exact) if ((row[f] ?? null) !== v) continue each;
      if (words.length) { const text = this.text(row); for (const w of words) if (!text.includes(w)) continue each; }
      if (filter && !filter(row)) continue;
      if (total >= offset && rows.length < limit) rows.push(row);
      total++;
    }
    return { rows, total };
  };
  private lookup(f: Field<R>): Lookup {
    let l = this.lookups.get(f);
    if (!l) { this.lookups.set(f, (l = new Lookup())); for (const row of this.all()) l.add(row[f], row.id); }
    return l;
  }
  private text(row: R) {
    let t = this.texts?.get(row.id);
    if (t === undefined) { t = this.def.search!.map((f) => fold(row[f])).join("\n"); this.texts?.set(row.id, t); }
    return t;
  }
  private order(sort: string): (a: R, b: R) => number {
    const down = sort.startsWith("-"), f = (down ? sort.slice(1) : sort) as Field<R>, keys = new Map<string, string>();
    const key = (r: R): any => { const v = r[f]; if (typeof v !== "string" || f === "id") return v; let k = keys.get(v); if (k === undefined) keys.set(v, (k = fold(v))); return k; };
    return (a, b) => { const x = key(a), y = key(b); return x === y ? (a.id < b.id ? -1 : 1) : x == null || x === "" ? 1 : y == null || y === "" ? -1 : (x < y ? -1 : 1) * (down ? -1 : 1); };
  }
  private inOrder(sort: string): R[] {
    let s = this.sorted.get(sort);
    if (!s) { s = [...this.all()].sort(this.order(sort)); this.sorted.set(sort, s); }
    return s;
  }

  check(row: R, old?: R) {
    for (const [f, v] of Object.entries(row)) if (!plain(v)) throw new Problem(`${this.name}.${f} cannot be stored: use text, a number, true or false, null, or a list or object of these.`);
    for (const f of this.def.needs ?? []) if (row[f] == null || (row[f] as unknown) === "") throw new Problem(`Fill in the ${f}.`);
    for (const f of this.def.unique ?? []) {
      if (row[f] == null || (row[f] as unknown) === "" || row[f] === old?.[f]) continue;
      for (const id of this.lookup(f).get(row[f])) if (id !== row.id) throw new Problem(`There is already one with the ${f} ${String(row[f])}.`);
    }
  }
  /** Puts a row in, in place of the one with its id. */
  set(row: R, into = this.at.get(row.id)) {
    const size = weigh(row);
    if (size > MAX_ROW) throw new Problem("This is too long to store in one row.");
    if (!into) {
      if (!this.open || this.open.size >= PIECE) this.pieces.add((this.open = { changed: true, rows: new Map(), size: 0 }));
      into = this.open;
    }
    const old = this.get(row.id);
    into.size += size - (old ? weigh(old) : 0);
    into.changed = true;
    into.rows.set(row.id, row);
    this.at.set(row.id, into);
    for (const [f, l] of this.lookups) { if (old) l.remove(old[f as keyof R], row.id); l.add(row[f as keyof R], row.id); }
    this.texts?.delete(row.id);
    this.sorted.clear();
  }
  delete(id: string) {
    const old = this.get(id), piece = this.at.get(id);
    if (!old || !piece) return;
    piece.rows.delete(id);
    piece.size -= weigh(old);
    piece.changed = true;
    this.lose(old);
  }
  private lose(row: R) {
    this.at.delete(row.id);
    for (const [f, l] of this.lookups) l.remove(row[f as keyof R], row.id);
    this.texts?.delete(row.id);
    this.sorted.clear();
  }

  /** Forgets a piece and its rows, to read it again. */
  forget(piece: Piece<R>) {
    for (const row of piece.rows.values()) this.lose(row);
    this.pieces.delete(piece);
    if (this.open === piece) this.open = undefined;
  }
  /** The rows of a stored piece. A field it was stored without gets its default. */
  read({ c, r }: Stored): R[] {
    const blank: any = { ...this.def.defaults };
    for (const f of c) delete blank[f];
    return r.map((values) => { const row = {} as any; for (let i = 0; i < c.length; i++) row[c[i]] = values[i]; return Object.assign(row, blank); });
  }
  add(key: string, size: number, rows: R[]) {
    const piece: Piece<R> = { key, size, changed: false, rows: new Map(rows.map((row) => [row.id, row])) };
    this.pieces.add(piece);
    for (const row of rows) { this.at.set(row.id, piece); for (const [f, l] of this.lookups) l.add(row[f as keyof R], row.id); }
    this.sorted.clear();
    if (size < PIECE) this.open = piece;
  }
  write(piece: Piece<R>): Stored {
    const c = new Set<string>();
    for (const row of piece.rows.values()) for (const f in row) c.add(f);
    const cols = [...c];
    return { c: cols, r: Array.from(piece.rows.values(), (row: any) => cols.map((f) => row[f] ?? null)) };
  }
  /** Splits pieces that grew, and moves what is left of small ones, so that every save stays small. */
  tidy() {
    for (const p of [...this.pieces]) {
      if (!p.changed) continue;
      const rows = [...p.rows.values()];
      if (!rows.length) this.forget(p);
      else if (p.size > 2 * PIECE && rows.length > 1) {
        let q: Piece<R> | undefined;
        this.forget(p);
        for (const row of rows) { if (!q || q.size >= PIECE) this.pieces.add((q = { changed: true, rows: new Map(), size: 0 })); this.set(row, q); }
      } else if (p.size < PIECE / 4 && this.open && p !== this.open && this.open.size < PIECE) { this.forget(p); for (const row of rows) this.set(row); }
    }
  }
}

export class Db<T extends Tables> {
  readonly tables: Readers<T>;
  /** Goes up with every change on the screen or in the status. */
  version = 0;
  status: Status = { state: "saved", waiting: 0, left: [] };
  private all: Table<any>[];
  private base?: Head;
  private log: Write[] = [];
  private seq = 0;
  private tries = new Map<string, number>();
  /** The stored head may not be `base`: a save's answer did not come, or something else saved. Counted, so none is missed. */
  private doubts = 0;
  private settled = 0;
  private sweep = false;
  private running?: Promise<void>;
  private failures = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private listeners = new Set<() => void>();

  private schema: Schema<T>;
  private store: Store;
  private retry: boolean;

  constructor(schema: Schema<T>, store: Store, retry: boolean) {
    this.schema = schema; this.store = store; this.retry = retry;
    this.all = Object.entries(schema.tables).map(([name, def]) => new Table(name, def, !retry));
    this.tables = Object.fromEntries(this.all.map((t) => [t.name, t])) as any;
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => void this.listeners.delete(fn); };

  /**
   * Changes rows, on the screen at once and stored right after. All of `run` happens or, when it throws, none of it. It may run again
   * on top of another window's changes, so it reads what it needs from the tables it is given and does nothing else:
   * take the time, and anything random, before it.
   * `name` is what the person reads if it cannot be stored, such as "Move 3 boxes".
   */
  write<O>(name: string, run: (t: Writers<T>) => O): O {
    const w: Write = { seq: ++this.seq, name, seed: stamp(), run };
    const [out, changes] = this.apply(w);
    if (changes) { this.log.push(w); this.say(this.status.state === "failed" ? {} : { state: "saving" }); if (this.status.state !== "failed") this.kick(); }
    return out as O;
  }

  /** Settles when everything on the screen is stored. Where nothing tries again (the worker), it fails when a save does. */
  async saved(): Promise<void> {
    while (this.log.length) {
      if (this.closed) throw new Error("The database was closed before this was stored.");
      if (this.status.state !== "failed") { this.kick(); await this.running; }
      if ((this.status.state as Status["state"]) !== "failed") continue;
      if (!this.retry) throw new Error(this.status.message);
      await new Promise<void>((done) => { const off = this.subscribe(() => { off(); done(); }); });
    }
  }
  /** Tries a failed save again now. */
  tryNow = () => { this.doubts++; if (this.log.length) this.say({ state: "saving" }); this.kick(); };
  /** Something else may have saved: look, and show it. */
  look = () => { this.doubts++; if (this.status.state !== "failed") this.kick(); };
  /** The person has read about the changes that were left out. */
  seen = () => this.say({ left: [] });
  /** No more saves or news from here. */
  close() { this.closed = true; clearTimeout(this.timer); this.listeners.clear(); }

  async open(sweep: boolean): Promise<this> {
    await this.pull();
    if (this.base && this.base.schema < this.schema.version) {
      this.write("Bring the data up to date", (t) => { for (let v = (this.base?.schema ?? this.schema.version) + 1; v <= this.schema.version; v++) this.schema.upgrade?.[v]?.(t); });
      if (!this.retry) await this.saved();
    }
    if (sweep) { this.sweep = true; this.kick(); }
    return this;
  }

  private say(change: Partial<Status>) {
    this.version++;
    this.status = { ...this.status, ...change, waiting: this.log.length };
    if (this.status.state !== "failed") delete this.status.message;
    for (const fn of [...this.listeners]) fn();
  }

  private apply(w: Write): [unknown, number] {
    const undo: (() => void)[] = [];
    let n = 0;
    const writers = Object.fromEntries(this.all.map((t) => {
      const put = (given: Row) => { const row: any = {}; for (const [f, v] of Object.entries(given)) row[f] = v ?? null; const old = t.get(row.id); t.check(row, old); t.set(row); undo.push(() => (old ? t.set(old) : t.delete(row.id))); return row; };
      const writer: Writer<any> = {
        get count() { return t.count; }, get: t.get, find: t.find, all: () => t.all(),
        insert: (row) => { const id = row.id ?? w.seed + (n++).toString(36).padStart(4, "0"); if (t.get(id)) throw new Problem("This was added already."); return put({ ...t.def.defaults, ...row, id }); },
        update: (id, change) => { const old = t.get(id); if (!old) throw new Problem("It is no longer there."); return put({ ...old, ...change, id }); },
        remove: (id) => { const old = t.get(id); if (!old) return; t.delete(id); undo.push(() => t.set(old)); },
      };
      return [t.name, writer];
    }));
    try {
      const out = w.run(writers);
      if (out instanceof Promise) { out.catch(() => {}); throw new Error("db.write() cannot wait for anything: get what it needs first, then write."); }
      return [out, undo.length];
    } catch (e) {
      for (const back of undo.reverse()) back();
      throw e;
    }
  }

  // ---- Saving. One loop at a time: settle doubts, then store what waits.

  private kick() {
    if (this.running || this.closed) return;
    clearTimeout(this.timer);
    this.running = this.run().then(() => { this.failures = 0; }, (e: Error) => {
      const wait = Math.min(60, 2 ** ++this.failures);
      this.say({ state: "failed", message: e.message });
      if (this.retry && !this.closed) this.timer = setTimeout(() => this.kick(), wait * 1000);
    }).finally(() => {
      this.running = undefined;
      if (this.status.state !== "failed" && (this.log.length || this.settled !== this.doubts)) this.kick(); // it came as the loop ended
    });
  }

  private async run() {
    for (;;) {
      if (this.settled !== this.doubts) { const n = this.doubts; await this.pull(); this.settled = n; continue; }
      if (this.log.length) {
        if (this.status.state === "failed") this.say({ state: "saving" });
        await this.save();
      } else if (this.sweep) { this.sweep = false; await this.clean().catch(() => { this.doubts++; }); }
      else break;
    }
    if (this.status.state !== "saved" || this.status.waiting) this.say({ state: "saved" });
  }

  private async save() {
    const t = this.collect();
    const batches: Entries[] = [{}];
    let size = 0;
    for (const p of t.pieces) {
      if (size + p.size > BATCH || Object.keys(batches[0]).length >= 200) { batches.unshift({}); size = 0; }
      batches[0][p.sent!] = t.entries[p.sent!];
      size += p.size;
    }
    const last = batches.shift()!, done: string[] = [];
    const unused = () => { if (done.length) void this.store.remove(done).catch(() => {}); };
    this.doubts++; // until the answer is in
    try { for (const b of batches) { done.push(...Object.keys(b)); await this.store.put(b); } } catch (e) { unused(); throw e; }
    this.tries.set(t.id, t.seq);
    const won = await this.store.swap(HEAD, this.base, { ...last, [HEAD]: t.head }, t.gone.slice(0, 200));
    if (!won) { unused(); await new Promise((r) => setTimeout(r, Math.random() * 150)); return; }
    this.settled++;
    this.base = t.head;
    this.tries.clear();
    this.log = this.log.filter((w) => w.seq > t.seq);
    for (const p of t.pieces) { p.key = p.sent; p.sent = undefined; }
    if (t.gone.length > 200) void this.store.remove(t.gone.slice(200)).catch(() => {}); // the next sweep finds what is left
    this.say({});
  }

  /** Everything that changed since the last save, as new pieces and a new head. */
  private collect(): Try {
    const id = stamp(), entries: Entries = {}, pieces: Piece[] = [], tables: Head["tables"] = { ...this.base?.tables };
    for (const t of this.all) {
      t.tidy();
      for (const p of t.pieces) if (p.changed && p.rows.size) { p.sent = `${PREFIX}${id}.${pieces.length}`; p.changed = false; entries[p.sent] = t.write(p); pieces.push(p); }
      tables[t.name] = [...t.pieces].filter((p) => p.rows.size).map((p) => [(p.sent ?? p.key)!, p.size, p.rows.size]);
    }
    const kept = new Set(Object.values(tables).flatMap((l) => l.map(([k]) => k)));
    const gone = Object.values(this.base?.tables ?? {}).flatMap((l) => l.map(([k]) => k)).filter((k) => !kept.has(k));
    return { id, seq: this.seq, entries, pieces, gone, head: { schema: this.schema.version, id, saves: [...(this.base?.saves ?? []), id].slice(-50), tables } };
  }

  /** Takes the stored database as it is now, and puts the changes that still wait on top. */
  private async pull() {
    const got = new Map<string, Row[]>();
    for (let again = 0; ; again++) {
      const head = (await this.store.get([HEAD]))[HEAD] as Head | undefined;
      if (head && head.schema > this.schema.version) throw new Refused("This data was changed by a newer version of this app. Update the app, or open it again.");
      if (head && !this.retry) {
        const list = Object.values(head.tables).flat(), room = list.reduce((n, [, size, rows]) => n + rows * 400 + size * 2, 0);
        if (head.schema < this.schema.version && room > LEAN_UPGRADE) throw new NoRoom("Open this app's window once: it brings the data up to date for the new version first.");
        if (room > LEAN_ROOM) throw new NoRoom(`This app holds ${list.reduce((n, [, , rows]) => n + rows, 0)} rows, more than an action can read at once. Its own window can.`);
      }
      if (head?.id === this.base?.id) { for (const t of this.all) for (const p of t.pieces) if (p.sent) { p.sent = undefined; p.changed = true; } return; }
      // The rows of a piece are as stored when nothing changed them since. The person may type while the rest is read: look again after.
      const same = (p: Piece) => p.key && !p.sent && !p.changed;
      const missing = () => {
        const have = new Set(got.keys());
        for (const t of this.all) for (const p of t.pieces) if (same(p)) have.add(p.key!);
        return this.all.flatMap((t) => (head?.tables[t.name] ?? []).map(([key, size]) => ({ key, size, t }))).filter((x) => !have.has(x.key));
      };
      let whole = true;
      for (let list = missing(); list.length && whole; list = missing()) whole = await this.fetch(list, got);
      if (!whole) { if (again < 10) { await new Promise((r) => setTimeout(r, 20 * again)); continue; } throw new Refused("A part of the stored data could not be found, so nothing was changed."); }

      for (const t of this.all) {
        const list = head?.tables[t.name] ?? [], keep = new Set(list.map(([k]) => k)), held = new Set<string>();
        for (const p of [...t.pieces]) if (same(p) && keep.has(p.key!)) held.add(p.key!); else t.forget(p);
        for (const [key, size] of list) if (!held.has(key)) t.add(key, size, got.get(key)!);
      }
      this.base = head;
      const through = Math.max(0, ...(head?.saves ?? []).map((id) => this.tries.get(id) ?? 0));
      this.tries.clear();
      const left = [...this.status.left];
      this.log = this.log.filter((w) => {
        if (w.seq <= through) return false;
        try { return this.apply(w)[1] > 0; } catch (e) { left.push({ name: w.name, message: (e as Error).message }); return false; }
      });
      this.say({ left });
      return;
    }
  }

  private async fetch(list: { key: string; size: number; t: Table<any> }[], got: Map<string, Row[]>): Promise<boolean> {
    const asks: (typeof list)[] = [[]];
    let size = 0;
    for (const x of list) { if (size + x.size > READ && asks[0].length) { asks.unshift([]); size = 0; } asks[0].push(x); size += x.size; }
    let whole = true;
    const next = async (): Promise<void> => {
      const some = asks.pop();
      if (!some) return;
      const r = await this.store.get(some.map((x) => x.key));
      for (const { key, t } of some) if (r[key]) got.set(key, t.read(r[key] as Stored)); else whole = false;
      return next();
    };
    await Promise.all([next(), next(), next(), next()]);
    return whole;
  }

  /** Removes pieces that a save left behind when it stopped half way. The head gets a new id with it, so no save still under way can use them. */
  private async clean() {
    if (!this.base) return;
    const base = this.base, used = new Set(Object.values(base.tables).flatMap((l) => l.map(([k]) => k)));
    const old = (await this.store.list(PREFIX)).filter((k) => k !== HEAD && !used.has(k) && parseInt(k.slice(PREFIX.length, PREFIX.length + 9), 36) < Date.now() - OLD_MS).slice(0, 400);
    if (!old.length) return;
    const head = { ...base, id: stamp() };
    if (await this.store.swap(HEAD, base, { [HEAD]: head }, old)) this.base = head; else this.doubts++;
  }
}

/** Opens the database. `retry`: a failed save is tried again until it works (the page). Without it, `saved()` fails (the worker). */
export const openDb = <T extends Tables>(schema: Schema<T>, store: Store, { retry = false } = {}): Promise<Db<T>> => new Db(schema, store, retry).open(retry);
