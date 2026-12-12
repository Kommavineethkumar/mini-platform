// "Change it by pointing" as a gesture (docs/design/mini-vision/settings.html#point): "Hover any part of Mini and press ⌘, (the Settings
// shortcut): instead of the whole Settings window, only that part's settings open, in place." Ctrl+, off a Mac, and on touch the spec's
// two-finger long press. Behind `labs.point` (state/labs.ts): with the lab off, ⌘, opens Settings exactly as before and nothing is
// listened to.
//
// ⌘, still opens Settings whenever the person is not pointing: the pointer has not moved over the window in the last few seconds
// (a pointer resting where the person types is not pointing), it left the window, or the last thing it did was a click. While a part's
// panel is open, ⌘, again opens Settings on that part's first row, so the whole window is one more press away.
//
// "With nothing under the pointer, ⌘, turns every part into a target and the next click picks one" (round forty-one): a pointer that
// is moving over the window but over no part (a gap between panes, an empty desk) starts pointing, with every part outlined
// (PointOverlay.tsx's map). Nothing opens until a click or Enter picks a part; Esc leaves and gives focus back; ⌘, again, with
// nothing outlined, opens Settings.
//
// Inside an app frame the shell sees no pointer moves (frames are cross-origin), only the pointer entering the frame, and the frame
// forwards ⌘, as `shell.key` (@mini/types/shellKeys). An app that names its parts adds `point` to it (round twenty-three,
// @mini/types/pointParts `ShellKeyPoint`): whether its own pointer is pointing there and the named part under it. Then ⌘, opens that
// part's panel ("Notes list · Notes") straight away, as over a shell part, and the frame's word decides, so a pointer that has moved
// about inside the app for a while still counts and one that pressed there does not. An app that says nothing is the pane, as before.
//
// The first time ⌘, opens the whole Settings window while it could have pointed, a one-time notice says what pointing does, with a
// Show me button that only starts pointing (pointHint.ts). Using the gesture means it is never needed.
//
// On touch the same is true of the two-finger hold: inside an app frame the shell sees no touches, so the frame's SDK tells it
// (`point.hold`, with the named part between the fingers) and the shell opens that part's panel (`holdFromFrame`, round thirty-one).
import { POINT_HOLD_MS, POINT_HOLD_SLOP_PX, POINT_HOVER_FRESH_MS, type PointHoldMessage, type ShellKeyPoint } from "@mini/types/pointParts";
import { handleCentrally, post, type FrameCtx } from "../bridge";
import { openCore } from "../../state/store";
import { appPartFrom, canPoint, openAppSettings, openFramePart, openPart, openPartByGesture, openSetting, openedFrom, partOf, pointPhase, pointTarget, pointTargets, startPointing, stopPointing, targetAt } from "./point";
import { clearFramePart, framePartOf, frameItemOf, showFramePart } from "./pointFrame";
import { markPointHintSeen, offerPointHint, resetPointHintForTests } from "./pointHint";

/** How long a hover counts as pointing after the pointer last moved (the same rule inside an app frame). */
export const HOVER_FRESH_MS = POINT_HOVER_FRESH_MS;
/** A two-finger long press: how long both fingers rest, and how far either may drift. */
export const LONG_PRESS_MS = POINT_HOLD_MS;
export const PRESS_SLOP_PX = POINT_HOLD_SLOP_PX;
/** After a long press opens a panel: how long the lifting fingers' click and context menu are swallowed. */
const SWALLOW_MS = 800;

/** Test hooks: the clock and the long press's delay. */
export const pointGestureClock = { now: (): number => Date.now(), longPressMs: LONG_PRESS_MS };

let hover: { x: number; y: number; at: number } | null = null;
/** After a click: where it was. A move further than a few pixels from it counts as pointing again. */
let pressedAt: { x: number; y: number } | null = null;

/** The pointer is over (x, y) now. */
export function noteHover(x: number, y: number): void {
  if (pressedAt) {
    if (Math.hypot(x - pressedAt.x, y - pressedAt.y) <= 4) return;
    pressedAt = null;
  }
  hover = { x, y, at: pointGestureClock.now() };
}
/** Nothing is pointed at (the pointer left the window, or clicked). */
export function clearHover(): void { hover = null; }

