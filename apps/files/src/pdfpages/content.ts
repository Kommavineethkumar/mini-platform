// Join and split PDFs (Labs): reading what a page draws, word by word of its little language. Pure.

/** A name (`/F1`), an operator (`Tj`), a string as its bytes, or what is made of them. */
export type Token = number | boolean | null | Uint8Array | { name: string } | { op: string } | Token[] | Map<string, Token>;
export const isName = (token: Token | undefined): token is { name: string } => typeof token === "object" && token !== null && "name" in token;
export const nameIn = (token: Token | undefined): string | undefined => isName(token) ? token.name : undefined;
export const isBytes = (token: Token | undefined): token is Uint8Array => token instanceof Uint8Array;

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));
const hex = (c: number) => c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
const OCTAL = (c: number) => c >= 48 && c <= 55;
const ESCAPES: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };

/** An inline picture: its few facts and its bytes, as they lie in the page's own text. */
export interface Inline { dict: Map<string, Token>; bytes: Uint8Array }

export class Reader {
  at = 0;
  constructor(readonly bytes: Uint8Array) {}
  private skip() {
    const { bytes } = this;
    for (; this.at < bytes.length; this.at++) {
      const c = bytes[this.at] ?? 0;
      if (c === 37) { while (this.at < bytes.length && bytes[this.at] !== 10 && bytes[this.at] !== 13) this.at++; continue; }
      if (!SPACE.has(c)) return;
    }
  }
  private word(): string {
    const start = this.at;
    while (this.at < this.bytes.length && !SPACE.has(this.bytes[this.at] ?? 0) && !DELIM.has(this.bytes[this.at] ?? 0)) this.at++;
    let out = "";
    for (let i = start; i < this.at; i++) out += String.fromCharCode(this.bytes[i] ?? 0);
    return out;
  }
  private text(): Uint8Array {
    const out: number[] = [], { bytes } = this;
    let open = 1;
    for (this.at++; this.at < bytes.length; this.at++) {
      let c = bytes[this.at] ?? 0;
      if (c === 40) open++;
      else if (c === 41) { if (--open === 0) { this.at++; break; } }
      else if (c === 92) {
        c = bytes[++this.at] ?? 0;
        if (OCTAL(c)) { let code = c - 48; for (let n = 0; n < 2 && OCTAL(bytes[this.at + 1] ?? 0); n++) code = code * 8 + (bytes[++this.at] ?? 0) - 48; out.push(code & 255); continue; }
        if (c === 13) { if (bytes[this.at + 1] === 10) this.at++; continue; }
        if (c === 10) continue;
        c = ESCAPES[c] ?? c;
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }
  private coded(): Uint8Array {
    const out: number[] = [];
    let half = -1;
    for (this.at++; this.at < this.bytes.length; this.at++) {
      const c = this.bytes[this.at] ?? 0;
      if (c === 62) { this.at++; break; }
      const v = hex(c);
      if (v < 0) continue;
      if (half < 0) half = v; else { out.push(half * 16 + v); half = -1; }
    }
    if (half >= 0) out.push(half * 16);
    return Uint8Array.from(out);
  }
  /** The next word, or nothing at the end. `deep` guards against brackets without end. */
  next(deep = 0): Token | undefined {
    this.skip();
    const { bytes } = this, c = bytes[this.at];
    if (c === undefined) return undefined;
    if (c === 47) { this.at++; return { name: this.word().replace(/#([0-9a-fA-F]{2})/g, (_, two: string) => String.fromCharCode(Number.parseInt(two, 16))) }; }
    if (c === 40) return this.text();
    if (c === 60 && bytes[this.at + 1] !== 60) return this.coded();
    if ((c === 91 || c === 60) && deep < 32) {
      const end = c === 91 ? "]" : ">>", list: Token[] = [];
      this.at += c === 91 ? 1 : 2;
      for (let token = this.next(deep + 1); token !== undefined; token = this.next(deep + 1)) {
        if (typeof token === "object" && token && "op" in token && token.op === end) break;
        list.push(token);
      }
      if (c === 91) return list;
      const map = new Map<string, Token>();
      for (let i = 0; i + 1 < list.length; i += 2) { const key = nameIn(list[i]), value = list[i + 1]; if (key !== undefined && value !== undefined) map.set(key, value); }
      return map;
    }
    if (c === 93) { this.at++; return { op: "]" }; }
    if (c === 62 && bytes[this.at + 1] === 62) { this.at += 2; return { op: ">>" }; }
    if (DELIM.has(c)) { this.at++; return { op: String.fromCharCode(c) }; }
    const word = this.word();
    if (/^[+-]?(\d+\.?\d*|\.\d+)/.test(word) || /^[+-]{2,}[\d.]/.test(word)) return Number.parseFloat(word.replace(/^[+-]*(?=[+-])/, "")) || 0;
    return word === "true" ? true : word === "false" ? false : word === "null" ? null : { op: word };
  }
  /** After `BI`: the picture's facts, then its bytes up to `EI`. */
  inline(): Inline {
    const dict = new Map<string, Token>(), { bytes } = this;
    for (let key = this.next(); key !== undefined; key = this.next()) {
      if (!isName(key)) break;
      const value = this.next();
      if (value !== undefined) dict.set(key.name, value);
    }
    const from = ++this.at;
    for (let i = from; i + 1 < bytes.length; i++) {
      if (bytes[i] !== 69 || bytes[i + 1] !== 73 || !SPACE.has(bytes[i - 1] ?? 0) || !(i + 2 >= bytes.length || SPACE.has(bytes[i + 2] ?? 0))) continue;
      // “EI” can stand in the picture itself; after the real one comes readable text.
      if (bytes.subarray(i + 2, i + 12).some((c) => c > 126 || (c < 32 && !SPACE.has(c)))) continue;
      this.at = i + 2;
      return { dict, bytes: bytes.subarray(from, i - 1) };
    }
    this.at = bytes.length;
    return { dict, bytes: bytes.subarray(from) };
  }
}
