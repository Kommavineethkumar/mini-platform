// Join and split PDFs (Labs): the part that needs a browser. Pages become small pictures, and a picture file becomes a page.
// Nothing leaves this device and nothing is written.
import type { OpenPicture } from "./build";
import type { Dots, Screen } from "./images";
import { paintPage, type PaintWatch } from "./paint";
import { type Lib, type OpenPdf, PageProblem, seenSize } from "./pdf";
import { pictureAsItIs, pictureOnPage, pictureShape } from "./picture";

/** The longest side of a page drawn small, in dots: sharp at the larger size on a dense screen. */
const LONG = 720;
/** The longest side of a picture that had to be drawn again: about 300 dots to an inch on A4. */
const AGAIN = 3600;

export interface Thumb { url: string; words: string; partial: boolean; blank?: true }

const canvasOf = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w)); canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PageProblem("There was not enough memory to draw it.");
  return { canvas, ctx };
};
const packed = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob>((ok, no) => canvas.toBlob((blob) => blob ? ok(blob) : no(new PageProblem("There was not enough memory to draw it.")), type, quality));
/** The memory is given back now rather than when the browser gets to it: hundreds of pages are drawn one after another. */
const drop = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0; };

const screen: Screen = {
  async jpeg(bytes, w, h) {
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }), long = Math.max(w, h);
    return createImageBitmap(blob, long > 1200 ? { resizeWidth: Math.round(w * 1000 / long), resizeHeight: Math.round(h * 1000 / long), resizeQuality: "medium", imageOrientation: "none" } : { imageOrientation: "none" });
  },
  dots({ rgba, w, h }: Dots) {
    const { canvas, ctx } = canvasOf(w, h);
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    return canvas;
  },
};

export async function thumbOfPage(l: Lib, pdf: OpenPdf, at: number, watch: PaintWatch): Promise<Thumb | undefined> {
  const shape = pdf.shapes[at];
  if (!shape) return undefined;
  const { w, h } = seenSize(shape), k = LONG / Math.max(w, h), { canvas, ctx } = canvasOf(w * k, h * k);
  try {
    const { words, partial, blank } = await paintPage(l, pdf, at, ctx, w * k, screen, watch);
    if (!watch.go()) return undefined;
    return { url: URL.createObjectURL(await packed(canvas, "image/jpeg", .82)), words, partial, ...(blank ? { blank } : {}) };
  } finally { drop(canvas); }
}

const opened = async (bytes: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])), img = new Image();
  try {
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = no; img.src = url; });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("no size");
    return img;
  } catch { throw new PageProblem("Mini can't draw this picture on this computer. Save it as a JPEG first."); }
  finally { URL.revokeObjectURL(url); }
};

/** A picture file as a page, with the small picture of that page. */
export async function openPicture(bytes: Uint8Array): Promise<{ picture: OpenPicture; thumb: Thumb }> {
  const img = await opened(bytes), w = img.naturalWidth, h = img.naturalHeight;
  let picture = pictureAsItIs(bytes);
  if (!picture) {
    const k = Math.min(1, AGAIN / Math.max(w, h)), { canvas, ctx } = canvasOf(w * k, h * k);
    // A see-through picture is on white, as on paper.
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const size = { w: canvas.width, h: canvas.height };
    try { picture = pictureOnPage("jpeg", new Uint8Array(await (await packed(canvas, "image/jpeg", .92)).arrayBuffer()), size.w, size.h); } finally { drop(canvas); }
  }
  const seen = seenSize(pictureShape(picture)), k = LONG / Math.max(seen.w, seen.h), { canvas, ctx } = canvasOf(seen.w * k, seen.h * k);
  const { width, height, box = { x: 0, y: 0, w: width, h: height } } = picture.page, side = picture.rotate % 180 !== 0;
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  // The browser already stands it upright, so only its place on the page follows the turn; that place is always in the middle.
  const bw = (side ? box.h : box.w) * k, bh = (side ? box.w : box.h) * k;
  ctx.drawImage(img, (canvas.width - bw) / 2, (canvas.height - bh) / 2, bw, bh);
  try { return { picture, thumb: { url: URL.createObjectURL(await packed(canvas, "image/jpeg", .82)), words: "", partial: false } }; } finally { drop(canvas); }
}
