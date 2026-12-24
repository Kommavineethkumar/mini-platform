// The rows of a table that are on screen, fetched in pages as they come into view. Pages stay until the file changes; then those
// in view are asked for again while the old ones still show. Pure: how a page is fetched is given.
import type { DbCell, DbKey } from "@mini/types";

export const PAGE = 100;
/** Pages kept; the ones used longest ago go first. */
const KEEP = 40;
/** A page can be scrolled no longer than this (browsers stop at some 33 million px). */
export const MOST = 1_000_000;

export interface Got { columns: string[]; rows: DbCell[][]; keys?: DbKey[]; /** Null: not known. */ total?: number | null; more?: boolean }
export type Fetch = (offset: number, limit: number, counting: boolean) => Promise<Got>;
interface Page { rows: DbCell[][]; keys?: DbKey[]; age: number; used: number }

export class Pages {
  columns: string[] = [];
  /** Null while not known: the length is then what was seen so far. */
  total: number | null = null;
  error: unknown = null;
  /** The first page is here. */
  ready = false;
  private seen = 0;
  private readonly pages = new Map<number, Page>();
  private readonly asked = new Map<number, number>();
  /** Pages that could not be read: not asked for again by scrolling past them. */
  private readonly failed = new Set<number>();
  /** Goes up when the file changes: older pages are asked for again. */
  private age = 0;
  private clock = 0;
  private closed = false;

  constructor(private readonly fetch: Fetch, private readonly onChange: () => void) { void this.load(0); }

  get length(): number { return Math.min(MOST, this.total ?? this.seen); }
  /** More rows than can be scrolled through. */
  get cut(): boolean { return (this.total ?? 0) > MOST; }
  row(i: number): DbCell[] | undefined { return this.pages.get(Math.floor(i / PAGE))?.rows[i % PAGE]; }
  key(i: number): DbKey | undefined { return this.pages.get(Math.floor(i / PAGE))?.keys?.[i % PAGE]; }
  /** The first rows, for what depends on the values: widths, dates. */
  get sample(): DbCell[][] { return this.pages.get(0)?.rows ?? []; }

  /** These rows are in view. */
  need(from: number, to: number): void {
    for (let p = Math.floor(from / PAGE); p <= Math.floor(Math.max(from, to - 1) / PAGE); p++) {
      const have = this.pages.get(p);
      if (have) have.used = ++this.clock;
      if ((!have || have.age !== this.age) && !this.failed.has(p)) void this.load(p);
    }
  }
  /** The file changed. */
  refresh(): void { this.age++; this.failed.clear(); this.error = null; void this.load(0); this.onChange(); }
  close(): void { this.closed = true; this.pages.clear(); }

  private async load(p: number): Promise<void> {
    if (this.closed || this.asked.get(p) === this.age) return;
    const age = this.age;
    this.asked.set(p, age);
    try {
      const got = await this.fetch(p * PAGE, PAGE, p === 0);
      if (this.closed || age !== this.age) return;
      this.columns = got.columns;
      this.pages.set(p, { rows: got.rows, keys: got.keys, age, used: ++this.clock });
      if (p === 0) { this.ready = true; if (got.total !== undefined) this.total = got.total; this.seen = 0; }
      // A page that is not full is the last one.
      if (this.total === null && got.rows.length < PAGE) this.total = p * PAGE + got.rows.length;
      this.seen = Math.max(this.seen, p * PAGE + got.rows.length + (got.rows.length === PAGE && got.more !== false ? PAGE : 0));
      this.error = null;
      if (this.pages.size > KEEP) for (const [n] of [...this.pages].filter(([n]) => n > 0).sort((a, b) => a[1].used - b[1].used).slice(0, this.pages.size - KEEP)) this.pages.delete(n);
    } catch (e) {
      if (this.closed || age !== this.age) return;
      this.error = e;
      this.failed.add(p);
    } finally {
      if (this.asked.get(p) === age) this.asked.delete(p);
    }
    this.onChange();
  }
}
