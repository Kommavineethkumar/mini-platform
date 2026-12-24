// One open database: what is in it, where the person is, and what is being watched. Kept while its tab is open. The host is behind
// `Source`, so all of this runs in a test. Nothing here writes, and nothing of the database is kept on disk.
import { mini, type Db } from "@mini/sdk";
import type { DbCell, DbChanges, DbCondition, DbKey, DbRowsOptions, DbTable, DbTables } from "@mini/types";
import { toHostPath } from "../paths";
import { aboutOf } from "./about";
import { declaredLinks, type Link, checkSql, equals, holdsTrue, likelyLinks, nameOf, keyWords, oneOf, tableNamed } from "./links";
import { Pages } from "./pages";

export interface Source extends Db {
  /** Says whether the file changed: another text, another state. */
  state(path: string): Promise<string>;
}
export function hostSource(): Source {
  return {
    ...mini.db,
    async state(path) {
      // In WAL mode a program's changes go to the file beside it first.
      const [a, b] = await Promise.all([mini.fs.stat(path), mini.fs.stat(`${path}-wal`)]);
      if (a.exists === false) throw Object.assign(new Error("This file is no longer there."), { code: "not_found" });
      return `${a.size} ${a.mtime} ${b.exists === false ? "" : `${b.size} ${b.mtime}`}`;
    },
  };
}

export interface TablePlace { is: "table"; table: string; find: string; where: DbCondition[]; sort: { column: string; down?: boolean } | null; pages: Pages; at: { top: number; left: number; row: number; col: number } }
export interface RowPlace { is: "row"; table: string; /** What finds it: its key, or a value of a column. */ by: { key: DbKey } | { where: DbCondition[] } | { row: DbCell[] }; title: string; data: RowData | null; error: unknown }
export type Place = TablePlace | RowPlace | { is: "changes" } | { is: "query" };
/** `into`: a link away from this row, with what the row at its end is called. `here`: rows of other tables that point at it. */
export interface RowData { columns: string[]; row: DbCell[]; key?: DbKey; into: Map<string, { link: Link; name: string | null }>; here: Pointing[]; looking: boolean }
export interface Pointing { link: Link; total: number | null; first: { name: string; about: string; key?: DbKey }[]; failed?: boolean }

export type Watch =
  | { is: "off" }
  | { is: "starting" } | { is: "on"; id: string; from: number; times: number } | { is: "comparing"; from: number; to: number }
  | { is: "done"; from: number; to: number; changes: DbChanges }
  | { is: "failed"; error: unknown };

export interface Query { text: string; ran: string; pages: Pages | null; error: { message: string; at: number | null } | null; running: boolean; ms: number }

const reasonOf = (e: unknown): string => { const d = (e as { detail?: { reason?: unknown } } | null)?.detail; return typeof d?.reason === "string" ? d.reason : ""; };
export { reasonOf };

export class DbSession {
  tables: DbTables | null = null;
  error: unknown = null;
  links: Link[] = [];
  places: Place[] = [];
  watch: Watch = { is: "off" };
  query: Query = { text: "", ran: "", pages: null, error: null, running: false, ms: 0 };
  /** The file is not there any more; what was read still shows. */
  gone = false;
  /** It changed, and is too slow to read again each time without being asked. */
  behind = false;
  private state = "";
  private slow = false;
  private guesses: Link[] = [];
  private readonly checked = new Map<string, Promise<boolean>>();
  private readonly heard = new Set<() => void>();
  private closed = false;
  private opening: Promise<void> | null = null;
  readonly full: string;

