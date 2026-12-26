// Fill in and sign (Labs, `labsFillSign`): just enough of a PDF's own notation to add to a file without touching what is there.
// pdf.js keeps this to itself, and its own annotations cannot hold real page text. Pure: bytes in, values out. Nothing in a file
// is trusted: depth, length and count are bounded, and what cannot be read answers `null` as the format says it must.

export class Name { constructor(readonly name: string) {} }
export class Ref { constructor(readonly num: number, readonly gen: number) {} }
/** A string as the bytes it holds. */
export class Str { constructor(readonly bytes: Uint8Array) {} }
export type Dict = Map<string, Obj>;
export interface Stream { dict: Dict; raw: Uint8Array }
export type Obj = null | boolean | number | Name | Ref | Str | Obj[] | Dict | Stream;

export const isDict = (o: unknown): o is Dict => o instanceof Map;
export const isStream = (o: unknown): o is Stream => !!o && typeof o === "object" && "raw" in o && "dict" in o;
export const name = (n: string) => new Name(n);
export const dict = (o: Record<string, Obj>): Dict => new Map(Object.entries(o));
export const isName = (o: unknown, n?: string): o is Name => o instanceof Name && (n === undefined || o.name === n);

const MAX_DEPTH = 60;
const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const hexOf = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
/** A word that is not a value: `obj`, `endobj`, `stream`, `R`, `xref`. */
class Word { constructor(readonly word: string) {} }

export class Lexer {
  constructor(readonly b: Uint8Array, public at = 0) {}

  space(): void {
    const { b } = this;
    for (;;) {
      const c = b[this.at];
      if (c === undefined) return;
      if (WHITE.has(c)) this.at++;
      else if (c === 37) { while (this.at < b.length && b[this.at] !== 10 && b[this.at] !== 13) this.at++; }
      else return;
    }
  }

  private regular(): string {
    const { b } = this, from = this.at;
    while (this.at < b.length && !WHITE.has(b[this.at] as number) && !DELIM.has(b[this.at] as number)) this.at++;
    return latin(b.subarray(from, this.at));
  }

  /** The next word, without taking a value apart. */
  word(): string { this.space(); return this.regular(); }

  private literal(): Str {
    const { b } = this, out: number[] = [];
    let depth = 1;
    this.at++;
    while (this.at < b.length) {
      let c = b[this.at++] as number;
      if (c === 92) {
        c = b[this.at++] ?? 0;
        if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let i = 0; i < 2 && (b[this.at] ?? 0) >= 48 && (b[this.at] ?? 0) <= 55; i++) v = v * 8 + (b[this.at++] as number) - 48;
          out.push(v & 255);
        } else if (c === 13) { if (b[this.at] === 10) this.at++; } else if (c !== 10) out.push(({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 } as Record<number, number>)[c] ?? c);
        continue;
      }
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) break;
      out.push(c);
    }
    return new Str(Uint8Array.from(out));
  }

  private hex(): Str {
    const { b } = this, digits: number[] = [];
    this.at++;
    while (this.at < b.length) { const c = b[this.at++] as number; if (c === 62) break; const h = hexOf(c); if (h >= 0) digits.push(h); }
    if (digits.length % 2) digits.push(0);
    return new Str(Uint8Array.from({ length: digits.length / 2 }, (_, i) => (digits[2 * i] as number) * 16 + (digits[2 * i + 1] as number)));
  }

  private nameAt(): Name {
    this.at++;
    return new Name(this.regular().replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  }

  value(depth = 0): Obj | Word {
    this.space();
    const { b } = this, c = b[this.at];
    if (c === undefined || depth > MAX_DEPTH) return new Word("");
    if (c === 47) return this.nameAt();
    if (c === 40) return this.literal();
    if (c === 91) {
      this.at++;
      return this.list(93, depth);
    }
    if (c === 60) {
      if (b[this.at + 1] !== 60) return this.hex();
      this.at += 2;
      const items = this.list(62, depth), out: Dict = new Map();
      if (b[this.at] === 62) this.at++;
      for (let i = 0; i + 1 < items.length; i += 2) { const k = items[i]; if (k instanceof Name) out.set(k.name, items[i + 1] as Obj); else i--; }
      return out;
    }
    if (DELIM.has(c)) { this.at++; return new Word(String.fromCharCode(c)); }
    const w = this.regular();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) return Number(w);
    if (w === "true") return true;
    if (w === "false") return false;
    if (w === "null") return null;
    // A damaged number such as "--12" or "1.2.3" still has to be a number for its neighbours to stay in place.
    if (/^[+-.\d]+$/.test(w)) return Number.parseFloat(w.replace(/^-+/, "-")) || 0;
    return new Word(w);
  }

  /** The values up to the closing mark, with `12 0 R` read as one. */
  private list(close: number, depth: number): Obj[] {
    const out: Obj[] = [];
    for (;;) {
      this.space();
      const c = this.b[this.at];
      if (c === undefined) return out;
      if (c === close) { this.at++; return out; }
      const v = this.value(depth + 1);
      if (v instanceof Word) {
        if (v.word === "R" && out.length > 1) {
          const gen = out.pop(), num = out.pop();
          out.push(typeof num === "number" && typeof gen === "number" ? new Ref(num, gen) : null);
        } else if (v.word === "endobj" || v.word === "stream" || v.word === "") return out;
      } else out.push(v);
    }
  }

  /** A whole object where one starts: `12 0 obj ... endobj`. A stream's bytes are found by its length, or by looking when that is wrong. */
  object(length: (o: Obj) => number | null): { num: number; gen: number; value: Obj } | null {
    const num = Number(this.word()), gen = Number(this.word());
    if (!Number.isInteger(num) || !Number.isInteger(gen) || this.word() !== "obj") return null;
    const v = this.value();
    const value: Obj = v instanceof Word ? null : v;
    if (isDict(value)) {
      const back = this.at;
      if (this.word() === "stream") {
        if (this.b[this.at] === 13) this.at++;
        if (this.b[this.at] === 10) this.at++;
        const from = this.at, said = length(value.get("Length") ?? null);
        let end = said !== null && said >= 0 ? from + said : -1;
        if (end < 0 || end > this.b.length || !/^\s*endstream/.test(latin(this.b.subarray(end, end + 16)))) {
          end = find(this.b, "endstream", from);
          if (end < 0) end = this.b.length;
          else if (this.b[end - 1] === 10) end -= this.b[end - 2] === 13 ? 2 : 1;
        }
        this.at = end;
        return { num, gen, value: { dict: value, raw: this.b.subarray(from, end) } };
      }
      this.at = back;
    }
    return { num, gen, value };
  }
}

