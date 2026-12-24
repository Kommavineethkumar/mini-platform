// Make a PDF smaller (Labs): writes a JPEG (baseline, its code tables made for each picture). The browser's own writer always
// writes three colours, where a grey picture in a PDF must stay one, and gives no say over anything but one number. Pure.
import type { Raster } from "./raster";

const ZIGZAG = Uint8Array.of(0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63);
const LIGHT = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const TINT = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99];
const SCALE = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.541196100, 0.275899379];

const steps = (base: readonly number[], quality: number): Uint8Array => {
  const by = quality < 50 ? 5000 / quality : 200 - quality * 2;
  return Uint8Array.from({ length: 64 }, (_, i) => Math.max(1, Math.min(255, Math.floor(((base[i] ?? 99) * by + 50) / 100))));
};

/** The wave form of one 8 by 8 block, in place (Arai, Agui and Nakajima's way). */
function waves(d: Float32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass ? 8 : 1, next = pass ? 1 : 8;
    for (let k = 0, i = 0; k < 8; k++, i += next) {
      const a0 = d[i], a1 = d[i + step], a2 = d[i + 2 * step], a3 = d[i + 3 * step], a4 = d[i + 4 * step], a5 = d[i + 5 * step], a6 = d[i + 6 * step], a7 = d[i + 7 * step];
      const t0 = a0 + a7, t7 = a0 - a7, t1 = a1 + a6, t6 = a1 - a6, t2 = a2 + a5, t5 = a2 - a5, t3 = a3 + a4, t4 = a3 - a4;
      const e0 = t0 + t3, e3 = t0 - t3, e1 = t1 + t2, e2 = t1 - t2, z1 = (e2 + e3) * Math.SQRT1_2;
      d[i] = e0 + e1; d[i + 4 * step] = e0 - e1; d[i + 2 * step] = e3 + z1; d[i + 6 * step] = e3 - z1;
      const o0 = t4 + t5, o1 = t5 + t6, o2 = t6 + t7, z5 = (o0 - o2) * 0.382683433, z2 = 0.541196100 * o0 + z5, z4 = 1.306562965 * o2 + z5, z3 = o1 * Math.SQRT1_2, z11 = t7 + z3, z13 = t7 - z3;
      d[i + 5 * step] = z13 + z2; d[i + 3 * step] = z13 - z2; d[i + step] = z11 + z4; d[i + 7 * step] = z11 - z4;
    }
  }
}

/** Code lengths for how often each of 257 things comes, none longer than 16 bits, as the standard's annex K has it. */
function codeTable(often: Uint32Array): { counts: Uint8Array; values: Uint8Array; code: Uint16Array; size: Uint8Array } {
  const freq = Float64Array.from(often), size = new Int32Array(257), other = new Int32Array(257).fill(-1), bits = new Uint8Array(40);
  freq[256] = 1;
  for (;;) {
    let a = -1, b = -1;
    for (let i = 0; i <= 256; i++) if (freq[i] && (a < 0 || freq[i] <= freq[a])) a = i;
    for (let i = 0; i <= 256; i++) if (freq[i] && i !== a && (b < 0 || freq[i] <= freq[b])) b = i;
    if (b < 0) break;
    freq[a] += freq[b]; freq[b] = 0;
    for (size[a]++; other[a] >= 0; size[a]++) a = other[a];
    other[a] = b;
    for (size[b]++; other[b] >= 0; size[b]++) b = other[b];
  }
  for (let i = 0; i <= 256; i++) if (size[i]) bits[Math.min(39, size[i])]++;
  for (let i = 39; i > 16; i--) while (bits[i] > 0) {
    let j = i - 2;
    while (!bits[j]) j--;
    bits[i] -= 2; bits[i - 1]++; bits[j + 1] += 2; bits[j]--;
  }
  let last = 16;
  while (!bits[last]) last--;
  bits[last]--;
  const values: number[] = [];
  for (let n = 1; n < 40; n++) for (let i = 0; i < 256; i++) if (size[i] === n) values.push(i);
  const code = new Uint16Array(256), lengths = new Uint8Array(256);
  let at = 0, next = 0;
  for (let n = 1; n <= 16; n++, next <<= 1) for (let i = 0; i < bits[n]; i++) { code[values[at]] = next++; lengths[values[at++]] = n; }
  return { counts: bits.slice(1, 17), values: Uint8Array.from(values), code, size: lengths };
}

const bitsOf = (v: number): number => 32 - Math.clz32(v < 0 ? -v : v);

