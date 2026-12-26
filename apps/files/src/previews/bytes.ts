// A picture's bytes, read through Mini and handed to an <img> as a blob address. An SVG drawn that way runs no script and
// loads nothing from outside, so it is never put into the page itself.
import { mini } from "@mini/sdk";
import { formatBytes } from "../core";
import { pathSafety, WORKSPACE } from "../policy";
import { makeQueue, MAX_PICTURE_BYTES, pictureMime, svgSaysSize } from "./pictures";

/** A reason in words, meant for the person as it is. */
export class PictureProblem extends Error { constructor(message: string, readonly retry = false) { super(message); } }

const decode = (base64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(base64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const tooBig = (size: number): string => `It is ${formatBytes(size)}, and Files can show pictures up to 10 MB.`;

/** Read a picture of this workspace. `size` is what the listing said, so one over the limit is not read at all. */
export async function readPicture(path: string, size: number | undefined, workspace: string | undefined): Promise<{ blob: Blob; measured: boolean }> {
  const type = pictureMime(path), safety = pathSafety(path);
  if (safety.blocked) throw new PictureProblem(safety.reason ?? "This path is blocked.");
  if (!type) throw new PictureProblem("Files can't show this kind of picture.");
  if (size !== undefined && size > MAX_PICTURE_BYTES) throw new PictureProblem(tooBig(size));
  const moved = () => workspace !== mini.context?.workspace;
  if (moved()) throw new PictureProblem("The workspace changed. Pick the picture again.");
  let content: string;
  try { content = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" }); }
  catch (e) {
    const { code, message } = (e ?? {}) as { code?: string; message?: string };
    if (/larger than 10 MB/i.test(message ?? "")) throw new PictureProblem("Files can show pictures up to 10 MB.");
    throw new PictureProblem(code === "not_found" ? "It is no longer in this folder." : message ? `Mini could not read it: ${message}` : "Mini could not read it.", code !== "not_found");
  }
  if (moved()) throw new PictureProblem("The workspace changed. Pick the picture again.");
  const bytes = decode(content);
  if (!bytes.length) throw new PictureProblem("The file is empty.");
  return { blob: new Blob([bytes], { type }), measured: type !== "image/svg+xml" || svgSaysSize(new TextDecoder().decode(bytes.subarray(0, 4096))) };
}

/** Thumbnails and pictures inside a page are read three at a time, so a folder of photos does not hold up the rest of Files. */
export const pictureQueue = makeQueue(3);

const THUMB_PX = 360;
/** A small copy for the grid, so many large photos are not all held at full size. A picture that is already light stays as it is. */
export async function shrink(blob: Blob): Promise<Blob> {
  if (blob.size < 200_000 || blob.type === "image/svg+xml" || typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return blob;
  const full = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, THUMB_PX / Math.max(full.width, full.height));
    if (scale === 1) return blob;
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(full.width * scale)), Math.max(1, Math.round(full.height * scale)));
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: blob.type === "image/jpeg" ? "image/jpeg" : "image/png", quality: 0.85 });
  } finally { full.close(); }
}
