// What is remembered of a log: for each entry where it starts, when, how bad, how many lines, and which kind of problem. 13 bytes
// an entry in pages, never its text, so that ten million lines take about 130 MB and a page is never copied to grow.
//
// A log is read from its end, and grows at its end, so entries are numbered from the place where reading began: -1, -2, … go
// back in time, 0, 1, … forward. A number stays with its entry for as long as the file is open. No imports beyond ./parse.
import { ERROR, type Level, OTHER, resolveTime, type Said, WARNING } from "./parse";
import type { Shape } from "./shape";

const PAGE_BITS = 16, PAGE = 1 << PAGE_BITS, MASK = PAGE - 1;
/** Entries kept. More than this and the oldest are left out, and the view says so. */
export const MAX_ENTRIES = 10_000_000;
/** Kinds of problem told apart. What comes after shares the last one. */
export const MAX_KINDS = 5_000;
const LEVEL = 7, HIT = 128;

class Page {
  readonly at = new Uint32Array(PAGE); readonly time = new Uint32Array(PAGE);
  readonly more = new Uint16Array(PAGE); readonly kind = new Uint16Array(PAGE); readonly flags = new Uint8Array(PAGE);
}
class Side {
  readonly pages: Page[] = [];
  size = 0;
  page(i: number): Page { let p = this.pages[i >> PAGE_BITS]; if (!p) { p = new Page(); this.pages[i >> PAGE_BITS] = p; } return p; }
}

/** An entry as it was read, before it is kept. `offset` is where it starts in the file. */
export interface Entry { offset: number; time: number; lacks: Said["lacks"]; level: Level; /** Lines after the first. */ more: number; shape: Shape | null }
export interface Kind extends Shape { level: Level; count: number; /** Entries, by their numbers. */ first: number; last: number }

export class LogStore {
  private readonly older = new Side();
  private readonly newer = new Side();
  readonly kinds: Kind[] = [];
  private readonly byKey = new Map<string, number>();
  /** How many entries have each level. */
  readonly levels: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  /** The earliest and the latest time seen; 0 when none was. */
  from = 0; to = 0;
  /** Where entry 0 starts. */
  private ahead = 0;
  private nearOld: number; private nearNew: number;
  /** `origin`: where in the file reading began. `end`: up to where it is read. `near`: about when it was last written, in wall seconds. */
  constructor(readonly origin: number, public end: number, near: number) { this.nearOld = near; this.nearNew = near; }

  get first(): number { return 0 - this.older.size; }
  /** The number after the last one. */
  get next(): number { return this.newer.size; }
  get size(): number { return this.older.size + this.newer.size; }

  private in(id: number): [Page, number] { const side = id < 0 ? this.older : this.newer, i = id < 0 ? -id - 1 : id; return [side.pages[i >> PAGE_BITS] as Page, i & MASK]; }
  offset(id: number): number { if (id >= this.next) return this.end; const [p, i] = this.in(id); return id < 0 ? this.origin - (p.at[i] ?? 0) : this.ahead + (p.at[i] ?? 0); }
  endOf(id: number): number { return this.offset(id + 1); }
  /** Wall seconds, 0 when it is not known. */
  time(id: number): number { const [p, i] = this.in(id); return p.time[i] ?? 0; }
  level(id: number): Level { const [p, i] = this.in(id); return ((p.flags[i] ?? 0) & LEVEL) as Level; }
  more(id: number): number { const [p, i] = this.in(id); return p.more[i] ?? 0; }
  /** Its place in `kinds`, or -1. */
  kind(id: number): number { const [p, i] = this.in(id); return (p.kind[i] ?? 0) - 1; }
  hit(id: number): boolean { const [p, i] = this.in(id); return ((p.flags[i] ?? 0) & HIT) !== 0; }
  setHit(id: number): void { const [p, i] = this.in(id); p.flags[i] = (p.flags[i] ?? 0) | HIT; }
  clearHits(): void { for (const side of [this.older, this.newer]) for (const p of side.pages) for (let i = 0; i < PAGE; i++) p.flags[i] = (p.flags[i] ?? 0) & ~HIT; }