/** The part being pointed at now, if any: under a pointer that moved over the window in the last few seconds. */
export function hoveredPart(): HTMLElement | null {
  if (!hover || pointGestureClock.now() - hover.at > HOVER_FRESH_MS) return null;
  return targetAt(hover.x, hover.y);
}

/** Whether the pointer moved over the window in the last few seconds (and did not click or leave since). */
export function hoverIsFresh(): boolean {
  return !!hover && pointGestureClock.now() - hover.at <= HOVER_FRESH_MS;
}

/**
 * The Settings shortcut (⌘, / Ctrl+,), pressed in the shell or forwarded from an app frame. Opens the part being pointed at when there
 * is one; with the pointer moving over the window but over no part, starts pointing so the next click picks one; else Settings as
 * always. `fromNothing` false (a frame said its pointer rests inside it) never starts pointing. What it did, for tests.
 */
export function settingsKey(fromNothing = true): "part" | "pointing" | "settings" {
  const ph = pointPhase.peek();
  let hint = false;
  if (ph === "open") {
    // A part inside an app frame: ⌘, again opens that app's own settings at the part's section.
    const fp = openFramePart();
    if (fp) { openAppSettings(fp.appId, fp.part.section, fp.part.row, appPartFrom(fp.part)); return "settings"; }
    const el = pointTarget.peek();
    const first = el ? partOf(el)?.settings[0] : undefined;
    if (first) { openSetting(first, openedFrom(el)); return "settings"; }
  } else if (ph === "pointing") {
    const el = pointTarget.peek();
    if (el?.isConnected) { openPart(el); return "part"; }
  } else if (canPoint()) {
    const el = hoveredPart();
    if (el && openPartByGesture(el)) { hover = null; markPointHintSeen(); return "part"; }
    // The person is pointing (the pointer moved over the window just now) but at no part, a gap between panes or an empty desk:
    // "⌘, turns every part into a target and the next click picks one". Pointing starts with every part outlined; nothing opens yet.
    if (!el && fromNothing && hoverIsFresh() && startPointing("gesture")) { hover = null; markPointHintSeen(); return "pointing"; }
    // Nothing was pointed at, so the whole window opens; the first time, a notice says ⌘, could have opened one part (pointHint.ts).
    hint = true;
  }
  if (pointPhase.peek() !== "off") stopPointing();
  openCore("settings");
  if (hint) offerPointHint();
  return "settings";
}

/**
 * ⌘, forwarded from an app frame (`shell.key`). With `point` the frame says whether its pointer is pointing there and at which named
 * part: with the lab on and nothing open, that part's panel opens at once (or the pane's, when no named part is under it), and a frame
 * that says its pointer is not pointing there opens Settings rather than its pane. Without `point` (an app that names no parts, an
 * older SDK), or while pointing is already on, it is ⌘, as in the shell. What it did, for tests.
 */
export function settingsKeyFromFrame(ctx: FrameCtx, point: ShellKeyPoint | undefined): "part" | "pointing" | "settings" {
  if (!point || pointPhase.peek() !== "off" || !canPoint()) return settingsKey();
  const body = pointTargets().find((el) => frameItemOf(el) === ctx.itemId) ?? null;
  if (!point.here) {
    // The shell saw the pointer go into this frame, but the frame says it rests or pressed there since: not pointing at the pane.
    if (body && hoveredPart() === body) hover = null;
    return settingsKey(false);
  }
  const fp = body && point.part ? framePartOf(ctx, point.part) : null;
  if (fp) showFramePart(fp);
  if (body && openPartByGesture(body)) { hover = null; markPointHintSeen(); return "part"; }
  clearFramePart();
  return settingsKey();
}

/**
 * A two-finger hold inside an app frame, told by the frame (`point.hold`, round thirty-one): touches inside a frame never reach the
 * shell, so the frame's SDK watches for the hold itself and names the part between the fingers, if the app names parts. With the lab
 * on and nothing open, that part's panel opens at once ("Notes list · Notes"), or the pane's when no named part is there, exactly as
 * ⌘, over it would, and the shell answers `point.held` so the frame keeps the lifting fingers from pressing what was under them. With
 * the lab off, pointing already on, the layout editor up or a frame that is not a pane's, nothing happens and nothing is answered, so
 * the frame keeps nothing back. A hold only opens a panel: nothing is changed by it. What it did, for tests.
 */
