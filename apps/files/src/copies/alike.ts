// Clear out copies (Labs): whether two pictures are the same picture saved twice (smaller, or squeezed again as a JPEG), from a
// tiny drawing of each. Pure. Strict on purpose: two photos of one scene are two photos, and must never be put together.

/** A picture is drawn this many pixels square, whatever its shape; its shape is compared on its own. */
export const DRAWN = 64;
const CELLS = 32, BLOCKS = 8;

/**
 * `rgba` at `sw` by `sh` made smaller to `w` by `h`, where every pixel counts for exactly the part of it that falls in each new one.
 * A browser's own drawing skips pixels, and other ones at every size, which makes one picture look like two.
 */
export function shrinkTo(rgba: ArrayLike<number>, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 4), row = new Float32Array(w * 4);
  /** For each source line: the first new line it falls in, and how much of it does; the rest falls in the next. */
  const shares = (from: number, to: number) => {
    const first = new Int32Array(from), share = new Float32Array(from);
    for (let i = 0; i < from; i++) {
      const start = (i * to) / from, end = ((i + 1) * to) / from, at = Math.min(to - 1, Math.floor(start + 1e-9));
      first[i] = at;
      share[i] = end <= at + 1 || at + 1 >= to ? 1 : (at + 1 - start) / (end - start);
    }
    return { first, share };
  };
  const across = shares(sw, w), down = shares(sh, h), scale = (w * h) / (sw * sh);
  for (let y = 0; y < sh; y++) {
    row.fill(0);
    for (let x = 0, at = y * sw * 4; x < sw; x++, at += 4) {
      const to = (across.first[x] ?? 0) * 4, part = across.share[x] ?? 1, rest = 1 - part;
      for (let c = 0; c < 3; c++) {
        const value = rgba[at + c] ?? 0;
        row[to + c] = (row[to + c] ?? 0) + value * part;
        if (rest > 0) row[to + 4 + c] = (row[to + 4 + c] ?? 0) + value * rest;
      }
    }
    const to = (down.first[y] ?? 0) * w * 4, part = (down.share[y] ?? 1) * scale, rest = scale - part;
    for (let i = 0; i < row.length; i++) out[to + i] = (out[to + i] ?? 0) + (row[i] ?? 0) * part;
    if (rest > 1e-9 && to + w * 4 < out.length) for (let i = 0; i < row.length; i++) out[to + w * 4 + i] = (out[to + w * 4 + i] ?? 0) + (row[i] ?? 0) * rest;
  }
  return out;
}

export interface Print {
  /** The picture's own size in pixels. */
  w: number; h: number;
  /** How light each of 32 by 32 parts is, 0 to 255. */
  light: Float32Array;
  /** The same with its surroundings taken away: edges and texture, which move as soon as a camera does. */
  detail: Float32Array;
  /** The strength of `detail`. Near 0 for an empty page, which cannot be told from another empty page. */
  strength: number;
  /** The mean colour of each of 8 by 8 parts, red, green and blue. */
  colour: Float32Array;
}

export const ALIKE = {
  /** The least two details must follow each other (1 is exactly). A camera moved by one part in a hundred falls to about 0.7. */
  follow: 0.985,
  /** The most one part may differ in light: a person who moved, another number on a bill. */
  part: 15,
  /** The most the colours may differ on the whole. */
  colour: 9,
  /** The least detail worth comparing. */
  strength: 0.8,
  /** The smallest side worth comparing, in pixels: a smaller picture is an icon, and too coarse to be sure of. */
  side: 96,
};

/** `rgba` is the picture drawn at DRAWN by DRAWN on white. */
export function printOf(rgba: ArrayLike<number>, w: number, h: number): Print {
  const light = new Float32Array(CELLS * CELLS), colour = new Float32Array(BLOCKS * BLOCKS * 3), detail = new Float32Array(CELLS * CELLS);
  const inCell = (DRAWN / CELLS) ** 2, inBlock = (DRAWN / BLOCKS) ** 2;
  for (let y = 0; y < DRAWN; y++) for (let x = 0; x < DRAWN; x++) {
    const at = (y * DRAWN + x) * 4, r = rgba[at] ?? 0, g = rgba[at + 1] ?? 0, b = rgba[at + 2] ?? 0;
    const cell = Math.floor((y * CELLS) / DRAWN) * CELLS + Math.floor((x * CELLS) / DRAWN);
    const block = (Math.floor((y * BLOCKS) / DRAWN) * BLOCKS + Math.floor((x * BLOCKS) / DRAWN)) * 3;
    light[cell] = (light[cell] ?? 0) + (0.299 * r + 0.587 * g + 0.114 * b) / inCell;
    colour[block] = (colour[block] ?? 0) + r / inBlock;
    colour[block + 1] = (colour[block + 1] ?? 0) + g / inBlock;
    colour[block + 2] = (colour[block + 2] ?? 0) + b / inBlock;
  }
  let sum = 0;
  for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) {
    let around = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= CELLS || xx >= CELLS) continue;
      around += light[yy * CELLS + xx] ?? 0; n++;
    }
    const value = (light[y * CELLS + x] ?? 0) - around / n;
    detail[y * CELLS + x] = value;
    sum += value * value;
  }
  return { w, h, light, detail, strength: Math.sqrt(sum / detail.length), colour };
}

