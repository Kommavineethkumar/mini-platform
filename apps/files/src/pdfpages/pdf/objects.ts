// The things a PDF is made of, and how they are written down again. No reading of files here, and no knowledge of pages.

/** Why a PDF cannot be used, in words for a person. `kind` is for the program. */
export class PdfProblem extends Error {
  constructor(readonly kind: "locked" | "damaged" | "large" | "none" | "slow", message: string) { super(message); }
}

export class Name { constructor(/** One character for each byte. */ readonly text: string) {} }
/** Points at an object of the file it was read from. */
export class Ref { constructor(readonly num: number, readonly gen: number) {} }
/** Points at an object of the file being written. */
export class NewRef { constructor(readonly num: number) {} }
/** A string exactly as the file has it, with its brackets, so it is written back the same. */
export class Text { constructor(readonly raw: Uint8Array) {} }
export type Dict = Map<string, Value>;
export class Stream { constructor(readonly dict: Dict, /** Packed as it is in the file: never unpacked and packed again. */ readonly bytes: Uint8Array) {} }
export type Value = null | boolean | number | Name | Ref | NewRef | Text | Value[] | Dict | Stream;

export const isDict = (v: Value | undefined): v is Dict => v instanceof Map;
export const nameOf = (v: Value | undefined): string | undefined => (v instanceof Name ? v.text : undefined);
export const numberOf = (v: Value | undefined): number | undefined => (typeof v === "number" ? v : undefined);
export const name = (text: string) => new Name(text);

export const latin = (bytes: Uint8Array): string => { let out = ""; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };

const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
/** The bytes a string stands for. */
export function stringBytes({ raw }: Text): Uint8Array {
  const out: number[] = [];
  if (raw[0] === 0x3c) {
    const hex = latin(raw).replace(/[^0-9a-f]/gi, "");
    for (let i = 0; i < hex.length; i += 2) out.push(Number.parseInt(hex.slice(i, i + 2).padEnd(2, "0"), 16));
    return Uint8Array.from(out);
  }
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw[i] ?? 0;
    if (c === 13) { out.push(10); if (raw[i + 1] === 10) i++; continue; }
    if (c !== 0x5c) { out.push(c); continue; }
    const next = raw[++i] ?? 0;
    if (next >= 0x30 && next <= 0x37) {
      let n = next - 0x30;
      for (let k = 0; k < 2 && (raw[i + 1] ?? 0) >= 0x30 && (raw[i + 1] ?? 0) <= 0x37; k++) n = n * 8 + (raw[++i] ?? 0) - 0x30;
      out.push(n & 255);
    } else if (next === 13) { if (raw[i + 1] === 10) i++; } else if (next !== 10) out.push(ESCAPES[String.fromCharCode(next)] ?? next);
  }
  return Uint8Array.from(out);
}
/** A string as words: UTF-16 or UTF-8 where it says so, else plain Latin letters. */
export function words(text: Text): string {
  const bytes = stringBytes(text);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  return new TextDecoder("windows-1252").decode(bytes);
}
/** Words in any script as a PDF string: UTF-16, written in hex. */
export const textOf = (text: string): Text => new Text(Uint8Array.from(`<FEFF${[...Array(text.length).keys()].map((i) => text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")).join("")}>`, (c) => c.charCodeAt(0)));

// ---- writing ----

/** Many pieces as one file, without copying them together: a picture of 20 MB stays where it was read. */
export class Pieces {
  private readonly parts: Uint8Array[] = [];
  private readonly starts: number[] = [];
  length = 0;
  add(part: Uint8Array): void { if (!part.length) return; this.parts.push(part); this.starts.push(this.length); this.length += part.length; }
  /** A copy of the bytes from `from` up to `to`. */
  read(from: number, to: number): Uint8Array {
    const end = Math.min(to, this.length), out = new Uint8Array(Math.max(0, end - from));
    let lo = 0, hi = this.parts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((this.starts[mid] ?? 0) <= from) lo = mid; else hi = mid - 1; }
    for (let at = from; at < end; lo++) {
      const part = this.parts[lo], start = this.starts[lo] ?? 0;
      if (!part) break;
      const piece = part.subarray(at - start, end - start);
      out.set(piece, at - from);
      at += piece.length;
    }
    return out;
  }
  all(): Uint8Array { return this.read(0, this.length); }
}

/** Collects what is written; long runs of bytes go in as they are. */
export class Ink {
  readonly pieces = new Pieces();
  private page = new Uint8Array(1 << 16);
  private used = 0;
  get size(): number { return this.pieces.length + this.used; }
  private room(n: number): void {
    if (this.used + n <= this.page.length) return;
    this.flush();
    if (n > this.page.length) this.page = new Uint8Array(n);
  }
  flush(): void { if (this.used) { this.pieces.add(this.page.subarray(0, this.used)); this.page = new Uint8Array(1 << 16); this.used = 0; } }
  text(text: string): void { this.room(text.length); for (let i = 0; i < text.length; i++) this.page[this.used++] = text.charCodeAt(i); }
  bytes(bytes: Uint8Array): void {
    if (bytes.length > 4096) { this.flush(); this.pieces.add(bytes); return; }
    this.room(bytes.length);
    this.page.set(bytes, this.used);
    this.used += bytes.length;
  }
}

/** A number the way every reader takes it: never 1e-7. */
export function digits(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const plain = String(n);
  return plain.includes("e") ? (Math.abs(n) < 1 ? n.toFixed(10).replace(/\.?0+$/, "") : BigInt(Math.trunc(n)).toString()) : plain;
}
const nameText = (text: string) => `/${text.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => `#${(c.charCodeAt(0) & 255).toString(16).padStart(2, "0")}`)}`;

/** Writes a value whose pointers are all to the new file. Anything else that points is written as nothing. */
export function write(ink: Ink, value: Value | undefined): void {
  if (value === null || value === undefined || value instanceof Ref) ink.text("null");
  else if (typeof value === "number") ink.text(digits(value));
  else if (typeof value === "boolean") ink.text(value ? "true" : "false");
  else if (value instanceof Name) ink.text(nameText(value.text));
  else if (value instanceof NewRef) ink.text(`${value.num} 0 R`);
  else if (value instanceof Text) ink.bytes(value.raw);
  else if (Array.isArray(value)) {
    ink.text("[");
    for (const [i, one] of value.entries()) { if (i) ink.text(" "); write(ink, one); }
    ink.text("]");
  } else if (value instanceof Stream) {
    write(ink, new Map([...value.dict, ["Length", value.bytes.length]]));
    ink.text("\nstream\n");
    ink.bytes(value.bytes);
    ink.text("\nendstream");
  } else {
    ink.text("<<");
    for (const [key, one] of value) { ink.text(`${nameText(key)} `); write(ink, one); ink.text("\n"); }
    ink.text(">>");
  }
}
