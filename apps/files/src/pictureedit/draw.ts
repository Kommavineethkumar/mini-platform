// Crop and resize a picture (Labs): everything that touches a canvas. Nothing leaves this device.
import { amountOf, EXACT_PIXELS, guessBytes, matrixOf, mimeOf, outSize, samples, SAMPLES_ACROSS, viewOf, type Dims, type Edit, type Format, type Rect } from "./model";

type Picture = CanvasImageSource;
const NO_ROOM = "This device has too little memory for a picture this large. Choose a smaller size.";

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(NO_ROOM);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx];
}
/** Memory back now rather than when the browser gets to it. */
const drop = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0; };
const written = (canvas: HTMLCanvasElement, format: Format, amount?: number) => new Promise<Blob>((ok, no) =>
  canvas.toBlob((blob) => blob?.size ? ok(blob) : no(new Error(NO_ROOM)), mimeOf(format), amount));

let can: Promise<Format[]> | undefined;
/** What this browser really writes: one it does not know comes back as a PNG. */
export const formats = (): Promise<Format[]> => can ??= (async () => {
  const [canvas] = canvasOf(1, 1), out: Format[] = [];
  for (const format of ["jpeg", "png", "webp"] as const) {
    const blob = await written(canvas, format).catch(() => undefined);
    if (blob?.type === mimeOf(format)) out.push(format);
  }
  return out;
})();

/** The longest side of the picture that is dragged on. */
const FITTED = 1600;
/** A smaller drawing of the whole picture, for the screen. Dragging works on this alone. */
export function fitted(image: Picture, dims: Dims): HTMLCanvasElement {
  const by = Math.min(1, FITTED / Math.max(dims.w, dims.h));
  const [canvas, ctx] = canvasOf(Math.max(1, Math.round(dims.w * by)), Math.max(1, Math.round(dims.h * by)));
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
/** The fitted drawing on `onto`, turned and flipped. */
export function drawView(onto: HTMLCanvasElement, small: HTMLCanvasElement, edit: Pick<Edit, "turn" | "flip">): void {
  const source = { w: small.width, h: small.height }, view = viewOf(source, edit.turn);
  onto.width = view.w; onto.height = view.h;
  const ctx = onto.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.setTransform(...matrixOf({ ...edit, crop: { x: 0, y: 0, ...view } }, source, view));
  ctx.drawImage(small, 0, 0);
}
/** Whether the part cut out lets something shine through, judged on what is on screen. `view` is the size its places are counted in. */
export function shinesThrough(drawn: HTMLCanvasElement, crop: Rect, view: Dims): boolean {
  const ctx = drawn.getContext("2d");
  if (!ctx || !drawn.width) return false;
  const k = drawn.width / view.w, x = Math.floor(crop.x * k), y = Math.floor(crop.y * k);
  const { data } = ctx.getImageData(x, y, Math.max(1, Math.round(crop.w * k)), Math.max(1, Math.round(crop.h * k)));
  for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 255) < 250) return true;
  return false;
}

/** The copy, or the part `at` of it, drawn on `ctx` with that part's corner at `x`, `y`. */
function paint(ctx: CanvasRenderingContext2D, image: Picture, source: Dims, edit: Edit, out: Dims, at: Rect, x = 0, y = 0) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, at.w, at.h); ctx.clip();
  // A JPEG has no transparency: what shone through gets white, not black.
  if (edit.format === "jpeg") { ctx.fillStyle = "white"; ctx.fillRect(x, y, at.w, at.h); }
  const [a, b, c, d, e, f] = matrixOf(edit, source, out);
  ctx.setTransform(a, b, c, d, e - at.x + x, f - at.y + y);
  ctx.drawImage(image, 0, 0, source.w, source.h);
  ctx.restore();
}

/** The copy itself, at its full size. */
export async function makeCopy(image: Picture, source: Dims, edit: Edit): Promise<Blob> {
  const out = outSize(edit.crop, edit.size), [canvas, ctx] = canvasOf(out.w, out.h);
  try {
    paint(ctx, image, source, edit, out, { x: 0, y: 0, ...out });
    const blob = await written(canvas, edit.format, amountOf(edit.quality));
    if (blob.type !== mimeOf(edit.format)) throw new Error("This device can't write that kind of picture. Choose another one.");
    return blob;
  } finally { drop(canvas); }
}

export interface Weight { bytes: number; /** The copy itself, when it was small enough to make at once. */ copy?: Blob }
/** How many bytes the copy takes: made for real while it is small, else judged from places all over it. */
export async function weigh(image: Picture, source: Dims, edit: Edit): Promise<Weight> {
  const out = outSize(edit.crop, edit.size);
  if (out.w * out.h <= EXACT_PIXELS) { const copy = await makeCopy(image, source, edit); return { bytes: copy.size, copy }; }
  const n = SAMPLES_ACROSS, places = samples(out), { w, h } = places[0] ?? { w: 1, h: 1 }, [canvas, ctx] = canvasOf(w * n, h * n);
  try {
    for (const [i, at] of places.entries()) paint(ctx, image, source, edit, out, at, (i % n) * w, Math.floor(i / n) * h);
    return { bytes: guessBytes((await written(canvas, edit.format, amountOf(edit.quality))).size, w * h * n * n, out) };
  } finally { drop(canvas); }
}
