// A small reader of what was drawn, from the SVG path alone (not from the encoder's own matrix): it finds the dark squares, reads the
// mask from the format bits, undoes it, puts the blocks back in order and reads the bytes. Error correction is not needed for a clean picture.
import { functionModules, maskAt } from "@mini/kit/src/qr";

const MARGIN = 4;
/** Data codewords of each block at level L, and error correction codewords per block (ISO/IEC 18004, table 9). */
const BLOCKS: Record<number, [number, number[]]> = { 1: [7, [19]], 2: [10, [34]], 3: [15, [55]], 4: [20, [80]], 5: [26, [108]], 6: [18, [68, 68]], 7: [20, [78, 78]], 8: [24, [97, 97]], 9: [30, [116, 116]], 10: [18, [68, 68, 69, 69]] };

export function scan(svg: string): string {
  const dim = Number(/viewBox="0 0 (\d+) /.exec(svg)?.[1]), size = dim - 2 * MARGIN, version = (size - 17) / 4;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const [, x, y, w] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1/g)) for (let i = 0; i < Number(w); i++) { const row = dark[Number(y) - MARGIN]; if (!row) throw new Error("ink in the margin"); row[Number(x) - MARGIN + i] = true; }
  const at = (x: number, y: number) => dark[y]?.[x] === true;
  // Format bits 10 to 12, xor 101: the mask.
  const mask = ((at(2, 8) ? 4 : 0) | (at(3, 8) ? 2 : 0) | (at(4, 8) ? 1 : 0)) ^ 0b101;
  const fixed = functionModules(version), bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (!fixed[y]?.[x]) bits.push(at(x, y) !== maskAt(mask, x, y) ? 1 : 0);
    }
  }
  const byte = (all: number[], from: number, n = 8) => all.slice(from, from + n).reduce((v, b) => (v << 1) | b, 0);
  const [, sizes] = BLOCKS[version] ?? [0, []], blocks = sizes.map(() => [] as number[]);
  let k = 0;
  for (let i = 0; i < Math.max(...sizes); i++) for (const [b, len] of sizes.entries()) if (i < len) blocks[b]?.push(byte(bits, 8 * k++));
  const stream = blocks.flat().flatMap((v) => Array.from({ length: 8 }, (_, i) => (v >>> (7 - i)) & 1));
  if (byte(stream, 0, 4) !== 0b0100) throw new Error("not byte mode");
  const wide = version < 10 ? 8 : 16, length = byte(stream, 4, wide);
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(Array.from({ length }, (_, i) => byte(stream, 4 + wide + 8 * i))));
}
