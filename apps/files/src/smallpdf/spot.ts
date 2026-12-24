// Make a PDF smaller (Labs): the place on a page where a copy has to prove itself: the smallest print among what changed. Pure.

const ACROSS = 5, DOWN = 48;
/**
 * The middle of it, as shares of the page. The smaller the letters, the more often a line goes from light to dark on its way.
 * Where nothing that changed is print, it is what changed the most.
 */
export function busiest(was: Uint8ClampedArray, now: Uint8ClampedArray, w: number, h: number): { x: number; y: number } {
  const turns = new Float64Array(ACROSS * DOWN), off = new Float64Array(ACROSS * DOWN), n = new Float64Array(ACROSS * DOWN);
  const light = (from: Uint8ClampedArray, i: number) => (from[i] * 77 + from[i + 1] * 151 + from[i + 2] * 28) >> 8;
  for (let y = 0; y < h; y += 2) {
    const row = Math.min(DOWN - 1, Math.floor((y * DOWN) / h)) * ACROSS;
    let dark = false;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, tile = row + Math.min(ACROSS - 1, Math.floor((x * ACROSS) / w)), v = light(was, i);
      // Two edges apart, so the grain of a scan does not count.
      const next: boolean = dark ? v < 195 : v < 155;
      if (next !== dark) { dark = next; turns[tile]++; }
      off[tile] += Math.abs(v - light(now, i)); n[tile]++;
    }
  }
  let print = -1, most = 0;
  for (let i = 0; i < turns.length; i++) {
    if (off[i] > n[i] * 0.6 && turns[i] > (print < 0 ? 0 : turns[print])) print = i;
    if (off[i] > off[most]) most = i;
  }
  const best = print < 0 ? most : print;
  return off[most] ? { x: ((best % ACROSS) + 0.5) / ACROSS, y: (Math.floor(best / ACROSS) + 0.5) / DOWN } : { x: 0.5, y: 0.5 };
}
