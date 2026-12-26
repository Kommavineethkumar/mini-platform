// Reads a drawn code back from its shapes alone. Each square is looked at in its middle, as a camera's reader does, what a picture hides
// counts as wrong, and the wrong codewords are found and put right with the code's own error correction (Reed and Solomon's way).
import { functionModules, maskAt, qrBlocks, QR_LEVELS, type QrLevel } from "@mini/kit/src/qr";
import { type Drawing, MARGIN } from "../src/design";

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 0x80 ? 0x11d : 0); }
const times = (a: number, b: number): number => (a && b ? (EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0) : 0);
const over = (a: number, b: number): number => (a ? (EXP[((LOG[a] ?? 0) + 255 - (LOG[b] ?? 0)) % 255] ?? 0) : 0);
const at = (p: readonly number[], x: number): number => p.reduceRight((sum, c) => times(sum, x) ^ c, 0);

/** Puts one block right (Berlekamp and Massey, Chien, Forney), or throws when too much of it is wrong. */
function repaired(block: number[], ec: number): number[] {
  const wrong = Array.from({ length: ec }, (_, i) => block.reduce((s, c) => times(s, EXP[i] ?? 0) ^ c, 0));
  if (wrong.every((s) => !s)) return block;
  let now = [1], old = [1], length = 0, gap = 1, before = 1;
  for (let i = 0; i < ec; i++) {
    let d = wrong[i] ?? 0;
    for (let j = 1; j <= length; j++) d ^= times(now[j] ?? 0, wrong[i - j] ?? 0);
    if (!d) { gap++; continue; }
    const by = over(d, before), next = Array.from({ length: Math.max(now.length, old.length + gap) }, (_, j) => (now[j] ?? 0) ^ (j >= gap ? times(by, old[j - gap] ?? 0) : 0));
    if (2 * length <= i) { old = now; length = i + 1 - length; before = d; gap = 1; } else gap++;
    now = next;
  }
  if (length > ec / 2) throw new Error("too much of the code is hidden");
  const sum = Array.from({ length: ec }, (_, i) => now.reduce((s, c, j) => (j <= i ? s ^ times(c, wrong[i - j] ?? 0) : s), 0)), slope = now.map((c, i) => (i % 2 ? c : 0)).slice(1);
  const out = [...block];
  let found = 0;
  for (let i = 0; i < block.length; i++) {
    const x = EXP[block.length - 1 - i] ?? 0, back = over(1, x);
    if (at(now, back)) continue;
    found++; out[i] = (out[i] ?? 0) ^ times(x, over(at(sum, back), at(slope, back)));
  }
  if (found !== length) throw new Error("the code cannot be put right");
  return out;
}

/** The boxes of a path as rows of points: each starts with a move and holds straight and round pieces. */
function boxesOf(d: string): [number, number][][] {
  return d.split("M").slice(1).map((part) => {
    const all: [number, number][] = [];
    let x = 0, y = 0;
    for (const [, c, args] of `M${part}`.matchAll(/([MHVahv])([^MHVahvzZ]*)/g)) {
      const v = (args ?? "").trim().split(/[ ,]+/).map(Number), [a = 0, b = 0] = v;
      if (c === "M") { x = a; y = b; } else if (c === "H") x = a; else if (c === "V") y = a; else if (c === "h") x += a; else if (c === "v") y += a;
      else {
        // A quarter of a circle: its middle is straight beside one end and straight under or over the other.
        const [r = 0, , , , sweep = 0, dx = 0, dy = 0] = v, beside = (dx * dy > 0) === !sweep, cx = beside ? x + dx : x, cy = beside ? y : y + dy, from = Math.atan2(y - cy, x - cx);
        for (let k = 1; k < 6; k++) { const t = from + ((sweep ? 1 : -1) * k * Math.PI) / 12; all.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
        x += dx; y += dy;
      }
      all.push([x, y]);
    }
    return all;
  });
}
function within(points: readonly [number, number][], px: number, py: number): boolean {
  let odd = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i] ?? [0, 0], [bx, by] = points[j] ?? [0, 0];
    if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}

export function readDrawing(g: Drawing, size: number, framed: boolean): string {
  const off = MARGIN + (framed ? 1 : 0) + 0.5, squares = g.parts.find((p) => "d" in p && p.what === "squares"), version = (size - 17) / 4;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false)), on = (x: number, y: number) => dark[y]?.[x] === true;
  for (const points of boxesOf(squares && "d" in squares ? squares.d : "")) {
    const xs = points.map((p) => p[0] - off), ys = points.map((p) => p[1] - off);
    for (let y = Math.ceil(Math.min(...ys)); y <= Math.max(...ys); y++) for (let x = Math.ceil(Math.min(...xs)); x <= Math.max(...xs); x++) { const row = dark[y]; if (row && within(points, x + off, y + off)) row[x] = !row[x]; }
  }
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) for (let k = 0; k < 7; k++) if (on(x + k, y + 3) !== (k !== 1 && k !== 5)) throw new Error("a corner mark is not one");
  // The first five of the format bits, without the pattern that is laid over them: two for the level, three for the mask.
  const five = [0, 1, 2, 3, 4].reduce((v, x) => (v << 1) | (on(x, 8) ? 1 : 0), 0) ^ 0b10101, mask = five & 7, level = QR_LEVELS.find((l) => ({ L: 1, M: 0, Q: 3, H: 2 })[l] === five >> 3) as QrLevel;
  const fixed = functionModules(version), read: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) { const y = ((right + 1) & 2) === 0 ? size - 1 - step : step; if (!fixed[y]?.[x]) read.push(on(x, y) !== maskAt(mask, x, y) ? 1 : 0); }
  }
  const { blockOf, ec } = qrBlocks(version, level), blocks: number[][] = [];
  blockOf.forEach((b, i) => { const block = blocks[b] ?? []; blocks[b] = block; block.push(read.slice(8 * i, 8 * i + 8).reduce((v, bit) => (v << 1) | bit, 0)); });
  const stream = blocks.flatMap((b) => repaired(b, ec).slice(0, b.length - ec)).flatMap((v) => Array.from({ length: 8 }, (_, i) => (v >>> (7 - i)) & 1));
  const take = (from: number, n: number) => stream.slice(from, from + n).reduce((v, b) => (v << 1) | b, 0), wide = version < 10 ? 8 : 16, count = take(4, wide);
  if (take(0, 4) !== 0b0100) throw new Error("not byte mode");
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(Array.from({ length: count }, (_, i) => take(4 + wide + 8 * i, 8))));
}