  private put(id: number, e: Entry): void {
    const side = id < 0 ? this.older : this.newer, i = id < 0 ? -id - 1 : id, p = side.page(i), k = i & MASK;
    let time = e.time;
    if (time >= 0) {
      // The first one goes by when the file was last written, which is after it.
      const first = !this.from;
      time = resolveTime(time, e.lacks, id < 0 ? this.nearOld : this.nearNew, id < 0 || first);
      if (id < 0 || first) this.nearOld = time;
      if (id >= 0 || first) this.nearNew = time;
      if (!this.from || time < this.from) this.from = time;
      if (time > this.to) this.to = time;
    }
    if (id === 0) this.ahead = e.offset;
    p.at[k] = id < 0 ? this.origin - e.offset : e.offset - this.ahead;
    p.time[k] = Math.max(0, time);
    p.more[k] = Math.min(65535, e.more);
    p.flags[k] = e.level;
    p.kind[k] = e.shape && e.level >= WARNING ? this.note(e.shape, e.level, id) + 1 : 0;
    this.levels[e.level]++;
  }
  private note(shape: Shape, level: Level, id: number): number {
    const key = `${level}${shape.key}`;
    let k = this.byKey.get(key);
    if (k === undefined) {
      if (this.kinds.length >= MAX_KINDS) { k = MAX_KINDS; if (!this.kinds[k]) this.kinds[k] = { key: "", words: "", from: "", level: ERROR, count: 0, first: id, last: id }; }
      else { k = this.kinds.length; this.kinds.push({ ...shape, level, count: 0, first: id, last: id }); this.byKey.set(key, k); }
    }
    const kind = this.kinds[k] as Kind;
    if (!kind.count) { kind.first = id; kind.last = id; }
    kind.count++;
    if (id < kind.first) kind.first = id;
    if (id > kind.last) kind.last = id;
    return k;
  }

  /** Entries from further back, in the order of the file. Answers how many had room. */
  addOlder(entries: readonly Entry[]): number {
    let n = 0;
    for (let i = entries.length - 1; i >= 0 && this.size < MAX_ENTRIES; i--, n++) { this.put(-this.older.size - 1, entries[i] as Entry); this.older.size++; }
    // Lines without a time stand at the time of the line before them; at the start of what was read there is none.
    this.fill(this.first, this.first + n);
    return n;
  }
  addNewer(entries: readonly Entry[], end: number): void {
    const from = this.newer.size;
    for (const e of entries) { if (this.size >= MAX_ENTRIES) break; this.put(this.newer.size, e); this.newer.size++; }
    this.end = end;
    this.fill(from, this.newer.size);
  }
  private fill(from: number, to: number): void {
    let last = from > this.first ? this.time(from - 1) : 0;
    for (let id = from; id < to; id++) { const [p, i] = this.in(id), t = p.time[i] ?? 0; if (t) last = t; else p.time[i] = last; }
  }
  /** Takes the last entry out again, because the file went on in the middle of it. Answers where it started. */
  dropLast(): number | null {
    if (!this.newer.size) return null;
    const id = this.newer.size - 1, offset = this.offset(id), kind = this.kinds[this.kind(id)];
    if (kind) kind.count--;
    this.levels[this.level(id)]--;
    this.newer.size--;
    this.end = offset;
    
    return offset;
  }
  /** Which line of the file an entry starts on, once the file is read to its start. */
  lineOf(id: number): number { let n = 1; for (let i = this.first; i < id; i++) n += 1 + this.more(i); return n; }
  /** The entry at a place in the file. */
  entryAt(offset: number): number {
    let a = this.first, b = this.next - 1;
    while (a < b) { const m = Math.floor((a + b + 1) / 2); if (this.offset(m) <= offset) a = m; else b = m - 1; }
    return a;
  }
  /** Bytes held for the entries. */
  get bytes(): number { return (this.older.pages.length + this.newer.pages.length) * PAGE * 13; }
}

