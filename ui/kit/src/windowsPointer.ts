// Three things a Windows desktop does that a Mac does not. An ordinary mouse wheel has no sideways motion, so a strip of tabs with no bar
// could not be scrolled with it; and a window can be dragged to a display with another scale, which changes no size in CSS pixels, so
// a picture drawn at the old scale stays soft until something else repaints it. And pressing the wheel over anything that scrolls starts
// Chromium's autoscroll, so closing a tab that way left the page running after the pointer. All three do nothing on other platforms.
import { platformKind } from "./platform";

const strips = new WeakSet<Element>();

/** How far one wheel event moves a sideways strip: the vertical wheel, in pixels, or 0 when the event is not one (it already goes
 *  sideways, or Ctrl or Shift is held, which are zoom and the browser's own sideways scroll). */
export function stripDelta(e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "shiftKey">, page: number): number {
  if (e.ctrlKey || e.shiftKey || e.deltaX !== 0 || !e.deltaY) return 0;
  return e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page : 1);
}

function onWheel(this: HTMLElement, e: WheelEvent): void {
  if (e.defaultPrevented) return;
  const by = stripDelta(e, this.clientWidth);
  if (!by) return;
  const max = this.scrollWidth - this.clientWidth, from = this.scrollLeft;
  // At its end the strip lets the page have the wheel, as any scroll box does.
  if (max <= 0 || (by > 0 ? from >= max - 1 : from <= 0)) return;
  e.preventDefault();
  this.scrollLeft = Math.max(0, Math.min(max, from + by));
}

/** The nearest box round `el` that scrolls sideways only and shows no bar, or null. */
export function stripAt(el: Element | null, styleOf: (el: Element) => Pick<CSSStyleDeclaration, "overflowX" | "overflowY"> & { scrollbarWidth?: string } = (x) => getComputedStyle(x)): HTMLElement | null {
  for (let at = el; at; at = at.parentElement) {
    if (at.scrollWidth <= at.clientWidth + 1) continue;
    const s = styleOf(at);
    if (s.overflowX !== "auto" && s.overflowX !== "scroll") continue;
    const down = at.scrollHeight > at.clientHeight + 1 && (s.overflowY === "auto" || s.overflowY === "scroll");
    return s.scrollbarWidth === "none" && !down ? (at as HTMLElement) : null;
  }
  return null;
}

/** On Windows, let the mouse wheel scroll a sideways strip that shows no bar. A strip gets its listener when the pointer enters it, so the
 *  page's own scrolling never waits on script. Returns a function that stops it. */
export function wheelStrips(doc: Document, on = platformKind() === "windows"): () => void {
  if (!on) return () => {};
  const over = (e: Event) => {
    if ((e as PointerEvent).pointerType === "touch") return;
    const el = e.target;
    const strip = el instanceof Element ? stripAt(el) : null;
    if (!strip || strips.has(strip)) return;
    strips.add(strip);
    strip.addEventListener("wheel", onWheel, { passive: false });
  };
  doc.addEventListener("pointerover", over, { passive: true });
  return () => doc.removeEventListener("pointerover", over);
}

/** On Windows, a wheel press on a tab is only that: it closes the tab (the tab's own `auxclick`) and starts no autoscroll. Returns a
 *  function that stops it. */
export function tabWheelPress(doc: Document, on = platformKind() === "windows"): () => void {
  if (!on) return () => {};
  const down = (e: Event) => {
    if ((e as MouseEvent).button === 1 && e.target instanceof Element && e.target.closest('[role="tab"], [role="option"], .sb-item[data-kind="tab"], .sb-row, .sb-r')) e.preventDefault();
  };
  doc.addEventListener("mousedown", down);
  return () => doc.removeEventListener("mousedown", down);
}

/** Calls `cb` when this window's display scale changes on Windows (dragged to another display, or the scale set in Windows' Settings), so a
 *  canvas can draw itself again at the new scale. Returns a function that stops it. */
export function onDisplayScale(cb: () => void, win: Window | undefined = typeof window === "undefined" ? undefined : window, on = platformKind() === "windows"): () => void {
  if (!on || !win || typeof win.matchMedia !== "function") return () => {};
  let off = () => {};
  const arm = () => {
    const mq = win.matchMedia(`(resolution: ${win.devicePixelRatio || 1}dppx)`);
    const changed = () => { off(); arm(); cb(); };
    mq.addEventListener?.("change", changed);
    off = () => mq.removeEventListener?.("change", changed);
  };
  arm();
  return () => off();
}

try { if (typeof document !== "undefined" && typeof document.addEventListener === "function") { wheelStrips(document); tabWheelPress(document); } } catch { /* a stubbed DOM */ }
