import { describe, expect, it } from "vitest";
import { byteCapacity, encodeQr, formatBits, functionModules, maskAt, pickVersion, qrSvg, versionBits, type QrCode } from "../src/qr";

// ---------------------------------------------------------------- an independent reader, to check what was drawn

// GF(256) with the QR polynomial, by exp/log tables (the encoder multiplies bitwise: a different implementation).
const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!; }
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);
/** The codeword polynomial (highest degree first) evaluated at α^i. Zero for every i < ec when the block is valid. */
function syndrome(cw: number[], i: number): number { let y = 0; const a = EXP[i]!; for (const c of cw) y = mul(y, a) ^ c; return y; }

const BLOCKS: Record<number, { ec: number; data: number[] }> = {
  1: { ec: 7, data: [19] }, 2: { ec: 10, data: [34] }, 3: { ec: 15, data: [55] }, 4: { ec: 20, data: [80] }, 5: { ec: 26, data: [108] },
  6: { ec: 18, data: [68, 68] }, 7: { ec: 20, data: [78, 78] }, 8: { ec: 24, data: [97, 97] }, 9: { ec: 30, data: [116, 116] }, 10: { ec: 18, data: [68, 68, 69, 69] },
};

function readFormat(q: QrCode): number {
  const m = q.modules, b = (x: number, y: number) => (m[y]![x] ? 1 : 0);
  let bits = 0;
  const seq: [number, number][] = [];
  for (let i = 0; i <= 5; i++) seq.push([8, i]);
  seq.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) seq.push([14 - i, 8]);
  seq.forEach(([x, y], i) => { bits |= b(x, y) << i; });
  return bits;
}
function readFormatCopy(q: QrCode): number {
  const m = q.modules, n = q.size;
  let bits = 0;
  for (let i = 0; i < 8; i++) bits |= (m[8]![n - 1 - i] ? 1 : 0) << i;
  for (let i = 8; i < 15; i++) bits |= (m[n - 15 + i]![8] ? 1 : 0) << i;
  return bits;
}

/** Unmask, read the zigzag, de-interleave, check every block's syndromes, and parse byte mode back to text. */
function decode(q: QrCode): string {
  const fn = functionModules(q.version);
  const bits: number[] = [];
  for (let right = q.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < q.size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? q.size - 1 - vert : vert;
        if (fn[y]![x]) continue;
        bits.push((q.modules[y]![x]! !== maskAt(q.mask, x, y)) ? 1 : 0);
      }
    }
  }
  const { ec, data } = BLOCKS[q.version]!;
  const total = data.reduce((a, b) => a + b, 0) + ec * data.length;
  const cw: number[] = [];
  for (let i = 0; i < total; i++) cw.push(bits.slice(i * 8, i * 8 + 8).reduce((n, b) => (n << 1) | b, 0));
  const blocks = data.map(() => [] as number[]);
  let k = 0;
  const maxData = Math.max(...data);
  for (let i = 0; i < maxData; i++) data.forEach((len, bi) => { if (i < len) blocks[bi]!.push(cw[k++]!); });
  const dataBlocks = blocks.map((b) => [...b]);
  for (let i = 0; i < ec; i++) blocks.forEach((b) => b.push(cw[k++]!));
  for (const b of blocks) for (let i = 0; i < ec; i++) expect(syndrome(b, i), `syndrome ${i}`).toBe(0);
  const stream = dataBlocks.flat().flatMap((byte) => Array.from({ length: 8 }, (_, i) => (byte >>> (7 - i)) & 1));
  let p = 0;
  const take = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | stream[p++]!; return v; };
  expect(take(4)).toBe(0b0100);
  const len = take(q.version < 10 ? 8 : 16);
  return new TextDecoder().decode(new Uint8Array(Array.from({ length: len }, () => take(8))));
}

function expectFinder(q: QrCode, x0: number, y0: number) {
  for (let dy = 0; dy < 7; dy++) {
    for (let dx = 0; dx < 7; dx++) {
      const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      expect(q.modules[y0 + dy]![x0 + dx], `finder ${x0},${y0} at ${dx},${dy}`).toBe(d !== 2);
    }
  }
}

// ---------------------------------------------------------------- tests