/** What to leave out. Everything empty shows every entry. */
export interface Filter {
  /** Levels shown, by their number. */
  levels: readonly [boolean, boolean, boolean, boolean, boolean];
  /** Wall seconds, both ends in. */
  from: number; to: number;
  kind: number;
  /** Only entries a search found. */
  hits: boolean;
}
export const ALL_LEVELS = [true, true, true, true, true] as const;
export const NO_FILTER: Filter = { levels: ALL_LEVELS, from: 0, to: 0, kind: -1, hits: false };
export const isFiltered = (f: Filter): boolean => f.hits || f.kind >= 0 || f.to > 0 || f.levels.some((on) => !on);

/** The entries that show, by row. It only grows as the log is read, in both directions, so a row on screen never has to be found again. */
export class LogRows {
  private older = new Int32Array(1024); private newer = new Int32Array(256);
  private olderN = 0; private newerN = 0; private seenOld = 0; private seenNew = 0;
  readonly whole: boolean;
  constructor(readonly store: LogStore, readonly filter: Filter) { this.whole = !isFiltered(filter); this.grow(); }

  shows(id: number): boolean {
    const f = this.filter, s = this.store;
    if (f.hits && !s.hit(id)) return false;
    if (!f.levels[s.level(id)] || (f.kind >= 0 && s.kind(id) !== f.kind)) return false;
    if (f.to) { const t = s.time(id); if (t < f.from || t > f.to) return false; }
    return true;
  }
  /** Take in what was read since. A search that finds as it goes calls `found` instead. */
  grow(): void {
    if (this.whole) return;
    const s = this.store;
    if (this.filter.hits) return;
    for (; this.seenOld > s.first; this.seenOld--) if (this.shows(this.seenOld - 1)) this.pushOlder(this.seenOld - 1);
    for (; this.seenNew < s.next; this.seenNew++) if (this.shows(this.seenNew)) this.pushNewer(this.seenNew);
  }
  /** An entry a search came upon: older ones from new to old, newer ones from old to new. */
  found(id: number): void { if (!this.shows(id)) return; if (id < 0) this.pushOlder(id); else this.pushNewer(id); }
  /** The last entry was taken out of the store. */
  dropped(id: number): void { if (this.newerN && this.newer[this.newerN - 1] === id) this.newerN--; if (this.seenNew > id) this.seenNew = id; }
  private pushOlder(id: number): void { if (this.olderN === this.older.length) { const b = new Int32Array(this.olderN * 2); b.set(this.older); this.older = b; } this.older[this.olderN++] = id; }
  private pushNewer(id: number): void { if (this.newerN === this.newer.length) { const b = new Int32Array(this.newerN * 2); b.set(this.newer); this.newer = b; } this.newer[this.newerN++] = id; }

  get length(): number { return this.whole ? this.store.size : this.olderN + this.newerN; }
  /** How many are older than the place where reading began: rows are added in front of these. */
  get olderLength(): number { return this.whole ? -this.store.first : this.olderN; }
  id(row: number): number { return this.whole ? row + this.store.first : row < this.olderN ? (this.older[this.olderN - 1 - row] ?? 0) : (this.newer[row - this.olderN] ?? 0); }
  /** The row of an entry, or of the first one after it. */
  row(id: number): number {
    if (this.whole) return Math.max(0, Math.min(id - this.store.first, this.length - 1));
    let a = 0, b = this.length;
    while (a < b) { const m = (a + b) >> 1; if (this.id(m) < id) a = m + 1; else b = m; }
    return Math.min(a, Math.max(0, this.length - 1));
  }
  has(id: number): boolean { return this.length > 0 && this.id(this.row(id)) === id; }
}

export const trouble = (s: LogStore): number => s.levels[ERROR];
export const quiet = (s: LogStore): number => s.levels[OTHER];
