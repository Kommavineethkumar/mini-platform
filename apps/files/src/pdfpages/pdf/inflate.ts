// Unpacks what a PDF keeps its own lists in (tables of objects, objects packed together). Written out here because it has
// to answer at once and to live with a cut or a padded end, which the browser's own refuses. Pages are never unpacked with it.
import { PdfProblem } from "./objects";

const LONG = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LONG_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const BACK = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], BACK_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface Codes { count: Uint16Array; symbol: Uint16Array }
function codes(lengths: ArrayLike<number>): Codes {
  const count = new Uint16Array(16), from = new Uint16Array(16), symbol = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) count[lengths[i] ?? 0] = (count[lengths[i] ?? 0] ?? 0) + 1;
  for (let i = 1; i < 15; i++) from[i + 1] = (from[i] ?? 0) + (count[i] ?? 0);
  for (let i = 0; i < lengths.length; i++) { const l = lengths[i] ?? 0; if (l) { symbol[from[l] ?? 0] = i; from[l] = (from[l] ?? 0) + 1; } }
  return { count, symbol };
}
const FIXED = { lit: codes([...Array(288).keys()].map((i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), dist: codes(Array(30).fill(5)) };

const LATE = "It takes too long to read.";
/** Throws once the clock is past `until`: a file made to never finish ends there. */
export const inTime = (until: number | undefined): void => { if (until !== undefined && Date.now() > until) throw new PdfProblem("slow", LATE); };

/** `most`: more than this is no honest list. `until`: when to give up, by the clock. What was read before a cut end is given back. */
export function inflate(src: Uint8Array, most: number, until?: number): Uint8Array {
  let at = 0, bits = 0, held = 0, out = new Uint8Array(Math.min(most, Math.max(1024, src.length * 4))), used = 0;
  // The two bytes of zlib in front.
  if (((src[0] ?? 0) & 15) === 8 && (((src[0] ?? 0) << 8) | (src[1] ?? 0)) % 31 === 0) at = 2;
  const END = Symbol("end");
  const take = (n: number): number => {
    while (held < n) { if (at >= src.length) throw END; bits |= (src[at++] ?? 0) << held; held += 8; }
    const v = bits & ((1 << n) - 1);
    bits >>>= n; held -= n;
    return v;
  };
  const decode = ({ count, symbol }: Codes): number => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= take(1);
      const n = count[len] ?? 0;
      if (code - n < first) return symbol[index + code - first] ?? 0;
      index += n; first = (first + n) << 1; code <<= 1;
    }
    throw END;
  };
  let looked = 0;
  const room = (n: number) => {
    if (until !== undefined && (++looked & 0x3fff) === 0) inTime(until);
    if (used + n <= out.length) return;
    if (used + n > most) throw new PdfProblem("large", "It unpacks to more than Files can hold.");
    const more = new Uint8Array(Math.min(most, Math.max(used + n, out.length * 2)));
    more.set(out.subarray(0, used));
    out = more;
  };
  try {
    for (let last = 0; !last;) {
      last = take(1);
      const kind = take(2);
      if (kind === 0) {
        bits = held = 0;
        const n = Math.min((src[at] ?? 0) | ((src[at + 1] ?? 0) << 8), Math.max(0, src.length - at - 4));
        at += 4;
        room(n);
        out.set(src.subarray(at, at + n), used);
        at += n; used += n;
        if (at >= src.length) break;
        continue;
      }
      if (kind === 3) break;
      let { lit, dist } = FIXED;
      if (kind === 2) {
        const nlit = take(5) + 257, ndist = take(5) + 1, ncode = take(4) + 4, lengths = new Uint8Array(320), small = new Uint8Array(19);
        for (let i = 0; i < ncode; i++) small[ORDER[i] ?? 0] = take(3);
        const by = codes(small);
        for (let i = 0; i < nlit + ndist;) {
          const s = decode(by);
          if (s < 16) { lengths[i++] = s; continue; }
          const same = s === 16 ? lengths[i - 1] ?? 0 : 0;
          for (let n = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7); n > 0 && i < 320; n--) lengths[i++] = same;
        }
        lit = codes(lengths.subarray(0, nlit)); dist = codes(lengths.subarray(nlit, nlit + ndist));
      }
      for (;;) {
        const s = decode(lit);
        if (s === 256) break;
        if (s < 256) { room(1); out[used++] = s; continue; }
        const long = (LONG[s - 257] ?? 0) + take(LONG_BITS[s - 257] ?? 0), d = decode(dist), back = (BACK[d] ?? 0) + take(BACK_BITS[d] ?? 0);
        if (!long || !back || back > used) throw END;
        room(long);
        for (let i = 0; i < long; i++, used++) out[used] = out[used - back] ?? 0;
      }
    }
  } catch (e) { if (e !== END) throw e; }
  return out.subarray(0, used);
}

/** Undoes the row by row differences that packed tables are kept as (PNG's, predictors 10 to 15). */
export function undoRows(data: Uint8Array, columns: number, colors: number, depth: number): Uint8Array {
  const step = Math.max(1, (colors * depth) >> 3), row = (columns * colors * depth + 7) >> 3, rows = Math.ceil(data.length / (row + 1)), out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const from = r * (row + 1), to = r * row, how = data[from] ?? 0;
    for (let i = 0; i < row; i++) {
      const a = i >= step ? out[to + i - step] ?? 0 : 0, b = r ? out[to + i - row] ?? 0 : 0, c = r && i >= step ? out[to + i - row - step] ?? 0 : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[to + i] = (data[from + 1 + i] ?? 0) + (how === 1 ? a : how === 2 ? b : how === 3 ? (a + b) >> 1 : how === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0);
    }
  }
  return out;
}
