// Fill in and sign: an open PDF as its objects, and what is changed or new in it written after its last byte. The bytes that were
// there stay as they are, so a signature someone else put on the file still covers what it covered.
import { Crypt, join } from "./crypt";
import { deflate, inflate, unpredict } from "./flate";
import { Lexer, Name, Ref, Str, bytesOf, dict, find, isDict, isName, isStream, latin, write, type Dict, type Obj, type Stream } from "./objects";

export class PdfProblem extends Error { constructor(readonly why: "damaged" | "locked" | "large") { super(why); } }

type Entry = { at: number; gen: number } | { inside: number; index: number };
const MAX_OBJECTS = 2_000_000, MAX_PAGES = 20_000, MAX_PARENTS = 40;

export interface PageDict { ref: Ref; dict: Dict }

export class PdfFile {
  private readonly where = new Map<number, Entry>();
  private readonly known = new Map<number, Promise<Obj>>();
  private readonly packs = new Map<number, Promise<{ nums: number[]; values: Obj[] }>>();
  private readonly changed = new Map<number, { gen: number; value: Obj | Stream; plain?: boolean }>();
  private readonly free = new Map<number, number>();
  trailer: Dict = new Map();
  private next = 1;
  private start = 0;
  private tableAsStream = false;
  /** The file's own list of objects could not be read, so it was made again by looking, and is written again in full. */
  private remade = false;
  private crypt: Crypt | null = null;
  private sealRef = -1;

  private constructor(readonly bytes: Uint8Array) {}

  static async open(bytes: Uint8Array, password = ""): Promise<PdfFile> {
    const f = new PdfFile(bytes);
    try { await f.readTables(); if (!isDict(await f.at(f.trailer.get("Root")))) throw new PdfProblem("damaged"); } catch { await f.look(); }
    f.known.clear();
    f.packs.clear();
    const enc = f.trailer.get("Encrypt");
    if (enc) {
      if (enc instanceof Ref) f.sealRef = enc.num;
      const d = await f.at(enc), id = await f.at(f.trailer.get("ID"));
      f.known.clear();
      const plain: Dict = new Map();
      if (isDict(d)) for (const [k, v] of d) plain.set(k, await f.at(v));
      const first = Array.isArray(id) ? id[0] : null;
      f.crypt = isDict(d) ? await Crypt.open(plain, first instanceof Str ? first.bytes : new Uint8Array(0), password) : null;
      if (!f.crypt) throw new PdfProblem("locked");
    }
    if (!isDict(await f.at(f.trailer.get("Root")))) throw new PdfProblem("damaged");
    return f;
  }
  get encrypted(): boolean { return this.crypt !== null; }

  // ---------------------------------------------------------------- where each object is

  private async readTables(): Promise<void> {
    const { bytes } = this, mark = find(bytes, "startxref", bytes.length, true);
    if (mark < 0) throw new PdfProblem("damaged");
    let at: number | null = Number(new Lexer(bytes, mark + 9).word());
    this.start = at;
    const seen = new Set<number>();
    let newest = true;
    while (at !== null && !seen.has(at) && seen.size < 5000) {
      seen.add(at);
      if (!Number.isInteger(at) || at < 0 || at >= bytes.length) throw new PdfProblem("damaged");
      const lx: Lexer = new Lexer(bytes, at);
      let t: Dict;
      if (lx.word() === "xref") {
        t = this.readTable(lx);
        const both: Obj | undefined = t.get("XRefStm");
        if (typeof both === "number") await this.readStream(both).catch(() => {});
      } else { t = await this.readStream(at); if (newest) this.tableAsStream = true; }
      for (const [k, v] of t) if (!this.trailer.has(k) && (newest || k !== "XRefStm")) this.trailer.set(k, v);
      newest = false;
      const prev: Obj | undefined = t.get("Prev");
      at = typeof prev === "number" ? prev : null;
    }
    const size = this.trailer.get("Size");
    this.next = Math.max(typeof size === "number" ? size : 0, ...[...this.where.keys()].slice(-1), 0);
    for (const n of this.where.keys()) if (n >= this.next) this.next = n + 1;
  }

