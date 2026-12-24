// Two mouse habits of Windows, for every Mini view, on Windows only:
//
// * WebView2 starts its middle-button scroll (the round "autoscroll" cursor) on a middle press anywhere inside something that
//   scrolls. A tab strip scrolls once it is full, so a middle click meant to close a tab got the cursor instead.
// * A plain mouse wheel has no sideways turn. Over a strip of tabs that runs off the edge, the wheel moves the strip.
import { platformKind, type PlatformKind } from "./platform";

/** Rows a middle click acts on (closes, opens behind), here or in the shell's side bar. */
const MIDDLE_CLICKED = '[role="tab"], [role="option"], .sb-row, .sb-r';

const closest = (t: EventTarget | null, sel: string): HTMLElement | null => {
  const el = t as Element | null;
  return typeof el?.closest === "function" ? el.closest<HTMLElement>(sel) : null;
};

/** How far a wheel turn moves a strip sideways, or 0 when the strip has nothing more that way or already moves by itself. */
export function stripScroll(e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey">, el: Pick<HTMLElement, "scrollWidth" | "clientWidth" | "scrollHeight" | "clientHeight">): number {
  if (e.ctrlKey || e.metaKey || e.deltaX || !e.deltaY) return 0;
  if (el.scrollWidth <= el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) return 0;
  return e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? Math.sign(e.deltaY) * el.clientWidth : e.deltaY;
}

export function installWindowsMouse(doc: Document, platform: PlatformKind = platformKind()): () => void {
  if (platform !== "windows") return () => {};
  const down = (e: MouseEvent) => { if (e.button === 1 && closest(e.target, MIDDLE_CLICKED)) e.preventDefault(); };
  const wheel = (e: WheelEvent) => {
    if (e.defaultPrevented) return;
    const strip = closest(e.target, '[role="tablist"]');
    const by = strip ? stripScroll(e, strip) : 0;
    if (by) strip!.scrollLeft += by;
  };
  doc.addEventListener("mousedown", down);
  doc.addEventListener("wheel", wheel, { passive: true });
  return () => { doc.removeEventListener("mousedown", down); doc.removeEventListener("wheel", wheel); };
}

try { if (typeof document !== "undefined" && typeof document.addEventListener === "function") installWindowsMouse(document); } catch { /* a stubbed DOM */ }
