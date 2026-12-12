// Pins as places in the Reader, the light (design hub sidebar.html#places: "click the pin: you land exactly there, with the
// paragraph lit", and "Works for Notes (a heading), Editor (a line) and PDFs (a page and rectangle) the same way"; queue row
// 12 "Gravity, with Pins as places"). The Browser (apps/browser/src/core/place.ts), Notes (apps/notes/src/placeLight.ts) and
// the Editor (apps/editor/src/placeLight.ts) light the place gone back to; this is the same moment for a pinned PDF.
//
// A PDF spot is where the view was (place.ts `PdfSpot`), and nothing was pointed at. So the spot now also keeps a rectangle
// on one page when the person had words selected in the page view as they kept it (`PdfSpot.lit`): the box round the
// selection on the page it starts on, as fractions of that page's box, with the view's rotation then. With Gravity on, going
// back to such a spot in the document as it was lights that rectangle for `PLACE_LIT_MS`, then fades it. Never when the
// document changed under the spot (the page moved, so the box may not hold the words), never in the reading view, never when
// the page is turned another way now, never for a spot with no rectangle (only the top of the view), and gone at once under
// reduced motion. It only shows: no text, selection, view or storage changes, and it ends early as soon as the person presses
// a key, clicks, touches or turns the wheel in the Reader, and at once when Gravity goes off.
//
// The switch is a core setting the Reader cannot read: the shell says `labs.gravity {on}` to Reader frames
// (ui/shell/src/frame/gravityBrowser.ts), as it does to the Browser, Notes, Schedule and the Editor.
import type { Rotation } from "./core";
import type { PdfSpot, Resolved } from "./place";

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in ui/shell/src/frame/gravityBrowser.ts). */
export const GRAVITY_COMMAND = "labs.gravity";
/** How long the rectangle stays lit after going back to a place, before it fades (ms; the Browser's, Notes' and the Editor's). */
export const PLACE_LIT_MS = 2400;
/** How long the fade takes (none under reduced motion: it just goes). */
export const PLACE_LIT_FADE_MS = 600;

let on = false;
const subs = new Set<(on: boolean) => void>();

/** Whether the shell said Gravity is on. */
export const gravityLab = {
  get on(): boolean { return on; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    for (const fn of [...subs]) fn(on);
  },
  subscribe(fn: (on: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `labs.gravity` command; returns a function that stops it. Safe to call before the handshake. */
export function watchGravity(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== GRAVITY_COMMAND) return;
    gravityLab.set((cmd.args as { on?: unknown } | undefined)?.on === true);
  });
}

/** A rectangle on one page: fractions of the page's box (0..1 from its left and top), as drawn at rotation `rot`. */
export interface PageRect { page: number; x: number; y: number; w: number; h: number; rot: Rotation }

/** A box on screen (client pixels). */
export interface Box { left: number; top: number; width: number; height: number }

/** A rectangle smaller than this share of the page each way is a stray click, not words pointed at. */
const MIN_SIDE = 0.002;
const ROTS: readonly Rotation[] = [0, 90, 180, 270];
const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

