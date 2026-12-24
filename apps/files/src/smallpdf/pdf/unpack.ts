// Make a PDF smaller (Labs): what the bytes of a PDF are packed with, undone and done. The browser's own unpacker does the
// work; where it refuses (a cut end, something after it) the patient one of Arrange pages takes over.
import { inflate } from "../../pdfpages/pdf/inflate";

/** More than this in one piece is not unpacked. */
export const MOST_UNPACKED = 160 << 20;

async function through(bytes: Uint8Array, stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> }, most: number): Promise<Uint8Array | undefined> {
  const writer = stream.writable.getWriter(), reader = stream.readable.getReader(), parts: Uint8Array[] = [];
  const sent = writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close());
  sent.catch(() => {});
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
    if (n > most) { void reader.cancel().catch(() => {}); return undefined; }
  }
  await sent;
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(n);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
export async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const out = await through(bytes, new CompressionStream("deflate"), Infinity);
  if (!out) throw new Error("It could not be packed.");
  return out;
}
/** Undefined when it comes to more than `most`. */
export async function unflate(bytes: Uint8Array, most = MOST_UNPACKED): Promise<Uint8Array | undefined> {
  try { return await through(bytes, new DecompressionStream("deflate"), most); }
  catch { try { return inflate(bytes, most); } catch { return undefined; } }
}

export function fromLetters(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(src.length / 5) * 4 + 4 + src.length);
  let to = 0, group = 0, n = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === 0x7e) break;
    if (c === 0x7a && !n) { to += 4; continue; }
    if (c < 0x21 || c > 0x75) continue;
    group = group * 85 + c - 0x21;
    if (++n === 5) { out[to++] = group / 16777216; out[to++] = group >>> 16; out[to++] = group >>> 8; out[to++] = group; group = n = 0; }
  }
  if (n > 1) {
    for (let k = n; k < 5; k++) group = group * 85 + 84;
    for (let k = 0; k < n - 1; k++) out[to++] = Math.floor(group / 256 ** (3 - k));
  }
  return out.slice(0, to);
}
export function fromHex(src: Uint8Array): Uint8Array {
  const out = new Uint8Array((src.length >> 1) + 1);
  let to = 0, half = -1;
  for (const c of src) {
    if (c === 0x3e) break;
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
    if (v < 0) continue;
    if (half < 0) half = v; else { out[to++] = half * 16 + v; half = -1; }
  }
  if (half >= 0) out[to++] = half * 16;
  return out.slice(0, to);
}
export function fromRuns(src: Uint8Array): Uint8Array {
  let size = 0;
  for (let i = 0; i < src.length;) { const n = src[i]; if (n === 128) break; size += n < 128 ? n + 1 : 257 - n; i += n < 128 ? n + 2 : 2; }
  const out = new Uint8Array(size);
  for (let i = 0, to = 0; i < src.length;) { const n = src[i]; if (n === 128) break; if (n < 128) { out.set(src.subarray(i + 1, i + 2 + n), to); to += n + 1; i += n + 2; } else { out.fill(src[i + 1] ?? 0, to, to + 257 - n); to += 257 - n; i += 2; } }
  return out;
}

export interface Rows { /** 2, or 10 and up for PNG's. */ predictor: number; columns: number; parts: number; bits: number }
/** Undoes the difference each dot was kept as. */
export function plainRows(data: Uint8Array, { predictor, columns, parts, bits }: Rows): Uint8Array {
  if (predictor < 2) return data;
  const step = Math.max(1, (parts * bits) >> 3), row = (columns * parts * bits + 7) >> 3;
  if (predictor === 2) {
    if (bits !== 8) throw new Error("rows");
    const out = data.slice();
    for (let from = 0; from < out.length; from += row) for (let i = from + step; i < Math.min(out.length, from + row); i++) out[i] += out[i - step];
    return out;
  }
  const rows = Math.ceil(data.length / (row + 1)), out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const from = r * (row + 1) + 1, to = r * row, how = data[from - 1], n = Math.min(row, data.length - from);
    if (how === 0 || how > 4) { out.set(data.subarray(from, from + n), to); continue; }
    for (let i = 0; i < n; i++) {
      const a = i >= step ? out[to + i - step] : 0, b = r ? out[to + i - row] : 0;
      let guess = how === 1 ? a : how === 2 ? b : (a + b) >> 1;
      if (how === 4) { const c = r && i >= step ? out[to + i - row - step] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[to + i] = data[from + i] + guess;
    }
  }
  return out;
}
/** Each row as the smallest differences to what is beside or above it, as PNG does. */
export function lessRows(data: Uint8Array, row: number, step: number): Uint8Array {
  const rows = Math.ceil(data.length / row), out = new Uint8Array(rows * (row + 1)), same = new Uint8Array(row), left = new Uint8Array(row), up = new Uint8Array(row), mid = new Uint8Array(row), near = new Uint8Array(row), tries = [same, left, up, mid, near];
  const cost = (d: number) => (d < 128 ? d : 256 - d);
  for (let r = 0; r < rows; r++) {
    const at = r * row, sums = [0, 0, 0, 0, 0];
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
    for (let i = 0; i < row; i++) {
      const v = data[at + i] ?? 0, a = i >= step ? data[at + i - step] : 0, b = r ? data[at + i - row] : 0, c = r && i >= step ? data[at + i - row - step] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      same[i] = v; s0 += cost(v); left[i] = v - a; s1 += cost(left[i]); up[i] = v - b; s2 += cost(up[i]); mid[i] = v - ((a + b) >> 1); s3 += cost(mid[i]);
      near[i] = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); s4 += cost(near[i]);
    }
    sums[0] = s0; sums[1] = s1; sums[2] = s2; sums[3] = s3; sums[4] = s4;
    let best = 0;
    for (let k = 1; k < 5; k++) if (sums[k] < sums[best]) best = k;
    out[r * (row + 1)] = best;
    out.set(tries[best], r * (row + 1) + 1);
  }
  return out;
}
