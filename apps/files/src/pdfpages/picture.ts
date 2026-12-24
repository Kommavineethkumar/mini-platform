// Join and split PDFs (Labs): a picture that becomes a page. What its bytes say is read here; drawing it is draw.ts. Pure.
import { bareJpeg, jpegFacts, pageFor } from "../papers/pdf";
import { lookAt } from "../sendready/says";
import type { OpenPicture } from "./build";
import type { PageShape } from "./pdf";

/** How cameras write a turn, in degrees clockwise. The other four are mirrored too, which a page can't be. */
const TURNS: Record<number, OpenPicture["rotate"]> = { 1: 0, 3: 180, 6: 90, 8: 270 };
/** A PNG with more dots than this takes too long to pack again without loss. */
const MOST_PNG = 9_000_000;

/** The page for a picture of `w` by `h` dots, turned by `rotate`. */
export function pictureOnPage(format: OpenPicture["format"], bytes: Uint8Array, w: number, h: number, rotate: OpenPicture["rotate"] = 0): OpenPicture {
  return { kind: "picture", format, bytes, page: pageFor(w, h, "auto"), rotate };
}
/**
 * The picture as it is, when a PDF can hold it so: a JPEG goes in without being packed again, and without the place and camera
 * it was taken with. Nothing when it has to be drawn again first.
 */
export function pictureAsItIs(bytes: Uint8Array): OpenPicture | undefined {
  const says = lookAt(bytes)?.says;
  if (says?.kind === "png" && says.w && says.h && says.w * says.h <= MOST_PNG) return pictureOnPage("png", bytes, says.w, says.h);
  const facts = says?.kind === "jpeg" ? jpegFacts(bytes) : null, rotate = says && TURNS[says.turn];
  if (!facts?.w || !facts.h || rotate === undefined || (facts.parts !== 1 && facts.parts !== 3)) return undefined;
  return pictureOnPage("jpeg", bareJpeg(bytes), facts.w, facts.h, rotate);
}
export const pictureShape = ({ page, rotate }: OpenPicture): PageShape => ({ box: { x: 0, y: 0, w: page.width, h: page.height }, rotate });
