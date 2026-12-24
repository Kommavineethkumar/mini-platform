// Reads the values of a PDF from its bytes. It never trusts a length or a count: it stops at the end of the bytes and at a
// depth no real file has, and takes what other programs write a little wrong.
import { Name, PdfProblem, Ref, Text, type Dict, type Value } from "./objects";

const SPACE = new Uint8Array(256), STOP = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = STOP[c] = 1;
for (const c of "()<>[]{}/%") STOP[c.charCodeAt(0)] = 1;
export const isSpace = (c: number | undefined): boolean => c !== undefined && SPACE[c] === 1;
export const isDigit = (c: number | undefined): boolean => c !== undefined && c >= 0x30 && c <= 0x39;
const hex = (c: number | undefined): number => c === undefined ? -1 : c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 55 : c >= 0x61 && c <= 0x66 ? c - 87 : -1;

const DEEP = 96;

export class Parser {
  constructor(readonly src: Uint8Array, public at = 0) {}

  space(): void {
    const { src } = this;
    for (;;) {
      const c = src[this.at];
      if (c === undefined) return;
      if (SPACE[c]) this.at++;
      else if (c === 0x25) { while (this.at < src.length && src[this.at] !== 10 && src[this.at] !== 13) this.at++; }
      else return;
    }
  }
  /** Whether `word` stands here on its own. Goes past it when it does. */
  word(word: string): boolean {
    for (let i = 0; i < word.length; i++) if (this.src[this.at + i] !== word.charCodeAt(i)) return false;
    this.at += word.length;
    return true;
  }
  /** A whole number, or nothing and no step made. */
  whole(): number | undefined {
    const from = this.at;
    let n = 0;
    while (isDigit(this.src[this.at]) && this.at - from < 16) n = n * 10 + (this.src[this.at++] ?? 0) - 0x30;
    return this.at === from ? undefined : n;
  }

  value(depth = 0): Value {
    if (depth > DEEP) throw new PdfProblem("damaged", "It is nested deeper than a real PDF is.");
    this.space();
    const { src } = this, c = src[this.at];
    if (c === undefined) return null;
    if (c === 0x2f) return new Name(this.name());
    if (isDigit(c)) {
      const from = this.at, num = this.whole() ?? 0;
      if (isSpace(src[this.at])) {
        const after = this.at;
        this.space();
        const gen = this.whole();
        if (gen !== undefined && isSpace(src[this.at])) {
          this.space();
          if (src[this.at] === 0x52 && (this.at + 1 >= src.length || STOP[src[this.at + 1] ?? 0])) { this.at++; return new Ref(num, gen); }
        }
        this.at = after;
        return num;
      }
      this.at = from;
      return this.number();
    }
    if (c === 0x2b || c === 0x2d || c === 0x2e) return this.number();
    if (c === 0x28) return this.literal();
    if (c === 0x3c) return src[this.at + 1] === 0x3c ? this.dict(depth) : this.hexText();
    if (c === 0x5b) {
      this.at++;
      const out: Value[] = [];
      for (;;) {
        this.space();
        const next = src[this.at];
        if (next === undefined) return out;
        if (next === 0x5d) { this.at++; return out; }
        // Not closed: what holds it goes on from here.
        if (next === 0x3e || this.ends()) return out;
        out.push(this.value(depth + 1));
      }
    }
    if (STOP[c]) { this.at++; return null; }
    const from = this.at;
    while (this.at < src.length && !STOP[src[this.at] ?? 0]) this.at++;
    const word = String.fromCharCode(...src.subarray(from, Math.min(this.at, from + 8)));
    return word === "true" ? true : word === "false" ? false : null;
  }

  private ends(): boolean { const from = this.at, yes = this.word("endobj") || this.word("endstream"); this.at = from; return yes; }

  private number(): number {
    const { src } = this;
    let sign = 1, n = 0, part = 0;
    while (src[this.at] === 0x2b || src[this.at] === 0x2d) { if (src[this.at] === 0x2d) sign = -1; this.at++; }
    const from = this.at;
    let text = "";
    for (; this.at < src.length; this.at++) {
      const c = src[this.at] ?? 0;
      if (isDigit(c)) text += String.fromCharCode(c);
      else if (c === 0x2e && !part) { part = 1; text += "."; }
      else break;
    }
    n = Number.parseFloat(text);
    // Whatever clings to it ("12-3") goes with it.
    while (this.at < src.length && !STOP[src[this.at] ?? 0]) this.at++;
    if (this.at === from && !Number.isFinite(n)) return 0;
    return Number.isFinite(n) ? sign * n : 0;
  }

  private name(): string {
    const { src } = this;
    let out = "";
    for (this.at++; this.at < src.length; this.at++) {
      const c = src[this.at] ?? 0;
      if (STOP[c]) break;
      const a = c === 0x23 ? hex(src[this.at + 1]) : -1, b = a < 0 ? -1 : hex(src[this.at + 2]);
      if (b >= 0) { out += String.fromCharCode(a * 16 + b); this.at += 2; } else out += String.fromCharCode(c);
    }
    return out;
  }

  private literal(): Text {
    const { src } = this, from = this.at;
    let depth = 0;
    for (; this.at < src.length; this.at++) {
      const c = src[this.at];
      if (c === 0x5c) this.at++;
      else if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) return new Text(src.subarray(from, ++this.at));
    }
    this.at = src.length;
    return new Text(Uint8Array.of(0x28, 0x29));
  }

  private hexText(): Text {
    const { src } = this, from = this.at;
    while (this.at < src.length && src[this.at] !== 0x3e) this.at++;
    if (this.at >= src.length) return new Text(Uint8Array.of(0x28, 0x29));
    return new Text(src.subarray(from, ++this.at));
  }

  private dict(depth: number): Dict {
    const { src } = this, out: Dict = new Map();
    this.at += 2;
    for (;;) {
      this.space();
      const c = src[this.at];
      if (c === undefined) return out;
      if (c === 0x3e) { this.at += src[this.at + 1] === 0x3e ? 2 : 1; return out; }
      if (c !== 0x2f) {
        if (this.ends()) return out;
        const was = this.at;
        this.value(depth + 1);
        if (this.at === was) this.at++;
        continue;
      }
      const key = this.name();
      this.space();
      out.set(key, src[this.at] === 0x3e ? null : this.value(depth + 1));
    }
  }
}