export function holdFromFrame(ctx: FrameCtx, msg: PointHoldMessage): "part" | "none" {
  if (pointPhase.peek() !== "off" || !canPoint()) return "none";
  const body = pointTargets().find((el) => frameItemOf(el) === ctx.itemId) ?? null;
  if (!body) return "none";
  const fp = msg.part ? framePartOf(ctx, msg.part) : null;
  if (fp) showFramePart(fp);
  if (!openPartByGesture(body)) { clearFramePart(); return "none"; }
  hover = null;
  markPointHintSeen();
  post(ctx, { type: "point.held", seq: msg.seq });
  return "part";
}
handleCentrally("point.hold", (ctx, msg) => { holdFromFrame(ctx, msg); });

/** Clamp a point into an element's box, a little inside its edge (the pointer entering an app frame is reported at the edge). */
function inside(el: Element, x: number, y: number): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: Math.min(Math.max(x, r.left + 2), r.right - 2), y: Math.min(Math.max(y, r.top + 2), r.bottom - 2) };
}

/**
 * Listen for the gesture: pointer moves (mouse and pen) to know what is hovered, and two-finger long presses on touch. Returns the
 * uninstaller. PointHost (LayoutEditHost.tsx) installs it only while the lab is on, in the main window.
 */
export function installPointGesture(win: Window = window): () => void {
  const doc = win.document;
  const touches = new Map<number, { x0: number; y0: number; x: number; y: number }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let swallowUntil = 0;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      const t = touches.get(e.pointerId);
      if (!t) return;
      t.x = e.clientX; t.y = e.clientY;
      if (Math.hypot(t.x - t.x0, t.y - t.y0) > PRESS_SLOP_PX) cancel();
      return;
    }
    noteHover(e.clientX, e.clientY);
  };
  const onOut = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const to = e.relatedTarget;
    // Into an app frame: the frame's own document gets the moves from here on, so the pane under it is what is hovered.
    if (to instanceof HTMLIFrameElement) { const p = inside(to, e.clientX, e.clientY); noteHover(p.x, p.y); return; }
    if (to) return;
    const out = e.clientX <= 0 || e.clientY <= 0 || e.clientX >= win.innerWidth - 1 || e.clientY >= win.innerHeight - 1;
    if (out) { clearHover(); return; }
    const under = doc.elementFromPoint?.(e.clientX, e.clientY);
    if (under instanceof HTMLIFrameElement) { const p = inside(under, e.clientX, e.clientY); noteHover(p.x, p.y); }
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch") { clearHover(); pressedAt = { x: e.clientX, y: e.clientY }; return; }
    touches.set(e.pointerId, { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY });
    cancel();
    if (touches.size !== 2 || pointPhase.peek() !== "off" || !canPoint()) return;
    timer = setTimeout(() => {
      timer = null;
      const [a, b] = [...touches.values()];
      if (!a || !b || touches.size !== 2) return;
      const el = targetAt((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (el && openPartByGesture(el)) { swallowUntil = pointGestureClock.now() + SWALLOW_MS; markPointHintSeen(); }
    }, pointGestureClock.longPressMs);
  };
  const onUp = (e: PointerEvent) => { if (touches.delete(e.pointerId)) cancel(); };
  // The fingers lifting after the panel opened must not press what was under them, nor open the system's context menu.
  const swallow = (e: Event) => { if (pointGestureClock.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); } };

  const o = { capture: true, passive: true } as const;
  win.addEventListener("pointermove", onMove, o);
  win.addEventListener("pointerdown", onDown, o);
  win.addEventListener("pointerup", onUp, o);
  win.addEventListener("pointercancel", onUp, o);
  doc.addEventListener("pointerout", onOut, o);
  win.addEventListener("click", swallow, true);
  win.addEventListener("contextmenu", swallow, true);
  return () => {
    cancel(); touches.clear(); hover = null; pressedAt = null;
    win.removeEventListener("pointermove", onMove, o);
    win.removeEventListener("pointerdown", onDown, o);
    win.removeEventListener("pointerup", onUp, o);
    win.removeEventListener("pointercancel", onUp, o);
    doc.removeEventListener("pointerout", onOut, o);
    win.removeEventListener("click", swallow, true);
    win.removeEventListener("contextmenu", swallow, true);
  };
}

/** Test hook. */
export function resetPointGestureForTests(): void { resetPointHintForTests(); hover = null; pressedAt = null; pointGestureClock.now = () => Date.now(); pointGestureClock.longPressMs = LONG_PRESS_MS; }