  constructor(readonly path: string, private readonly src: Source = hostSource()) { this.full = toHostPath(path); }
  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }
  tell = (): void => { if (!this.closed) for (const f of this.heard) f(); };
  close(): void {
    if (this.closed) return;
    this.stopWatching();
    this.closed = true;
    for (const p of this.places) if (p.is === "table") p.pages.close();
    this.query.pages?.close();
  }

  open(): Promise<void> { this.opening ??= this.read(); return this.opening; }
  /** Read it again: after an error, or because it changed. */
  again(): Promise<void> { this.opening = this.read(); return this.opening; }
  private async read(): Promise<void> {
    const began = performance.now();
    this.behind = false;
    try {
      this.state = await this.src.state(this.full);
      const t = await this.src.tables(this.full);
      if (this.closed) return;
      this.tables = t; this.error = null; this.gone = false;
      this.links = declaredLinks(t.tables); this.guesses = likelyLinks(t.tables);
      // More than a moment for a read each time it changes is too much to do unasked.
      this.slow = performance.now() - began > 900;
      const now = this.place;
      if (now?.is === "table") now.pages.refresh();
      else if (now?.is === "row") void this.fill(now);
      if (!now) { const first = t.tables.find((x) => x.kind === "table" && !x.name.toLowerCase().startsWith("sqlite_") && x.rows) ?? t.tables.find((x) => x.kind !== "shadow" && !x.name.toLowerCase().startsWith("sqlite_")); if (first) this.places = [this.table(first.name)]; }
    } catch (e) { if (this.closed) return; if (reasonOf(e) === "" && (e as { code?: string }).code === "not_found" && this.tables) this.gone = true; else this.error = e; }
    this.tell();
  }

  /** Look whether the file changed. */
  async poll(): Promise<boolean> {
    if (this.closed || !this.tables) return false;
    let state: string;
    try { state = await this.src.state(this.full); } catch (e) { const gone = (e as { code?: string }).code === "not_found"; if (gone !== this.gone) { this.gone = gone; this.tell(); } return false; }
    if (this.gone) { this.gone = false; this.tell(); }
    if (state === this.state || this.closed) return false;
    this.state = state;
    if (this.watch.is === "on") this.watch = { ...this.watch, times: this.watch.times + 1 };
    if (this.slow) { this.behind = true; this.tell(); } else await this.again();
    return true;
  }

  // ------------------------------------------------------------------ where the person is
  get place(): Place | undefined { return this.places.at(-1); }
  named(name: string): DbTable | undefined { return tableNamed(this.tables?.tables ?? [], name); }
  private table(table: string, where: DbCondition[] = []): TablePlace {
    const p: TablePlace = { is: "table", table, find: "", where, sort: null, at: { top: 0, left: 0, row: -1, col: 0 }, pages: null as unknown as Pages };
    p.pages = this.pagesOf(p);
    return p;
  }
  private pagesOf(p: TablePlace): Pages {
    const { table, find, where, sort } = p;
    const ask: DbRowsOptions = { table, ...(find ? { find } : {}), ...(where.length ? { where } : {}), ...(sort ? { sort } : {}) };
    return new Pages((offset, limit, count) => this.src.rows(this.full, { ...ask, offset, limit, count }), this.tell);
  }
  /** Other rows of the same table: another order, other conditions. */
  ask(p: TablePlace, next: Partial<Pick<TablePlace, "find" | "where" | "sort">>): void {
    p.pages.close();
    Object.assign(p, next);
    p.at = { ...p.at, top: 0, row: -1 };
    p.pages = this.pagesOf(p);
    this.tell();
  }
  /** Start over at a table. */
  goTable(name: string): void { this.leave(0); this.places = [this.table(name)]; void this.linksFrom(name); this.tell(); }
  private leave(from: number): void { for (const p of this.places.splice(from)) if (p.is === "table") p.pages.close(); }
  back(to = this.places.length - 2): void {
    if (to < 0) return;
    this.leave(to + 1);
    const p = this.place;
    if (p?.is === "row") void this.fill(p);
    this.tell();
  }
  goRows(table: string, where: DbCondition[]): void { this.places.push(this.table(table, where)); void this.linksFrom(table); this.tell(); }
  goRow(table: string, by: RowPlace["by"], title = ""): void {
    const p: RowPlace = { is: "row", table, by, title: title || oneOf(table), data: null, error: null };
    this.places.push(p);
    void this.fill(p);
    this.tell();
  }
  follow(link: Link, value: DbCell): void { const c = equals(link.key, value); if (c) this.goRow(link.to, { where: [c] }); }
  goQuery(): void { this.leave(0); this.places = [{ is: "query" }]; this.tell(); }

  // ------------------------------------------------------------------ links
  /** Guesses are checked against the values once, the first time their table shows. */
  private check(l: Link): Promise<boolean> {
    const id = JSON.stringify([l.from, l.column, l.to]);
    let known = this.checked.get(id);
    if (!known) {
      known = this.src.query(this.full, checkSql(l)).then((a) => { const [found, matched] = (a.rows[0] ?? []).map(Number); return holdsTrue(found ?? 0, matched ?? 0); }).catch(() => false);
      this.checked.set(id, known);
    }
    return known;
  }
  private async checkAll(which: (l: Link) => boolean): Promise<void> {
    const list = this.guesses.filter(which);
    const ok = await Promise.all(list.map((l) => this.check(l)));
    const add = list.filter((l, i) => ok[i] && !this.links.some((x) => x.from === l.from && x.column === l.column));
    if (add.length && !this.closed) { this.links = [...this.links, ...add]; this.tell(); }
  }
  linksFrom(table: string): Promise<void> { return this.checkAll((l) => l.from === table); }
  linkOf(table: string, column: string): Link | undefined { return this.links.find((l) => l.from === table && l.column.toLowerCase() === column.toLowerCase()); }

  private async fill(p: RowPlace): Promise<void> {
    const alive = () => !this.closed && this.places.includes(p);
    try {
      const got = "row" in p.by ? { columns: this.named(p.table)?.columns.map((c) => c.name) ?? [], rows: [p.by.row], keys: undefined } : await this.src.rows(this.full, { table: p.table, ...("key" in p.by ? { key: p.by.key } : { where: p.by.where }), limit: 1 });
      if (!alive()) return;
      const row = got.rows[0];
      if (!row) throw Object.assign(new Error("There is no such row. It may have been deleted."), { detail: { reason: "no_row" } });
      const old = p.data, key = got.keys?.[0];
      // Found by its key from here on: the value that led here may change.
      if (key && !("key" in p.by)) p.by = { key };
      const said = nameOf(got.columns, row), id = keyWords(key, got.columns, row, this.named(p.table));
      p.title = said || `${oneOf(p.table)} ${id}`.trim();
      const data: RowData = { columns: got.columns, row, key, into: old?.into ?? new Map(), here: old?.here ?? [], looking: true };
      p.data = data; p.error = null;
      this.tell();
      await this.checkAll((l) => l.from === p.table || l.to === p.table);
      if (!alive()) return;
      const cell = (name: string) => row[got.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase())] ?? null;
      const into = this.links.filter((l) => l.from === p.table && cell(l.column) !== null), here = this.links.filter((l) => l.to === p.table && cell(l.key) !== null);
      data.into = new Map(into.map((l) => [l.column, data.into.get(l.column) ?? { link: l, name: null }]));
      this.tell();
      await Promise.all([
        ...into.map(async (link) => {
          const where = equals(link.key, cell(link.column)), t = this.named(link.to);
          if (!where) return;
          const r = await this.src.rows(this.full, { table: link.to, where: [where], limit: 1 }).catch(() => null);
          if (!alive() || !r) return;
          const at = r.rows[0];
          data.into.set(link.column, { link, name: at ? nameOf(r.columns, at) || `${oneOf(link.to)} ${keyWords(r.keys?.[0], r.columns, at, t)}` : "" });
          this.tell();
        }),
        (async () => {
          const all = await Promise.all(here.map(async (link): Promise<Pointing> => {
            const where = equals(link.column, cell(link.key)), t = this.named(link.from);
            try {
              if (!where) return { link, total: 0, first: [] };
              const r = await this.src.rows(this.full, { table: link.from, where: [where], limit: 3, count: true });
              return { link, total: r.total ?? null, first: r.rows.map((x, i) => { const id = keyWords(r.keys?.[i], r.columns, x, t), name = nameOf(r.columns, x); return { name: name || `${oneOf(link.from)} ${id}`.trim(), about: aboutOf(t, r.columns, x, (c) => this.linkOf(link.from, c) !== undefined || c === link.column), key: r.keys?.[i] }; }) };
            } catch { return { link, total: null, first: [], failed: true }; }
          }));
          if (alive()) data.here = all.sort((a, b) => (b.total ?? 1) - (a.total ?? 1));
        })(),
      ]);
      data.looking = false;
    } catch (e) { if (alive()) p.error = e; }
    this.tell();
  }

  // ------------------------------------------------------------------ what changed
  async startWatching(): Promise<void> {
    this.stopWatching();
    this.watch = { is: "starting" };
    this.tell();
    try {
      const m = await this.src.mark(this.full);
      if (this.closed) { void this.src.unmark(m.markId).catch(() => {}); return; }
      this.watch = { is: "on", id: m.markId, from: m.at, times: 0 };
    } catch (e) { this.watch = { is: "failed", error: e }; }
    this.tell();
  }
  async endWatch(): Promise<void> {
    if (this.watch.is !== "on") return;
    const { id, from } = this.watch, to = Date.now();
    this.watch = { is: "comparing", from, to };
    if (this.place?.is !== "changes") this.places.push({ is: "changes" });
    this.tell();
    try { this.watch = { is: "done", from, to, changes: await this.src.changes(this.full, id) }; } catch (e) { this.watch = { is: "failed", error: e }; }
    void this.src.unmark(id).catch(() => {});
    this.tell();
    // The tables beside the answer say the same as it does.
    void this.poll();
  }
  /** Give up on it. */
  stopWatching(): void {
    if (this.watch.is === "on") void this.src.unmark(this.watch.id).catch(() => {});
    this.watch = { is: "off" };
    this.tell();
  }

  // ------------------------------------------------------------------ a query
  async run(): Promise<void> {
    const q = this.query, text = q.text;
    if (!text.trim() || q.running) return;
    q.running = true; q.error = null;
    this.tell();
    const began = performance.now();
    try {
      const first = await this.src.query(this.full, text, { limit: 100 });
      q.pages?.close();
      let kept: typeof first | null = first;
      q.pages = new Pages(async (offset, limit) => {
        const got = kept && offset === 0 ? kept : await this.src.query(this.full, text, { offset, limit });
        kept = null;
        return { columns: got.columns, rows: got.rows, total: offset === 0 ? (got.more ? null : got.rows.length) : undefined, more: got.more };
      }, this.tell);
      q.ran = text; q.ms = Math.round(first.ms ?? performance.now() - began);
    } catch (e) {
      const at = (e as { detail?: { at?: unknown } }).detail?.at;
      q.error = { message: (e as Error).message || "This query did not work.", at: typeof at === "number" ? at : null };
    }
    q.running = false;
    this.tell();
  }

  /** Up to `most` rows for copying, asked for in larger pages than the screen's. */
  async collect(p: TablePlace | "query", most: number): Promise<{ columns: string[]; rows: DbCell[][]; more: boolean }> {
    const rows: DbCell[][] = [];
    let columns: string[] = [];
    for (;;) {
      const limit = Math.min(500, most + 1 - rows.length), offset = rows.length;
      const got = p === "query" ? await this.src.query(this.full, this.query.ran, { offset, limit }) : await this.src.rows(this.full, { table: p.table, find: p.find || undefined, where: p.where, sort: p.sort ?? undefined, offset, limit });
      columns = got.columns;
      rows.push(...got.rows);
      if (got.rows.length < limit || rows.length > most) break;
    }
    return { columns, rows: rows.slice(0, most), more: rows.length > most };
  }
  /** All of one cell. */
  cell(table: string, key: DbKey, column: string) { return this.src.cell(this.full, { table, key, column }); }
}
