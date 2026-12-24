// The menu bar window dragged off its icon: its head moves it, and from then on (or from More) it stays open beside other work until its
// own Close button puts it back. The desktop decides what counts as a drag and remembers the place (mini-desktop native/auxiliary.rs).
import { useEffect } from "preact/hooks";
import { IconButton, MenuItem } from "@mini/kit";
import { closeMenubarPopover, dragMenubarWindow, keepMenubarWindow, menubarSession } from "../../state/desktopBridge";
import { windowChromePlatform } from "../../state/windowOps";

/** True while the window stays open by itself. */
export const isKept = (): boolean => !!menubarSession.value.kept;

/** A press on the head's bare ground (its words and Mini's face too) moves the window; its buttons keep their presses. */
function onDown(e: MouseEvent): void {
  if (e.button !== 0 || e.defaultPrevented || !(e.target instanceof Element) || !e.target.closest(".mb-head") || e.target.closest("button, a, input, textarea, [role='menu']")) return;
  // macOS moves the window from the press itself. On Linux the window manager takes the keyboard for a drag, which the desktop must be
  // able to tell from the person going elsewhere: there a drag starts once the pointer moves, never on a plain click.
  if (windowChromePlatform() !== "linux") { dragMenubarWindow(); return; }
  const stop = new AbortController();
  const { clientX: x, clientY: y } = e;
  window.addEventListener("mousemove", (m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > 3) { stop.abort(); dragMenubarWindow(); } }, { signal: stop.signal });
  window.addEventListener("mouseup", () => stop.abort(), { signal: stop.signal });
}

export function useHeadDrag(root: { current: HTMLElement | null }): void {
  useEffect(() => {
    const el = root.current;
    el?.addEventListener("mousedown", onDown);
    return () => el?.removeEventListener("mousedown", onDown);
  }, []);
}

export const CloseKept = () => (isKept() ? <IconButton icon="x" label="Close" onClick={closeMenubarPopover} /> : null);

export const KeepOpenItem = ({ go }: { go: (fn: () => void) => () => void }) =>
  (isKept() ? null : <MenuItem icon="pin" onClick={go(keepMenubarWindow)}>Keep this window open</MenuItem>);
