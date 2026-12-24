// The small copy of a picture a collection's card keeps (collections.ts). Whatever came off a page is decoded and drawn again here, so
// what is stored is always a JPEG this app made, of a bounded size, and never a page's own bytes.
import { PICTURE_SIZE_MAX, readPictureData } from "./core/collections";
import { base64Bytes } from "./core/pageImage";
import { downscale, encodeJpeg } from "./thumbs";

export interface SmallPicture { data: string; w: number; h: number }
/** Width and quality, tried in order until the copy fits. A card is at most about 280 pixels wide, so 560 is sharp on a dense screen. */
const LADDER = [[560, 0.74], [480, 0.66], [400, 0.58], [320, 0.5], [220, 0.42]] as const;
/** A tall picture is measured by its height, or a strip of a page would be stored thousands of pixels long. */
const TALLEST = 900;

export async function smallPicture(dataUrl: string): Promise<SmallPicture | null> {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(dataUrl.slice(0, 40));
  if (!m || typeof createImageBitmap !== "function") return null;
  let src: ImageBitmap;
  try { src = await createImageBitmap(new Blob([base64Bytes(dataUrl.slice(m[0].length))], { type: m[1] })); } catch { return null; }
  if (!src.width || !src.height) return null;
  const most = Math.max(1, Math.min(LADDER[0][0], src.width, Math.round((TALLEST * src.width) / src.height)));
  const base = await downscale(src, most);
  try {
    for (const [width, quality] of LADDER) {
      const w = Math.min(width, base.width), data = readPictureData(await encodeJpeg(base, w, quality));
      if (data && data.length <= PICTURE_SIZE_MAX) return { data, w, h: Math.max(1, Math.round((base.height * w) / base.width)) };
    }
    return null;
  } catch { return null; } finally {
    if (base !== src) (base as ImageBitmap).close?.();
    src.close?.();
  }
}
