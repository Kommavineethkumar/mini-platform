// Opens a PDF: finds its objects through its own tables (classic, packed, both at once, and one table after another as a
// file is added to), or by looking through the whole file when those are wrong, and lists its pages in order.
import { inflate, inTime, undoRows } from "./inflate";
import { isDict, nameOf, numberOf, PdfProblem, Ref, Stream, type Dict, type Value } from "./objects";
import { isDigit, isSpace, Parser } from "./parse";

/** More pages than this in one file is a mistake or a trick. */
export const MOST_PAGES = 5000;
/** The most one packed list may come to, and all of them. Pages and pictures are never unpacked, so this is only lists. */
const MOST_LIST = 64 << 20, MOST_LISTS = 256 << 20;
/** How much may be unpacked, and until when it may be worked on. A worker has less room than a window, and nobody there to press Stop. */
export interface OpenLimits { list: number; lists: number; until?: number }
const USUAL: OpenLimits = { list: MOST_LIST, lists: MOST_LISTS };
const DAMAGED = "The file is damaged, or it is not a PDF.";

/** Where an object is: at a place in the file, or the n-th in a packed one. */
type Place = { at: number; gen: number } | { inside: number; index: number } | null;
export interface PageOf { dict: Dict; /** Its object, when it is one of its own. */ num?: number; /** What it has from the lists it is in. */ from: Dict }

const indexOf = (src: Uint8Array, word: string, from: number, to = src.length): number => {
  const first = word.charCodeAt(0);
  for (let i = src.indexOf(first, from); i >= 0 && i <= to - word.length; i = src.indexOf(first, i + 1)) {
    let n = 1;
    while (n < word.length && src[i + n] === word.charCodeAt(n)) n++;
    if (n === word.length) return i;
  }
  return -1;
};
const lastIndexOf = (src: Uint8Array, word: string, from: number): number => {
  for (let i = src.length - word.length; i >= from; i--) { let n = 0; while (n < word.length && src[i + n] === word.charCodeAt(n)) n++; if (n === word.length) return i; }
  return -1;
};

export class PdfFile {
  private readonly src: Uint8Array;
  private readonly places = new Map<number, Place>();
  private readonly read = new Map<number, Value>();
  private readonly packed = new Map<number, Map<number, number> & { data?: Uint8Array }>();
  private readonly opening = new Set<number>();
  private unpackedBytes = 0;
  private searched = false;
  trailer: Dict = new Map();
  pages: PageOf[] = [];
  /** Which page an object is; the first place it has. */
  readonly pageAt = new Map<number, number>();
  /** The lists the pages are in. */
  readonly lists = new Set<number>();
  /** Pages the file speaks of that are not there. */
  lost = 0;

  constructor(bytes: Uint8Array, private readonly limits: OpenLimits = USUAL) {
    const head = indexOf(bytes, "%PDF-", 0, Math.min(bytes.length, 2048));
    // What stands before the first line counts for nothing, and places are counted from that line.
    this.src = head > 0 ? bytes.subarray(head) : bytes;
    if (!bytes.length) throw new PdfProblem("damaged", "The file is empty.");
    let found = false;
    try { this.tables(); found = this.list(); } catch (e) { if (e instanceof PdfProblem && e.kind !== "damaged") throw e; found = false; }
    // The tables were wrong somewhere on the way: the pages are listed again from what looking through the file found.
    if (!found || this.searched) { if (!this.searched) this.search(); found = this.list(); }
    if (!found) throw new PdfProblem(head < 0 ? "damaged" : "none", head < 0 ? DAMAGED : "No page of it could be found. The file may be damaged.");
  }

  /** What the value is, with every pointer followed. */
  get(value: Value | undefined): Value {
    for (let i = 0; value instanceof Ref; i++) { if (i > 32) return null; value = this.object(value.num); }
    return value ?? null;
  }
  dict(value: Value | undefined): Dict | undefined { const v = this.get(value); return isDict(v) ? v : v instanceof Stream ? v.dict : undefined; }
  array(value: Value | undefined): Value[] | undefined { const v = this.get(value); return Array.isArray(v) ? v : undefined; }
  get root(): Dict { return this.dict(this.trailer.get("Root")) ?? new Map(); }

