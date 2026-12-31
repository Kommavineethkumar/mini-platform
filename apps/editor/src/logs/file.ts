// A log file being read: from its end back to its start in pieces, then on as it grows. The disk is behind `Source`, so all of
// this runs in a test. It holds no more text than KEEP_BLOCKS blocks; the rest is read again when it is asked for.
import { exceptionIn, frameIn, goesUnder, guessLevel, localWall, logness, readLine, readSecond, type Said, WARNING } from "./parse";
import { type Query, matches } from "./query";
import { kindOf } from "./shape";
import { type Entry, LogRows, LogStore, MAX_ENTRIES } from "./store";

const MB = 1024 * 1024;
/** Read at a time. The text is kept in blocks of this size too. */
export const BLOCK = 2 * MB;
/** The first piece: small, so that the newest lines show at once. */
export const FIRST = 256 * 1024;
/** Text held at most: 24 blocks, 48 MB. */
export const KEEP_BLOCKS = 24;
/** Of a longer file the newest part is read, and the view says so. */
export const MAX_READ = 1024 * MB;
/** The longest piece that is carried back to the piece before it, waiting for a line that starts an entry. */
const MAX_CARRY = 8 * MB;
/** Lines one entry takes in at most. */
const MAX_MORE = 5_000;
/** Work at a stretch before the page gets its turn. */
const SLICE_MS = 8;
/** Of one line, how much the view reads. */
export const LINE_SHOWN = 4_000;

export interface Source {
  read(offset: number, length: number): Promise<Uint8Array>;
  stat(): Promise<{ size: number; mtime: number }>;
  /** Lets the page draw and answer, then goes on. */
  pause(): Promise<void>;
  now(): number;
}
export type Phase = "opening" | "reading" | "ready" | "empty" | "binary" | "failed";
export interface Shown extends Said { id: number; /** The first line as it is written. */ line: string }

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const decode = (bytes: Uint8Array): string => decoder.decode(bytes);
const join = (a: Uint8Array, b: Uint8Array): Uint8Array => { if (!b.length) return a; const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };

/** The lines of a piece and where each starts. A last line without its end counts too. */
function linesOf(bytes: Uint8Array): { lines: string[]; at: Int32Array } {
  const text = decode(bytes), plain = text.length === bytes.length, lines: string[] = [];
  const at: number[] = [];
  let i = 0, b = 0;
  while (i < text.length) {
    let end = text.indexOf("\n", i);
    if (end < 0) end = text.length;
    lines.push(text.charCodeAt(end - 1) === 13 && end > i ? text.slice(i, end - 1) : text.slice(i, end));
    at.push(b);
    if (plain) b = end + 1; else { const n = bytes.indexOf(10, b); b = n < 0 ? bytes.length : n + 1; }
    i = end + 1;
  }
  return { lines, at: Int32Array.from(at) };
}

export class LogFile {
  phase: Phase = "opening";
  store = new LogStore(0, 0, 0);
  rows = new LogRows(this.store, { levels: [true, true, true, true, true], from: 0, to: 0, kind: -1, hits: false });
  size = 0;
  /** Read from here to the end. 0 once all of it is. */
  start = 0;
  /** The oldest part was left out: more than MAX_READ, or more lines than can be kept. */
  cut = false;
  /** The file was emptied or replaced while it was open, at this moment (ms). 0 when it was not. */
  startedOver = 0;
  error: unknown = null;
  /** Its lines start with a time or a level. */
  known = false;
  query: Query | null = null;
  /** Entries a search still has to look at are the ones before `searched` (older) and from `searchedNew` on. */
  private searched = 0; private searchedNew = 0;
  hits = 0;
  searching = false;
  /** The search stopped because a part could not be read: what it found is not all there may be. */
  unfinished = false;

  private readonly blocks = new Map<number, Uint8Array>();
  private readonly wanted = new Map<number, Promise<Uint8Array>>();
  private readonly said = new Map<number, Shown>();
  private tail = new Uint8Array(0);
  private closed = false;
  /** Counts what makes work under way pointless: closing, starting over. */
  private turn = 0;
  private searchTurn = 0;
  private polling = false;
  private mtime = 0;

