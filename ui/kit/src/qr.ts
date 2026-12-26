// A small, self-contained QR Code encoder (ISO/IEC 18004): byte mode, versions 1 to 10, error correction level L unless another is asked for
// (up to 271 bytes at level L, plenty for a relay pairing link or an invite to a Creative session), with the eight masks scored
// by the standard penalty rules. Moved here from apps/remote so Remote and Creative draw from one encoder.
// No dependencies: the output is a boolean matrix (`true` = dark) and an SVG string drawn from it.

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 10;

/** How much of a code may be hidden or dirty before a phone cannot read it: about 7, 15, 25 and 30 in a hundred. */
export type QrLevel = "L" | "M" | "Q" | "H";
export const QR_LEVELS: readonly QrLevel[] = ["L", "M", "Q", "H"];

/** All codewords of a version, data and error correction together (ISO/IEC 18004, table 1). */
const ALL_CODEWORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
/** Error correction codewords in each block, and the number of blocks, for versions 1 to 10 (table 9). */
const ECC: Record<QrLevel, { ec: readonly number[]; blocks: readonly number[] }> = {
  L: { ec: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18], blocks: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4] },
  M: { ec: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26], blocks: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5] },
  Q: { ec: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24], blocks: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8] },
  H: { ec: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28], blocks: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8] },
};
/** Error correction codewords per block, and the data codewords of each block: the longer ones come last. */
function blocksOf(version: number, level: QrLevel): { ec: number; data: number[] } {
  const ec = ECC[level].ec[version - 1], count = ECC[level].blocks[version - 1], all = ALL_CODEWORDS[version - 1];
  const long = all % count, each = Math.floor(all / count) - ec;
  return { ec, data: Array.from({ length: count }, (_, i) => each + (i >= count - long ? 1 : 0)) };
}

const ALIGNMENT: Record<number, number[]> = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};

export interface QrCode {
  version: number;
  /** Left out for level L. */
  level?: QrLevel;
  size: number;
  mask: number;
  /** `modules[y][x]`, true when dark. */
  modules: boolean[][];
}

/** Data codewords available at a version. */
export function dataCapacity(version: number, level: QrLevel = "L"): number {
  return blocksOf(version, level).data.reduce((n, len) => n + len, 0);
}

/** How many bytes fit in byte mode at a version. */
export function byteCapacity(version: number, level: QrLevel = "L"): number {
  const countBits = version < 10 ? 8 : 16;
  return Math.floor((dataCapacity(version, level) * 8 - 4 - countBits) / 8);
}

/** The smallest version that holds `byteLength` bytes, or null when even version 10 is too small. */
export function pickVersion(byteLength: number, minVersion = QR_MIN_VERSION, level: QrLevel = "L"): number | null {
  for (let v = Math.max(QR_MIN_VERSION, minVersion); v <= QR_MAX_VERSION; v++) if (byteCapacity(v, level) >= byteLength) return v;
  return null;
}

// ---------------------------------------------------------------- GF(256) and Reed-Solomon

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

/** Generator polynomial of the given degree, highest coefficient first (the leading 1 is implied). */
export function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

/** The error correction codewords for `data` (the remainder of the division by the generator). */
export function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}

// ---------------------------------------------------------------- codewords

function utf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

