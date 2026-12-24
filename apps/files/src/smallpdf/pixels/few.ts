// Make a PDF smaller (Labs): a page of print in a few colours. The paper becomes one colour, which is what takes the grain of a
// scanner away, and the rest are chosen so a blue signature stays blue and a red stamp red. Pure.
import type { Raster } from "./raster";

export interface Few { /** One number for each dot. */ dots: Uint8Array; w: number; h: number; /** `parts` bytes for each colour. */ colours: Uint8Array; parts: 1 | 3; /** So much of what has a colour lost it: red ink that came out grey. */ faded: number; /** The part of the picture that has a colour. */ strong: number }

const BITS = 5, CUT = 8 - BITS, SIDE = 1 << BITS;

/** The colour most of it has, and how far its grain goes. */
export function paperOf({ data, parts }: Raster): { colour: number[]; grain: number; share: number } {
  const counts = new Uint32Array(parts === 1 ? 256 : SIDE ** 3), step = parts * Math.max(1, Math.floor(data.length / parts / 400_000));
  let n = 0;
  for (let i = 0; i < data.length; i += step, n++) counts[parts === 1 ? data[i] : ((data[i] >> CUT) << (2 * BITS)) | ((data[i + 1] >> CUT) << BITS) | (data[i + 2] >> CUT)]++;
  let best = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
  let colour = parts === 1 ? [best] : [best >> (2 * BITS), (best >> BITS) & (SIDE - 1), best & (SIDE - 1)].map((v) => (v << CUT) + (1 << (CUT - 1)));
  let grain = 0, near = 0;
  // Twice: once to find its middle, once to measure around it.
  for (let turn = 0; turn < 2; turn++) {
    const sums = [0, 0, 0];
    let square = 0;
    near = 0;
    for (let i = 0; i < data.length; i += step) {
      let far = 0;
      for (let p = 0; p < parts; p++) far = Math.max(far, Math.abs(data[i + p] - colour[p]));
      if (far > 20) continue;
      near++;
      for (let p = 0; p < parts; p++) { sums[p] += data[i + p]; square += (data[i + p] - colour[p]) ** 2; }
    }
    colour = colour.map((_, p) => sums[p] / Math.max(1, near));
    grain = Math.sqrt(square / Math.max(1, near * parts));
  }
  return { colour, grain, share: near / Math.max(1, n) };
}