  constructor(private readonly src: Source, private readonly onChange: () => void) {}

  close(): void { this.closed = true; this.turn++; this.searchTurn++; this.blocks.clear(); }
  /** Bytes of text held now. */
  get textBytes(): number { let n = 0; for (const b of this.blocks.values()) n += b.length; return n; }

  async open(): Promise<void> {
    const turn = ++this.turn;
    this.searchTurn++;
    const live = () => !this.closed && this.turn === turn;
    this.phase = "opening"; this.error = null; this.cut = false; this.hits = 0;
    this.blocks.clear(); this.wanted.clear(); this.said.clear();
    try {
      const st = await this.src.stat();
      if (!live()) return;
      this.size = st.size; this.mtime = st.mtime;
      const from = Math.max(0, st.size - FIRST), bytes = st.size ? await this.src.read(from, st.size - from) : new Uint8Array(0);
      if (!live()) return;
      this.begin(st.size, st.mtime);
      if (!st.size) { this.phase = "empty"; this.start = 0; this.onChange(); return; }
      if (looksBinary(bytes)) { this.phase = "binary"; this.onChange(); return; }
      const sample = linesOf(bytes).lines;
      this.known = logness(sample.slice(from ? 1 : 0).slice(-2000)) >= 0.2;
      this.tail = bytes.slice(-64);
      this.phase = "reading";
      if (!from) this.blocks.set(0, bytes);
      const { entries, rest } = await this.read(bytes, from, from > 0, live);
      if (!live()) return;
      // The last entry may still go on: it is kept on the side that can be taken back.
      const last = entries.pop();
      if (last) this.store.addNewer([last], st.size);
      this.store.addOlder(entries);
      this.start = from ? this.store.offset(this.store.first) : 0;
      if (!this.store.size) this.start = from + rest.length;
      this.took();
      await this.back(from, rest, live);
    } catch (e) { if (live()) { this.phase = "failed"; this.error = e; this.onChange(); } }
  }

  private begin(size: number, mtime: number): void {
    const near = localWall(mtime || this.src.now());
    this.store = new LogStore(size, size, near);
    this.rows = new LogRows(this.store, this.rows.filter);
    this.searched = 0; this.searchedNew = 0; this.start = size;
  }

  /** From the first piece back to the start of the file. */
  private async back(from: number, carry: Uint8Array, live: () => boolean): Promise<void> {
    const floor = Math.max(0, this.size - MAX_READ);
    let at = from, next: Promise<Uint8Array> | null = null;
    const piece = (end: number): [number, number] => { const start = Math.max(floor, Math.floor((end - 1) / BLOCK) * BLOCK); return [start, end - start]; };
    while (at > floor && live()) {
      const [start, length] = piece(at);
      const bytes: Uint8Array = await (next ?? this.src.read(start, length));
      if (!live()) return;
      // The one after this travels while this one is read.
      next = start > floor ? this.src.read(...piece(start)) : null;
      next?.catch(() => {});
      if (this.blocks.size < KEEP_BLOCKS / 2 && length === BLOCK) this.blocks.set(start / BLOCK, bytes);
      const { entries, rest } = await this.read(join(bytes, carry), start, start > 0 && carry.length < MAX_CARRY, live);
      if (!live()) return;
      const n = this.store.addOlder(entries);
      at = start;
      carry = rest;
      if (n < entries.length || this.store.size >= MAX_ENTRIES) { this.cut = true; break; }
      if (this.store.size) this.start = Math.min(this.start, this.store.offset(this.store.first));
      this.took();
    }
    if (!live()) return;
    if (floor > 0) this.cut = true;
    if (!this.cut) this.start = 0;
    this.phase = "ready";
    this.took();
  }

  private took(): void { this.rows.grow(); void this.look(); this.onChange(); }

