// Decode and resize images when an attachment or bot picture is selected.
import {
  BOT_PICTURE_SIDE, COMPACT_IMAGE_BYTES, IMAGE_ERRORS, MAX_BOT_PICTURE_BYTES, MAX_IMAGE_BYTES,
  MAX_HEIC_BYTES, MAX_IMAGE_SIDE, isHeic, isImageType, normType, toBase64, type ImageData, type ImageType,
} from "./images";

async function blobBase64(b: Blob): Promise<string> {
  return toBase64(new Uint8Array(await b.arrayBuffer()));
}

type Surface = { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; toBlob: (type: string, quality?: number) => Promise<Blob | null> };

function surface(w: number, h: number): Surface | undefined {
  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext("2d");
      return ctx ? { ctx, toBlob: (type, quality) => c.convertToBlob({ type, quality }) } : undefined;
    }
    if (typeof document === "undefined") return undefined;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    return ctx ? { ctx, toBlob: (type, quality) => new Promise((res) => c.toBlob((b) => res(b), type, quality)) } : undefined;
  } catch {
    return undefined;
  }
}

async function decode(file: Blob): Promise<ImageBitmap | undefined> {
  if (typeof createImageBitmap !== "function") return undefined;
  try {
    return await createImageBitmap(file);
  } catch {
    return undefined;
  }
}

/** Re-encoding steps, tried in order until the image is light enough: the same type, then JPEG, then smaller JPEG. */
const LADDER: { side: number; as?: ImageType; quality?: number }[] = [
  { side: MAX_IMAGE_SIDE },
  { side: MAX_IMAGE_SIDE, as: "image/jpeg", quality: 0.85 },
  { side: 1280, as: "image/jpeg", quality: 0.78 },
  { side: 1024, as: "image/jpeg", quality: 0.7 },
];

/** Scale down and encode along `LADDER`; the lightest result. Undefined without a canvas. */
async function reencode(bmp: ImageBitmap, type: ImageType): Promise<{ blob: Blob; type: ImageType } | undefined> {
  const encode = async (side: number, as: ImageType, quality?: number) => {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height, 1));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const s = surface(w, h);
    if (!s) return undefined;
    if (as === "image/jpeg") {
      s.ctx.fillStyle = "#fff"; // JPEG has no transparency: a transparent screenshot must not turn black
      s.ctx.fillRect(0, 0, w, h);
    }
    s.ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await s.toBlob(as, quality).catch(() => null);
    return blob && blob.size > 0 ? { blob, type: isImageType(blob.type) ? blob.type : as } : undefined;
  };
  let best: { blob: Blob; type: ImageType } | undefined;
  for (const step of LADDER) {
    const out = await encode(step.side, step.as ?? type, step.as ? step.quality : type === "image/png" ? undefined : 0.86);
    if (!out) return best;
    if (!best || out.blob.size < best.blob.size) best = out;
    if (best.blob.size <= COMPACT_IMAGE_BYTES) break;
  }
  return best;
}

/** A HEIC photo: drawn by the system, then always written again as a JPEG (it is never sent or kept as HEIC). */
async function readHeic(file: Blob): Promise<ImageData> {
  if (file.size > MAX_HEIC_BYTES) throw new Error(IMAGE_ERRORS.heicTooBig);
  const bmp = await decode(file);
  if (!bmp) throw new Error(IMAGE_ERRORS.heic);
  try {
    const out = await reencode(bmp, "image/jpeg");
    if (!out) throw new Error(IMAGE_ERRORS.heic);
    if (out.blob.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_ERRORS.tooBig);
    return { mediaType: out.type, data: await blobBase64(out.blob) };
  } finally {
    bmp.close?.();
  }
}

/**
 * A file the person gave us, ready to send: GIFs as they are (animation would be lost), other images scaled to fit
 * `MAX_IMAGE_SIDE` and re-encoded when they are big. Rejects with plain words when it cannot be sent.
 */
export async function readImage(file: Blob & { name?: string }): Promise<ImageData> {
  if (isHeic(file)) return readHeic(file);
  const type = normType(file.type || "");
  if (!isImageType(type)) throw new Error(IMAGE_ERRORS.type);
  const raw = async (): Promise<ImageData> => {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(type === "image/gif" ? IMAGE_ERRORS.gifTooBig : IMAGE_ERRORS.tooBig);
    try {
      return { mediaType: type, data: await blobBase64(file) };
    } catch {
      throw new Error(IMAGE_ERRORS.unreadable);
    }
  };
  if (type === "image/gif") return raw();
  const bmp = await decode(file);
  if (!bmp) return raw(); // this browser cannot draw it: sent as it is when it is small enough
  try {
    const long = Math.max(bmp.width, bmp.height) > MAX_IMAGE_SIDE;
    if (!long && file.size <= COMPACT_IMAGE_BYTES) return raw();
    const out = await reencode(bmp, type);
    if (!out) return raw();
    if (!long && out.blob.size >= file.size) return raw(); // re-encoding did not help
    if (out.blob.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_ERRORS.tooBig);
    return { mediaType: out.type, data: await blobBase64(out.blob) };
  } finally {
    bmp.close?.();
  }
}

/** How a bot's picture is encoded, tried in order until it is light enough: WebP (keeps transparency), then JPEG, then smaller. */
const PICTURE_LADDER: { side: number; as: ImageType; quality: number }[] = [
  { side: BOT_PICTURE_SIDE, as: "image/webp", quality: 0.86 },
  { side: BOT_PICTURE_SIDE, as: "image/jpeg", quality: 0.82 },
  { side: 128, as: "image/jpeg", quality: 0.78 },
  { side: 96, as: "image/jpeg", quality: 0.7 },
];

/**
 * A file the person picked as a bot's picture, as a data URL ready to store and show: the square in its middle, scaled
 * down to `BOT_PICTURE_SIDE` (never up) and no heavier than `MAX_BOT_PICTURE_BYTES`. An animated GIF becomes its first
 * frame. Rejects with plain words when the file cannot be used; a browser that cannot draw it cannot make it small,
 * so nothing is stored as it came.
 */
export async function readBotPicture(file: Blob): Promise<string> {
  if (!isImageType(normType(file.type || ""))) throw new Error(IMAGE_ERRORS.pictureType);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_ERRORS.pictureTooBig);
  const bmp = await decode(file);
  if (!bmp) throw new Error(IMAGE_ERRORS.unreadable);
  try {
    const from = Math.max(1, Math.min(bmp.width, bmp.height));
    const left = Math.floor((bmp.width - from) / 2);
    const top = Math.floor((bmp.height - from) / 2);
    for (const step of PICTURE_LADDER) {
      const side = Math.min(step.side, from);
      const s = surface(side, side);
      if (!s) throw new Error(IMAGE_ERRORS.unreadable);
      if (step.as === "image/jpeg") {
        s.ctx.fillStyle = "#fff"; // JPEG has no transparency: a cut-out picture must not turn black
        s.ctx.fillRect(0, 0, side, side);
      }
      s.ctx.drawImage(bmp, left, top, from, from, 0, 0, side, side);
      const blob = await s.toBlob(step.as, step.quality).catch(() => null);
      if (!blob || blob.size === 0 || blob.size > MAX_BOT_PICTURE_BYTES) continue;
      // A browser that cannot write the type asked for writes PNG instead and says so on the blob.
      const type = isImageType(blob.type) ? blob.type : step.as;
      return `data:${type};base64,${await blobBase64(blob)}`;
    }
    throw new Error(IMAGE_ERRORS.pictureHeavy);
  } finally {
    bmp.close?.();
  }
}