  private put(n: number, e: Entry): void { if (!this.where.has(n) && !this.free.has(n) && n < MAX_OBJECTS * 4 && this.where.size < MAX_OBJECTS) this.where.set(n, e); }

  private readTable(lx: Lexer): Dict {
    for (;;) {
      const w = lx.word();
      if (w === "trailer") break;
      const first = Number(w), count = Number(lx.word());
      if (!Number.isInteger(first) || !Number.isInteger(count) || count < 0 || count > MAX_OBJECTS || w === "") throw new PdfProblem("damaged");
      for (let i = 0; i < count; i++) {
        const at = Number(lx.word()), gen = Number(lx.word()), kind = lx.word();
        if (kind === "n") this.put(first + i, { at, gen });
        else if (kind === "f") { if (!this.where.has(first + i)) this.free.set(first + i, gen); }
        else throw new PdfProblem("damaged");
      }
    }
    const t = lx.value();
    if (!isDict(t)) throw new PdfProblem("damaged");
    return t;
  }

  private async readStream(at: number): Promise<Dict> {
    const o = new Lexer(this.bytes, at).object((l) => (typeof l === "number" ? l : null));
    if (!o || !isStream(o.value)) throw new PdfProblem("damaged");
    const d = o.value.dict, w = d.get("W"), size = d.get("Size");
    if (!Array.isArray(w) || w.length < 3 || typeof size !== "number") throw new PdfProblem("damaged");
    const [a, b, c] = w.map(Number) as [number, number, number], data = await this.data(o.value), row = a + b + c;
    const index = (Array.isArray(d.get("Index")) ? d.get("Index") as Obj[] : [0, size]).map(Number);
    const take = (p: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + (data[p + i] ?? 0); return v; };
    if (row <= 0) throw new PdfProblem("damaged");
    let p = 0;
    for (let i = 0; i + 1 < index.length; i += 2) {
      for (let k = 0; k < (index[i + 1] as number) && p + row <= data.length; k++, p += row) {
        const type = a ? take(p, a) : 1, x = take(p + a, b), y = take(p + a + b, c), n = (index[i] as number) + k;
        if (type === 1) this.put(n, { at: x, gen: y });
        else if (type === 2) this.put(n, { inside: x, index: y });
        else if (!this.where.has(n)) this.free.set(n, y);
      }
    }
    return d;
  }

  /** For a file whose list of objects is wrong: every `12 0 obj` in it, the last of each number winning. */
  private async look(): Promise<void> {
    this.where.clear(); this.known.clear(); this.packs.clear(); this.free.clear();
    this.trailer = new Map();
    this.remade = true;
    this.tableAsStream = false;
    const { bytes } = this, text = /(?:^|[\s>])(\d{1,8})\s+(\d{1,5})\s+obj\b/g, packs: number[] = [], step = 1 << 20;
    for (let from = 0; from < bytes.length; from += step) {
      const part = latin(bytes.subarray(from, Math.min(bytes.length, from + step + 40)));
      text.lastIndex = 0;
      for (let m = text.exec(part); m; m = text.exec(part)) {
        const at = from + m.index + m[0].search(/\d/);
        if (this.where.size < MAX_OBJECTS) this.where.set(Number(m[1]), { at, gen: Number(m[2]) });
      }
    }
    for (const [n] of [...this.where]) {
      const o = await this.read(n).catch(() => null);
      if (isStream(o) && isName(o.dict.get("Type"), "ObjStm")) packs.push(n);
      if (isStream(o) && isName(o.dict.get("Type"), "XRef")) for (const k of ["Root", "ID", "Info", "Encrypt"]) { const v = o.dict.get(k); if (v) this.trailer.set(k, v); }
      if (isDict(o) && isName(o.get("Type"), "Catalog") && !this.trailer.has("Root")) this.trailer.set("Root", new Ref(n, 0));
    }
    for (let at = find(bytes, "trailer"); at >= 0; at = find(bytes, "trailer", at + 7)) {
      const t = new Lexer(bytes, at + 7).value();
      if (isDict(t)) for (const k of ["Root", "ID", "Info", "Encrypt"]) { const v = t.get(k); if (v) this.trailer.set(k, v); }
    }
    if (this.trailer.has("Encrypt") && packs.length) throw new PdfProblem("damaged");
    for (const n of packs) { const { nums } = await this.pack(n); nums.forEach((k, index) => { if (!this.where.has(k)) this.where.set(k, { inside: n, index }); }); }
    if (!isDict(await this.at(this.trailer.get("Root")))) {
      for (const n of this.where.keys()) { const o = await this.at(new Ref(n, 0)).catch(() => null); if (isDict(o) && isName(o.get("Type"), "Catalog")) this.trailer.set("Root", new Ref(n, 0)); }
    }
    this.next = [...this.where.keys()].reduce((a, b) => Math.max(a, b), 0) + 1;
  }