/** Byte-mode data codewords, terminated and padded to the version's capacity. */
export function dataCodewords(bytes: readonly number[], version: number, level: QrLevel = "L"): number[] {
  const capacityBits = dataCapacity(version, level) * 8;
  const bits: number[] = [];
  const put = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacityBits - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((n, b) => (n << 1) | b, 0));
  for (let pad = 0xec; out.length < capacityBits / 8; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Splits data into blocks, adds error correction and interleaves, as the symbol stores them. */
export function interleave(data: readonly number[], version: number, level: QrLevel = "L"): number[] {
  const { ec: ecLen, data: sizes } = blocksOf(version, level);
  const divisor = rsDivisor(ecLen);
  const blocks: { data: number[]; ec: number[] }[] = [];
  let k = 0;
  for (const len of sizes) {
    const d = data.slice(k, k + len);
    k += len;
    blocks.push({ data: d, ec: rsRemainder(d, divisor) });
  }
  const out: number[] = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

/** The block each stored codeword belongs to, how many of a block are for correction, and how many wrong codewords one block can bear: for a picture that covers a part of the code. */
export function qrBlocks(version: number, level: QrLevel): { blockOf: number[]; ec: number; bears: number } {
  const { ec, data } = blocksOf(version, level), blockOf: number[] = [];
  for (let i = 0; i < Math.max(...data); i++) data.forEach((len, b) => { if (i < len) blockOf.push(b); });
  for (let i = 0; i < ec; i++) data.forEach((_, b) => { blockOf.push(b); });
  return { blockOf, ec, bears: Math.floor(ec / 2) };
}

// ---------------------------------------------------------------- matrix

const LEVEL_BITS: Record<QrLevel, number> = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

/** 15-bit format information for a level and a mask (BCH(15,5), XOR 0x5412). */
export function formatBits(mask: number, level: QrLevel = "L"): number {
  const data = (LEVEL_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
}

/** 18-bit version information (versions 7 and up; BCH(18,6)). */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | (rem & 0xfff);
}

const bit = (x: number, i: number) => ((x >>> i) & 1) !== 0;

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
export const maskAt = (mask: number, x: number, y: number) => MASKS[mask](x, y);

class Grid {
  readonly size: number;
  readonly modules: boolean[][];
  readonly fn: boolean[][];
  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fn = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }
  set(x: number, y: number, dark: boolean) { this.modules[y][x] = dark; this.fn[y][x] = true; }

  drawFunctionPatterns() {
    const { size } = this;
    for (let i = 0; i < size; i++) { this.set(6, i, i % 2 === 0); this.set(i, 6, i % 2 === 0); }
    this.finder(3, 3); this.finder(size - 4, 3); this.finder(3, size - 4);
    const pos = ALIGNMENT[this.version];
    const last = pos.length - 1;
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        this.alignment(pos[i], pos[j]);
      }
    }
    this.drawFormat(0); // reserve the area; redrawn with the chosen mask
    this.drawVersion();
  }
  finder(cx: number, cy: number) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= this.size || y >= this.size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        this.set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  alignment(cx: number, cy: number) {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  drawFormat(mask: number, level: QrLevel = "L") {
    const bits = formatBits(mask, level);
    const { size } = this;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(bits, i));
    this.set(8, 7, bit(bits, 6));
    this.set(8, 8, bit(bits, 7));
    this.set(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) this.set(size - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) this.set(8, size - 15 + i, bit(bits, i));
    this.set(8, size - 8, true); // the dark module
  }
  drawVersion() {
    if (this.version < 7) return;
    const bits = versionBits(this.version);
    for (let i = 0; i < 18; i++) {
      const a = this.size - 11 + (i % 3), b = Math.floor(i / 3);
      this.set(a, b, bit(bits, i));
      this.set(b, a, bit(bits, i));
    }
  }
  drawCodewords(data: readonly number[]) {
    const { size } = this;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!this.fn[y][x] && i < data.length * 8) {
            this.modules[y][x] = bit(data[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  }
  applyMask(mask: number) {
    for (let y = 0; y < this.size; y++) for (let x = 0; x < this.size; x++) if (!this.fn[y][x] && maskAt(mask, x, y)) this.modules[y][x] = !this.modules[y][x];
  }
}

/** The standard penalty score (rules N1 to N4): lower is easier to scan. */
export function penalty(m: readonly (readonly boolean[])[]): number {
  const size = m.length;
  let score = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    for (let i = 0; i + 7 <= size; i++) {
      const core = get(i) && !get(i + 1) && get(i + 2) && get(i + 3) && get(i + 4) && !get(i + 5) && get(i + 6);
      if (!core) continue;
      const lightBefore = [1, 2, 3, 4].every((k) => i - k < 0 || !get(i - k));
      const lightAfter = [7, 8, 9, 10].every((k) => i + k >= size || !get(i + k));
      if (lightBefore || lightAfter) score += 40;
    }
  };
  for (let y = 0; y < size; y++) line((i) => m[y][i]);
  for (let x = 0; x < size; x++) line((i) => m[i][x]);
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (const row of m) for (const c of row) if (c) dark++;
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** Encode text (UTF-8, byte mode, level L unless another is asked for). Throws when it does not fit in version 10. `mask` forces a mask (tests). */
export function encodeQr(text: string, opts: { minVersion?: number; mask?: number; level?: QrLevel } = {}): QrCode {
  const bytes = utf8(text), level = opts.level ?? "L";
  const version = pickVersion(bytes.length, opts.minVersion, level);
  if (version === null) throw new Error(`That text is too long for a QR code here (${bytes.length} bytes; at most ${byteCapacity(QR_MAX_VERSION, level)}).`);
  const codewords = interleave(dataCodewords(bytes, version, level), version, level);
  const build = (mask: number) => {
    const g = new Grid(version);
    g.drawFunctionPatterns();
    g.drawCodewords(codewords);
    g.applyMask(mask);
    g.drawFormat(mask, level);
    return g;
  };
  let best: Grid | null = null, bestMask = 0, bestScore = Infinity;
  const masks = opts.mask !== undefined ? [opts.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  for (const mask of masks) {
    const g = build(mask);
    const s = penalty(g.modules);
    if (s < bestScore) { best = g; bestMask = mask; bestScore = s; }
  }
  return { version, ...(level === "L" ? {} : { level }), size: best!.size, mask: bestMask, modules: best!.modules };
}

/** Which modules are function patterns (finders, timing, alignment, format and version areas) at a version. */
export function functionModules(version: number): boolean[][] {
  const g = new Grid(version);
  g.drawFunctionPatterns();
  return g.fn;
}

/** The dark modules as one SVG path (unit squares, row runs merged), offset by a quiet zone of `border` modules. */
export function qrPath(code: QrCode, border = 4): string {
  let d = "";
  code.modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) { x++; continue; }
      let w = 1;
      while (x + w < row.length && row[x + w]) w++;
      d += `M${x + border} ${y + border}h${w}v1h-${w}z`;
      x += w;
    }
  });
  return d;
}

/** The QR code as a crisp standalone SVG document with a quiet zone. */
export function qrSvg(code: QrCode, opts: { border?: number; title?: string; background?: string; foreground?: string } = {}): string {
  const border = opts.border ?? 4;
  const dim = code.size + border * 2;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const title = opts.title ? `<title>${esc(opts.title)}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img">${title}<rect width="${dim}" height="${dim}" fill="${opts.background ?? "#fff"}"/><path d="${qrPath(code, border)}" fill="${opts.foreground ?? "#000"}"/></svg>`;
}