  object(num: number): Value {
    const had = this.read.get(num);
    if (had !== undefined) return had;
    // A length that points back at its own stream.
    if (this.opening.has(num)) return null;
    this.opening.add(num);
    let value: Value = null;
    try {
      const place = this.places.get(num);
      if (place) {
        try { value = "at" in place ? this.at(place.at, num) : this.inside(place.inside, num); }
        catch (e) {
          if (e instanceof PdfProblem && (e.kind === "large" || e.kind === "slow")) throw e;
          // The table points at something else: the file is looked through, once, and that answer holds.
          if (this.searched) value = null;
          else { this.search(); this.opening.delete(num); return this.object(num); }
        }
      }
    } finally { this.opening.delete(num); }
    this.read.set(num, value);
    return value;
  }

  /** The object that is written at `at`. */
  private at(at: number, num: number | undefined): Value {
    const p = new Parser(this.src, at);
    p.space();
    const own = p.whole();
    p.space();
    const gen = p.whole();
    p.space();
    if (own === undefined || gen === undefined || !p.word("obj") || (num !== undefined && own !== num)) throw new PdfProblem("damaged", DAMAGED);
    return this.body(p).value;
  }
  private body(p: Parser): { value: Value; end: number } {
    const value = p.value();
    p.space();
    if (!isDict(value) || !p.word("stream")) return { value, end: p.at };
    const { src } = this;
    while (src[p.at] === 0x20) p.at++;
    if (src[p.at] === 13) p.at++;
    if (src[p.at] === 10) p.at++;
    const from = p.at, said = numberOf(this.get(value.get("Length")));
    if (said !== undefined && said >= 0 && from + said <= src.length) {
      // True only when the stream ends where it says it does.
      const after = new Parser(src, from + said);
      while (isSpace(src[after.at]) && after.at < from + said + 4) after.at++;
      if (after.word("endstream")) return { value: new Stream(value, src.subarray(from, from + said)), end: after.at };
    }
    inTime(this.limits.until);
    let to = indexOf(src, "endstream", from);
    if (to < 0) { to = indexOf(src, "endobj", from); if (to < 0) to = src.length; }
    const end = to;
    if (src[to - 1] === 10) to--;
    if (src[to - 1] === 13) to--;
    return { value: new Stream(value, src.subarray(from, Math.max(from, to))), end };
  }

  /** A stream's bytes unpacked. Only the lists of the file itself: how pictures and text are packed is none of its business. */
  private unpack(stream: Stream): Uint8Array {
    const ways = this.get(stream.dict.get("Filter")), all = Array.isArray(ways) ? ways : ways ? [ways] : [], parms = this.get(stream.dict.get("DecodeParms"));
    let data = stream.bytes;
    for (const [i, one] of all.entries()) {
      const way = nameOf(this.get(one));
      if (way === "ASCIIHexDecode" || way === "AHx") {
        const text = [...data].map((c) => String.fromCharCode(c)).join("").split(">")[0]?.replace(/\s/g, "") ?? "";
        data = Uint8Array.from(text.match(/..?/g) ?? [], (pair) => Number.parseInt(pair.padEnd(2, "0"), 16));
        continue;
      }
      if (way !== "FlateDecode" && way !== "Fl") throw new PdfProblem("damaged", DAMAGED);
      data = inflate(data, Math.min(this.limits.list, this.limits.lists - this.unpackedBytes), this.limits.until);
      this.unpackedBytes += data.length;
      const how = this.dict(Array.isArray(parms) ? parms[i] : parms), n = (key: string, or: number) => Math.min(1 << 16, Math.max(1, numberOf(this.get(how?.get(key))) ?? or));
      if (how && n("Predictor", 1) >= 10) data = undoRows(data, n("Columns", 1), n("Colors", 1), n("BitsPerComponent", 8));
    }
    return data;
  }

  /** The object `num` out of the packed one `box`. */
  private inside(box: number, num: number): Value {
    let list = this.packed.get(box);
    if (!list) {
      list = new Map();
      this.packed.set(box, list);
      // A packed object is never in another one.
      const place = this.places.get(box), stream = place && "at" in place ? this.object(box) : null;
      if (!(stream instanceof Stream)) throw new PdfProblem("damaged", DAMAGED);
      const data = this.unpack(stream), first = numberOf(this.get(stream.dict.get("First"))) ?? 0, p = new Parser(data);
      for (let left = numberOf(this.get(stream.dict.get("N"))) ?? 0; left > 0; left--) {
        p.space();
        const id = p.whole();
        p.space();
        const at = p.whole();
        if (id === undefined || at === undefined) break;
        list.set(id, first + at);
      }
      list.data = data;
    }
    const at = list.get(num);
    if (at === undefined || !list.data) throw new PdfProblem("damaged", DAMAGED);
    return new Parser(list.data, at).value();
  }