  // ---------------------------------------------------------------- reading

  /** A stream's bytes with its filters undone, for the filters a file's own lists use. */
  private async data(s: Stream): Promise<Uint8Array> {
    const one = async (o: Obj | undefined) => { const v = o instanceof Ref ? await this.at(o) : o; return Array.isArray(v) ? v[0] : v; };
    const f = await one(s.dict.get("Filter")), p = await one(s.dict.get("DecodeParms"));
    if (!f) return s.raw;
    if (!isName(f, "FlateDecode")) throw new PdfProblem("damaged");
    const out = await inflate(s.raw), n = (k: string, d: number) => { const v = isDict(p) ? p.get(k) : null; return typeof v === "number" ? v : d; };
    return n("Predictor", 1) >= 10 ? unpredict(out, n("Columns", 1), n("Colors", 1), n("BitsPerComponent", 8)) : out;
  }

  private pack(n: number): Promise<{ nums: number[]; values: Obj[] }> {
    const had = this.packs.get(n);
    if (had) return had;
    const now = (async () => {
      const s = await this.at(new Ref(n, 0));
      if (!isStream(s)) return { nums: [], values: [] };
      const b = await this.data(s), head = new Lexer(b), count = Number(s.dict.get("N")) || 0, first = Number(s.dict.get("First")) || 0;
      const nums: number[] = [], values: Obj[] = [];
      for (let i = 0; i < Math.min(count, MAX_OBJECTS); i++) {
        const num = Number(head.word()), off = Number(head.word());
        if (!Number.isInteger(num) || !Number.isInteger(off)) break;
        nums.push(num);
        const v = new Lexer(b, first + off).value();
        values.push(v && typeof v === "object" && "word" in v ? null : v as Obj);
      }
      return { nums, values };
    })();
    this.packs.set(n, now);
    return now;
  }

  private async read(n: number): Promise<Obj> {
    const e = this.where.get(n);
    if (!e) return null;
    if ("inside" in e) { const p = await this.pack(e.inside); return p.values[p.nums[e.index] === n ? e.index : p.nums.indexOf(n)] ?? null; }
    let length: Obj = null;
    const lx = new Lexer(this.bytes, e.at), probe = new Lexer(this.bytes, e.at).object((l) => { length = l; return typeof l === "number" ? l : null; });
    if (!probe || probe.num !== n) return null;
    let { value } = probe;
    // The length of a stream may stand in an object of its own.
    if ((length as Obj) instanceof Ref && isStream(value)) { const said = await this.at(length as unknown as Ref); if (typeof said === "number") value = lx.object(() => said)?.value ?? value; }
    if (!this.crypt || n === this.sealRef) return value;
    if (!isStream(value)) return this.crypt.turnStrings(n, probe.gen, value, false).catch(() => null);
    const own = isName(value.dict.get("Type"), "XRef");
    return { dict: await this.crypt.turnStrings(n, probe.gen, value.dict, false) as Dict, raw: own ? value.raw : await this.crypt.openStream(n, probe.gen, value.raw).catch(() => new Uint8Array(0)) };
  }

