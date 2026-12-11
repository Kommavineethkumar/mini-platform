// Pins as places in the Editor, the light (design hub sidebar.html#places: "click the pin: you land exactly there, with the
// paragraph lit", and "Works for Notes (a heading), Editor (a line) and PDFs the same way"; queue row 12 "Gravity, with Pins
// as places"). The Browser (apps/browser/src/core/place.ts) and Notes (apps/notes/src/placeLight.ts) light the place gone back
// to; this is the same moment for a pinned file. With Gravity on, going back to a file's place that was found by its own words
// lights the line that holds it (every line of a kept selection) for `PLACE_LIT_MS`, then fades it. Never when the spot moved
// or was found only by the words before it, never for a spot that was only the top of the view (nothing was pointed at), and
// gone at once under reduced motion. It only shows: no text, selection or storage changes, and it ends early as soon as the
// person types, presses a key, clicks, touches or turns the wheel in the editor (placeLitField.ts), and at once when Gravity
// goes off.
//
// The switch is a core setting the Editor cannot read: the shell says `labs.gravity {on}` to Editor frames
// (ui/shell/src/frame/gravityBrowser.ts), as it does to the Browser, Notes and Schedule. No CodeMirror value is imported here
// (the editor chunk is lazy, editorCore.ts): the caller hands in how to draw.
import type { FileSpot, Resolved } from "./place";

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in ui/shell/src/frame/gravityBrowser.ts). */
export const GRAVITY_COMMAND = "labs.gravity";
/** How long the line stays lit after going back to a place, before it fades (ms; the Browser's and Notes' `PLACE_LIT_MS`). */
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

/**
 * Should going back to this place light it: only when the spot was found by its own words (the words after it, or both
 * sides), and only when the person pointed at it (a caret or a selection), not when it was only the line at the top of the view.
 */
export function placeLights(text: string, r: Resolved, spot: FileSpot): boolean {
  if (r.found !== "exact" || spot.view === true) return false;
  if (spot.before) return true;
  // Kept at the very top: resolveSpot answers the top without looking, so light it only while its words still start the file.
  const head = spot.after.slice(0, 16);
  return head.trim().length > 0 && text.startsWith(head);
}

/** How to draw the light in one editor view: lines `from` to `to`, fading or not, or nothing (null). */
export type DrawLit = (lit: { from: number; to: number; out?: boolean } | null) => void;

const calm = () => {
  if (document.documentElement.dataset.motion === "reduced") return true;
  try { return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

let ending: ((now: boolean) => void) | null = null;

/** End the light that shows, if any (`now`: without the fade). */
export function endPlaceLight(now = true): void {
  ending?.(now);
}

/**
 * Light lines `from` to `to` with `draw`, then fade and clear them. A new light replaces the one before; turning Gravity off
 * ends it at once. `stillThere` answers whether the view drawn in is still the one showing the file (a closed tab or a switch
 * to another file ends the timers without drawing again).
 */
export function lightPlace(from: number, to: number, draw: DrawLit, stillThere: () => boolean = () => true): void {
  endPlaceLight(true);
  const still = calm();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let unsub = () => {};
  const clear = () => {
    for (const t of timers) clearTimeout(t);
    unsub();
    if (stillThere()) draw(null);
    if (ending === finish) ending = null;
  };
  let fading = false;
  const finish = (now: boolean) => {
    if (now || still) { clear(); return; }
    if (fading) return;
    fading = true;
    for (const t of timers) clearTimeout(t);
    if (stillThere()) draw({ from, to, out: true });
    timers.push(setTimeout(clear, PLACE_LIT_FADE_MS));
  };
  ending = finish;
  draw({ from, to });
  unsub = gravityLab.subscribe((next) => { if (!next) finish(true); });
  timers.push(setTimeout(() => finish(false), PLACE_LIT_MS));
}
