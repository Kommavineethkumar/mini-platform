// Flow BRW-22, lasso a region of the page: the rules. The person chooses "Lasso a region…" in the Browser's menu, drags a rectangle over
// the page, and picks what to do with the picture of that part: ask the Agent about it (one `ask.agent` intent, which arrives there as a
// draft the person sends, the same hand-off as the shell's Lasso picture) or copy the image. Pure: the live half is src/regionLasso.ts.
//
// Left out: "Copy text (OCR)". Reading text out of a picture on the device needs the platform's text recognition (Vision on macOS,
// Windows.Media.Ocr), which the host does not offer; the picture can still be asked about.
import { hostOf, isWebUrl } from "./url";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
export interface RegionPicture { mediaType: "image/png"; data: string }

/** A drag shorter than this on either side is a click, not a region (CSS px). */
export const MIN_REGION = 12;
/** The picture's longest side, so the Agent gets a picture it can take (src/regionLasso.ts scales it down). */
export const REGION_PICTURE_SIDE = 1600;

export const REGION_TIP = "Drag to lasso · Esc cancels";

/** A tab whose page may be pictured for the person: not private, not the agent's, a web page. */
export const canLassoRegion = (t: { url: string; private?: boolean; agent?: boolean } | null | undefined): boolean =>
  !!t && !t.private && !t.agent && isWebUrl(t.url);

/** The rectangle between two corners, whichever way it was dragged, cut to `bounds` (the page area). */
export function regionOf(a: Point, b: Point, bounds: Rect): Rect {
  const x0 = Math.max(Math.min(a.x, b.x), bounds.x), y0 = Math.max(Math.min(a.y, b.y), bounds.y);
  const x1 = Math.min(Math.max(a.x, b.x), bounds.x + bounds.w), y1 = Math.min(Math.max(a.y, b.y), bounds.y + bounds.h);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

export const bigEnough = (r: Rect): boolean => r.w >= MIN_REGION && r.h >= MIN_REGION;

/** How much of the page area the region covers, as the chip says it ("62×34%"). */
export function regionShare(r: Rect, bounds: Rect): string {
  const pct = (a: number, b: number) => (b > 0 ? Math.max(1, Math.min(100, Math.round((a / b) * 100))) : 0);
  return `${pct(r.w, bounds.w)}×${pct(r.h, bounds.h)}%`;
}

export interface RegionAsk { prompt: string; attachments: ({ kind: "image"; title: string; mediaType: string; data: string } | { kind: "text"; title: string; text: string; url: string })[] }

/** The Agent hand-off: the picture, and a line naming the page it was cut from. No prompt: the person writes the question. */
export function regionAsk(page: { url: string; title: string }, picture: RegionPicture, share: string): RegionAsk {
  const host = hostOf(page.url);
  const title = `Region · ${host || "page"} · ${share}`.slice(0, 80);
  return {
    prompt: "",
    attachments: [
      { kind: "image", title, mediaType: picture.mediaType, data: picture.data },
      { kind: "text", title: `Page · ${host || "page"}`.slice(0, 80), text: `A part of “${(page.title || host || page.url).slice(0, 160)}”, pictured as the person sees it.`, url: page.url },
    ],
  };
}