  /** The value itself, following references. */
  async at(o: Obj | undefined): Promise<Obj> {
    let v: Obj = o ?? null;
    for (let i = 0; v instanceof Ref; i++) {
      if (i > 20) return null;
      const { num } = v, mine = this.changed.get(num);
      if (mine) { v = mine.value; continue; }
      let read = this.known.get(num);
      if (!read) { read = this.read(num); this.known.set(num, read); }
      v = await read;
    }
    return v;
  }
  async dictAt(o: Obj | undefined): Promise<Dict | null> { const v = await this.at(o); return isDict(v) ? v : isStream(v) ? v.dict : null; }
  async listAt(o: Obj | undefined): Promise<Obj[]> { const v = await this.at(o); return Array.isArray(v) ? v : []; }
  async catalog(): Promise<Dict> { return (await this.dictAt(this.trailer.get("Root"))) ?? new Map(); }
  /** A page's value, or the one its parents give it. */
  async inherited(d: Dict, key: string): Promise<Obj> {
    let at: Dict | null = d;
    for (let i = 0; at && i < MAX_PARENTS; i++) { const v = await this.at(at.get(key)); if (v !== null) return v; at = await this.dictAt(at.get("Parent")); }
    return null;
  }

  /** The pages in order. */
  async pages(): Promise<PageDict[]> {
    const out: PageDict[] = [], seen = new Set<number>();
    const walk = async (o: Obj | undefined, depth: number): Promise<void> => {
      if (!(o instanceof Ref) || seen.has(o.num) || depth > MAX_PARENTS || out.length >= MAX_PAGES) return;
      seen.add(o.num);
      const d = await this.dictAt(o);
      if (!d) return;
      if (d.has("Kids") && !isName(d.get("Type"), "Page")) { for (const k of await this.listAt(d.get("Kids"))) await walk(k, depth + 1); } else out.push({ ref: o, dict: d });
    };
    await walk((await this.catalog()).get("Pages"), 0);
    return out;
  }

  // ---------------------------------------------------------------- changing

  add(value: Obj | Stream): Ref { const n = this.next++; this.changed.set(n, { gen: 0, value }); return new Ref(n, 0); }
  async addStream(d: Record<string, Obj>, data: Uint8Array | string): Promise<Ref> {
    const raw = await deflate(typeof data === "string" ? bytesOf(data) : data);
    return this.add({ dict: dict({ ...d, Filter: new Name("FlateDecode"), Length: raw.length }), raw });
  }
  set(ref: Ref, value: Obj | Stream): void { this.changed.set(ref.num, { gen: this.genOf(ref.num), value }); }
  private genOf(n: number): number { const e = this.where.get(n); return e && "gen" in e ? e.gen : 0; }
  get touched(): boolean { return this.changed.size > 0; }

