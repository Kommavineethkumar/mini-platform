// Pane and room swipes that start over an app's page. Touches in an app frame never reach the shell's window, so a two-finger
// swipe (or one along the bottom edge) over an app did nothing on a phone or a tablet. While the shell's phone or tablet shell
// is on at those widths (`labs.phoneshell`, `labs.tabletrooms`) the shell says `shell.swipes {watch: true}`, and only then does
// this runtime follow touches here and, when a finished touch was such a swipe, say which way: `shell.swipe {dir}`. The
// direction only, never a position, a target or anything on the page.
//
// The app keeps first claim. Every listener is passive and on the window in the bubble phase, so the app's own element and
// document listeners run first and nothing is ever prevented or stopped. A touch is left alone, and nothing is sent, when the
// app took it (a `touchstart` or `touchmove` it `preventDefault`ed), when it started in a field, an editable area, a slider or
// a dialog, when it started in an area that scrolls sideways (a carousel, a wide table, a code line), when something here
// scrolled sideways while it lasted, when the browser cancelled it, or when it was not a real touch (`isTrusted` false).
import { classifySwipe, type Track } from "@mini/types/swipes";
import type { ShellKeysTransport } from "./shellKeys";

/** Where a touch may not start a swipe: what the person types into or drags, and the app's own dialogs and menus. */
const NOT_HERE = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='slider'], [role='scrollbar'], [role='dialog'], [role='menu'], [role='separator']";

interface TouchLike { identifier: number; clientX: number; clientY: number }
type TouchListLike = ArrayLike<TouchLike>;
type TouchEventLike = Event & { changedTouches?: TouchListLike; touches?: TouchListLike };

/** An element whose content scrolls sideways (more wide than it shows, and not clipped), or one of its ancestors. */
function inSidewaysScroller(start: EventTarget | null, win: Window): boolean {
  let el = start as (Element & { scrollWidth?: number; clientWidth?: number }) | null;
  const style = (e: Element) => { try { return win.getComputedStyle?.(e) ?? null; } catch { return null; } };
  for (let i = 0; el && typeof el.tagName === "string" && i < 64; i++) {
    if ((el.scrollWidth ?? 0) > (el.clientWidth ?? 0) + 1) {
      const ox = style(el)?.overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Follow touches on `doc`'s window and say `shell.swipe {dir}` for each finished swipe the app did not take for itself. Returns
 * a function that stops and takes every listener off.
 */
export function installSwipeWatch(t: ShellKeysTransport, doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const live = new Map<number, Track>();
  let all: Track[] = [];
  let spoilt = false;
  let scrollX0 = 0;
  const list = (l: TouchListLike | undefined): TouchLike[] => (l ? Array.from({ length: l.length }, (_, i) => l[i]).filter((x): x is TouchLike => !!x) : []);

  const onStart = (e: Event) => {
    const te = e as TouchEventLike;
    if (!live.size) { all = []; spoilt = false; scrollX0 = win.scrollX ?? 0; }
    if (!e.isTrusted || e.defaultPrevented) spoilt = true;
    const target = e.target as Element | null;
    if (target && typeof target.closest === "function" && target.closest(NOT_HERE)) spoilt = true;
    if (inSidewaysScroller(target, win)) spoilt = true;
    for (const p of list(te.changedTouches)) {
      const track = { x0: p.clientX, y0: p.clientY, x1: p.clientX, y1: p.clientY };
      live.set(p.identifier, track);
      all.push(track);
    }
  };
  const onMove = (e: Event) => {
    if (!live.size) return;
    if (!e.isTrusted || e.defaultPrevented) spoilt = true;
    for (const p of list((e as TouchEventLike).changedTouches)) {
      const track = live.get(p.identifier);
      if (!track) continue;
      track.x1 = p.clientX;
      track.y1 = p.clientY;
    }
  };
  const onEnd = (e: Event) => {
    if (!live.size) return;
    if (e.type === "touchcancel" || !e.isTrusted || e.defaultPrevented) spoilt = true;
    for (const p of list((e as TouchEventLike).changedTouches)) {
      const track = live.get(p.identifier);
      if (!track) continue;
      track.x1 = p.clientX;
      track.y1 = p.clientY;
      live.delete(p.identifier);
    }
    if (live.size) return;
    if ((win.scrollX ?? 0) !== scrollX0) spoilt = true;
    const dir = spoilt ? null : classifySwipe(all, win.innerHeight);
    all = [];
    if (dir) t.post("shell.swipe", { dir });
  };
  // Something here scrolled sideways while the fingers were down: the app (or the browser for it) took the swipe.
  const onScroll = (e: Event) => {
    if (!live.size) return;
    const el = e.target as (Element & { scrollWidth?: number; clientWidth?: number }) | null;
    if (el && typeof el.tagName === "string" ? (el.scrollWidth ?? 0) > (el.clientWidth ?? 0) + 1 : (win.scrollX ?? 0) !== scrollX0) spoilt = true;
  };
  const passive = { passive: true };
  const capture = { capture: true, passive: true };
  win.addEventListener("touchstart", onStart, passive);
  win.addEventListener("touchmove", onMove, passive);
  win.addEventListener("touchend", onEnd, passive);
  win.addEventListener("touchcancel", onEnd, passive);
  win.addEventListener("scroll", onScroll, capture);
  return () => {
    win.removeEventListener("touchstart", onStart);
    win.removeEventListener("touchmove", onMove);
    win.removeEventListener("touchend", onEnd);
    win.removeEventListener("touchcancel", onEnd);
    win.removeEventListener("scroll", onScroll, capture);
    live.clear();
    all = [];
  };
}
