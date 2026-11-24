// Following a link. A destination comes from the PDF, so it is untrusted: a named one is looked up, an explicit one must
// start with a 0-based page number or a page ref, and the page must be one the document has. Anything else resolves to
// nothing rather than to a guess. No DOM and no `mini` here: every side effect is one of the caller's `FollowDeps`.
import type { IntentResult } from "@mini/types";
import type { Rotation } from "../core";
import type { PdfDocument, PdfPage } from "../pdf";
import type { LinkTarget } from "./links";

export const MISSING_TARGET = "That link's target is missing";
export const LINK_COPIED = "Link copied";
export const ADDRESS_COPIED = "Address copied";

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

/** A coordinate of the destination: a finite number, null for "no position on this axis", or undefined when it is
 *  unusable. */
function coord(explicit: unknown[], i: number): number | null | undefined {
  const v = explicit[i];
  if (v === null || v === undefined) return null;
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** The PDF point (left, top) a destination names, with null for an axis it leaves; undefined when it names no point. */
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

/** The point as fractions of the page box as shown at the reader's rotation, with an axis left out where the
 *  destination gives no coordinate for it; undefined when it gives none, or the point cannot be placed. */
function posOn(page: PdfPage, point: [number | null, number | null], rotation: Rotation): PagePos | undefined {
  const [left, top] = point;
  if (left === null && top === null) return undefined;
  const turn = (page.rotate + rotation) % 360;
  const vp = page.getViewport({ scale: 1, rotation: turn });
  // A missing coordinate only fills its slot here; the screen axis it maps to is left out below.
  const x = left ?? 0, y = top ?? 0;
  const [vx, vy] = vp.convertToViewportRectangle([x, y, x, y]);
  const fx = vx / vp.width, fy = vy / vp.height;
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return undefined;
  // At 0 and 180 PDF x runs across the screen and PDF y down it; at 90 and 270 they swap.
  const sideways = turn === 90 || turn === 270;
  const across = sideways ? top : left, down = sideways ? left : top;
  const pos: PagePos = {};
  if (across !== null) pos.x = clamp01(fx);
  if (down !== null) pos.y = clamp01(fy);
  return pos;
}

/** A destination found in the document but not yet placed: its page and, when it names one, the PDF point on it. */
export interface Found { page: number; at?: { pdfPage: PdfPage; point: [number | null, number | null] } }

/** Looks a destination up: its page and the point it names. Null when it cannot be resolved. A page that cannot be read
 *  still gives the page, with no point. */
export async function findDest(doc: PdfDocument, dest: unknown): Promise<Found | null> {
  const explicit = await explicitOf(doc, dest);
  if (!explicit) return null;
  const page = await pageOfExplicit(doc, explicit);
  if (page === null) return null;
  let point: ReturnType<typeof pointOf>;
  // The array is the PDF's: an entry that throws when read makes the destination unusable rather than the follow reject.
  try { point = pointOf(explicit); } catch { return null; }
  if (!point) return { page };
  try { return { page, at: { pdfPage: await doc.getPage(page), point } }; } catch { return { page }; }
}

/** Where a found destination lands at a rotation. Synchronous, so the caller can read the rotation and go with no wait
 *  between. */
export function landing(found: Found, rotation: Rotation): Landing {
  const { page, at } = found;
  if (!at) return { page };
  try {
    const pos = posOn(at.pdfPage, at.point, rotation);
    return pos ? { page, pos } : { page };
  } catch { return { page }; }
}

/** What sending an intent gives back, as far as following a link reads it. */
export type SendResult = Pick<IntentResult, "ok" | "status">;

/** How long a pending web link's send holds back another web link, and how long its result is still acted on. The shell
 *  gives the person a chooser; a send that has not answered by then is taken as lost, not as still deciding. */
export const SEND_HOLD_MS = 10_000;

/** Everything following a link may do to the world, given by the caller for one opened document. */
export interface FollowDeps {
  doc: PdfDocument;
  /** Whether `doc` is still the document open: a result arriving after another opened does nothing. */
  current(): boolean;
  /** The time in ms, for the hold window. */
  now(): number;
  /** The reader's rotation now, which places a destination's point on the page as shown. Read once the destination has
   *  been found, since the reader may turn while it is looked up. */
  rotation(): Rotation;
  goto(page: number, pos?: PagePos): void;
  run(action: Extract<LinkTarget, { kind: "action" }>["action"]): void;
  /** Sends `open.url`; the shell lets the person choose where it opens. */
  openUrl(url: string): Promise<SendResult>;
  copy(text: string): Promise<void>;
  toast(text: string): void;
  /** The notice line, for text that could be neither opened nor copied, so the person can still read it. */
  notice(text: string): void;
}

/** Copies `text` and toasts `done`; if the clipboard refuses, shows the text in the notice instead. */
async function copyOr(deps: FollowDeps, text: string, done: string): Promise<void> {
  try { await deps.copy(text); } catch { deps.notice(text); return; }
  deps.toast(done);
}

/** Follows a link: a destination moves the view (or toasts that it is missing), a named action runs its command, a web
 *  link goes to the shell (copied instead when nothing opens it), a mail address is copied. Never rejects. */
export type Follow = (target: LinkTarget) => Promise<void>;

/** A follower for one opened document; a newly opened document gets a new one, with nothing pending. */
export function makeFollower(deps: FollowDeps): Follow {
  // The newest web link's send, while it may still answer. Another web link inside its hold window is dropped, so a
  // second chooser is not stacked on one the person may still be looking at. Other kinds of link are never held back.
  let pending: { id: number; since: number } | null = null;
  let sends = 0;

  async function sendUrl(url: string): Promise<void> {
    const since = deps.now();
    if (pending && since - pending.since < SEND_HOLD_MS) return;
    const id = ++sends;
    pending = { id, since };
    let r: SendResult | null;
    try { r = await deps.openUrl(url); } catch { r = null; }
    const newest = pending?.id === id;
    if (newest) pending = null;
    // Too late, replaced by a newer send, or for a document no longer open: the person has moved on, so nothing happens.
    if (!newest || !deps.current() || deps.now() - since >= SEND_HOLD_MS) return;
    // Opened, or the person closed the chooser: either way they decided. Anything else gets the link to them by hand.
    if (r?.ok === true || r?.status === "cancelled") return;
    await copyOr(deps, url, LINK_COPIED);
  }

  return async (target) => {
    switch (target.kind) {
      case "dest": {
        const found = await findDest(deps.doc, target.dest);
        if (!found) {
          deps.toast(MISSING_TARGET);
          return;
        }
        // No wait between reading the rotation and going: the point is for the page as it is drawn on landing.
        const at = landing(found, deps.rotation());
        deps.goto(at.page, at.pos);
        return;
      }
      case "action":
        deps.run(target.action);
        return;
      case "url":
        return sendUrl(target.url);
      case "mail":
        await copyOr(deps, target.address, ADDRESS_COPIED);
    }
  };
}
