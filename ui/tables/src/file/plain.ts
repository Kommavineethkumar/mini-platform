// What reading a file needs where a window's own tools are missing: Mini's worker engine has no streams, no `DecompressionStream`,
// and a `TextDecoder` that knows UTF-8 only and never refuses (docs/CONTRACT.md, "Worker globals"). A window always takes its own.
// The bytes are hostile here as everywhere: whoever calls counts what comes out and stops when it is too much.
import { damaged } from "./limits";

export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";
/** A stretch at a time; without bytes, the end. Throws on what is not text in this encoding. */
export interface Decoding { decode(bytes?: Uint8Array, how?: { stream?: boolean }): string }

export const clock = (): number => (typeof performance === "undefined" ? Date.now() : performance.now());

/** The window's decoder where it can refuse, else the one below. */
export function decoding(encoding: Encoding): Decoding {
  try {
    const own = new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
    if (own.fatal === true) return own;
  } catch { /* it does not know this encoding */ }
  return plainDecoding(encoding);
}

// ---------------------------------------------------------------------------------------------- text

const bad = (): TypeError => new TypeError("not text in this encoding");
/** 0x80 to 0x9f of windows-1252; every other byte is the character of the same number. */
const WESTERN = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];

function written(codes: Uint16Array): string {
  const out: string[] = [];
  for (let i = 0; i < codes.length; i += 4096) out.push(String.fromCharCode(...codes.subarray(i, i + 4096)));
  return out.join("");
}

/** How many bytes at the end begin a character that is not all there yet. */
function unfinished(b: Uint8Array): number {
  for (let n = 1; n <= Math.min(3, b.length); n++) {
    const c = b[b.length - n];
    if (c >= 0xc0) return n < (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2) ? n : 0;
    if (c < 0x80) return 0;
  }
  return 0;
}
/** Whether every byte belongs to a character, by the letter of UTF-8: nothing written longer than it needs, no half pairs. */
function isUtf8(b: Uint8Array): boolean {
  for (let i = 0; i < b.length;) {
    const c = b[i];
    if (c < 0x80) { i++; continue; }
    const more = c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0, next = b[i + 1] ?? 0;
    if (!more || i + more >= b.length || next < (c === 0xe0 ? 0xa0 : c === 0xf0 ? 0x90 : 0x80) || next > (c === 0xed ? 0x9f : c === 0xf4 ? 0x8f : 0xbf)) return false;
    for (let k = 2; k <= more; k++) if ((b[i + k] & 0xc0) !== 0x80) return false;
    i += more + 1;
  }
  return true;
}

/** For tests by name; `decoding` chooses it. */
export function plainDecoding(encoding: Encoding): Decoding {
  let kept = new Uint8Array(0);
  const take = (bytes: Uint8Array | undefined, stream: boolean, left: (all: Uint8Array) => number): Uint8Array => {
    let all = bytes ?? new Uint8Array(0);
    if (kept.length) { const both = new Uint8Array(kept.length + all.length); both.set(kept); both.set(all, kept.length); all = both; }
    const rest = left(all);
    if (rest && !stream) throw bad();
    kept = all.slice(all.length - rest);
    return all.subarray(0, all.length - rest);
  };
  if (encoding === "utf-8") {
    const engine = new TextDecoder("utf-8", { ignoreBOM: true });
    return { decode(bytes, how) {
      const all = take(bytes, how?.stream === true, unfinished), text = engine.decode(all);
      // What does not read comes back as this one character. Only then is it worth looking at every byte.
      if (text.includes("\ufffd") && !isUtf8(all)) throw bad();
      return text;
    } };
  }
  if (encoding === "windows-1252") return { decode: (bytes) => written(Uint16Array.from(bytes ?? [], (b) => (b >= 0x80 && b < 0xa0 ? WESTERN[b - 0x80] : b))) };
  const [low, high] = encoding === "utf-16le" ? [0, 1] : [1, 0];
  return { decode(bytes, how) {
    const all = take(bytes, how?.stream === true, (b) => b.length % 2), codes = new Uint16Array(all.length / 2);
    for (let i = 0; i < codes.length; i++) codes[i] = all[i * 2 + low] | (all[i * 2 + high] << 8);
    return written(codes);
  } };
}

// ---------------------------------------------------------------------------------------------- unpacking

const LONG = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LONG_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const BACK = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const BACK_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const WINDOW = 1 << 15, PIECE = 1 << 17, LONGEST = 258;

