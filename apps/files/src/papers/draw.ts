// Photos of papers to a PDF (Labs): the part that needs a browser. A photo is read through Mini, drawn on a canvas here and
// turned into pixels, and pages come back as JPEG. Nothing leaves this device and nothing is written.
import { mini } from "@mini/sdk";
import { formatBytes } from "../core";
import type { Day } from "../inside/dates";
import { photoTaken } from "../inside/photo";
import { pathSafety, WORKSPACE } from "../policy";
import type { Raster } from "./geometry";
import { MEASURE_SIDE } from "./find";
import { drawScale, flatPage, flatPageInSteps, readPhoto } from "./make";
import { bareJpeg, jpegFacts } from "./pdf";
import { MAX_PHOTO_BYTES, photoType, type Setup } from "./plan";

/** A reason in words, meant for the person as it is. */
export class PhotoProblem extends Error {}
export class Stopped extends Error {}

/** Pixels taken into memory at once, for the largest cameras. */
const MOST_PIXELS = 24_000_000;

interface Photo { img: HTMLImageElement; w: number; h: number; day?: Day; close: () => void }

async function openPhoto(path: string, name: string, size: number): Promise<Photo> {
  const type = photoType(name), safety = pathSafety(path), workspace = mini.context?.workspace;
  if (safety.blocked) throw new PhotoProblem(safety.reason ?? "This path is blocked.");
  if (!type) throw new PhotoProblem("This is not a photo.");
  if (size > MAX_PHOTO_BYTES) throw new PhotoProblem(`It is ${formatBytes(size)}. Photos up to 10 MB can go in.`);
  let content: string;
  try { content = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" }); }
  catch (e) { throw new PhotoProblem((e as { code?: string })?.code === "not_found" ? "It is no longer in this folder." : "Mini could not read it."); }
  if (workspace !== mini.context?.workspace) throw new PhotoProblem("The workspace changed.");
  const text = atob(content), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type })), img = new Image();
  try {
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("undrawable")); img.src = url; });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("undrawable");
  } catch {
    URL.revokeObjectURL(url);
    throw new PhotoProblem(/hei[cf]$/.test(type) ? "Mini can't open HEIC photos on this computer. Save it as JPEG first." : "The file may be damaged, or in a format Mini can't draw.");
  }
  // The browser turns the photo the way the camera says it was held, so its width and height are the ones a person sees.
  const day = type === "image/jpeg" ? photoTaken(bytes.subarray(0, 68 * 1024))?.day : undefined;
  return { img, w: img.naturalWidth, h: img.naturalHeight, ...(day ? { day } : {}), close: () => { img.src = ""; URL.revokeObjectURL(url); } };
}

function drawn(photo: Photo, scale: number): Raster {
  const k = Math.min(scale, Math.sqrt(MOST_PIXELS / (photo.w * photo.h))), w = Math.max(1, Math.round(photo.w * k)), h = Math.max(1, Math.round(photo.h * k));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new PhotoProblem("This photo could not be drawn.");
  ctx.imageSmoothingQuality = "high";
  // A see-through picture is on white, as on paper.
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(photo.img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  // Given back now rather than when the browser gets to it: many large photos are drawn one after another.
  canvas.width = canvas.height = 0;
  return { rgba: data, w, h };
}

function onCanvas({ rgba, w, h }: Raster): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d")?.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return canvas;
}

export interface Looked { /** The photo at MEASURE_SIDE, kept to draw pages from while the sheet is open. */ small: Raster; photo: string; quad?: Setup["quad"]; paper: boolean; day?: Day }

/** Read a photo once and see what it holds. `side`: how large a copy to keep. */
export async function lookAt(path: string, name: string, size: number, side = MEASURE_SIDE): Promise<Looked> {
  const photo = await openPhoto(path, name, size);
  try {
    const small = drawn(photo, Math.min(1, side / Math.max(photo.w, photo.h))), { quad, paper } = readPhoto(small);
    return { small, photo: onCanvas(small).toDataURL("image/jpeg", 0.82), paper, ...(quad ? { quad } : {}), ...(photo.day ? { day: photo.day } : {}) };
  } finally { photo.close(); }
}

/** A larger copy, for moving the corners with a sure hand. */
export async function lookCloser(path: string, name: string, size: number): Promise<{ small: Raster; photo: string }> {
  const photo = await openPhoto(path, name, size);
  try { const small = drawn(photo, Math.min(1, 1600 / Math.max(photo.w, photo.h))); return { small, photo: onCanvas(small).toDataURL("image/jpeg", 0.85) }; }
  finally { photo.close(); }
}

/** The page as it will be, about `pixels` large. */
export function pagePicture(small: Raster, setup: Setup, pixels: number): { url: string; w: number; h: number } | null {
  const page = flatPage(small, setup.quad, setup, pixels);
  return page && { url: onCanvas(page).toDataURL("image/jpeg", 0.85), w: page.w, h: page.h };
}

/** Lets the view draw and take presses once a slice of work has taken this long. */
const SLICE_MS = 14;
function slices(go: () => boolean): () => Promise<void> {
  let from = performance.now();
  return async () => {
    if (!go()) throw new Stopped();
    if (performance.now() - from < SLICE_MS) return;
    await new Promise<void>((ok) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); ok(); }; port2.postMessage(0); });
    if (!go()) throw new Stopped();
    from = performance.now();
  };
}

const QUALITY = [0.82, 0.7, 0.56, 0.42];

/** The finished page: straight, clean and as a JPEG of at most `most` bytes. */
export async function finishedPage(path: string, name: string, size: number, setup: Setup, most: number, go: () => boolean): Promise<{ jpeg: Uint8Array; w: number; h: number }> {
  const rest = slices(go), photo = await openPhoto(path, name, size);
  let page: Raster | null;
  try { const large = drawn(photo, drawScale(photo.w, photo.h, setup)); photo.close(); page = await flatPageInSteps(large, setup, rest); }
  finally { photo.close(); }
  if (!page) throw new PhotoProblem("Its corners do not make a page. Open it and set them again.");
  let canvas = onCanvas(page);
  page = null;
  for (let round = 0; round < 4; round++) {
    for (const quality of QUALITY) {
      await rest();
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
      const jpeg = blob && bareJpeg(new Uint8Array(await blob.arrayBuffer())), facts = jpeg && jpegFacts(jpeg);
      if (!jpeg || !facts) throw new PhotoProblem("This page could not be made.");
      if (jpeg.length <= most) { canvas.width = canvas.height = 0; return { jpeg, w: facts.w, h: facts.h }; }
    }
    // Many heavy pages: fewer pixels read better than a page full of blocks.
    const less = document.createElement("canvas");
    less.width = Math.round(canvas.width * 0.75); less.height = Math.round(canvas.height * 0.75);
    const ctx = less.getContext("2d");
    if (ctx) { ctx.imageSmoothingQuality = "high"; ctx.drawImage(canvas, 0, 0, less.width, less.height); }
    canvas.width = canvas.height = 0;
    canvas = less;
  }
  throw new PhotoProblem("The PDF would be larger than 10 MB. Leave some pages out.");
}
