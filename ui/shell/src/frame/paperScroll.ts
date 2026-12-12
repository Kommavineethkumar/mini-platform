// Passing paper: reading a view-only lend (CONTRACT § 5, "Scrolling a view-only lend"). A pane lent view only into this room or
// window takes no input (state/paneLocks.ts): its frame and body are inert. The shell catches the holder's wheel, keys and touch
// drag over it (frame/LentScroll.tsx) and scrolls for them: an app pane is asked with `view.scroll {x, y, dx, dy}` (the SDK
// answers it for every app), and a core page the shell draws itself is scrolled here. Only scrolling: nothing is clicked, typed,
// selected or changed, and the owner's pane does not move.
import { VIEW_SCROLL, deepestAt, parseScrollAnswer, parseScrollRequest, scrollFrom } from "@mini/types/viewScroll";
import { callFrame, frameById } from "./bridge";

/** How long one scroll waits for the app before the next one goes. */
export const SCROLL_WAIT_MS = 1500;

/** What came of one scroll: it moved, it was already at the end (or the app was busy), or this app cannot do it at all. */
export type ScrollResult = "scrolled" | "still" | "cannot";

/** Ask the app frame of pane `itemId` to scroll at `x, y` (CSS pixels in the view) by `dx, dy`. */
export async function scrollApp(itemId: string, appId: string, x: number, y: number, dx: number, dy: number, waitMs = SCROLL_WAIT_MS): Promise<ScrollResult> {
  const req = parseScrollRequest({ x, y, dx, dy });
  if (!req) return "still";
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== appId) return "still";
  const reply = await callFrame(ctx, VIEW_SCROLL, req, waitMs);
  if (reply.error) return reply.error.code === "not_found" ? "cannot" : "still";
  return parseScrollAnswer(reply.output).scrolled ? "scrolled" : "still";
}

/** Scroll a core page drawn inside `body` at a point in client coordinates. Nothing outside `body` moves. */
export function scrollCore(body: Element, clientX: number, clientY: number, dx: number, dy: number): ScrollResult {
  const req = parseScrollRequest({ x: 0, y: 0, dx, dy });
  if (!req) return "still";
  return scrollFrom(deepestAt(body, clientX, clientY), body, req.dx, req.dy) ? "scrolled" : "still";
}

/** How far a wheel event asks to scroll, in pixels: lines are 16 pixels and pages the view's height. */
export function wheelDelta(e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "shiftKey">, page: number): { dx: number; dy: number } {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page : 1;
  let dx = e.deltaX * unit, dy = e.deltaY * unit;
  // Shift turns a plain vertical wheel sideways, as browsers do.
  if (e.shiftKey && dx === 0) { dx = dy; dy = 0; }
  return { dx, dy };
}

/** How far a key asks to scroll in a view `page` pixels tall, or null for a key that is not a scroll key (Tab, Escape...). */
export function keyDelta(e: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">, page: number): { dx: number; dy: number } | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const step = 40, big = Math.max(step, Math.round(page * 0.9));
  switch (e.key) {
    case "ArrowDown": return { dx: 0, dy: step };
    case "ArrowUp": return { dx: 0, dy: -step };
    case "ArrowRight": return { dx: step, dy: 0 };
    case "ArrowLeft": return { dx: -step, dy: 0 };
    case "PageDown": return { dx: 0, dy: big };
    case "PageUp": return { dx: 0, dy: -big };
    case " ": return { dx: 0, dy: e.shiftKey ? -big : big };
    case "Home": return { dx: 0, dy: -100_000 };
    case "End": return { dx: 0, dy: 100_000 };
    default: return null;
  }
}