export interface Likeness { shape: boolean; follow: number; part: number; colour: number }
export function likeness(a: Print, b: Print): Likeness {
  // A small copy is a pixel off in its shape, so the smaller side says how exact the shape can be.
  const slack = Math.max(0.012, 1.5 / Math.min(a.w, a.h, b.w, b.h));
  const shape = Math.abs(Math.log((a.w * b.h) / (a.h * b.w))) <= slack;
  let dot = 0, part = 0, colour = 0;
  for (let i = 0; i < a.detail.length; i++) {
    dot += (a.detail[i] ?? 0) * (b.detail[i] ?? 0);
    part = Math.max(part, Math.abs((a.light[i] ?? 0) - (b.light[i] ?? 0)));
  }
  for (let i = 0; i < a.colour.length; i++) colour += Math.abs((a.colour[i] ?? 0) - (b.colour[i] ?? 0)) / a.colour.length;
  const both = a.strength * b.strength;
  return { shape, follow: both > 0 ? dot / a.detail.length / both : 0, part, colour };
}

export const worthComparing = (p: Print) => Math.min(p.w, p.h) >= ALIKE.side && p.strength >= ALIKE.strength;
export function alike(a: Print, b: Print): boolean {
  if (!worthComparing(a) || !worthComparing(b)) return false;
  const like = likeness(a, b);
  return like.shape && like.follow >= ALIKE.follow && like.part <= ALIKE.part && like.colour <= ALIKE.colour;
}

// A tiny drawing cannot show one other number on a bill or one other line on a screen. Pictures that pass it are drawn again, larger,
// and gone over part by part.
const CLOSE = 512, PART = 4;
/** The most one part of the larger drawing may differ. Saving a picture again moves it by about 12; another digit by 50. */
export const CLOSE_PART = 22;

/** The size both pictures are drawn at for the second look: the smaller one's shape, never larger than it is. */
export function closeSize(a: Pick<Print, "w" | "h">, b: Pick<Print, "w" | "h">): { w: number; h: number } {
  const small = a.w * a.h < b.w * b.h ? a : b, scale = Math.min(1, CLOSE / Math.max(small.w, small.h));
  return { w: Math.max(PART, Math.round(small.w * scale)), h: Math.max(PART, Math.round(small.h * scale)) };
}

/** Two drawings of one size: true when no part of them differs. A little lighter or darker all over does not count. */
export function closeAlike(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number): boolean {
  const cols = Math.floor(w / PART), rows = Math.floor(h / PART), parts = new Float32Array(cols * rows);
  let mean = 0;
  for (let y = 0; y < rows * PART; y++) for (let x = 0; x < cols * PART; x++) {
    const at = (y * w + x) * 4, part = Math.floor(y / PART) * cols + Math.floor(x / PART);
    const diff = 0.299 * ((a[at] ?? 0) - (b[at] ?? 0)) + 0.587 * ((a[at + 1] ?? 0) - (b[at + 1] ?? 0)) + 0.114 * ((a[at + 2] ?? 0) - (b[at + 2] ?? 0));
    parts[part] = (parts[part] ?? 0) + diff / PART ** 2;
    mean += diff / (rows * PART * cols * PART);
  }
  return parts.every((diff) => Math.abs(diff - mean) <= CLOSE_PART);
}

export interface PictureLimits { count: number; file: number; total: number; ms: number }
/** Up to 500 pictures of up to 10 MB each, the most Mini reads of one. */
export const PICTURE_LIMITS: PictureLimits = { count: 500, file: 10 * 1024 * 1024, total: 1024 * 1024 * 1024, ms: 120_000 };
export interface Drawing { rgba: ArrayLike<number>; /** The picture's own size. */ w: number; h: number }
export interface PictureIo {
  /** Read a picture and draw it at `w` by `h` on white. */
  draw(path: string, w: number, h: number): Promise<Drawing>;
  stopped(): boolean;
  progress?(done: number, total: number): void;
  now?(): number;
}
export interface PicturesFound<T> { sets: (T & { w: number; h: number })[][]; looked: number; /** Pictures not looked at: too big, unreadable, or past a limit. */ left: number; stopped: boolean }

/** Pictures that look the same, each set around its largest one, so that a row of near-likes never grows into one set. */
export async function alikePictures<T extends { path: string; size: number }>(files: readonly T[], io: PictureIo, limits: PictureLimits = PICTURE_LIMITS): Promise<PicturesFound<T>> {
  const now = io.now ?? (() => Date.now()), began = now();
  const seen: { file: T & { w: number; h: number }; print: Print }[] = [];
  let total = 0, looked = 0, left = 0;
  const over = () => io.stopped() || now() - began >= limits.ms;
  for (const file of files) {
    if (over() || looked >= limits.count || file.size > limits.file || total + file.size > limits.total) { left++; continue; }
    io.progress?.(looked, files.length);
    looked++; total += file.size;
    try {
      const { rgba, w, h } = await io.draw(file.path, DRAWN, DRAWN);
      seen.push({ file: { ...file, w, h }, print: printOf(rgba, w, h) });
    } catch { left++; }
  }
  seen.sort((a, b) => b.print.w * b.print.h - a.print.w * a.print.h || b.file.size - a.file.size || (a.file.path < b.file.path ? -1 : 1));
  const used = new Set<string>(), sets: PicturesFound<T>["sets"] = [];
  for (const [index, lead] of seen.entries()) {
    if (used.has(lead.file.path)) continue;
    const set = [lead.file];
    for (const other of seen.slice(index + 1)) {
      if (used.has(other.file.path) || !alike(lead.print, other.print)) continue;
      // Stopped now, a pair that has had only the first look is not called alike.
      if (io.stopped()) { left++; continue; }
      try {
        const { w, h } = closeSize(lead.print, other.print);
        const [a, b] = await Promise.all([io.draw(lead.file.path, w, h), io.draw(other.file.path, w, h)]);
        if (closeAlike(a.rgba, b.rgba, w, h)) { set.push(other.file); used.add(other.file.path); }
      } catch { /* It went away between the two looks. */ }
    }
    if (set.length > 1) sets.push(set);
  }
  return { sets, looked, left, stopped: io.stopped() };
}