/** `fine`: colour is kept as sharp as light is. Without it colour has half the dots each way, which the eye does not miss in a photo. */
export function writeJpeg({ data, w, h, parts }: Raster, quality: number, fine = false): Uint8Array {
  const half = parts === 3 && !fine, unit = half ? 16 : 8, across = Math.ceil(w / unit), down = Math.ceil(h / unit), each = parts === 1 ? 1 : half ? 6 : 3;
  const tables = [steps(LIGHT, quality), steps(TINT, quality)], by = tables.map((t) => Float32Array.from({ length: 64 }, (_, i) => 1 / (t[i] * SCALE[i >> 3] * SCALE[i & 7] * 8)));
  const held = new Int16Array(across * down * each * 64), block = new Float32Array(64), planes = [new Float32Array(unit * unit), new Float32Array(unit * unit), new Float32Array(unit * unit)];
  const often = [new Uint32Array(257), new Uint32Array(257), new Uint32Array(257), new Uint32Array(257)], before = [0, 0, 0];
  let to = 0;
  const put = (part: number) => {
    waves(block);
    const table = part ? 1 : 0, scale = by[table], low = often[table * 2], high = often[table * 2 + 1];
    for (let i = 0; i < 64; i++) { const v = block[ZIGZAG[i]] * scale[ZIGZAG[i]]; held[to + i] = v < 0 ? v - 0.5 : v + 0.5; }
    const step = held[to] - before[part];
    before[part] = held[to];
    low[bitsOf(step)]++;
    let zeros = 0;
    for (let i = 1; i < 64; i++) {
      const v = held[to + i];
      if (!v) { zeros++; continue; }
      while (zeros > 15) { high[0xf0]++; zeros -= 16; }
      high[(zeros << 4) | bitsOf(v)]++;
      zeros = 0;
    }
    if (zeros) high[0]++;
    to += 64;
  };
  const [light, blue, red] = planes;
  for (let my = 0; my < down; my++) for (let mx = 0; mx < across; mx++) {
    for (let y = 0, i = 0; y < unit; y++) {
      const row = Math.min(h - 1, my * unit + y) * w;
      for (let x = 0; x < unit; x++, i++) {
        const at = row + Math.min(w - 1, mx * unit + x);
        if (parts === 1) { light[i] = data[at] - 128; continue; }
        const r = data[at * 3], g = data[at * 3 + 1], b = data[at * 3 + 2];
        light[i] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
        blue[i] = -0.168735892 * r - 0.331264108 * g + 0.5 * b;
        red[i] = 0.5 * r - 0.418687589 * g - 0.081312411 * b;
      }
    }
    if (!half) { for (let p = 0; p < parts; p++) { block.set(planes[p]); put(p); } continue; }
    for (let b = 0; b < 4; b++) { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) block[y * 8 + x] = light[(y + (b & 2) * 4) * 16 + x + (b & 1) * 8]; put(0); }
    for (let p = 1; p < 3; p++) { const from = planes[p]; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = y * 32 + x * 2; block[y * 8 + x] = (from[i] + from[i + 1] + from[i + 16] + from[i + 17]) / 4; } put(p); }
  }

  const codes = often.slice(0, parts === 1 ? 2 : 4).map(codeTable);
  let out = new Uint8Array(Math.max(4096, held.length >> 2)), used = 0, bits = 0, count = 0;
  const byte = (v: number) => { if (used + 2 > out.length) { const more = new Uint8Array(out.length * 2); more.set(out); out = more; } out[used++] = v; };
  const list = (...all: number[]) => { for (const v of all) byte(v); };
  const send = (value: number, n: number) => {
    bits = (bits << n) | value; count += n;
    while (count >= 8) { const v = (bits >>> (count - 8)) & 255; byte(v); if (v === 255) byte(0); count -= 8; }
    bits &= (1 << count) - 1;
  };
  list(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  for (let t = 0; t < (parts === 1 ? 1 : 2); t++) { list(0xff, 0xdb, 0, 67, t); for (let i = 0; i < 64; i++) byte(tables[t][ZIGZAG[i]]); }
  list(0xff, 0xc0, 0, 8 + parts * 3, 8, h >> 8, h & 255, w >> 8, w & 255, parts);
  for (let p = 0; p < parts; p++) list(p + 1, p === 0 && half ? 0x22 : 0x11, p ? 1 : 0);
  for (const [i, { counts, values }] of codes.entries()) { list(0xff, 0xc4, 0, 0, ((i & 1) << 4) | (i >> 1)); const n = 19 + values.length; out[used - 3] = n >> 8; out[used - 2] = n & 255; list(...counts, ...values); }
  list(0xff, 0xda, 0, 6 + parts * 2, parts);
  for (let p = 0; p < parts; p++) list(p + 1, p ? 0x11 : 0);
  list(0, 63, 0);
  before.fill(0);
  for (let from = 0, b = 0; from < held.length; from += 64, b++) {
    const part = parts === 1 ? 0 : half ? Math.max(0, (b % 6) - 3) : b % 3, low = codes[part ? 2 : 0], high = codes[part ? 3 : 1], step = held[from] - before[part], n = bitsOf(step);
    before[part] = held[from];
    send(low.code[n], low.size[n]);
    if (n) send(step < 0 ? step + (1 << n) - 1 : step, n);
    let zeros = 0;
    for (let i = 1; i < 64; i++) {
      const v = held[from + i];
      if (!v) { zeros++; continue; }
      while (zeros > 15) { send(high.code[0xf0], high.size[0xf0]); zeros -= 16; }
      const k = bitsOf(v), what = (zeros << 4) | k;
      send(high.code[what], high.size[what]);
      send(v < 0 ? v + (1 << k) - 1 : v, k);
      zeros = 0;
    }
    if (zeros) send(high.code[0], high.size[0]);
  }
  if (count) send((1 << (8 - count)) - 1, 8 - count);
  list(0xff, 0xd9);
  return out.slice(0, used);
}