  // ---- its own tables ----

  private tables(): void {
    const { src } = this, said = lastIndexOf(src, "startxref", Math.max(0, src.length - 4096));
    if (said < 0) throw new PdfProblem("damaged", DAMAGED);
    const p = new Parser(src, said + 9);
    p.space();
    // The newest table first; what it says holds against the older ones.
    const next = [p.whole()], seen = new Set<number>();
    let newest: Dict | undefined;
    while (next.length) {
      const at = next.shift();
      if (at === undefined || seen.has(at) || at >= src.length) { if (newest) continue; throw new PdfProblem("damaged", DAMAGED); }
      seen.add(at);
      const dict = this.table(at);
      newest ??= dict;
      // Some programs that add to a file leave out what it is called and who made it: it still holds.
      if (!newest.has("Info") && dict.has("Info")) newest.set("Info", dict.get("Info") ?? null);
      const also = numberOf(dict.get("XRefStm")), before = numberOf(dict.get("Prev"));
      // A file for old and new readers keeps what old ones cannot read in a second table, which counts before the older one.
      if (also !== undefined) next.push(also);
      if (before !== undefined) next.push(before);
    }
    this.trailer = newest ?? new Map();
    this.refuseLocked();
  }
  private refuseLocked(): void {
    if (this.trailer.get("Encrypt") && this.get(this.trailer.get("Encrypt"))) throw new PdfProblem("locked", "It is locked, with a password or against changes, so its pages can't be taken out.");
  }
  private note(num: number, place: Place): void { if (!this.places.has(num)) this.places.set(num, place); }

  private table(at: number): Dict {
    const { src } = this, p = new Parser(src, at);
    p.space();
    if (!p.word("xref")) return this.packedTable(p.at);
    for (;;) {
      p.space();
      if (p.word("trailer")) { const dict = p.value(); if (isDict(dict)) return dict; break; }
      let num = p.whole();
      p.space();
      const count = p.whole();
      if (num === undefined || count === undefined) break;
      for (let i = 0; i < count; i++, num++) {
        p.space();
        const where = p.whole();
        // It said there would be more.
        if (where === undefined) break;
        p.space();
        const gen = p.whole() ?? 0;
        p.space();
        const kind = src[p.at++];
        // Some programs count the first, empty one from 1.
        if (i === 0 && num === 1 && kind === 0x66 && gen === 65535) num = 0;
        if (kind === 0x6e) this.note(num, { at: where, gen }); else if (kind === 0x66) this.note(num, null); else throw new PdfProblem("damaged", DAMAGED);
      }
    }
    throw new PdfProblem("damaged", DAMAGED);
  }
  private packedTable(at: number): Dict {
    const stream = this.at(at, undefined);
    if (!(stream instanceof Stream) || nameOf(stream.dict.get("Type")) !== "XRef") throw new PdfProblem("damaged", DAMAGED);
    const { dict } = stream, wide = (this.array(dict.get("W")) ?? []).map((n) => numberOf(n) ?? 0), [a = 0, b = 0, c = 0] = wide, row = a + b + c;
    if (row < 1 || row > 32 || wide.some((n) => n < 0)) throw new PdfProblem("damaged", DAMAGED);
    const data = this.unpack(stream), index = (this.array(dict.get("Index")) ?? [0, numberOf(dict.get("Size")) ?? 0]).map((n) => numberOf(n) ?? 0);
    const read = (from: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + data[from + i]; return v; };
    let from = 0;
    for (let i = 0; i + 1 < index.length; i += 2) {
      for (let n = 0; n < index[i + 1] && from + row <= data.length; n++, from += row) {
        const kind = a ? read(from, a) : 1, x = read(from + a, b), y = read(from + a + b, c), num = index[i] + n;
        this.note(num, kind === 1 ? { at: x, gen: y } : kind === 2 ? { inside: x, index: y } : null);
      }
    }
    return dict;
  }

  // ---- looking through the whole file ----

