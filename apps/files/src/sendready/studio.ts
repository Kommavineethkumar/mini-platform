// Pictures ready to send (Labs): a picture drawn again on this device, on one canvas at a time. It is opened without the note
// that says how it is turned, because browsers do not agree on following it, and turned here.
import type { Kind } from "./blocks";
import { ReadyProblem, tooManyDots, type Draw, type OutKind } from "./make";
import { flatColours, seeThrough, sideways, uprightTransform } from "./turn";

const canvasOf = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ReadyProblem("There was not enough memory to draw it.");
  return { canvas, ctx };
};
/** Given back now rather than when the browser gets to it: many large pictures are drawn one after another. */
const drop = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0; };
const SAMPLE = 160;

const written = (canvas: HTMLCanvasElement, kind: OutKind, quality: number) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, `image/${kind}`, quality));
let webp: Promise<boolean> | undefined;
/** Whether this browser can write WebP. One that can't writes a PNG in its place. */
export function writesWebp(): Promise<boolean> {
  webp ??= (async () => { try { return (await written(canvasOf(2, 2).canvas, "webp", 0.8))?.type === "image/webp"; } catch { return false; } })();
  return webp;
}

const CANT_OPEN: Partial<Record<Kind, string>> = { heic: "Mini can't open this kind of photo (HEIC) on this computer. Save it as a JPEG first.", avif: "Mini can't open this kind of picture (AVIF) on this computer. Save it as a JPEG first." };

export const draw: Draw = async (bytes, kind, turn) => {
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${kind}` })); }
  catch { throw new ReadyProblem(CANT_OPEN[kind] ?? "The file may be damaged: Mini can't draw it."); }
  const swap = sideways(turn), w = swap ? picture.height : picture.width, h = swap ? picture.width : picture.height;
  if (tooManyDots(w, h)) { picture.close(); throw new ReadyProblem("It is too large for Files to draw again."); }
  const small = canvasOf(SAMPLE, SAMPLE);
  // Dots picked out, not blended: blending would invent colours a screenshot does not have.
  small.ctx.imageSmoothingEnabled = false;
  small.ctx.drawImage(picture, 0, 0, SAMPLE, SAMPLE);
  const sample = small.ctx.getImageData(0, 0, SAMPLE, SAMPLE).data, clear = kind !== "jpeg" && seeThrough(sample), flat = flatColours(sample);
  drop(small.canvas);

  // The last size drawn is kept while only the quality changes.
  let last: { w: number; h: number; white: boolean; canvas: HTMLCanvasElement } | undefined;
  const paint = (tw: number, th: number, white: boolean): HTMLCanvasElement => {
    if (last?.w === tw && last.h === th && last.white === white) return last.canvas;
    if (last) drop(last.canvas);
    last = undefined;
    // Halved until it is near the size: one big step would leave out dots and make edges ragged.
    let from: ImageBitmap | HTMLCanvasElement = picture;
    const aw = swap ? th : tw, ah = swap ? tw : th;
    while (from.width >= aw * 2 && from.height >= ah * 2) {
      const half: ReturnType<typeof canvasOf> = canvasOf(Math.ceil(from.width / 2), Math.ceil(from.height / 2));
      half.ctx.imageSmoothingQuality = "high";
      half.ctx.drawImage(from, 0, 0, half.canvas.width, half.canvas.height);
      if (from instanceof HTMLCanvasElement) drop(from);
      from = half.canvas;
    }
    const { canvas, ctx } = canvasOf(tw, th);
    if (white) { ctx.fillStyle = "white"; ctx.fillRect(0, 0, tw, th); }
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(...uprightTransform(turn, tw, th));
    ctx.drawImage(from, 0, 0, aw, ah);
    if (from instanceof HTMLCanvasElement) drop(from);
    last = { w: tw, h: th, white, canvas };
    return canvas;
  };
  return {
    w, h, clear, flat,
    async write(tw, th, as, quality) {
      const blob = await written(paint(tw, th, as === "jpeg"), as, quality);
      if (!blob || blob.type !== `image/${as}`) throw new ReadyProblem("There was not enough memory to save it again.");
      return new Uint8Array(await blob.arrayBuffer());
    },
    close() { picture.close(); if (last) drop(last.canvas); last = undefined; },
  };
};
