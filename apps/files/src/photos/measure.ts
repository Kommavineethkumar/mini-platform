// Go through photos (Labs): how crisp a photo's edges are and whether it is much too dark, measured on its pixels. A hint for telling
// shots of one moment apart, never a decision, and never about who or what is in the photo. Pure.

export interface Measured { /** Higher is crisper. Says something only beside another shot of the same thing. */ crisp: number; dark: boolean; bright: boolean }

/** How light each pixel is, 0 to 255. */
export function greyOf(rgba: ArrayLike<number>, count: number): Uint8Array {
  const grey = new Uint8Array(count);
  for (let i = 0, at = 0; i < count; i++, at += 4) grey[i] = (77 * (rgba[at] ?? 0) + 150 * (rgba[at + 1] ?? 0) + 29 * (rgba[at + 2] ?? 0)) >> 8;
  return grey;
}

const TOP = 0.0005;
/** The step that only `TOP` of all places are steeper than, from how many places have each step. */
function steepest(counts: Uint32Array, all: number): number {
  let seen = 0;
  for (let step = counts.length - 1; step > 0; step--) { seen += counts[step] ?? 0; if (seen >= all * TOP) return step; }
  return 0;
}
/**
 * The steepest edges, across and down. A sharp shot has edges as steep as the lens allows; a hand that moved makes every edge that
 * lies across the movement shallow, so the weaker of the two directions counts for most. Grain is averaged away over two pixels first.
 */
export function crispness(grey: Uint8Array, w: number, h: number): number {
  const across = new Uint32Array(512), down = new Uint32Array(512);
  let all = 0;
  for (let y = 1; y + 2 < h; y++) for (let x = 1, at = y * w + 1; x + 2 < w; x++, at++) {
    const a = grey[at] ?? 0, b = grey[at + 1] ?? 0, c = grey[at + w] ?? 0, d = grey[at + w + 1] ?? 0;
    const right = Math.abs(b + d - a - c), below = Math.abs(c + d - a - b);
    across[right] = (across[right] ?? 0) + 1; down[below] = (down[below] ?? 0) + 1;
    all++;
  }
  const one = steepest(across, all), two = steepest(down, all);
  return Math.min(one, two) * 0.75 + Math.max(one, two) * 0.25;
}
export function measure(rgba: ArrayLike<number>, w: number, h: number): Measured {
  const grey = greyOf(rgba, w * h), counts = new Uint32Array(256);
  for (const value of grey) counts[value] = (counts[value] ?? 0) + 1;
  let below = 0, above = 0;
  for (let i = 0; i < 50; i++) below += counts[i] ?? 0;
  for (let i = 250; i < 256; i++) above += counts[i] ?? 0;
  return { crisp: crispness(grey, w, h), dark: below >= grey.length * 0.94, bright: above >= grey.length * 0.45 };
}

export type Hint = "Sharpest" | "Looks blurred" | "Very dark" | "Very bright";
/**
 * What is said beside the shots of one moment. "Sharpest" only when one stands out from the next, "Looks blurred" only for one far
 * behind the best; shots about equally sharp get no words, because there is nothing honest to say.
 */
export function hintsFor(shots: readonly (Measured | undefined)[]): (Hint | undefined)[] {
  const known = shots.filter((one) => !!one && !one.dark) as Measured[], [best = 0, next = 0] = known.map((one) => one.crisp).sort((a, b) => b - a);
  const all = shots.every((one) => !!one);
  return shots.map((one) => {
    if (!one) return undefined;
    if (one.dark) return "Very dark";
    if (known.length > 1 && all && one.crisp < best * 0.62) return "Looks blurred";
    if (known.length > 1 && all && one.crisp === best && best > next * 1.12) return "Sharpest";
    return one.bright ? "Very bright" : undefined;
  });
}