  private search(): void {
    const { src } = this;
    this.searched = true;
    this.places.clear(); this.read.clear(); this.packed.clear();
    let trailer: Dict = new Map(), catalog: number | undefined;
    const boxes: number[] = [], heads: Dict[] = [];
    for (let i = 0, looked = 0; i < src.length;) {
      if ((++looked & 0xffff) === 0) inTime(this.limits.until);
      const c = src[i];
      if (c === 0x74 && indexOf(src, "trailer", i, i + 7) === i) {
        const p = new Parser(src, i + 7), dict = p.value();
        if (isDict(dict)) heads.push(dict);
        i = Math.max(i + 7, p.at);
        continue;
      }
      if (!isDigit(c) || (i > 0 && !isSpace(src[i - 1]) && isDigit(src[i - 1]))) { i++; continue; }
      const p = new Parser(src, i), num = p.whole(), mark = p.at;
      p.space();
      const gen = p.at > mark ? p.whole() : undefined;
      const spaced = p.at;
      p.space();
      if (num === undefined || gen === undefined || p.at === spaced || !p.word("obj")) { i = mark; continue; }
      let value: Value = null, end = p.at;
      try { ({ value, end } = this.body(p)); } catch (e) { if (e instanceof PdfProblem && (e.kind === "large" || e.kind === "slow")) throw e; }
      this.places.set(num, { at: i, gen });
      this.read.delete(num);
      const dict = value instanceof Stream ? value.dict : isDict(value) ? value : undefined, type = nameOf(dict?.get("Type"));
      if (type === "Catalog") catalog = num;
      if (type === "XRef" && dict) heads.push(dict);
      if (type === "ObjStm") boxes.push(num);
      i = Math.max(end, p.at, i + 1);
    }
    // Lengths looked up on the way may have been read before their object was found.
    this.read.clear();
    // The last of them that knows where to start.
    for (const head of heads) if (head.get("Root") || head.get("Encrypt")) trailer = new Map([...trailer, ...head]);
    this.trailer = trailer;
    this.refuseLocked();
    for (const box of boxes) {
      try { this.inside(box, -1); } catch (e) { if (e instanceof PdfProblem && (e.kind === "large" || e.kind === "slow")) throw e; }
      for (const num of this.packed.get(box)?.keys() ?? []) { const had = this.places.get(num); if (!had || !("at" in had)) this.places.set(num, { inside: box, index: 0 }); }
    }
    if (!isDict(this.get(trailer.get("Root")))) {
      if (catalog === undefined) for (const num of this.places.keys()) if (nameOf(this.dict(this.object(num))?.get("Type")) === "Catalog") catalog = num;
      if (catalog !== undefined) this.trailer = new Map([...trailer, ["Root", new Ref(catalog, 0)]]);
    }
  }

  // ---- pages ----

  /** False when it has none that can be found. */
  private list(): boolean {
    this.pages = []; this.pageAt.clear(); this.lists.clear(); this.lost = 0;
    const HANDED = ["Resources", "MediaBox", "CropBox", "Rotate"];
    const top = this.root.get("Pages"), waiting: { value: Value | undefined; from: Dict }[] = [{ value: top, from: new Map() }];
    while (waiting.length) {
      inTime(this.limits.until);
      const one = waiting.pop();
      if (!one) break;
      const num = one.value instanceof Ref ? one.value.num : undefined, dict = this.get(one.value);
      if (!isDict(dict)) { if (one.value !== top) this.lost++; continue; }
      const kids = this.array(dict.get("Kids"));
      if (kids && nameOf(this.get(dict.get("Type"))) !== "Page") {
        // The same list twice is a loop, or a way to make a small file count without end.
        if (num !== undefined) { if (this.lists.has(num)) continue; this.lists.add(num); }
        const from = new Map(one.from);
        for (const key of HANDED) if (dict.has(key)) from.set(key, dict.get(key) ?? null);
        for (let i = kids.length - 1; i >= 0; i--) waiting.push({ value: kids[i], from });
        continue;
      }
      if (nameOf(this.get(dict.get("Type"))) === "Pages") continue;
      if (this.pages.length >= MOST_PAGES) throw new PdfProblem("large", `It has more than ${MOST_PAGES.toLocaleString()} pages, which is more than can be arranged.`);
      if (num !== undefined && !this.pageAt.has(num)) this.pageAt.set(num, this.pages.length);
      this.pages.push({ dict, from: one.from, ...(num === undefined ? {} : { num }) });
    }
    if (this.pages.length || !this.searched) return this.pages.length > 0;
    // No list left at all: the pages themselves, as they come in the file.
    for (const [num, place] of this.places) {
      const dict = place && this.object(num);
      if (!isDict(dict) || nameOf(dict.get("Type")) !== "Page" || this.pages.length >= MOST_PAGES) continue;
      this.pageAt.set(num, this.pages.length);
      this.pages.push({ dict, num, from: new Map() });
    }
    return this.pages.length > 0;
  }
}
