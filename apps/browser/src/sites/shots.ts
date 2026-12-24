// Pictures of a page before and after a save, and what is different in them (./diff). Taken only while the Editor listens, of the
// page being built, and kept in memory until the next ones; nothing is written anywhere.
import { wv } from "../webview";
import { type Box, type Px, type Region, regionOf, spotIn, viewOf } from "./diff";

/** The width that is compared: enough for a word that changed. */
const SMALL = 480;
/** The widest picture that goes to the Editor. */
const SHOWN = 720;

export interface Shot { image: HTMLImageElement; px: Px; /** The page's own place and width when it was taken. */ width: number }
/** Two pictures of the same place, as data addresses. `all`: they are of the page's top, because most of it is different. */
export interface Picture { before: string; after: string; w: number; h: number; all: boolean; /** Where in them the change is, in parts of them. */ spot?: Box }

const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const x = c.getContext("2d", { willReadFrequently: true });
  return x && [c, x];
};

/** The whole page, or what is in sight of a very long one. Null where the engine gives no picture, as of a page it does not draw now. */
export async function shoot(wvId: string, long: boolean): Promise<Shot | null> {
  const r = await wv.capture(wvId, { format: "png", ...(long ? {} : { area: "fullPage" as const }) }).catch(() => null);
  const src = r?.dataUrl ?? (r?.data ? `data:${r.mime || "image/png"};base64,${r.data}` : r?.png ? `data:image/png;base64,${r.png}` : null);
  if (!src) return null;
  const image = new Image();
  image.src = src;
  try { await image.decode(); } catch { return null; }
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const scale = Math.min(1, SMALL / image.naturalWidth), at = canvas(image.naturalWidth * scale, image.naturalHeight * scale);
  if (!at) return null;
  at[1].drawImage(image, 0, 0, at[0].width, at[0].height);
  return { image, px: { w: at[0].width, h: at[0].height, data: at[1].getImageData(0, 0, at[0].width, at[0].height).data }, width: image.naturalWidth };
}

export type Seen = { region: Region | "all"; before: Shot; after: Shot };
/** What is different, null when nothing is. `again`: a second picture after, for what moves by itself. */
export function seenIn(before: Shot, after: Shot, again: Shot | null): Seen | null {
  const region = regionOf(before.px, after.px, again?.px ?? null);
  return region && { region, before, after };
}

/** Where on the page, in parts of its width: what the ring is drawn round. */
export const placeOf = (s: Seen): { x: number; y: number; w: number; h: number } | null => {
  if (s.region === "all") return null;
  const { x, y, w, now } = s.region, by = s.after.px.w;
  return { x: x / by, y: y / by, w: w / by, h: Math.max(now, 1) / by };
};

export function pictureOf(s: Seen): Picture | null {
  const scale = s.after.image.naturalWidth / s.after.px.w, box = viewOf(s.region, s.after.px, Math.min(s.before.image.naturalHeight, s.after.image.naturalHeight), scale);
  const cut = (shot: Shot): string | null => {
    const out = Math.min(1, SHOWN / box.w), at = canvas(box.w * out, box.h * out);
    if (!at) return null;
    at[1].drawImage(shot.image, box.x, box.y, box.w, box.h, 0, 0, at[0].width, at[0].height);
    return at[0].toDataURL("image/jpeg", 0.85);
  };
  const before = cut(s.before), after = cut(s.after), spot = spotIn(s.region, box, scale);
  return before && after ? { before, after, w: Math.round(box.w), h: Math.round(box.h), all: s.region === "all", ...(spot ? { spot } : {}) } : null;
}
