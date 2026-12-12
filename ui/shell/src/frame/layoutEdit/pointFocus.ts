// "Change it by pointing" from the keyboard: the hub's "palette command 'Change this…'" (docs/design/mini-vision/settings.html#point,
// Trade-offs: "Discoverability: needs a one-time hint and a palette command"). The gesture needs a pointer (⌘, over a part) or two
// fingers; "Change this…" opens the panel of the part the keyboard is in, exactly as the gesture over it would: the sidebar list when
// focus is in it, a pane's panel when focus is in that pane, and, when the pane holds an app that names its parts, that app's own part
// ("Notes list settings"). The frame is asked which named part holds focus (`point.focus` → `point.focused`, @mini/types/pointParts);
// a frame that does not answer in a moment (an older SDK, an app that names no parts) is the pane, as before. With focus on nothing
// that has settings, it starts pointing with every part outlined, as ⌘, over no part does, so the next press picks one.
//
// Only opens a panel. What the panel then lets the person change, and how, is exactly what the gesture's panel does (`labs.pointlive`
// for an app's own settings); Esc closes it and gives focus back to where the person was.
import type { PointFocusedMessage } from "@mini/types/pointParts";
import { frameById, handleCentrally, post, type FrameCtx } from "../bridge";
import { focused } from "../../state/store";
import { canPoint, openPartByGesture, partElOf, pointPhase, pointTargets, startPointing } from "./point";
import { clearFramePart, frameEl, framePartOf, frameItemOf, showFramePart } from "./pointFrame";

/** How long the shell waits for an app frame to say which of its parts holds focus before it opens the pane's panel. */
export const FOCUS_ANSWER_MS = 300;

const bodyOf = (itemId: string, targets: readonly HTMLElement[]) => targets.find((el) => frameItemOf(el) === itemId) ?? null;

/**
 * The shell part the keyboard is in: the part around the focused element, the pane's body when focus is in an app frame (frames may
 * be drawn outside the pane's DOM), else the body of the pane in front. Null when none is on screen.
 */
export function partOfFocus(a: Element | null = typeof document === "undefined" ? null : document.activeElement): HTMLElement | null {
  const targets = pointTargets();
  if (a instanceof HTMLIFrameElement && a.dataset.item) {
    const body = bodyOf(a.dataset.item, targets);
    if (body) return body;
  } else if (a && a !== document.body && a !== document.documentElement) {
    const el = partElOf(a);
    if (el && targets.includes(el)) return el;
  }
  const id = focused.peek()?.id;
  return id ? bodyOf(id, targets) : null;
}

/** The question out to an app frame now, if any. */
let waiting: { itemId: string; seq: number; body: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
let seq = 0;

function stopWaiting(): void {
  if (waiting) clearTimeout(waiting.timer);
  waiting = null;
}

/** Open the part's panel, with the app's own part held for it when one was named. */
function openWith(body: HTMLElement, ctx: FrameCtx | null, part: PointFocusedMessage["part"]): boolean {
  const fp = ctx && part ? framePartOf(ctx, part) : null;
  if (fp) showFramePart(fp);
  if (openPartByGesture(body)) return true;
  clearFramePart();
  return false;
}

/**
 * "Change this…": open the panel of the part the keyboard is in (`origin`, by default what has focus now). "part" when it opened at
 * once, "asking" when an app frame was asked which of its parts has focus (its panel opens on the answer, or the pane's after
 * `FOCUS_ANSWER_MS`), "pointing" when no part had focus and pointing started with every part outlined, "none" when pointing cannot
 * start (the lab off, the layout editor up, a runtime window, or pointing already on).
 */
export function changeThis(origin?: Element | null): "part" | "asking" | "pointing" | "none" {
  stopWaiting();
  if (pointPhase.peek() !== "off" || !canPoint()) return "none";
  const body = partOfFocus(origin === undefined ? document.activeElement : origin);
  if (!body) return startPointing("gesture") ? "pointing" : "none";
  const itemId = frameItemOf(body);
  const ctx = itemId ? frameById(itemId) : undefined;
  if (itemId && ctx?.ready && frameEl(itemId)) {
    const n = ++seq;
    waiting = { itemId, seq: n, body, timer: setTimeout(() => { if (waiting?.seq === n) answer(null, null); }, FOCUS_ANSWER_MS) };
    post(ctx, { type: "point.focus", seq: n });
    return "asking";
  }
  return openWith(body, null, null) ? "part" : "none";
}

/** The frame's answer, or none in time: open its part's panel, or the pane's, if nothing else started pointing meanwhile. */
function answer(ctx: FrameCtx | null, part: PointFocusedMessage["part"]): void {
  const w = waiting;
  stopWaiting();
  if (!w || pointPhase.peek() !== "off" || !canPoint() || !w.body.isConnected) return;
  openWith(w.body, ctx, part);
}

/**
 * An app frame's `point.focused`. Taken only from the frame asked, for the question out now, and only while it is still the pane's
 * running frame; anything else is dropped.
 */
export function takeFocusedPart(ctx: FrameCtx, msg: PointFocusedMessage): void {
  const w = waiting;
  if (!w || ctx.itemId !== w.itemId || msg.seq !== w.seq || frameById(ctx.itemId) !== ctx) return;
  answer(ctx, msg.part);
}
handleCentrally("point.focused", (ctx, msg) => { takeFocusedPart(ctx, msg); });

/** Test hook. */
export function resetPointFocusForTests(): void { stopWaiting(); seq = 0; }
