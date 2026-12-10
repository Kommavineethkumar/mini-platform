// WKWebView does not implement -webkit-app-region; ask the desktop on mouse-down.
export function windowDrag(event: MouseEvent, region = event.currentTarget) {
  const w = window as Window & { __MINI__?: { desktop?: boolean; platform?: string }; ipc?: { postMessage(message: string): void } };
  if (!w.__MINI__?.desktop || !(w.__MINI__.platform === "macos" || w.__MINI__.platform === "windows") || !w.ipc || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const interactive = target.closest('button, input, select, textarea, a, [role], [tabindex], [contenteditable], [draggable="true"], .nodrag, .selectable, .mono, .mono-box, pre, code');
  if ((interactive && region instanceof Element && region.contains(interactive)) || getComputedStyle(target).userSelect === "text") return;
  // The band's leading group (.tb-lead: no box under Classic, a Liquid Glass capsule) is bare chrome like the band.
  const lead = target.closest(".tb-lead");
  const chrome = lead && lead.parentElement === region ? lead : region;
  const title = target.closest(".tb-title");
  const popBar = region instanceof Element && region.matches(".pop-bar") && target.closest(".pop-bar") === region;
  if (!popBar && title?.parentElement !== chrome && target !== region && target !== chrome && !target.matches(".window-drag-space")) return;
  // A double click on the bar does what the user's OS setting says (macOS: zoom, minimize or nothing; the desktop
  // reads it); a single press starts the drag.
  const op = event.detail === 2 ? "titleDoubleClick" : "startDrag";
  w.ipc.postMessage(JSON.stringify({ type: "window", op }));
}

/** Marks chrome whose bare ground drags the window (a frame's DragRegion, WindowBand, a frame's column): the nearest one holding the press is the region. */
export const WINDOW_DRAG_ATTR = "data-window-drag";

// Detached shells use .pop-bar rather than TopBand, and frames mark their chrome with data-window-drag. Delegate so both
// get the same native gestures, including bars mounted after the shared frame module loads.
document.addEventListener("mousedown", (event) => {
  if (!(event.target instanceof Element)) return;
  const bar = event.target.closest(`.pop-bar, [${WINDOW_DRAG_ATTR}]`);
  if (bar) windowDrag(event, bar);
});
