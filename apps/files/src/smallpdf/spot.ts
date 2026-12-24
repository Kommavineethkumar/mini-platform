// Make a PDF smaller (Labs): the place on a page where the smallest print stands, which is where a copy has to prove itself. Pure.

const ACROSS = 6, DOWN = 9;
/** The middle of the part with the most changes from light to dark, as shares of the page. */
export function busiest(rgba: Uint8ClampedArray, w: number, h: number): { x: number; y: number } {
  const turns = new Float64Array(ACROSS * DOWN);
  for (let y = 0; y < h; y += 2) {
    const row = Math.min(DOWN - 1, Math.floor((y * DOWN) / h)) * ACROSS;
    let dark = false;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, light = rgba[i] * 77 + rgba[i + 1] * 151 + rgba[i + 2] * 28;
      // Two edges apart, so the grain of a scan does not count.
      const now: boolean = dark ? light < 170 * 256 : light < 120 * 256;
      if (now !== dark) { dark = now; turns[row + Math.min(ACROSS - 1, Math.floor((x * ACROSS) / w))]++; }
    }
  }
  let best = 0;
  for (let i = 1; i < turns.length; i++) if (turns[i] > turns[best]) best = i;
  return turns[best] ? { x: ((best % ACROSS) + 0.5) / ACROSS, y: (Math.floor(best / ACROSS) + 0.5) / DOWN } : { x: 0.5, y: 0.5 };
}
