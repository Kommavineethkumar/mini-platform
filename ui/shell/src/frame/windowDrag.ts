import { postWindowOp, windowChromePlatform } from "../state/windowOps";
import { windowMenuAt } from "../state/windowState";

// WKWebView does not implement -webkit-app-region; ask the window's owner on mouse-down: Mini's desktop, or the satellite of
// a Fledge standalone window (state/windowOps.ts).
export function windowDrag(event: MouseEvent, region = event.currentTarget) {
  const platform = windowChromePlatform();
  if (!(platform === "macos" || platform === "windows") || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
  if (!isBareChrome(event.target, region)) return;
  // A double click on the bar does what the user's OS setting says (macOS: zoom, minimize or nothing; the desktop
  // reads it); a single press starts the drag.
  postWindowOp(event.detail === 2 ? "titleDoubleClick" : "startDrag");
}

/** Whether a press on `target` lands on the bare ground (or the title) of the window chrome `region`, and not on a control in it. */
function isBareChrome(target: EventTarget | null, region: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const interactive = target.closest('button, input, select, textarea, a, [role], [tabindex], [contenteditable], [draggable="true"], .nodrag, .selectable, .mono, .mono-box, pre, code');
  if ((interactive && region instanceof Element && region.contains(interactive)) || getComputedStyle(target).userSelect === "text") return false;
  // The band's leading group (.tb-lead: no box under Classic, a Liquid Glass capsule) is bare chrome like the band.
  const lead = target.closest(".tb-lead");
  const chrome = lead && lead.parentElement === region ? lead : region;
  const title = target.closest(".tb-title");
  const popBar = region instanceof Element && region.matches(".pop-bar") && target.closest(".pop-bar") === region;
  return popBar || title?.parentElement === chrome || target === region || target === chrome || target.matches(".window-drag-space");
}

/** Marks chrome whose bare ground drags the window (a frame's DragRegion, WindowBand, a frame's column): the nearest one holding the press is the region. */
export const WINDOW_DRAG_ATTR = "data-window-drag";

// Detached shells use .pop-bar rather than TopBand, and frames mark their chrome with data-window-drag. Delegate so both
// get the same native gestures, including bars mounted after the shared frame module loads. Under a frame the room of the
// Windows window buttons is the title bar above the stage (`.shell > .win-room`, windowCaption.css).
document.addEventListener("mousedown", (event) => {
  if (!(event.target instanceof Element)) return;
  const bar = event.target.closest(`.pop-bar, [${WINDOW_DRAG_ATTR}], .shell > .win-room`);
  if (bar) windowDrag(event, bar);
});

// Windows: a right click on the bare title bar opens the window menu (frame/WindowMenu.tsx), and so does Alt+Space, at the
// window's top-left corner. Everything that drags the window is title bar; a control on it keeps its own menu, and
// a key something already took is left alone.
const TITLE_BAR = `.topband, .sidebar .drag, .setup-drag, .skin-edge, .pop-bar, [${WINDOW_DRAG_ATTR}], .shell > .win-room`;
document.addEventListener("contextmenu", (event) => {
  // `defaultPrevented` says nothing here: the desktop prevents every context menu before the page sees it (context_menu_script).
  if (windowChromePlatform() !== "windows" || !(event.target instanceof Element)) return;
  if (!isBareChrome(event.target, event.target.closest(TITLE_BAR))) return;
  event.preventDefault();
  windowMenuAt.value = { x: event.clientX, y: event.clientY };
});
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || event.defaultPrevented || windowChromePlatform() !== "windows") return;
  event.preventDefault();
  windowMenuAt.value = windowMenuAt.peek() ? null : { x: 8, y: 8 };
});
