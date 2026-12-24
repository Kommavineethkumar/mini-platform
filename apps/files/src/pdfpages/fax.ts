// Join and split PDFs (Labs): black and white scans the way office scanners pack them (CCITT group 4, ITU-T T.6), so that a scan
// can be seen before it is turned. Pure.

// How long a run is, by its bits: 0 to 63 in order, then 64 to 1728 in steps of 64.
const WHITE = "00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100"
  + " 11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011";
const BLACK = "0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111"
  + " 0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101";
/** 1792 to 2560, for either colour. */
const LONG = "00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111";
/** How the next change lies to the one above it: this many dots off, or one of the two others. */
const PASS = 100, ACROSS = 101;
const MODES: [string, number][] = [["1", 0], ["011", 1], ["010", -1], ["001", ACROSS], ["0001", PASS], ["000011", 2], ["000010", -2], ["0000011", 3], ["0000010", -3]];

/** Bits and their number in one: a leading 1 keeps the zeros in front. */
const keyOf = (bits: string) => Number.parseInt(`1${bits}`, 2);
const runs = (words: string) => new Map([...words.split(" ").map((bits, i): [number, number] => [keyOf(bits), i < 64 ? i : (i - 63) * 64]), ...LONG.split(" ").map((bits, i): [number, number] => [keyOf(bits), 1792 + i * 64])]);
let tables: { modes: Map<number, number>; white: Map<number, number>; black: Map<number, number> } | undefined;

/** Rows of bits, 1 for white. What is broken off or wrong ends the picture there and leaves the rest white. */
export function unfax(data: Uint8Array, columns: number, rows: number): Uint8Array {
  tables ??= { modes: new Map(MODES.map(([bits, mode]) => [keyOf(bits), mode])), white: runs(WHITE), black: runs(BLACK) };
  const { modes, white, black } = tables, row = Math.ceil(columns / 8), out = new Uint8Array(row * rows).fill(255), end = data.length * 8;
  let at = 0;
  const word = (table: Map<number, number>, most: number): number | undefined => {
    let key = 1;
    for (let n = 0; n < most && at < end; n++) {
      key = key * 2 + (((data[at >> 3] ?? 0) >> (7 - (at & 7))) & 1);
      at++;
      const got = table.get(key);
      if (got !== undefined) return got;
    }
    return undefined;
  };
  const run = (dark: boolean): number | undefined => { let all = 0; for (;;) { const got = word(dark ? black : white, 13); if (got === undefined) return undefined; all += got; if (got < 64) return all; } };
  // Where the colour changes in the row above, and in this one.
  let above: number[] = [];
  for (let y = 0; y < rows; y++) {
    const here: number[] = [];
    let from = 0, dark = false, i = 0;
    const paint = (to: number) => { if (dark) for (let x = from; x < to; x++) { const b = y * row + (x >> 3); out[b] = (out[b] ?? 0) & ~(128 >> (x & 7)); } };
    while (from < columns) {
      // The first change above, past this place, to the other colour: above, white turns dark at even places in the list.
      while (i > 0 && (above[i - 1] ?? columns) > from) i--;
      while (i < above.length && ((above[i] ?? columns) <= from && !(from === 0 && here.length === 0 && above[i] === 0) || (i % 2 === 1) !== dark)) i++;
      const first = above[i] ?? columns, mode = word(modes, 7);
      if (mode === undefined) return out;
      if (mode === PASS) { const to = above[i + 1] ?? columns; paint(to); from = to; continue; }
      if (mode === ACROSS) {
        for (let n = 0; n < 2; n++) { const long = run(dark); if (long === undefined) return out; const to = Math.min(columns, from + long); paint(to); from = to; here.push(to); dark = !dark; }
        continue;
      }
      const to = Math.max(from, Math.min(columns, first + mode));
      paint(to); from = to; here.push(to); dark = !dark;
    }
    above = here;
  }
  return out;
}