/** Every code of up to `most` bits, by the bits as they lie in the stream: the symbol, and in the low four bits how long its code is. */
interface Codes { most: number; at: Uint16Array }
function codesOf(lengths: Uint8Array): Codes {
  let most = 0, code = 0;
  for (const l of lengths) if (l > most) most = l;
  const count = new Uint16Array(17), next = new Uint16Array(17), at = new Uint16Array(1 << most);
  for (const l of lengths) if (l) count[l]++;
  for (let l = 1; l <= 15; l++) { next[l] = code; code += count[l]; if (code > 1 << l) throw damaged(); code <<= 1; }
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s];
    if (!l) continue;
    let turned = 0;
    for (let c = next[l]++, k = 0; k < l; k++, c >>= 1) turned = (turned << 1) | (c & 1);
    for (let i = turned; i < at.length; i += 1 << l) at[i] = (s << 4) | l;
  }
  return { most, at };
}
let fixed: [Codes, Codes] | undefined;
const fixedCodes = (): [Codes, Codes] => (fixed ??= [codesOf(Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), codesOf(new Uint8Array(30).fill(5))]);

/** Raw deflate, handed out in pieces of about 128 KB, so whoever counts can stop long before a small part has become gigabytes. */
export function* unpacked(src: Uint8Array): Generator<Uint8Array, void, void> {
  const out = new Uint8Array(WINDOW + PIECE + LONGEST);
  let at = 0, bits = 0, held = 0, used = 0, told = 0;
  const need = (n: number): void => { while (held < n) { if (at >= src.length) throw damaged(); bits |= src[at++] << held; held += 8; } };
  const take = (n: number): number => { if (!n) return 0; need(n); const v = bits & ((1 << n) - 1); bits >>>= n; held -= n; return v; };
  const symbol = ({ most, at: table }: Codes): number => {
    // The last code may stand closer to the end than the longest one could.
    while (held < most && at < src.length) { bits |= src[at++] << held; held += 8; }
    const found = table[bits & ((1 << most) - 1)] ?? 0, l = found & 15;
    if (!l || l > held) throw damaged();
    bits >>>= l; held -= l;
    return found >> 4;
  };
  /** Hands over what is new and keeps what a later piece may still point back to. */
  const piece = (): Uint8Array => {
    const p = out.slice(told, used);
    if (used > WINDOW) { out.copyWithin(0, used - WINDOW, used); used = WINDOW; }
    told = used;
    return p;
  };
  for (let last = 0; !last;) {
    last = take(1);
    const kind = take(2);
    if (kind === 3) throw damaged();
    if (kind === 0) {
      // Whole bytes from here: those read ahead are given back.
      at -= held >> 3; bits = held = 0;
      if (at + 4 > src.length) throw damaged();
      const n = src[at] | (src[at + 1] << 8);
      if ((n ^ 0xffff) !== (src[at + 2] | (src[at + 3] << 8)) || at + 4 + n > src.length) throw damaged();
      at += 4;
      if (used + n > out.length) yield piece();
      out.set(src.subarray(at, at + n), used);
      at += n; used += n;
      continue;
    }
    let lit: Codes, dist: Codes;
    if (kind === 1) [lit, dist] = fixedCodes();
    else {
      const nlit = take(5) + 257, ndist = take(5) + 1, ncode = take(4) + 4, small = new Uint8Array(19), lengths = new Uint8Array(nlit + ndist);
      for (let i = 0; i < ncode; i++) small[ORDER[i]] = take(3);
      const by = codesOf(small);
      for (let i = 0; i < lengths.length;) {
        const s = symbol(by);
        if (s < 16) { lengths[i++] = s; continue; }
        if (s === 16 && !i) throw damaged();
        const same = s === 16 ? lengths[i - 1] : 0, n = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7);
        if (i + n > lengths.length) throw damaged();
        lengths.fill(same, i, i + n);
        i += n;
      }
      lit = codesOf(lengths.subarray(0, nlit)); dist = codesOf(lengths.subarray(nlit));
    }
    for (;;) {
      const s = symbol(lit);
      if (s === 256) break;
      if (used + LONGEST > out.length) yield piece();
      if (s < 256) { out[used++] = s; continue; }
      if (s > 285) throw damaged();
      const long = LONG[s - 257] + take(LONG_BITS[s - 257]), d = symbol(dist);
      if (d > 29) throw damaged();
      const back = BACK[d] + take(BACK_BITS[d]);
      if (back > used) throw damaged();
      if (back >= long) out.copyWithin(used, used - back, used - back + long); else for (let i = 0; i < long; i++) out[used + i] = out[used + i - back];
      used += long;
    }
  }
  if (used > told) yield piece();
}
