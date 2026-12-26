// Builder-specific screen focus helper built on shared @mini/kit/src/keepFocus.
import { type KeepFocusOptions, type LeftRow, keepFocus, useKeepFocus } from "@mini/kit/src/keepFocus";
import { useCallback, useRef } from "preact/hooks";

export { keepFocus, useKeepFocus, type KeepFocusOptions, type LeftRow };

/** The control of a row of tabs that has its Tab stop, in the header or over the app: how the app is shown. */
const SHOWN_AS = '.bd-work-mode .mini-seg [tabindex="0"], .bd-stage-bar .mini-seg [tabindex="0"]';

/** Where the keyboard goes on Builder's screen when the part it was on has made way for another. */
function onScreen(root: HTMLElement, gone: HTMLElement): HTMLElement | null {
  const shownAs = root.querySelector<HTMLElement>(SHOWN_AS);
  const chat = root.querySelector<HTMLElement>(".bd-thread:not(.bd-docked) .bd-thread-composer textarea:not(:disabled)");
  // A screen opened from the map: the same screen in the list beside the app.
  const opened = gone.closest(".bd-map") && gone.getAttribute("aria-label")?.replace(/^Open /, "");
  const listed = opened ? [...root.querySelectorAll<HTMLElement>(".bd-rail-item")].find((b) => b.querySelector(".bd-rail-name")?.textContent === opened) : undefined;
  // The map, every size at once, a message over the app, Edit's tools: the app stays, so the keyboard stays with how it is shown.
  const next = listed ?? (gone.closest(".bd-map, .bd-sizes, .pv-toast, .bd-stage-tools, .bd-stage-under") ? shownAs ?? chat : chat ?? shownAs);
  if (next || !root.querySelector(".bd-work-mode")) return next ?? root.querySelector<HTMLElement>("header button:not(:disabled)");
  // An app just opened: the header gets its tabs a moment after the rest.
  const until = performance.now() + 600;
  const wait = () => {
    if (!root.isConnected || !document.hasFocus() || (document.activeElement && document.activeElement !== document.body)) return;
    const tabs = root.querySelector<HTMLElement>(SHOWN_AS);
    if (tabs) tabs.focus({ preventScroll: true }); else if (performance.now() < until) requestAnimationFrame(wait);
  };
  requestAnimationFrame(wait);
  return null;
}

/** The ref for Builder's whole screen: an app opened from Start, a map or a notice put away, never drops the keyboard to the page. */
export function useScreenFocus(screen: { current: HTMLDivElement | null }): (el: HTMLDivElement | null) => void {
  const stop = useRef<() => void>();
  return useCallback((el) => {
    screen.current = el;
    stop.current?.();
    stop.current = el ? keepFocus(el, ({ gone }) => onScreen(el, gone)) : undefined;
  }, []);
}
