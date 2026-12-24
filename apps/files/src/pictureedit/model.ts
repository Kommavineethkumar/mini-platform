// Crop and resize a picture (Labs, labsPictureEdit): what an edit is, and the arithmetic of it. Pure: no imports of the host and
// none of the page. Everything is in pixels of the original, as it stands after turning and flipping ("the view").
import { nextFreeName } from "../core";

export interface Dims { w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Turn = 0 | 90 | 180 | 270;
export type Shape = "free" | "square" | "4:3" | "16:9" | "original";
export type Format = "jpeg" | "png" | "webp";
export type Quality = "small" | "balanced" | "best";
/** How large the copy is: as cut out, or by its longest side, its width or its height. The other side always follows. */
export type Size = { by: "original" } | { by: "long" | "width" | "height"; px: number };
export interface Edit {
  /** Clockwise, before the flip. */
  turn: Turn;
  /** Left and right changed over. */
  flip: boolean;
  crop: Rect;
  shape: Shape;
  /** 4:3 and 16:9 standing upright: 3:4 and 9:16. */
  tall: boolean;
  size: Size;
  format: Format;
  quality: Quality;
}

export const WEB = 1600;
export const SMALL = 800;
/** The least a crop keeps on each side. */
export const LEAST = 16;

const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
const least = (side: number, wanted = LEAST) => Math.max(1, Math.min(side, Math.round(wanted)));

/** The whole picture once it is turned. */
export const viewOf = (source: Dims, turn: Turn): Dims => turn % 180 ? { w: source.h, h: source.w } : { w: source.w, h: source.h };
export const wholeOf = (view: Dims): Rect => ({ x: 0, y: 0, w: view.w, h: view.h });
export const isWhole = (edit: Edit, source: Dims): boolean => {
  const view = viewOf(source, edit.turn), c = edit.crop;
  return c.x === 0 && c.y === 0 && c.w === view.w && c.h === view.h;
};

export const startEdit = (source: Dims, format: Format): Edit => ({
  turn: 0, flip: false, crop: wholeOf(source), shape: "free", tall: source.h > source.w, size: { by: "original" }, format, quality: "balanced",
});
const RATIOS = { square: 1, "4:3": 4 / 3, "16:9": 16 / 9 } as const;
/** Width over height that the crop is held to, or nothing. */
export function ratioOf(edit: Pick<Edit, "shape" | "tall">, view: Dims): number | undefined {
  if (edit.shape === "free") return undefined;
  if (edit.shape === "original") return view.w / view.h;
  const ratio = RATIOS[edit.shape];
  return edit.tall ? 1 / ratio : ratio;
}

/** The largest rectangle of `ratio` within `room`. */
function largest(room: Dims, ratio: number): Dims {
  const w = Math.min(room.w, room.h * ratio);
  return { w: clamp(Math.round(w), 1, room.w), h: clamp(Math.round(w / ratio), 1, room.h) };
}
/** `size` around the middle of `rect`, moved inside the picture. */
function around(rect: Rect, size: Dims, view: Dims): Rect {
  return { x: clamp(Math.round(rect.x + (rect.w - size.w) / 2), 0, view.w - size.w), y: clamp(Math.round(rect.y + (rect.h - size.h) / 2), 0, view.h - size.h), ...size };
}

/** Another shape: the crop keeps its middle and about its size, and a crop as large as the picture allows stays as large as it can be. */
export function setShape(edit: Edit, source: Dims, shape: Shape, tall?: boolean): Edit {
  const view = viewOf(source, edit.turn), next = { ...edit, shape, tall: tall ?? view.h > view.w }, ratio = ratioOf(next, view);
  if (ratio === undefined) return next;
  const most = largest(view, ratio), part = Math.min(1, Math.max(edit.crop.w / view.w, edit.crop.h / view.h));
  if (part === 1) return { ...next, crop: around(edit.crop, most, view) };
  const w = clamp(Math.round(most.w * part), Math.min(most.w, LEAST), most.w);
  return { ...next, crop: around(edit.crop, { w, h: clamp(Math.round(w / ratio), 1, most.h) }, view) };
}

const turned = (turn: Turn, by: number): Turn => (((turn + by) % 360 + 360) % 360) as Turn;
const swapSize = (size: Size): Size => size.by === "width" ? { by: "height", px: size.px } : size.by === "height" ? { by: "width", px: size.px } : size;
/** A quarter turn of what is on screen, the crop with it. `way` 1 is to the right. */
export function turnEdit(edit: Edit, source: Dims, way: 1 | -1): Edit {
  const view = viewOf(source, edit.turn), c = edit.crop;
  const crop = way === 1 ? { x: view.h - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: view.w - c.x - c.w, w: c.h, h: c.w };
  // The flip comes last, so under one the picture itself turns the other way.
  return { ...edit, turn: turned(edit.turn, edit.flip ? -90 * way : 90 * way), crop, tall: !edit.tall, size: swapSize(edit.size) };
}
export function flipEdit(edit: Edit, source: Dims): Edit {
  const view = viewOf(source, edit.turn);
  return { ...edit, flip: !edit.flip, crop: { ...edit.crop, x: view.w - edit.crop.x - edit.crop.w } };
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function moveCrop(from: Rect, dx: number, dy: number, view: Dims): Rect {
  return { ...from, x: clamp(Math.round(from.x + dx), 0, view.w - from.w), y: clamp(Math.round(from.y + dy), 0, view.h - from.h) };
}

/** The crop `from` with one handle pulled by `dx`, `dy`. The side or corner across from it stays where it is, and a held shape is kept. */
export function pullCrop(from: Rect, at: Handle, dx: number, dy: number, view: Dims, ratio?: number, smallest = LEAST): Rect {
  const west = at.includes("w"), north = at.includes("n"), across = west || at.includes("e"), down = north || at.includes("s");
  const right = from.x + from.w, bottom = from.y + from.h;
  // What each side may grow to, away from the side that stays.
  const roomW = west ? right : view.w - from.x, roomH = north ? bottom : view.h - from.y;
  const leastW = least(view.w, smallest), leastH = least(view.h, smallest);
  if (ratio === undefined) {
    const w = across ? clamp(Math.round(from.w + (west ? -dx : dx)), leastW, roomW) : from.w;
    const h = down ? clamp(Math.round(from.h + (north ? -dy : dy)), leastH, roomH) : from.h;
    return { x: west ? right - w : from.x, y: north ? bottom - h : from.y, w, h };
  }
  const wantW = across ? from.w + (west ? -dx : dx) : 0, wantH = down ? from.h + (north ? -dy : dy) : 0;
  const most = largest({ w: across ? roomW : view.w, h: down ? roomH : view.h }, ratio);
  const w = clamp(Math.round(Math.max(wantW, wantH * ratio)), Math.min(most.w, Math.max(leastW, Math.ceil(leastH * ratio))), most.w);
  const h = w === most.w ? most.h : clamp(Math.round(w / ratio), 1, most.h);
  const x = west ? right - w : across ? from.x : clamp(Math.round(from.x + (from.w - w) / 2), 0, view.w - w);
  const y = north ? bottom - h : down ? from.y : clamp(Math.round(from.y + (from.h - h) / 2), 0, view.h - h);
  return { x, y, w, h };
}

/** Wider or narrower, taller or shorter, from the keyboard: the top left stays while there is room, and gives way when there is none. */
export function growCrop(from: Rect, dw: number, dh: number, view: Dims, ratio?: number, smallest = LEAST): Rect {
  return typeCrop(from, dw && dh ? { w: from.w + dw, h: from.h + dh } : dw ? { w: from.w + dw } : { h: from.h + dh }, view, ratio, smallest);
}

/** The crop with one of its numbers typed. A held shape moves the other side along. */
export function typeCrop(from: Rect, set: Partial<Rect>, view: Dims, ratio?: number, smallest = LEAST): Rect {
  let { w, h } = from;
  const leastW = least(view.w, smallest), leastH = least(view.h, smallest);
  if (set.w !== undefined || set.h !== undefined) {
    if (ratio === undefined) { w = clamp(Math.round(set.w ?? w), leastW, view.w); h = clamp(Math.round(set.h ?? h), leastH, view.h); }
    else {
      const most = largest(view, ratio);
      w = clamp(Math.round(set.w ?? (set.h ?? h) * ratio), Math.min(most.w, Math.max(leastW, Math.ceil(leastH * ratio))), most.w);
      h = w === most.w ? most.h : clamp(Math.round(set.w === undefined && set.h !== undefined ? set.h : w / ratio), 1, most.h);
    }
  }
  return { x: clamp(Math.round(set.x ?? from.x), 0, view.w - w), y: clamp(Math.round(set.y ?? from.y), 0, view.h - h), w, h };
}

/** The pixels of the copy. Never more than were cut out: a picture made larger only gets blurred. */
export function outSize(crop: Rect, size: Size): Dims {
  const by = size.by === "original" ? 1 : size.px / (size.by === "width" ? crop.w : size.by === "height" ? crop.h : Math.max(crop.w, crop.h));
  if (!(by < 1)) return { w: crop.w, h: crop.h };
  const w = crop.w * by, h = crop.h * by;
  return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
}

/** From a point of the original to a point of the copy, as a canvas transform takes it: a, b, c, d, e, f. */
export function matrixOf(edit: Pick<Edit, "turn" | "flip" | "crop">, source: Dims, out: Dims): [number, number, number, number, number, number] {
  // The turn: where the original's own x and y directions point, and where its corner lands.
  const [xx, xy, yx, yy, x0, y0] = edit.turn === 90 ? [0, 1, -1, 0, source.h, 0] : edit.turn === 180 ? [-1, 0, 0, -1, source.w, source.h] : edit.turn === 270 ? [0, -1, 1, 0, 0, source.w] : [1, 0, 0, 1, 0, 0];
  const side = edit.flip ? -1 : 1, shift = edit.flip ? viewOf(source, edit.turn).w : 0;
  const sx = out.w / edit.crop.w, sy = out.h / edit.crop.h;
  const plain = (v: number) => v === 0 ? 0 : v;
  return [plain(xx * side * sx), plain(xy * sy), plain(yx * side * sx), plain(yy * sy), plain((x0 * side + shift - edit.crop.x) * sx), plain((y0 - edit.crop.y) * sy)];
}

// ---- undo inside the editor

export interface Steps { past: Edit[]; now: Edit; next: Edit[]; /** What the newest step was, so one drag or one run of arrow presses is one step. */ tag?: string }
const MOST_STEPS = 100;
export const beginSteps = (now: Edit): Steps => ({ past: [], now, next: [] });
const same = (a: Edit, b: Edit) => JSON.stringify(a) === JSON.stringify(b);
export function step(steps: Steps, now: Edit, tag?: string): Steps {
  if (same(steps.now, now)) return steps;
  const before = steps.past.at(-1);
  // A drag that ends where it began was no step.
  if (tag && tag === steps.tag && before) return same(before, now) ? { past: steps.past.slice(0, -1), now: before, next: [] } : { past: steps.past, now, next: [], tag };
  return { past: [...steps.past, steps.now].slice(-MOST_STEPS), now, next: [], tag };
}
export function undoStep(steps: Steps): Steps {
  const now = steps.past.at(-1);
  return now ? { past: steps.past.slice(0, -1), now, next: [steps.now, ...steps.next] } : steps;
}
export function redoStep(steps: Steps): Steps {
  const [now, ...next] = steps.next;
  return now ? { past: [...steps.past, steps.now], now, next } : steps;
}

// ---- words and names

export const FORMAT_WORDS: Record<Format, string> = { jpeg: "JPEG", png: "PNG", webp: "WebP" };
const EXTENSION: Record<Format, string> = { jpeg: "jpg", png: "png", webp: "webp" };
export const mimeOf = (format: Format) => `image/${format}`;
export const amountOf = (quality: Quality): number => quality === "small" ? 0.6 : quality === "balanced" ? 0.8 : 0.93;

/** What a copy is saved as before the person says: as the original is, when this browser can write that. */
export function firstFormat(type: string, clear: boolean, can: readonly Format[]): Format {
  const own = (["jpeg", "png", "webp"] as const).find((f) => mimeOf(f) === type) ?? (type === "image/avif" && !clear ? "jpeg" : "png");
  return can.includes(own) ? own : clear ? "png" : "jpeg";
}

const bytesIn = (text: string) => new TextEncoder().encode(text).length;
/** Disks take 255 bytes for a name; this leaves room for " edited 123.jpg". */
const MOST_NAME_BYTES = 230;
/** "harbour.png" saved as a JPEG becomes "harbour edited.jpg". A copy of a copy does not pile the word up. */
export function editedName(name: string, format: Format): string {
  const dot = name.lastIndexOf(".");
  let stem = (dot > 0 ? name.slice(0, dot) : name).replace(/ edited(?: \d{1,6})?$/i, "").trimEnd();
  if (bytesIn(stem) > MOST_NAME_BYTES) {
    const chars = [...stem];
    while (bytesIn(chars.join("")) > MOST_NAME_BYTES) chars.pop();
    stem = chars.join("").trimEnd();
  }
  return `${stem || "Picture"} edited.${EXTENSION[format]}`;
}
export const freeName = (name: string, format: Format, taken: Iterable<string>): string => nextFreeName(editedName(name, format), taken);

export const count = (n: number) => n.toLocaleString("en-US");
export const dimsWords = ({ w, h }: Dims) => `${count(w)} × ${count(h)}`;

/** "88% smaller". Nothing while the two are about the same. */
export function changeWords(now: number, was: number): string {
  const part = Math.round((1 - now / was) * 100);
  return part >= 1 ? `${part}% smaller` : now > was * 1.01 ? "larger than the original" : "";
}

// ---- how large it will be, without writing all of it

/** A copy of up to this many pixels is written for real while the person looks on; a larger one is judged from samples. */
export const EXACT_PIXELS = 3_000_000;
const SAMPLE = 160;
export const SAMPLES_ACROSS = 5;
/** Places spread over a copy of `out` that stand for all of it, row by row. */
export function samples(out: Dims): Rect[] {
  const w = Math.min(SAMPLE, out.w), h = Math.min(SAMPLE, out.h), each = Array.from({ length: SAMPLES_ACROSS }, (_, i) => i);
  const at = (room: number, i: number) => Math.round((room * (2 * i + 1)) / (2 * SAMPLES_ACROSS));
  return each.flatMap((row) => each.map((column) => ({ x: at(out.w - w, column), y: at(out.h - h, row), w, h })));
}
export const guessBytes = (sampled: number, sampledPixels: number, out: Dims): number => Math.round((sampled / Math.max(1, sampledPixels)) * out.w * out.h);

/** A judged size as it is said: two figures, so it does not look measured. */
export function roughly(bytes: number): number {
  const unit = bytes < 1023.5 * 1024 ? 1024 : 1024 * 1024, n = bytes / unit, by = n >= 100 ? 10 : n >= 10 || unit === 1024 ? 1 : 0.1;
  return Math.max(1, Math.round(n / by)) * by * unit;
}

// ---- limits

/** Read from disk in pieces, so a picture over what Files shows can still be made smaller. */
export const MOST_BYTES = 80 * 1024 * 1024;
/** The most pixels opened: four bytes each are held while the copy is made. */
export const MOST_PIXELS = 120_000_000;
/** The longest side a drawing can have everywhere Mini runs. */
export const MOST_SIDE = 16_384;
/** What Mini writes in one go (host.fs). */
export const MOST_SAVED = 10 * 1024 * 1024;

export const tooManyPixels = (dims: Dims): string | undefined => dims.w * dims.h > MOST_PIXELS
  ? `It is ${dimsWords(dims)} pixels, ${Math.round((dims.w * dims.h) / 1e6)} million in all. Files can edit pictures of up to ${MOST_PIXELS / 1e6} million.` : undefined;
export const tooLong = (out: Dims): string | undefined => Math.max(out.w, out.h) > MOST_SIDE
  ? `The copy can be ${count(MOST_SIDE)} pixels on its longest side at most. Choose a smaller size or cut some off.` : undefined;
