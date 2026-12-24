// Make a PDF smaller (Labs): writes a page of two colours the way fax machines do (CCITT Group 4), which every PDF reader
// knows. A page of text comes to a tenth of what a photo of it weighs. Pure.

const table = (text: string): string[] => text.trim().split(/\s+/);
const WHITE = table(`00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100`);
const WHITE_LONG = table(`11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011`);
const BLACK = table(`0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111`);
const BLACK_LONG = table(`0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101`);
const LONGER = table(`00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111`);
const code = (text: string): [bits: number, length: number] => [Number.parseInt(text, 2), text.length];
const SHORT = [WHITE.map(code), BLACK.map(code)], LONG = [[...WHITE_LONG, ...LONGER].map(code), [...BLACK_LONG, ...LONGER].map(code)];
/** How far the edge lies from the one above it, 3 to the left up to 3 to the right. */
const NEAR = table("0000010 000010 010 1 011 000011 0000011").map(code), PASS = code("0001"), ACROSS = code("001"), END = code("000000000001");

/** `bits`: eight dots a byte, each row beginning at a whole byte, 1 for ink. */
export function writeFax(bits: Uint8Array, w: number, h: number): Uint8Array {
  let out = new Uint8Array(4096 + (bits.length >> 3)), used = 0, held = 0, count = 0;
  const send = ([value, n]: [number, number]) => {
    held = (held << n) | value; count += n;
    while (count >= 8) { if (used === out.length) { const more = new Uint8Array(out.length * 2); more.set(out); out = more; } out[used++] = held >>> (count - 8); count -= 8; }
    held &= (1 << count) - 1;
  };
  const run = (colour: 0 | 1, n: number) => {
    for (; n >= 2624; n -= 2560) send(LONG[colour][39]);
    if (n >= 64) { send(LONG[colour][(n >> 6) - 1]); n &= 63; }
    send(SHORT[colour][n]);
  };
  const stride = (w + 7) >> 3;
  // Where each row changes colour, white first. The row before the first is white.
  let above = new Int32Array(w + 4).fill(w), here = new Int32Array(w + 4), edges = 0;
  for (let y = 0; y < h; y++) {
    const from = y * stride;
    edges = 0;
    for (let x = 0, was = 0; x < w;) {
      const byte = bits[from + (x >> 3)];
      // Eight alike at once: most of a page is paper.
      if (!(x & 7) && byte === (was ? 255 : 0)) { x += 8; continue; }
      const now = (byte >> (7 - (x & 7))) & 1;
      if (now !== was) { here[edges++] = x; was = now; }
      x++;
    }
    here[edges] = here[edges + 1] = here[edges + 2] = w;
    let at = -1, colour: 0 | 1 = 0, i = 0, k = 0;
    while (at < w) {
      // The next edge above that begins the other colour, right of where we are.
      while (k > 0 && above[k - 1] > at) k--;
      while (above[k] <= at && above[k] < w || (k & 1) !== colour && above[k] < w) k++;
      const b1 = above[k], b2 = b1 < w ? above[k + 1] : w, a1 = here[i];
      if (b2 < a1) { send(PASS); at = b2; continue; }
      const off = a1 - b1;
      if (off >= -3 && off <= 3) { send(NEAR[off + 3]); at = a1; colour = colour ? 0 : 1; i++; }
      else {
        const a2 = here[i + 1];
        send(ACROSS);
        run(colour, a1 - Math.max(0, at)); run(colour ? 0 : 1, a2 - a1);
        at = a2; i += 2;
      }
    }
    [above, here] = [here, above];
  }
  send(END); send(END);
  if (count) send([0, 8 - count]);
  return out.slice(0, used);
}
