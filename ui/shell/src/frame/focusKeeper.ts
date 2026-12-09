// Keyboard focus must not be left on the page itself because the control that had it went away: a tab or a pane was closed, the
// sidebar folded to a rail or out of sight, a menu's opener was in the view its command closed. The next Tab would then start
// from the top of the window. The keeper remembers what had focus; when that is gone and focus has fallen to the page, it puts
// focus on the nearest thing that is still there: the sidebar when it came from the sidebar, otherwise the view in front.
import { focused } from "../state/store";

const STOPS = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]';
/** A layer that looks after its own focus while it is open (and gives it back when it closes). */
const LAYER = '[aria-modal="true"], [role="menu"], [role="listbox"]';

const shown = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest('[inert],[hidden],[aria-hidden="true"]');
function firstStop(scope: Element | null): HTMLElement | null {
  if (!scope) return null;
  for (const el of scope.querySelectorAll<HTMLElement>(STOPS)) if (el.tabIndex >= 0 && shown(el)) return el;
  return null;
}

/** The pane of the view in front (it takes focus from a script, never from Tab), or the first pane. */
export function frontPane(): HTMLElement | null {
  const id = focused.peek()?.id;
  return (id ? document.getElementById(`pane-${id}`) : null) ?? document.querySelector<HTMLElement>(".pane");
}

/** Where focus goes when what had it is gone. `fromSidebar`: it was in the sidebar, so it stays there if the sidebar still shows. */
export function focusFallback(fromSidebar: boolean): HTMLElement | null {
  if (fromSidebar) { const s = firstStop(document.querySelector(".sidebar")); if (s) return s; }
  const id = focused.peek()?.id;
  const frame = id ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(id)}"]`) : null;
  if (frame && shown(frame)) return frame;
  const pane = frontPane();
  if (pane && shown(pane)) return pane;
  return firstStop(document.querySelector(".topband")) ?? firstStop(document.querySelector(".sidebar"));
}

/** Watch `root` (the shell). Returns the function that stops. */
export function installFocusKeeper(root: HTMLElement = document.body): () => void {
  let last: HTMLElement | null = null;
  let fromSidebar = false;
  let queued = false;
  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === document.body) return;
    last = t;
    fromSidebar = !!t.closest(".sidebar");
  };
  const check = () => {
    queued = false;
    const a = document.activeElement;
    if (!last || (a && a !== document.body)) return;
    // Still there and showing: the person clicked on empty ground, which is theirs to do.
    if (last.isConnected && shown(last)) return;
    if (document.querySelector(LAYER)) return;
    const to = focusFallback(fromSidebar);
    last = null;
    to?.focus({ preventScroll: true });
  };
  // After the frame that made the change: a part that moves focus itself as it re-renders (a reordered tile, a closing dialog) goes first.
  const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 16);
  const watch = new MutationObserver(() => {
    if (queued || !last) return;
    const a = document.activeElement;
    if (a && a !== document.body) return;
    queued = true;
    later(check);
  });
  document.addEventListener("focusin", onFocusIn);
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden", "inert"] });
  return () => { document.removeEventListener("focusin", onFocusIn); watch.disconnect(); last = null; };
}