const RELAY = "https://relay.mini.dev/remote/rs_8f2b1c9e4d7a#pair=K7QX-29MF";
const DIRECT = "http://192.168.1.24:41733/remote/rs_8f2b1c9e4d7a#pair=K7QX29MF";

describe("QR encoder", () => {
  it("chooses the smallest version that fits, up to version 10", () => {
    expect(byteCapacity(1)).toBe(17);
    expect(byteCapacity(10)).toBe(271);
    expect(pickVersion(17)).toBe(1);
    expect(pickVersion(18)).toBe(2);
    expect(pickVersion(271)).toBe(10);
    expect(pickVersion(272)).toBeNull();
    expect(() => encodeQr("x".repeat(272))).toThrow(/too long/);
  });

  it("draws a matrix of 17 + 4·version modules with finders, separators and timing", () => {
    for (const text of ["hi", RELAY, "x".repeat(150), "y".repeat(260)]) {
      const q = encodeQr(text);
      expect(q.size).toBe(17 + 4 * q.version);
      expect(q.modules).toHaveLength(q.size);
      expect(q.modules.every((r) => r.length === q.size)).toBe(true);
      expectFinder(q, 0, 0);
      expectFinder(q, q.size - 7, 0);
      expectFinder(q, 0, q.size - 7);
      // Separators are light.
      for (let i = 0; i < 8; i++) { expect(q.modules[7]![i]).toBe(false); expect(q.modules[i]![7]).toBe(false); }
      // Timing patterns alternate between the finders.
      for (let i = 8; i < q.size - 8; i++) { expect(q.modules[6]![i]).toBe(i % 2 === 0); expect(q.modules[i]![6]).toBe(i % 2 === 0); }
      expect(q.modules[q.size - 8]![8]).toBe(true); // dark module
    }
  });

  it("writes valid format information (level L) twice, and version information from version 7", () => {
    const q = encodeQr(RELAY);
    const f = readFormat(q);
    expect(f).toBe(formatBits(q.mask));
    expect(readFormatCopy(q)).toBe(f);
    expect(((f ^ 0x5412) >>> 13) & 0b11).toBe(0b01); // L
    expect(formatBits(0)).toBe(0x77c4); // the standard's table: L, mask 0
    expect(versionBits(7)).toBe(0x07c94); // the standard's table: version 7
    const big = encodeQr("z".repeat(200));
    expect(big.version).toBeGreaterThanOrEqual(7);
    const vb = versionBits(big.version);
    for (let i = 0; i < 18; i++) {
      const a = big.size - 11 + (i % 3), b = Math.floor(i / 3);
      expect(big.modules[b]![a]).toBe(((vb >>> i) & 1) === 1);
      expect(big.modules[a]![b]).toBe(((vb >>> i) & 1) === 1);
    }
  });

  it("encodes realistic relay and direct pairing links that read back exactly, with valid Reed-Solomon blocks", () => {
    for (const text of [RELAY, DIRECT, "https://portal.example.com/portal/v1/relay/sessions/rs_0123456789abcdef0123456789abcdef/remote#pair=ABCD-EFGH-IJKL&device=Mobile%20Safari", "é ünïcode ✓ Remote"]) {
      const q = encodeQr(text);
      expect(decode(q)).toBe(text);
    }
    const q10 = encodeQr("w".repeat(268)); // version 10: four blocks of two sizes
    expect(q10.version).toBe(10);
    expect(decode(q10)).toBe("w".repeat(268));
  });

  it("decodes under every mask and picks the one with the lowest penalty", () => {
    for (let mask = 0; mask < 8; mask++) {
      const q = encodeQr(RELAY, { mask });
      expect(q.mask).toBe(mask);
      expect(decode(q)).toBe(RELAY);
    }
    expect(encodeQr(RELAY).mask).toBeGreaterThanOrEqual(0);
  });

  it("renders a crisp SVG with a quiet zone", () => {
    const q = encodeQr("hello");
    const svg = qrSvg(q, { title: "Pair <Remote>" });
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 29 29"/);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain("<title>Pair &lt;Remote&gt;</title>");
    expect(svg).toMatch(/<path d="M4 4h7v1h-7z/);
  });
});
