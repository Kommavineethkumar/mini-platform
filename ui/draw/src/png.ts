// A PNG file from pixels, small enough to send with a question: the picture a model is shown of its own drawing.
// One pass of run and row matching with the fixed codes is all the squeezing it does; drawings are flat, so that is a lot.
// Pure: no DOM.
import type { Pixels } from "./raster";

let table: Uint32Array | undefined;
function crc(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_MORE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];

/** zlib data: each place is matched with the pixel before it and with the row above, whichever runs longer. */
function squeeze(raw: Uint8Array, row: number, wide: number): Uint8Array {
  const out: number[] = [0x78, 0x01];
  let hold = 0, held = 0;
  const put = (value: number, bits: number) => { hold |= value << held; held += bits; while (held >= 8) { out.push(hold & 255); hold >>>= 8; held -= 8; } };
  /** Huffman codes go in with their first bit first. */
  const code = (value: number, bits: number) => { let r = 0; for (let i = 0; i < bits; i++) r |= ((value >> i) & 1) << (bits - 1 - i); put(r, bits); };
  const symbol = (s: number) => { if (s < 144) code(48 + s, 8); else if (s < 256) code(400 + s - 144, 9); else if (s < 280) code(s - 256, 7); else code(192 + s - 280, 8); };
  const run = (at: number, back: number): number => { if (back > at) return 0; let n = 0; while (n < 258 && at + n < raw.length && raw[at + n] === raw[at + n - back]) n++; return n; };
  put(1, 1); put(1, 2);
  for (let i = 0; i < raw.length;) {
    const near = run(i, wide), above = row <= 32768 ? run(i, row) : 0, len = Math.max(near, above);
    if (len < 4) { symbol(raw[i++]); continue; }
    const back = above >= near ? row : wide;
    let l = LEN_BASE.length - 1; while (LEN_BASE[l] > len) l--;
    symbol(257 + l); put(len - LEN_BASE[l], LEN_MORE[l]);
    let d = DIST_BASE.length - 1; while (DIST_BASE[d] > back) d--;
    code(d, 5); put(back - DIST_BASE[d], d < 4 ? 0 : (d >> 1) - 1);
    i += len;
  }
  symbol(256);
  if (held) put(0, 8 - held);
  let a = 1, b = 0;
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  out.push(b >> 8, b & 255, a >> 8, a & 255);
  return Uint8Array.from(out);
}

/**
 * A picture as a PNG file: opaque, or with `clear` see-through where nothing was drawn. A see-through one is kept, not only shown once, so
 * each row is written as its difference from the row above, which makes a gradient nearly free.
 */
export function png({ w, h, data }: Pixels, clear = false): Uint8Array {
  const wide = clear ? 4 : 3, row = w * wide + 1, raw = new Uint8Array(row * h);
  // Nothing shows in a see-through place, so its colour is dropped: it would only cost room.
  const value = (x: number, y: number, c: number) => { const i = (y * w + x) * 4; return clear && data[i + 3] === 0 ? 0 : data[i + c]; };
  for (let y = 0; y < h; y++) {
    if (clear && y) raw[y * row] = 2;
    for (let x = 0; x < w; x++) for (let c = 0; c < wide; c++) raw[y * row + 1 + x * wide + c] = value(x, y, c) - (clear && y ? value(x, y - 1, c) : 0);
  }
  const parts: Uint8Array[] = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])];
  const four = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (name: string, body: ArrayLike<number>) => {
    const inner = new Uint8Array(4 + body.length);
    for (let i = 0; i < 4; i++) inner[i] = name.charCodeAt(i);
    inner.set(body, 4);
    parts.push(Uint8Array.from(four(body.length)), inner, Uint8Array.from(four(crc(inner))));
  };
  chunk("IHDR", [...four(w), ...four(h), 8, clear ? 6 : 2, 0, 0, 0]);
  chunk("IDAT", squeeze(raw, row, wide));
  chunk("IEND", []);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Base64 without `btoa`, which Mini's worker does not have. */
export function base64Of(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}
