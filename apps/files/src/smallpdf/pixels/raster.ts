// Make a PDF smaller (Labs): pictures as plain numbers, made smaller by averaging what falls into each new dot. Pure.

/** `parts`: 1 for grey, 3 for colour. One byte each, row by row, no gaps. */
export interface Raster { data: Uint8Array; w: number; h: number; parts: 1 | 3 }

/** The size with at most `most` dots along a side that had `from`: never larger, never nothing. */
export const fewer = (from: number, most: number): number => Math.max(1, Math.min(from, Math.round(most)));

/** Which new dots an old one falls into, and how much of it goes to the first. They never overlap more than two. */
function shares(from: number, to: number): { at: Int32Array; part: Float32Array } {
  const at = new Int32Array(from), part = new Float32Array(from), scale = to / from;
  for (let i = 0; i < from; i++) {
    const a = i * scale, b = (i + 1) * scale, first = Math.min(to - 1, Math.floor(a + 1e-9));
    at[i] = first;
    part[i] = first + 1 >= b || first + 1 >= to ? 1 : (first + 1 - a) / (b - a);
  }
  return { at, part };
}

/**
 * Takes a picture a few rows at a time and gives it back at `w` by `h`. With `clear` (how much of each dot shows, 0 to 255) the
 * dots that show less count less, and where nothing shows the colour beside it goes on: what hides there never bleeds in.
 */
export function shrinker(from: { w: number; h: number; parts: 1 | 3 }, w: number, h: number) {
  const { parts } = from, out = new Uint8Array(w * h * parts), across = shares(from.w, w), down = shares(from.h, h), whole = w === from.w && h === from.h;
  let sums = new Float32Array(w * parts), next = new Float32Array(w * parts), weights = new Float32Array(w), nextWeights = new Float32Array(w), line = new Float32Array(w * parts), lineWeights = new Float32Array(w), row = 0, target = 0, copied = false;
  const flush = () => {
    const to = target * w * parts;
    let last = -1;
    for (let x = 0; x < w; x++) {
      const weight = weights[x];
      if (weight > 1e-4) { for (let p = 0; p < parts; p++) out[to + x * parts + p] = sums[x * parts + p] / weight + 0.5; last = x; }
      else for (let p = 0; p < parts; p++) out[to + x * parts + p] = last >= 0 ? out[to + last * parts + p] : target ? out[to - w * parts + x * parts + p] : 255;
    }
    target++;
    [sums, next] = [next, sums]; [weights, nextWeights] = [nextWeights, weights];
    next.fill(0); nextWeights.fill(0);
  };
  return {
    /** `count` rows, as many bytes a dot as `step` says (4 for what a canvas gives). */
    rows(data: ArrayLike<number>, count: number, step: number, clear?: ArrayLike<number>): void {
      for (let r = 0; r < count && row < from.h; r++, row++) {
        const base = r * from.w * step;
        if (whole && !clear) {
          const to = row * w * parts;
          copied = true;
          if (parts === 1) for (let x = 0; x < w; x++) out[to + x] = data[base + x * step];
          else for (let x = 0, i = to, k = base; x < w; x++, i += 3, k += step) { out[i] = data[k]; out[i + 1] = data[k + 1]; out[i + 2] = data[k + 2]; }
          continue;
        }
        line.fill(0); lineWeights.fill(0);
        if (!clear) {
          const { at, part } = across, wide = from.w;
          if (parts === 1) for (let x = 0, k = base; x < wide; x++, k += step) { const to = at[x], a = part[x], v = data[k]; line[to] += v * a; if (a < 1) line[to + 1] += v * (1 - a); }
          else for (let x = 0, k = base; x < wide; x++, k += step) {
            const to = at[x] * 3, a = part[x], r = data[k], g = data[k + 1], b = data[k + 2];
            line[to] += r * a; line[to + 1] += g * a; line[to + 2] += b * a;
            if (a < 1) { const rest = 1 - a; line[to + 3] += r * rest; line[to + 4] += g * rest; line[to + 5] += b * rest; }
          }
          lineWeights.fill(wide / w);
        } else for (let x = 0, k = base; x < from.w; x++, k += step) {
          const to = across.at[x], first = across.part[x], shown = clear[r * from.w + x] / 255, a = first * shown, b = (1 - first) * shown;
          lineWeights[to] += a;
          if (parts === 1) line[to] += data[k] * a; else { line[to * 3] += data[k] * a; line[to * 3 + 1] += data[k + 1] * a; line[to * 3 + 2] += data[k + 2] * a; }
          if (b > 0) {
            lineWeights[to + 1] += b;
            if (parts === 1) line[to + 1] += data[k] * b; else { line[to * 3 + 3] += data[k] * b; line[to * 3 + 4] += data[k + 1] * b; line[to * 3 + 5] += data[k + 2] * b; }
          }
        }
        while (target < down.at[row]) flush();
        const first = down.part[row], rest = 1 - first;
        for (let i = 0; i < line.length; i++) sums[i] += line[i] * first;
        for (let i = 0; i < w; i++) weights[i] += lineWeights[i] * first;
        if (rest > 0) {
          for (let i = 0; i < line.length; i++) next[i] += line[i] * rest;
          for (let i = 0; i < w; i++) nextWeights[i] += lineWeights[i] * rest;
        }
      }
    },
    done(): Raster { while (!copied && target < h) flush(); return { data: out, w, h, parts }; },
  };
}

/** The whole picture at once. */
export function shrink(raster: Raster, w: number, h: number): Raster {
  if (w === raster.w && h === raster.h) return raster;
  const into = shrinker(raster, w, h);
  into.rows(raster.data, raster.h, raster.parts);
  return into.done();
}

/** Colour whose three parts nearly agree everywhere is only grey. */
export function greyOf({ data, w, h, parts }: Raster, slack: number): Raster | undefined {
  if (parts === 1) return undefined;
  let far = 0;
  // A few stray dots of a scan, and no more: a small red mark is still a mark.
  const most = slack ? 40 : 0;
  for (let i = 0; i < data.length; i += 3) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > slack && ++far > most) return undefined;
  if (slack === 0 && far) return undefined;
  const out = new Uint8Array(w * h);
  for (let i = 0, k = 0; k < out.length; i += 3, k++) out[k] = (data[i] * 77 + data[i + 1] * 151 + data[i + 2] * 28 + 128) >> 8;
  return { data: out, w, h, parts: 1 };
}

export const lightAt = (data: Uint8Array, i: number, parts: 1 | 3): number => parts === 1 ? data[i] : (data[i * 3] * 77 + data[i * 3 + 1] * 151 + data[i * 3 + 2] * 28) >> 8;