/** Looks at the picture once, and then gives it in at most as many colours as asked for, the first of them the paper. */
export function inFew(raster: Raster, paper = paperOf(raster)): (most: number) => Few {
  const { data, w, h, parts } = raster, band = Math.min(26, Math.max(paper.grain < 0.7 ? 0 : 6, paper.grain * 3.2 + 2)), [pr, pg = 0, pb = 0] = paper.colour;
  // Which shade each dot has: 0 is paper, the rest are counted from 1.
  const bins = parts === 1 ? 256 : SIDE ** 3, count = new Float64Array(bins), sums = new Float64Array(bins * parts), shade = new Uint16Array(w * h);
  for (let i = 0, k = 0; k < shade.length; i += parts, k++) {
    if (Math.abs(data[i] - pr) <= band && (parts === 1 || (Math.abs(data[i + 1] - pg) <= band && Math.abs(data[i + 2] - pb) <= band))) continue;
    const bin = parts === 1 ? data[i] : ((data[i] >> CUT) << (2 * BITS)) | ((data[i + 1] >> CUT) << BITS) | (data[i + 2] >> CUT);
    shade[k] = bin + 1;
    count[bin]++;
    sums[bin * parts] += data[i];
    if (parts === 3) { sums[bin * 3 + 1] += data[i + 1]; sums[bin * 3 + 2] += data[i + 2]; }
  }
  // Each shade that is there, with its middle. A little of something counts for more than its share: a stamp is small.
  const seen: { bin: number; at: number[]; weight: number; n: number }[] = [];
  for (let bin = 0; bin < bins; bin++) if (count[bin]) seen.push({ bin, at: Array.from({ length: parts }, (_, p) => sums[bin * parts + p] / count[bin]), weight: count[bin] ** 0.7, n: count[bin] });
  const far = (a: readonly number[], b: readonly number[]) => { let d = 0; for (let p = 0; p < parts; p++) d += (a[p] - b[p]) ** 2; return d; };

  return (most) => {
    let middles: number[][] = [paper.colour];
    const nearest = seen.map((s) => far(s.at, paper.colour)), of = new Uint8Array(seen.length);
    while (middles.length < most) {
      let next = -1, gain = 40;
      for (let i = 0; i < seen.length; i++) if (nearest[i] > (paper.grain < 0.7 ? 1 : 60) && nearest[i] * seen[i].weight > gain) { gain = nearest[i] * seen[i].weight; next = i; }
      if (next < 0) break;
      const { at } = seen[next];
      middles.push([...at]);
      for (let i = 0; i < seen.length; i++) nearest[i] = Math.min(nearest[i], far(seen[i].at, at));
    }
    for (let turn = 0; turn < 8; turn++) {
      const total = middles.map(() => [0, 0, 0, 0]);
      let moved = false;
      for (let i = 0; i < seen.length; i++) {
        const { at, weight } = seen[i];
        let best = 0, least = Infinity;
        for (let m = 0; m < middles.length; m++) { const d = far(at, middles[m]); if (d < least) { least = d; best = m; } }
        if (of[i] !== best) moved = true;
        of[i] = best;
        for (let p = 0; p < parts; p++) total[best][p] += at[p] * weight;
        total[best][3] += weight;
      }
      // The paper keeps its own.
      middles = middles.map((at, m) => (m && total[m][3] ? at.map((_, p) => total[m][p] / total[m][3]) : at));
      if (!moved) break;
    }
    const home = new Uint8Array(bins + 1), dots = new Uint8Array(w * h);
    for (let i = 0; i < seen.length; i++) home[seen[i].bin + 1] = of[i];
    for (let k = 0; k < dots.length; k++) dots[k] = home[shade[k]];
    let bright = 0, faded = 0;
    for (let i = 0; i < seen.length && parts === 3; i++) {
      const { at, n } = seen[i], was = tint(at, paper.colour);
      if (Math.max(...was) - Math.min(...was) <= 48) continue;
      const now = tint(middles[of[i]], paper.colour);
      bright += n;
      if (Math.max(...was.map((v, p) => Math.abs(v - now[p]))) > 30) faded += n;
    }
    return { dots, w, h, parts, faded: bright > dots.length * 0.0004 ? faded / bright : 0, strong: bright / Math.max(1, dots.length), colours: Uint8Array.from(middles.flatMap((at) => at.map((v) => Math.round(Math.min(255, Math.max(0, v)))))) };
  };
}

/** Its colour alone, without how light it is, and without the paper's own. */
function tint(at: readonly number[], paper: readonly number[]): number[] {
  const off = at.map((v, p) => v - paper[p]), middle = off.reduce((sum, v) => sum + v, 0) / off.length;
  return off.map((v) => v - middle);
}

/** Rows of dots packed at 1, 2, 4 or 8 bits each. */
export function packDots(dots: Uint8Array, w: number, h: number, deep: 1 | 2 | 4 | 8): Uint8Array {
  if (deep === 8) return dots;
  const stride = Math.ceil((w * deep) / 8), out = new Uint8Array(stride * h), each = 8 / deep;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * stride + Math.floor(x / each)] |= dots[y * w + x] << (8 - deep - (x % each) * deep);
  return out;
}
export const deepFor = (colours: number): 1 | 2 | 4 | 8 => colours <= 2 ? 1 : colours <= 4 ? 2 : colours <= 16 ? 4 : 8;