/** Is `v` a rectangle this version wrote (anything else read back from storage is ignored). */
export function isPageRect(v: unknown): v is PageRect {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Partial<PageRect>;
  return Number.isInteger(r.page) && (r.page as number) >= 1 && unit(r.x) && unit(r.y) && unit(r.w) && unit(r.h)
    && (r.w as number) >= MIN_SIDE && (r.h as number) >= MIN_SIDE && (r.x as number) + (r.w as number) <= 1.000001
    && (r.y as number) + (r.h as number) <= 1.000001 && ROTS.includes(r.rot as Rotation);
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/**
 * The rectangle round `rects` (a selection's boxes on screen) on the page drawn in `page`, as fractions of it: each box clipped
 * to the page, then their bounding box. Null when nothing is left on the page, when it is too small to be words, or when it is
 * not on screen in `pane` (a selection scrolled away is not where the person is).
 */
export function rectOnPage(rects: readonly Box[], page: Box, pageNo: number, rot: Rotation, pane?: Box | null): PageRect | null {
  if (!(page.width > 0) || !(page.height > 0)) return null;
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  let visible = !pane;
  for (const c of rects) {
    const left = Math.max(c.left, page.left), top = Math.max(c.top, page.top);
    const right = Math.min(c.left + c.width, page.left + page.width), bottom = Math.min(c.top + c.height, page.top + page.height);
    if (!(right > left) || !(bottom > top)) continue;
    if (!visible && pane) visible = Math.min(right, pane.left + pane.width) > Math.max(left, pane.left)
      && Math.min(bottom, pane.top + pane.height) > Math.max(top, pane.top);
    l = Math.min(l, left); t = Math.min(t, top); r = Math.max(r, right); b = Math.max(b, bottom);
  }
  if (!visible || !(r > l) || !(b > t)) return null;
  const out: PageRect = {
    page: pageNo, x: round((l - page.left) / page.width), y: round((t - page.top) / page.height),
    w: round((r - l) / page.width), h: round((b - t) / page.height), rot,
  };
  out.w = Math.min(out.w, round(1 - out.x)); out.h = Math.min(out.h, round(1 - out.y));
  return isPageRect(out) ? out : null;
}

/**
 * Should going back to this spot light its rectangle: only in the document as it was (`exact`), only for a spot kept in the
 * page view with a rectangle, and only while the page is drawn the same way round (`rot`, the view's rotation now).
 */
export function placeLights(r: Resolved, spot: PdfSpot, rot: Rotation): PageRect | null {
  const lit = spot.lit;
  if (r.found !== "exact" || spot.view !== "page" || !lit || !isPageRect(lit) || lit.page > spot.doc.pages || lit.rot !== rot) return null;
  return lit;
}

/** How to draw the light: the rectangle, fading or not, or nothing (null). */
export type DrawLit = (lit: (PageRect & { out?: boolean }) | null) => void;

const calm = () => {
  if (document.documentElement.dataset.motion === "reduced") return true;
  try { return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

/** The person's own moves that end the light at once. */
const QUIT_ON = ["keydown", "pointerdown", "mousedown", "touchstart", "wheel"] as const;

let ending: ((now: boolean) => void) | null = null;

/** End the light that shows, if any (`now`: without the fade). */
export function endPlaceLight(now = true): void {
  ending?.(now);
}

/** Is a light showing. */
export const placeLightShows = (): boolean => ending !== null;

/**
 * Light `lit` with `draw`, then fade and clear it. A new light replaces the one before; turning Gravity off, or any key,
 * click, touch or wheel in the Reader, ends it at once. `stillThere` answers whether the view drawn in is still the one
 * showing the document (a closed document or a switch to the reading view ends the timers without drawing again).
 */
export function lightPlace(lit: PageRect, draw: DrawLit, stillThere: () => boolean = () => true): void {
  endPlaceLight(true);
  const still = calm();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let unsub = () => {};
  const quit = () => { finish(true); };
  const clear = () => {
    for (const t of timers) clearTimeout(t);
    unsub();
    for (const ev of QUIT_ON) window.removeEventListener(ev, quit, true);
    if (stillThere()) draw(null);
    if (ending === finish) ending = null;
  };
  let fading = false;
  const finish = (now: boolean) => {
    if (now || still) { clear(); return; }
    if (fading) return;
    fading = true;
    for (const t of timers) clearTimeout(t);
    if (stillThere()) draw({ ...lit, out: true });
    timers.push(setTimeout(clear, PLACE_LIT_FADE_MS));
  };
  ending = finish;
  draw({ ...lit });
  unsub = gravityLab.subscribe((next) => { if (!next) finish(true); });
  for (const ev of QUIT_ON) window.addEventListener(ev, quit, { capture: true, passive: true });
  timers.push(setTimeout(() => finish(false), PLACE_LIT_MS));
}
