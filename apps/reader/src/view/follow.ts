// Where a link inside the document lands. A destination comes from the PDF, so it is untrusted: a named one is looked up,
// an explicit one must start with a 0-based page number or a page ref, and the page must be one the document has.
// Anything else resolves to nothing rather than to a guess. No DOM here: the caller moves the view.
import type { Rotation } from "../core";
import type { PdfDocument, PdfPage } from "../pdf";

/** The longest destination name looked up; a longer one is refused without asking the engine. */
export const MAX_DEST_NAME = 2048;

/** A point on a page as fractions of its box as shown (0..1 from the left and the top). */
export interface PagePos { x?: number; y?: number }
export interface Landing { page: number; pos?: PagePos }

const isRef = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);

/** The explicit destination array a destination stands for, or null. Never throws. */
async function explicitOf(doc: PdfDocument, dest: unknown): Promise<unknown[] | null> {
  if (Array.isArray(dest)) return dest;
  if (typeof dest !== "string" || dest.length > MAX_DEST_NAME) return null;
  try {
    const found: unknown = await doc.getDestination(dest);
    return Array.isArray(found) ? found : null;
  } catch { return null; }
}

/** The 1-based page an explicit destination names, or null when its first entry is neither a page number nor a ref, the
 *  ref lookup fails, or the page is outside the document. Never throws. */
async function pageOfExplicit(doc: PdfDocument, explicit: unknown[]): Promise<number | null> {
  const first = explicit[0];
  let index: unknown;
  if (typeof first === "number") index = first;
  else if (isRef(first)) {
    try { index = await doc.getPageIndex(first); } catch { return null; }
  } else return null;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= doc.numPages) return null;
  return index + 1;
}

/** The 1-based page a destination (named or explicit) points at, or null when it cannot be resolved. */
export async function pageOfDest(doc: PdfDocument, dest: unknown): Promise<number | null> {
  const explicit = await explicitOf(doc, dest);
  return explicit ? pageOfExplicit(doc, explicit) : null;
}

/** A coordinate of the destination: a finite number, null for "the page's own edge", or undefined when it is unusable. */
function coord(explicit: unknown[], i: number): number | null | undefined {
  const v = explicit[i];
  if (v === null || v === undefined) return null;
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** The PDF point (left, top) a destination names, with null for an edge; undefined when it names no point. */
function pointOf(explicit: unknown[]): [number | null, number | null] | undefined {
  const kind = explicit[1];
  const name = isRef(kind) && typeof (kind as { name?: unknown }).name === "string" ? (kind as { name: string }).name : null;
  let left: number | null | undefined = null, top: number | null | undefined = null;
  switch (name) {
    case "XYZ": left = coord(explicit, 2); top = coord(explicit, 3); break; // the zoom (index 4) is ignored
    case "FitH": case "FitBH": top = coord(explicit, 2); break;
    case "FitV": case "FitBV": left = coord(explicit, 2); break;
    case "FitR": left = coord(explicit, 2); top = coord(explicit, 5); break; // left bottom right top: its top-left corner
    default: return undefined; // /Fit, /FitB or a kind not known
  }
  return left === undefined || top === undefined ? undefined : [left, top];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The point as fractions of the page box as shown at the reader's rotation, or undefined when it cannot be placed. */
function posOn(page: PdfPage, point: [number | null, number | null], rotation: Rotation): PagePos | undefined {
  // The page box's own left and top edges in PDF space: at rotation 0 the origin shows at (-left, top).
  const [ox, oy] = page.getViewport({ scale: 1, rotation: 0 }).convertToViewportRectangle([0, 0, 0, 0]);
  const x = point[0] ?? -ox, y = point[1] ?? oy;
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
  const [vx, vy] = vp.convertToViewportRectangle([x, y, x, y]);
  const fx = vx / vp.width, fy = vy / vp.height;
  return Number.isFinite(fx) && Number.isFinite(fy) ? { x: clamp01(fx), y: clamp01(fy) } : undefined;
}

/** Where a destination lands: its page and, when it names one, the point on it. Null when it cannot be resolved. A page
 *  that cannot be read still gives the page, with no point. */
export async function resolveDest(doc: PdfDocument, dest: unknown, rotation: Rotation): Promise<Landing | null> {
  const explicit = await explicitOf(doc, dest);
  if (!explicit) return null;
  const page = await pageOfExplicit(doc, explicit);
  if (page === null) return null;
  const point = pointOf(explicit);
  if (!point) return { page };
  try {
    const pos = posOn(await doc.getPage(page), point, rotation);
    return pos ? { page, pos } : { page };
  } catch { return { page }; }
}
