// Following a link. A destination's page is resolved in `../dest`; here it gets its point, placed for the rotation, and
// the other kinds of link are handed on. No DOM and no `mini` here: every side effect is one of the caller's `FollowDeps`.
import type { IntentResult } from "@mini/types";
import type { Rotation } from "../core";
import { explicitOf, isRef, pageOfExplicit } from "../dest";
import type { PdfDocument, PdfPage } from "../pdf";
import { clamp01, type PagePos } from "./layout";
import type { LinkTarget } from "./links";

export const MISSING_TARGET = "That link's target is missing";
export const LINK_COPIED = "Link copied";
export const ADDRESS_COPIED = "Address copied";

export interface Landing { page: number; pos?: PagePos }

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
  if (!point || (point[0] === null && point[1] === null)) return { page };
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
async function copyOr(deps: FollowDeps, text: string, done: string, current: () => boolean): Promise<void> {
  if (!current()) return;
  try { await deps.copy(text); } catch {
    if (current()) deps.notice(text);
    return;
  }
  if (current()) deps.toast(done);
}

/** Follows a link: a destination moves the view (or toasts that it is missing), a named action runs its command, a web
 *  link goes to the shell (copied instead when nothing opens it), a mail address is copied.
 *  Nothing the PDF holds and nothing the platform returns or throws (`getDestination`, `getPage`, `getViewport`,
 *  `openUrl`, `copy`) makes it reject. The Reader's own callbacks (`goto`, `run`, `toast`, `notice`, `rotation`, `now`)
 *  are not caught: a throw there is a Reader bug and surfaces. */
export type Follow = (target: LinkTarget) => Promise<void>;

/** A follower for one opened document; a newly opened document gets a new one, with nothing pending. */
export function makeFollower(deps: FollowDeps): Follow {
  // The newest web link's send, while it may still answer. Another web link inside its hold window is dropped, so a
  // second chooser is not stacked on one the person may still be looking at. Other kinds of link are never held back.
  let pending: { id: number; since: number } | null = null;
  let sends = 0;
  // A later mail link may copy immediately while an earlier web link is still waiting for the shell.
  let newestCopy = 0;
  const copyCurrent = (request: number) => () => request === newestCopy && deps.current();

  async function sendUrl(url: string): Promise<void> {
    const since = deps.now();
    if (pending && since - pending.since < SEND_HOLD_MS) return;
    const id = ++sends;
    const copyRequest = ++newestCopy;
    pending = { id, since };
    let r: SendResult | null;
    try { r = await deps.openUrl(url); } catch { r = null; }
    if (pending?.id === id) pending = null;
    // Too late, or for a document no longer open: the person has moved on, so nothing happens. A newer send can only
    // have replaced this one after its hold window, so "too late" covers that too (with a clock that does not go back).
    if (!deps.current() || deps.now() - since >= SEND_HOLD_MS) return;
    // Opened, or the person closed the chooser: either way they decided. Anything else gets the link to them by hand.
    if (r?.ok === true || r?.status === "cancelled") return;
    await copyOr(deps, url, LINK_COPIED, copyCurrent(copyRequest));
  }

  let newestActivation = 0;
  return async (target) => {
    const activation = ++newestActivation;
    switch (target.kind) {
      case "dest": {
        const found = await findDest(deps.doc, target.dest);
        // A slower first link must not move the reader after a newer link or PDF has taken over.
        if (activation !== newestActivation || !deps.current()) return;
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
        await copyOr(deps, target.address, ADDRESS_COPIED, copyCurrent(++newestCopy));
    }
  };
}
