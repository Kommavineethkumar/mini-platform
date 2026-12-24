// Make a PDF smaller (Labs): a JPEG opened by the browser and handed on a band at a time, so a page of nine million dots is
// never held twice. Works in a worker and out of one.
import type { OpenJpeg } from "./crunch";

const BAND = 256;
const canvasOf = (w: number, h: number): OffscreenCanvas | HTMLCanvasElement => {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  return canvas;
};

export const openJpeg: OpenJpeg = async (bytes, w, h, band) => {
  const picture = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
  const canvas = canvasOf(w, Math.min(BAND, h)), ctx = canvas.getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  try {
    if (!ctx || picture.width !== w || picture.height !== h) throw new Error("It did not open as it should.");
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < h; y += BAND) {
      const count = Math.min(BAND, h - y);
      ctx.drawImage(picture, 0, y, w, count, 0, 0, w, count);
      band(ctx.getImageData(0, 0, w, count).data, count);
    }
  } finally { picture.close(); canvas.width = canvas.height = 0; }
};
