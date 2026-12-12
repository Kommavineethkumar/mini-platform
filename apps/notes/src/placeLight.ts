// Pins as places in Notes, the light (design hub sidebar.html#places: "click the pin: you land exactly there, with the
// paragraph lit"; queue row 12 "Gravity, with Pins as places"). The Browser lights the kept paragraph when going back to a
// place (apps/browser/src/core/place.ts `restoreSpotScript`); this is the same moment for a pinned note. With Gravity on,
// going back to a note's place that was found by its words lights the paragraph that holds it for `PLACE_LIT_MS`, then fades
// it: in Preview the block itself (by its `data-block-line`, markdown.tsx), in the text box a box drawn over the paragraph's
// lines that the pointer passes through. Never when the spot moved or fell back to its heading, never for a spot that was
// only the top of the view (nothing was pointed at), and gone at once under reduced motion. It only shows: it changes no
// text, no selection and nothing stored, and it ends early when the person types, scrolls either view or clicks.
import { gravityLab } from "./gravityFront";
import { lineOf } from "./placeView";
import type { NoteSpot, Resolved } from "./place";

/** How long the paragraph stays lit after going back to a place, before it fades (ms; the Browser's `PLACE_LIT_MS`). */
export const PLACE_LIT_MS = 2400;
/** How long the fade takes (none under reduced motion: it just goes). */
export const PLACE_LIT_FADE_MS = 600;
/** The attribute on a lit Preview block: "on" while lit, "out" while it fades. */
export const PLACE_LIT_ATTR = "data-place-lit";
/** The class of the box drawn over the text box's lines. */
export const PLACE_LIT_BOX = "notes-place-lit";

/**
 * Should going back to this place light it: only when the spot was found by its own words (under its heading, or where the
 * words are now when the heading was renamed), and only when the person pointed at it (a caret or a selection), not when
 * the spot was only the line or heading at the top of the view.
 */
export function placeLights(r: Resolved, spot: NoteSpot): boolean {
  return (r.found === "exact" || r.found === "near") && r.words === true && spot.view !== true;
}

const HEADING_LINE = /^\s{0,3}#{1,6}\s/;
const blank = (line: string) => !line.trim();

/**
 * The paragraph of the note's text that holds `pos` to `end`, as offsets `[from, to)`: the run of lines around it with no
 * blank line in between. A heading line is a paragraph of its own. A selection over several paragraphs lights them all.
 */
export function litRange(text: string, pos: number, end = pos): { from: number; to: number } {
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  const a = Math.max(0, Math.min(lines.length - 1, lineOf(text, Math.max(0, Math.min(text.length, pos)))));
  const b = Math.max(a, Math.min(lines.length - 1, lineOf(text, Math.max(0, Math.min(text.length, end)))));
  const line = (i: number) => lines[i] ?? "";
  const stop = (i: number) => blank(line(i)) || HEADING_LINE.test(line(i));
  let first = a;
  if (!HEADING_LINE.test(line(a))) while (first > 0 && !stop(first - 1)) first--;
  let last = b;
  if (!HEADING_LINE.test(line(b))) while (last < lines.length - 1 && !stop(last + 1)) last++;
  return { from: starts[first] ?? 0, to: (starts[last] ?? 0) + line(last).length };
}

/** The Preview block that holds note line `line`: the last block (innermost, in document order) starting at or above it. */
export function previewBlockAt(preview: HTMLElement, line: number): HTMLElement | null {
  let hit: HTMLElement | null = null;
  for (const el of preview.querySelectorAll<HTMLElement>("[data-block-line]")) {
    const n = Number(el.dataset.blockLine);
    if (Number.isFinite(n) && n <= line) hit = el;
  }
  return hit;
}

/** Where a character sits from the text box's top, as placeView measures it (passed in so tests can stand in for layout). */
export type CaretTop = (ta: HTMLTextAreaElement, pos: number) => number;

