// Keyboard focus must not be left on the page itself because the control that had it went away: a tab or a pane was closed, the
// sidebar folded to a rail or out of sight, a menu's opener was in the view its command closed. The next Tab would then start
// from the top of the window. The keeper remembers what had focus; when that is gone and focus has fallen to the page, it puts
// focus on the nearest thing that is still there: the sidebar when it came from the sidebar, otherwise the view in front.
import { focused } from "../state/store";
import { noteFocus } from "./focusReturn";

const STOPS = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]';
/** A layer that looks after its own focus while it is open (and gives it back when it closes). */
const LAYER = '[aria-modal="true"], .mini-menu';

const shown = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest('[inert],[hidden],[aria-hidden="true"]');
function firstStop(scope: Element | null): HTMLElement | null {
  if (!scope) return null;
  for (const el of scope.querySelectorAll<HTMLElement>(STOPS)) if (el.tabIndex >= 0 && shown(el)) return el;
  return null;
}

/** The pane of the view in front, or the first pane. */
export function frontPane(): HTMLElement | null {
  const id = focused.peek()?.id;
  return (id ? document.getElementById(`pane-${id}`) : null) ?? document.querySelector<HTMLElement>(".pane");
}

/**
 * Put focus on `el`. A pane is not a control, so it can take focus only while it is given it here: it is focusable from a script
 * for as long as it holds focus and plain again once focus moves on (nothing for Tab to stop at, nothing that reads as a control).
 */
export function giveFocus(el: HTMLElement | null): void {
  if (!el) return;
  if (el.classList.contains("pane") && !el.hasAttribute("tabindex")) {
    el.setAttribute("tabindex", "-1");
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
  }
  el.focus({ preventScroll: true });
}

/** The view in front, if it can take focus now: an app's frame, or the pane of a built-in page (and of an app whose frame never came: `settle`). */
function frontView(settle: boolean): HTMLElement | null {
  const it = focused.peek();
  const frame = it ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(it.id)}"]`) : null;
  if (frame && shown(frame)) return frame;
  if (it && it.appId !== "core" && !settle) return null;
  const pane = frontPane();
  return pane && shown(pane) ? pane : null;
}

/** How long a view that is being opened may take to be drawn before focus goes to the shell's own controls instead. */
export const FRONT_VIEW_WAIT_MS = 1000;

/** Watch `root` (the shell). Returns the function that stops. */
export function installFocusKeeper(root: HTMLElement = document.body): () => void {
  let last: HTMLElement | null = null;
  let fromSidebar = false;
  let queued = false;
  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === document.body) return;
    last = t;
    noteFocus(t);
    fromSidebar = !!t.closest(".sidebar");
  };
  // After the frame that made the change: a part that moves focus itself as it re-renders (a reordered tile, a closing dialog) goes first.
  const later = (f: () => void) => { if (typeof requestAnimationFrame === "function") requestAnimationFrame(f); else setTimeout(f, 16); };
  const free = () => { const a = document.activeElement; return (!a || a === document.body) && !document.querySelector(LAYER); };
  // The view in front may still be on its way in (a tab was closed and the next one is being drawn): wait for it rather than
  // jump to the top bar. With no view at all, the shell's first control is what is left.
  const toFront = (until: number) => {
    if (!free()) return;
    const waiting = !!focused.peek() && Date.now() < until;
    const to = frontView(!waiting);
    if (to) { giveFocus(to); return; }
    if (waiting) { later(() => toFront(until)); return; }
    giveFocus(firstStop(document.querySelector(".topband")) ?? firstStop(document.querySelector(".sidebar")));
  };
  const check = () => {
    queued = false;
    if (!last || !free()) return;
    // Still there and showing: the person clicked on empty ground, which is theirs to do.
    if (last.isConnected && shown(last)) return;
    last = null;
    // It was in the sidebar and the sidebar still shows (a row was closed, it folded to a rail): stay there.
    const side = fromSidebar ? firstStop(document.querySelector(".sidebar")) : null;
    if (side) side.focus({ preventScroll: true });
    else toFront(Date.now() + FRONT_VIEW_WAIT_MS);
  };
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
