// A screenshot goes back to an agent as base64 inside a tool result, so its longest side is capped: a HiDPI or very large
// viewport would otherwise return several megabytes of pixels no model reads at full size.

/** The longest side, in image pixels, of a screenshot returned to an agent. */
export const SCREENSHOT_MAX_EDGE = 1600;

export interface Shot { mime: string; data: string; width?: number; height?: number }

/** `w`×`h` scaled down so its longest side is at most `max`, or null when it already fits. */
export function fitDimensions(w: number, h: number, max: number): { w: number; h: number } | null {
  if (!(w > 0 && h > 0) || Math.max(w, h) <= max) return null;
  const k = max / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

function decode(mime: string, data: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("the screenshot could not be decoded"));
    img.src = `data:${mime};base64,${data}`;
  });
}

/**
 * `shot` with its longest side at most `max`, re-encoded as a JPEG at `quality` (1-100) when it had to shrink. A screenshot that
 * already fits, or that cannot be decoded here, comes back as it was: the cap is best effort and never costs the agent the picture.
 */
export async function fitScreenshot(shot: Shot, quality: number, max = SCREENSHOT_MAX_EDGE): Promise<Shot> {
  if (shot.width && shot.height && Math.max(shot.width, shot.height) <= max) return shot;
  try {
    const img = await decode(shot.mime, shot.data);
    const to = fitDimensions(img.naturalWidth, img.naturalHeight, max);
    if (!to) return shot;
    const canvas = document.createElement("canvas");
    canvas.width = to.w;
    canvas.height = to.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return shot;
    ctx.drawImage(img, 0, 0, to.w, to.h);
    const url = canvas.toDataURL("image/jpeg", quality / 100);
    const prefix = "data:image/jpeg;base64,";
    if (!url.startsWith(prefix)) return shot;
    return { mime: "image/jpeg", data: url.slice(prefix.length), width: to.w, height: to.h };
  } catch {
    return shot;
  }
}
