// Pictures ready to send (Labs): how a stored picture is turned to stand upright. Pure.

/** Whether standing up swaps its width and its height. */
export const sideways = (turn: number): boolean => turn >= 5 && turn <= 8;
/** The canvas transform that draws a stored picture upright on a canvas of `w` by `h` (the upright size). Turns are numbered 1 to 8 as cameras write them. */
export function uprightTransform(turn: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (turn) {
    case 2: return [-1, 0, 0, 1, w, 0];
    case 3: return [-1, 0, 0, -1, w, h];
    case 4: return [1, 0, 0, -1, 0, h];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, w, 0];
    case 7: return [0, -1, -1, 0, w, h];
    case 8: return [0, -1, 1, 0, 0, h];
    default: return [1, 0, 0, 1, 0, 0];
  }
}
/** Few colours that cover most of a sample: a screenshot or a logo, not a photo. See-through dots are not counted. */
export function flatColours(rgba: Uint8ClampedArray): boolean {
  const seen = new Map<number, number>();
  let all = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) < 8) continue;
    const colour = ((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0);
    seen.set(colour, (seen.get(colour) ?? 0) + 1); all++;
  }
  const most = [...seen.values()].sort((a, b) => b - a).slice(0, 16).reduce((n, count) => n + count, 0);
  return all > 0 && most >= all * 0.6;
}
export const seeThrough = (rgba: Uint8ClampedArray): boolean => { for (let i = 3; i < rgba.length; i += 4) if ((rgba[i] ?? 255) < 250) return true; return false; };