  /**
   * The entries of a piece that starts at `base`. `partial`: it may start in the middle of an entry, so what comes before the
   * first line that surely starts one is handed back, to be read with the piece before it.
   */
  private async read(bytes: Uint8Array, base: number, partial: boolean, live: () => boolean): Promise<{ entries: Entry[]; rest: Uint8Array }> {
    const { lines, at } = linesOf(bytes), entries: Entry[] = [];
    let i = 0;
    if (partial) {
      let plain = -1;
      for (i = 1; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (readLine(line)) break;
        if (plain < 0 && line && !goesUnder(line, this.known, false)) plain = i;
        // A file with few lines that start with a time: a plain line will do.
        if (plain >= 0 && i - plain > (this.known ? 2000 : 0)) { i = plain; break; }
      }
      if (i >= lines.length && plain >= 0) i = plain;
      if (i >= lines.length) return { entries, rest: bytes };
    }
    const first = at[i] ?? 0;
    let since = this.src.now(), above: Entry | null = null, head: Said | null = null, trace: string[] = [], thrown = 0;
    const finish = () => { if (above && head && above.level >= WARNING) above.shape = kindOf(head, trace); };
    for (; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if ((i & 255) === 0 && this.src.now() - since > SLICE_MS) { await this.src.pause(); if (!live()) return { entries, rest: new Uint8Array(0) }; since = this.src.now(); }
      if (above && head?.goesOn) {
        const second = readSecond(line);
        head.goesOn = undefined;
        if (second) { above.level = second.level; above.more++; head.message = second.message; continue; }
      }
      const said = readLine(line);
      if (!said && above && above.more < MAX_MORE && goesUnder(line, this.known, above.level >= WARNING)) {
        above.more++;
        if (above.level >= WARNING && thrown < 60 && (thrown < 12 || line.startsWith("Caused by")) && (exceptionIn(line) || frameIn(line))) { trace.push(line); thrown++; }
        continue;
      }
      finish();
      head = said ?? { time: -1, lacks: "", level: guessLevel(line), timeText: "", logger: "", thread: "", message: line, inside: [] };
      above = { offset: base + (at[i] ?? 0), time: head.time, lacks: head.lacks, level: head.level, more: Math.min(MAX_MORE, head.inside.length), shape: null };
      trace = head.inside.slice(0, 12); thrown = 0;
      entries.push(above);
    }
    finish();
    return { entries, rest: first ? bytes.slice(0, first) : new Uint8Array(0) };
  }