const calm = () => {
  if (document.documentElement.dataset.motion === "reduced") return true;
  try { return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};
const px = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

/** The box over the text box's lines `from` to `to`, in the window's coordinates, clipped to the text box. Null when none shows. */
export function textBoxRect(ta: HTMLTextAreaElement, from: number, to: number, caretTop: CaretTop): { left: number; top: number; width: number; height: number } | null {
  const r = ta.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  const cs = getComputedStyle(ta);
  const lh = px(cs.lineHeight) || px(cs.fontSize) * 1.5 || 20;
  const y0 = r.top + px(cs.borderTopWidth) + caretTop(ta, from) - ta.scrollTop - 2;
  const y1 = r.top + px(cs.borderTopWidth) + caretTop(ta, to) - ta.scrollTop + lh + 2;
  const top = Math.max(r.top, y0);
  const bottom = Math.min(r.bottom, y1);
  if (bottom - top < 4) return null;
  const left = r.left + px(cs.borderLeftWidth) + Math.max(0, px(cs.paddingLeft) - 6);
  const right = r.right - px(cs.borderRightWidth) - Math.max(0, px(cs.paddingRight) - 6);
  if (right - left < 8) return null;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

let ending: ((now: boolean) => void) | null = null;

/** End the light that shows, if any (`now`: without the fade). */
export function endPlaceLight(now = true): void {
  ending?.(now);
}

/**
 * Light the paragraph at `pos` to `end` of `text` in whichever views show the note. Answers whether anything was lit. A new
 * light replaces the one before; turning Gravity off ends it at once.
 */
export function lightPlace(text: string, pos: number, end: number, ta: HTMLTextAreaElement | null, preview: HTMLElement | null, caretTop: CaretTop): boolean {
  endPlaceLight(true);
  const still = calm();
  const range = litRange(text, pos, end);
  const block = preview?.isConnected ? previewBlockAt(preview, lineOf(text, pos)) : null;
  const rect = ta?.isConnected ? textBoxRect(ta, range.from, range.to, caretTop) : null;
  if (!block && !rect) return false;
  let box: HTMLDivElement | null = null;
  if (rect) {
    box = document.createElement("div");
    box.className = PLACE_LIT_BOX;
    box.setAttribute("aria-hidden", "true");
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
    (ta?.ownerDocument.body ?? document.body).appendChild(box);
  }
  block?.setAttribute(PLACE_LIT_ATTR, "on");
  const timers: ReturnType<typeof setTimeout>[] = [];
  const quit = () => endPlaceLight(false);
  // The person's own moves end it: typing, a key, the wheel, a touch or a click. Not `scroll`, which going back itself fires.
  const watched: [EventTarget, string][] = ta ? [[ta, "input"]] : [];
  for (const pane of [ta, preview]) {
    if (pane?.isConnected) for (const ev of ["keydown", "wheel", "touchmove", "pointerdown"]) watched.push([pane, ev]);
  }
  for (const [t, ev] of watched) t.addEventListener(ev, quit);
  let unsub = () => {};
  const clear = () => {
    for (const t of timers) clearTimeout(t);
    for (const [t, ev] of watched) t.removeEventListener(ev, quit);
    unsub();
    box?.remove();
    if (block?.getAttribute(PLACE_LIT_ATTR)) block.removeAttribute(PLACE_LIT_ATTR);
    if (ending === finish) ending = null;
  };
  let fading = false;
  const finish = (now: boolean) => {
    if (now || still) { clear(); return; }
    if (fading) return;
    fading = true;
    for (const t of timers) clearTimeout(t);
    box?.setAttribute(PLACE_LIT_ATTR, "out");
    block?.setAttribute(PLACE_LIT_ATTR, "out");
    timers.push(setTimeout(clear, PLACE_LIT_FADE_MS));
  };
  ending = finish;
  unsub = gravityLab.subscribe((on) => { if (!on) finish(true); });
  timers.push(setTimeout(() => finish(false), PLACE_LIT_MS));
  return true;
}