export function latin(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}
export const bytesOf = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

/** Where `what` stands at or after `from`, or before `from` with `back`; -1 when nowhere. */
export function find(b: Uint8Array, what: string, from = 0, back = false): number {
  const w = bytesOf(what), last = b.length - w.length;
  for (let i = back ? Math.min(from, last) : from; back ? i >= 0 : i <= last; i += back ? -1 : 1) {
    let k = 0;
    while (k < w.length && b[i + k] === w[k]) k++;
    if (k === w.length) return i;
  }
  return -1;
}

export const num = (n: number): string => {
  if (!Number.isFinite(n)) return "0";
  const s = n.toFixed(4).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};
const escName = (n: string) => n.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => `#${(c.charCodeAt(0) & 255).toString(16).padStart(2, "0")}`);

/** A value as it is written in a file. `seal` turns a string's bytes into what an encrypted file holds. */
export function write(o: Obj, seal?: (b: Uint8Array) => Uint8Array): string {
  if (o === null || o === undefined) return "null";
  if (typeof o === "boolean") return String(o);
  if (typeof o === "number") return Number.isInteger(o) ? String(o) : num(o);
  if (o instanceof Name) return `/${escName(o.name)}`;
  if (o instanceof Ref) return `${o.num} ${o.gen} R`;
  if (o instanceof Str) return `<${[...(seal ? seal(o.bytes) : o.bytes)].map((c) => c.toString(16).padStart(2, "0")).join("")}>`;
  if (Array.isArray(o)) return `[${o.map((v) => write(v, seal)).join(" ")}]`;
  if (isDict(o)) return `<<${[...o].map(([k, v]) => `/${escName(k)} ${write(v, seal)}`).join(" ")}>>`;
  return write(o.dict, seal);
}

/** Text as a PDF string: plain where it can be, else UTF-16 with its mark. */
export function textString(s: string): Str {
  if (/^[\n\r\t\x20-\x7e]*$/.test(s)) return new Str(bytesOf(s));
  const out = [0xfe, 0xff];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) >> 8, s.charCodeAt(i) & 255);
  return new Str(Uint8Array.from(out));
}
export function textOf(o: Obj | undefined): string {
  if (!(o instanceof Str)) return "";
  const b = o.bytes;
  if (b[0] === 0xfe && b[1] === 0xff) { let s = ""; for (let i = 2; i + 1 < b.length; i += 2) s += String.fromCharCode(((b[i] as number) << 8) | (b[i + 1] as number)); return s; }
  return latin(b);
}