  // ------------------------------------------------------------------ text
  private block(n: number): Promise<Uint8Array> {
    const have = this.blocks.get(n), length = Math.min(BLOCK, this.size - n * BLOCK);
    if (have && have.length >= length) { this.blocks.delete(n); this.blocks.set(n, have); return Promise.resolve(have); }
    const under = this.wanted.get(n);
    if (under) return under;
    const turn = this.turn;
    const p = this.src.read(n * BLOCK, length).then((bytes) => {
      if (this.turn === turn) {
        this.blocks.delete(n); this.blocks.set(n, bytes);
        while (this.blocks.size > KEEP_BLOCKS) { const oldest = this.blocks.keys().next().value; if (oldest === undefined) break; this.blocks.delete(oldest); }
      }
      return bytes;
    }).finally(() => { this.wanted.delete(n); });
    this.wanted.set(n, p);
    return p;
  }
  /** The bytes from `from` up to `to`, when they are held. */
  private held(from: number, to: number): Uint8Array | null {
    const out: Uint8Array[] = [];
    for (let n = Math.floor(from / BLOCK); n * BLOCK < to; n++) {
      const b = this.blocks.get(n), end = Math.min(to - n * BLOCK, BLOCK);
      if (!b || b.length < end) return null;
      out.push(b.subarray(Math.max(0, from - n * BLOCK), end));
    }
    return out.length === 1 ? (out[0] as Uint8Array) : out.reduce(join, new Uint8Array(0));
  }
  async bytes(from: number, to: number): Promise<Uint8Array> {
    const out: Uint8Array[] = [];
    for (let n = Math.floor(from / BLOCK); n * BLOCK < to; n++) out.push((await this.block(n)).subarray(Math.max(0, from - n * BLOCK), Math.min(to - n * BLOCK, BLOCK)));
    return out.length === 1 ? (out[0] as Uint8Array) : out.reduce(join, new Uint8Array(0));
  }
  /** An entry's first line, read. Null while its text travels; `onChange` tells when it is here. */
  show(id: number): Shown | null {
    const have = this.said.get(id);
    if (have) return have;
    const from = this.store.offset(id), to = Math.min(this.store.endOf(id), from + LINE_SHOWN * 2), bytes = this.held(from, to);
    if (!bytes) { void this.bytes(from, to).then(() => this.onChange()).catch(() => {}); return null; }
    let end = bytes.indexOf(10);
    if (end < 0) end = bytes.length;
    const line = decode(bytes.subarray(0, end)).replace(/\r$/, ""), whole = end < bytes.length || to === this.store.endOf(id);
    let said = whole ? readLine(line) : null;
    if (said?.goesOn) { const second = readSecond(decode(bytes.subarray(end + 1)).split("\n")[0]?.replace(/\r$/, "") ?? ""); if (second) said = { ...said, message: second.message }; }
    const shown: Shown = { ...(said ?? { time: -1, lacks: "", level: 0, timeText: "", logger: "", thread: "", message: line, inside: [] }), level: this.store.level(id), id, line };
    if (this.said.size > 4000) this.said.clear();
    this.said.set(id, shown);
    return shown;
  }
  /** Everything an entry holds, as it is written, up to `max` bytes. */
  async text(id: number, max = 512 * 1024): Promise<{ text: string; cut: boolean }> {
    const from = this.store.offset(id), end = this.store.endOf(id), to = Math.min(end, from + max);
    return { text: decode(await this.bytes(from, to)).replace(/\r?\n$/, "").replace(/\r\n/g, "\n"), cut: to < end };
  }

  // ------------------------------------------------------------------ search
  /** Look for something new, or for nothing. `rows` is what the finds go into. */
  search(query: Query | null): void {
    this.searchTurn++;
    this.query = query; this.hits = 0; this.searched = 0; this.searchedNew = 0; this.searching = !!query; this.unfinished = false;
    this.store.clearHits();
    if (query) void this.look();
  }
  private looking = false;
  /** Goes on with the search over what has been read since, the newest first. */
  private async look(): Promise<void> {
    if (this.looking || !this.query) return;
    this.looking = true; this.unfinished = false;
    let told = this.src.now();
    try {
      for (;;) {
        const query = this.query, turn = this.turn, searchTurn = this.searchTurn, s = this.store;
        const live = () => !this.closed && this.turn === turn && this.searchTurn === searchTurn;
        if (!query || this.closed) break;
        const isNew = this.searchedNew < s.next;
        if (!isNew && this.searched <= s.first) { if (this.phase === "ready" || this.phase === "reading") this.searching = this.phase === "reading"; break; }
        this.searching = true;
        // A run of entries that is about a block long.
        let a: number, b: number;
        if (isNew) { a = this.searchedNew; b = s.next; if (s.offset(b) - s.offset(a) > BLOCK) b = Math.max(a + 1, s.entryAt(s.offset(a) + BLOCK)); }
        else { b = this.searched; const end = s.offset(b), floor = Math.floor((end - 1) / BLOCK) * BLOCK; a = Math.max(s.first, Math.min(b - 1, s.offset(s.first) >= floor ? s.first : s.entryAt(floor))); }
        const base = s.offset(a), bytes = await this.bytes(base, s.offset(b));
        if (!live()) continue;
        const found = await matches(query, bytes, a, b, (id) => s.offset(id) - base, this.src, live);
        if (!live()) continue;
        if (isNew) { for (const id of found) { s.setHit(id); this.rows.found(id); } this.searchedNew = b; }
        else { for (let i = found.length - 1; i >= 0; i--) { const id = found[i] as number; s.setHit(id); this.rows.found(id); } this.searched = a; }
        this.hits += found.length;
        const now = this.src.now();
        if (now - told > 120) { told = now; this.onChange(); }
        await this.src.pause();
      }
    } catch { this.searching = false; this.unfinished = true; } finally { this.looking = false; }
    if (!this.closed) this.onChange();
  }
  setRows(rows: LogRows): void {
    this.rows = rows;
    // Finds so far go into the new rows in the order they would have come.
    if (rows.filter.hits) {
      const s = this.store;
      for (let id = -1; id >= this.searched; id--) if (s.hit(id)) rows.found(id);
      for (let id = 0; id < this.searchedNew; id++) if (s.hit(id)) rows.found(id);
    }
  }