  /** The file with every change after what it held. */
  async save(): Promise<Uint8Array> {
    if (!this.changed.size) return this.bytes;
    const parts: Uint8Array[] = [this.bytes], places = new Map<number, { at: number; gen: number }>();
    let at = this.bytes.length;
    const push = (b: Uint8Array | string) => { const p = typeof b === "string" ? bytesOf(b) : b; parts.push(p); at += p.length; };
    if (![10, 13].includes(this.bytes.at(-1) ?? 0)) push("\n");
    for (const [n, { gen, value }] of [...this.changed].sort((a, b) => a[0] - b[0])) {
      places.set(n, { at, gen });
      if (isStream(value)) {
        const raw = this.crypt ? await this.crypt.sealStream(n, gen, value.raw) : value.raw;
        const head = new Map(value.dict).set("Length", raw.length);
        push(`${n} ${gen} obj\n${write(this.crypt ? await this.crypt.turnStrings(n, gen, head, true) : head)}\nstream\n`);
        push(raw);
        push("\nendstream\nendobj\n");
      } else push(`${n} ${gen} obj\n${write(this.crypt ? await this.crypt.turnStrings(n, gen, value, true) : value)}\nendobj\n`);
    }
    if (this.remade) for (const [n, e] of this.where) { if (!places.has(n) && "at" in e) places.set(n, e); }
    // Objects inside a packed one can only be named by a list that is itself a stream.
    const asStream = this.tableAsStream || (this.remade && [...this.where.values()].some((e) => "inside" in e));
    const t: Dict = new Map();
    for (const k of ["Root", "Info", "ID", "Encrypt"]) { const v = this.trailer.get(k); if (v !== undefined) t.set(k, v); }
    if (!this.remade) t.set("Prev", this.start);
    const xref = at;
    if (asStream) {
      const own = this.next++;
      places.set(own, { at: xref, gen: 0 });
      const rows = new Map<number, number[]>();
      const row = (a: number, b: number, c: number) => [a, (b / 2 ** 32) & 255, (b >>> 24) & 255, (b >>> 16) & 255, (b >>> 8) & 255, b & 255, (c >> 8) & 255, c & 255];
      if (this.remade) for (const [n, e] of this.where) if ("inside" in e) rows.set(n, row(2, e.inside, e.index));
      for (const [n, p] of places) rows.set(n, row(1, p.at, p.gen));
      const order = [...rows.keys()].sort((a, b) => a - b), index = runs(order), data = join(...order.map((n) => rows.get(n) as number[]));
      const d = new Map(t).set("Type", new Name("XRef")).set("Size", this.next).set("W", [1, 5, 2]).set("Index", index.flat()).set("Length", data.length);
      push(`${own} 0 obj\n${write(d)}\nstream\n`);
      push(data);
      push("\nendstream\nendobj\n");
    } else {
      t.set("Size", this.next);
      const order = [...places.keys()].sort((a, b) => a - b);
      push("xref\n");
      if (this.remade && !places.has(0)) push("0 1\n0000000000 65535 f \n");
      for (const [first, count] of runs(order)) {
        push(`${first} ${count}\n`);
        push(Array.from({ length: count }, (_, i) => { const p = places.get(first + i) as { at: number; gen: number }; return `${String(p.at).padStart(10, "0")} ${String(p.gen).padStart(5, "0")} n \n`; }).join(""));
      }
      push(`trailer\n${write(t)}\n`);
    }
    push(`startxref\n${xref}\n%%EOF\n`);
    return join(...parts);
  }
}

function runs(order: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of order) { const last = out.at(-1); if (last && last[0] + last[1] === n) last[1]++; else out.push([n, 1]); }
  return out;
}

/** What a file says about itself that matters before anything is added to it. */
export interface Standing {
  /** Someone has signed it with a certificate: any change shows in their signature. */
  signed: boolean;
  /** Its author allows no change at all after signing. */
  sealed: boolean;
}
export async function standingOf(f: PdfFile): Promise<Standing> {
  const cat = await f.catalog(), form = await f.dictAt(cat.get("AcroForm")), perms = await f.dictAt(cat.get("Perms"));
  let signed = false, left = 5000;
  const look = async (o: Obj, kind: Obj, depth: number): Promise<void> => {
    if (signed || left-- <= 0 || depth > 12) return;
    const d = await f.dictAt(o);
    if (!d) return;
    const ft = d.get("FT") ?? kind;
    if (isName(ft, "Sig")) { const v = await f.dictAt(d.get("V")); if (v?.has("ByteRange")) { signed = true; return; } }
    for (const k of await f.listAt(d.get("Kids"))) await look(k, ft, depth + 1);
  };
  if (form) for (const o of await f.listAt(form.get("Fields"))) await look(o, null, 0);
  const cert = perms ? await f.dictAt(perms.get("DocMDP")) : null;
  let sealed = false;
  if (cert) {
    signed = true;
    for (const r of await f.listAt(cert.get("Reference"))) { const p = await f.dictAt((await f.dictAt(r))?.get("TransformParams")); if (p?.get("P") === 1) sealed = true; }
  }
  return { signed, sealed };
}
