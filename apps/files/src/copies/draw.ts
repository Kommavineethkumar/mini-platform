// Clear out copies (Labs): a picture drawn small on this device, for alike.ts to judge. Nothing is written and nothing leaves Mini.
import { mini } from "@mini/sdk";
import { readPicture } from "../previews/bytes";
import { shrinkTo, type Drawing } from "./alike";

/** The most pixels taken into memory at once; a larger picture is halved first. */
const MOST = 16_000_000;

/** The picture at `w` by `h`, on white. `w` and `h` are no larger than the picture. */
export async function drawPicture(path: string, w: number, h: number): Promise<Drawing> {
  const { blob } = await readPicture(path, undefined, mini.context?.workspace);
  const full = await createImageBitmap(blob);
  try {
    let fw = full.width, fh = full.height;
    while (fw * fh > MOST) { fw = Math.floor(fw / 2); fh = Math.floor(fh / 2); }
    const canvas = document.createElement("canvas");
    canvas.width = fw; canvas.height = fh;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("This picture could not be drawn.");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, fw, fh);
    ctx.drawImage(full, 0, 0, fw, fh);
    const drawing = { rgba: shrinkTo(ctx.getImageData(0, 0, fw, fh).data, fw, fh, w, h), w: full.width, h: full.height };
    // Given back now rather than when the browser gets to it: many large pictures are drawn one after another.
    canvas.width = canvas.height = 0;
    return drawing;
  } finally { full.close(); }
}