  // ------------------------------------------------------------------ growing
  /** Look at the file again. Answers "same", "grew", "over" when it was emptied or replaced, or "gone". */
  async poll(): Promise<"same" | "grew" | "over" | "gone"> {
    if (this.polling || this.closed || this.phase === "opening" || this.phase === "failed" || this.phase === "binary") return "same";
    this.polling = true;
    const turn = this.turn, live = () => !this.closed && this.turn === turn;
    try {
      let st: { size: number; mtime: number };
      try { st = await this.src.stat(); } catch { return "gone"; }
      if (!live() || (st.size === this.size && st.mtime === this.mtime)) return "same";
      const over = async (): Promise<"over"> => { this.startedOver = this.src.now(); this.tail = new Uint8Array(0); await this.open(); return "over"; };
      if (st.size < this.size) return await over();
      if (this.phase === "empty") { await this.open(); return "grew"; }
      // Is what we read still there? A file replaced by a longer one looks like one that grew.
      const check = this.tail.length;
      if (check) {
        const now = await this.src.read(this.size - check, check);
        if (!live()) return "same";
        if (now.length !== check || now.some((b, i) => b !== this.tail[i])) return await over();
      }
      this.mtime = st.mtime;
      if (st.size === this.size) return "same";
      // Read on from the last entry, which may have gone on. A burst is taken in pieces.
      const last = this.store.next - 1, from = last < 0 ? this.store.end : this.store.offset(last), to = Math.min(st.size, from + BLOCK * 4);
      const bytes = await this.src.read(from, to - from);
      if (!live()) return "same";
      const { entries } = await this.read(bytes, from, false, live);
      if (!live()) return "same";
      this.dropLast();
      // The block at the end goes on with it, so that new lines have their text at once.
      const n = Math.floor(from / BLOCK), block = this.blocks.get(n), into = from - n * BLOCK;
      if (block && block.length >= into) this.blocks.set(n, join(block.subarray(0, into), bytes.subarray(0, BLOCK - into)));
      this.size = from + bytes.length;
      if (!this.known) this.known = logness(linesOf(bytes).lines.slice(-200)) >= 0.5 && this.store.size < 20;
      this.store.addNewer(entries, this.size);
      this.tail = bytes.slice(-64);
      this.took();
      return "grew";
    } catch { return "same"; } finally { this.polling = false; }
  }
  private dropLast(): void {
    const id = this.store.next - 1;
    if (id < 0) return;
    if (this.store.hit(id)) this.hits--;
    this.store.dropLast();
    this.rows.dropped(id); this.said.delete(id);
    if (this.searchedNew > id) this.searchedNew = id;
  }
}

/** Text of a program that writes no lines, or of a kind this can't read (UTF-16). A log cut short by a crash may hold a run of zeros, which is fine. */
export function looksBinary(bytes: Uint8Array): boolean {
  const part = bytes.subarray(Math.max(0, bytes.length - 64 * 1024));
  let odd = 0;
  for (const b of part) if (b === 0 || (b < 9 && b > 0) || (b > 13 && b < 27)) odd++;
  return odd > part.length * 0.1;
}
