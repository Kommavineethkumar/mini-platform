// Keyboard focus must not be left on the page itself because the control that had it went away: a tab or a pane was closed, the
// sidebar folded to a rail or out of sight, a menu's opener was in the view its command closed. The next Tab would then start
// from the top of the window. The keeper remembers what had focus; when that is gone and focus has fallen to the page, it puts
// focus on the nearest thing that is still there: in a sidebar list the same row where it is now, else the row that took its
// place; elsewhere in the sidebar its first control; otherwise the view in front, or the home page when none is open.
import { focused } from "../state/store";
import { noteFocus } from "./focusReturn";
import { LISTS, stopAt, stopsOf } from "./sidebar/listStops";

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

/** Whether the last thing the person did was press a key. A click that closes a tab must not leave a ring round the next view. */
let byKey = false;
const onKey = () => { byKey = true; };
const onPointer = () => { byKey = false; };

/**
 * Put focus on `el`. A pane is not a control, so it can take focus only while it is given it here: it is focusable from a script
 * for as long as it holds focus and plain again once focus moves on (nothing for Tab to stop at, nothing that reads as a control).
 * Its ring shows only for someone using the keyboard. A browser draws it for any focus a script gives, so a pane given focus
 * after a press, or when an app opened the view, is marked `data-quiet-focus` (styles.css).
 */
export function giveFocus(el: HTMLElement | null): void {
  if (!el) return;
  if (el.classList.contains("pane") && !el.hasAttribute("tabindex")) {
    el.setAttribute("tabindex", "-1");
    if (!byKey) el.setAttribute("data-quiet-focus", "");
    el.addEventListener("blur", () => { el.removeAttribute("tabindex"); el.removeAttribute("data-quiet-focus"); }, { once: true });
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

/**
 * Where focus goes with no view open. The home page is what shows then, so someone using the keyboard goes on from its question
 * (its first tile when there is no Agent). After a press it is the shell's own first control: a text field would bring up a
 * touch keyboard nobody asked for.
 */
function noViewStop(): HTMLElement | null {
  const home = byKey ? [...document.querySelectorAll<HTMLElement>(".home-ask-input, .home-app")].find(shown) : null;
  return home ?? firstStop(document.querySelector(".topband")) ?? firstStop(document.querySelector(".sidebar"));
}

/** How long a view that is being opened may take to be drawn before focus goes to the shell's own controls instead. */
export const FRONT_VIEW_WAIT_MS = 1000;

/** A stop of a sidebar list: the element, and its row's name, since a row that moves is drawn again as another element. */
interface Stop { el: HTMLElement; key: string | null }
/** Where focus is in a sidebar list: its own stop, then the ones to go to when that is gone, nearest first (the next rows, then the ones before). */
interface Place { at: Stop; near: Stop[] }
/** How many rows on each side are remembered: closing a group or a selection can take several rows at once. */
const NEAR = 40;

const rowKey = (el: Element): string | null => el.closest("[data-entry]")?.getAttribute("data-entry") ?? null;
const stopOf = (el: HTMLElement): Stop => ({ el, key: el.matches(".sb-r, .sb-inbox-open") ? rowKey(el) : null });

/** The place `el` has in a sidebar list, or null when it is in none. A row's own small buttons (Close, Snooze, its triangle) stand at the row. */
function placeOf(el: HTMLElement): Place | null {
  const sidebar = el.closest(LISTS) && el.closest(".sidebar");
  if (!sidebar) return null;
  const at = stopAt(el);
  if (!at) return null;
  const all = stopsOf(sidebar);
  const i = all.indexOf(at);
  if (i < 0) return null;
  return { at: stopOf(at), near: [...all.slice(i + 1, i + 1 + NEAR), ...all.slice(Math.max(0, i - NEAR), i).reverse()].map(stopOf) };
}

/** The element a stop is now: itself, or the row of the same name drawn again elsewhere in the list. */
function live(s: Stop): HTMLElement | null {
  if (s.el.isConnected && shown(s.el)) return s.el;
  if (!s.key) return null;
  for (const el of document.querySelectorAll<HTMLElement>(`.sidebar [data-entry="${CSS.escape(s.key)}"] > .sb-r`)) if (shown(el)) return el;
  return null;
}
function placeNow(p: Place): HTMLElement | null {
  const same = live(p.at);
  if (same) return same;
  for (const s of p.near) { const el = live(s); if (el) return el; }
  return null;
}

/** Put focus in the view in front, waiting for one that is still being opened or for a dialog on its way out; with no view, on the shell's own controls. A caller can stop the wait with `mayFocus`. */
export function focusFront(until = Date.now() + FRONT_VIEW_WAIT_MS, mayFocus = () => true): void {
  if (!mayFocus()) return;
  const waiting = Date.now() < until;
  if (waiting && document.querySelector('[aria-modal="true"]')) { requestAnimationFrame(() => focusFront(until, mayFocus)); return; }
  const to = frontView(!waiting || !focused.peek());
  if (to) giveFocus(to);
  else if (waiting && focused.peek()) requestAnimationFrame(() => focusFront(until, mayFocus));
  else giveFocus(noViewStop());
}

/**
 * An app's frame went out of sight, as when one app opened another ("Run a recipe on this…"). It is kept running, and an engine may
 * leave the keyboard in it, where typing goes into a note nobody sees. If it had the keyboard, the view in front gets it. Left alone
 * when the frame did not have it, or when the person has gone to another control meanwhile.
 */
export function frameHidden(frame: HTMLElement): void {
  if (document.activeElement !== frame) return;
  const there = () => { const a = document.activeElement; return !a || a === document.body || a === frame; };
  requestAnimationFrame(() => focusFront(undefined, there));
}

/**
 * An app that opens is given the keyboard at once, before its page is there. The page then comes from another process, and Chrome goes on
 * sending the keys to the app that had them, out of sight by now, or to nobody. So it is given again to the page that has loaded.
 */
export function refocusLoaded(frame: HTMLElement): void {
  if (document.activeElement !== frame) return;
  frame.blur(); // focusing what already has focus does nothing
  frame.focus({ preventScroll: true });
}

/**
 * For about a quarter of a second after a view comes into sight, Chrome does not know yet that the pointer is over the app: a press
 * lands on the page around it, on the frame itself. Such a press must not take the keyboard out of the app, where the person had just
 * been put: everything they typed next would go nowhere.
 */
function onFramePress(e: MouseEvent): void {
  const t = e.target;
  if (!(t instanceof HTMLIFrameElement) || !t.dataset.item) return;
  e.preventDefault();
  if (document.activeElement !== t) t.focus({ preventScroll: true });
}

/** Watch `root` (the shell). Returns the function that stops. */
export function installFocusKeeper(root: HTMLElement = document.body): () => void {
  let last: HTMLElement | null = null;
  let fromSidebar = false;
  let place: Place | null = null;
  /** The control that has focus shows the ring, so the one that follows it does too (after a click neither does). */
  let ring = false;
  let queued = false;
  /** The sheet or panel beside the app (Discussions, What changed, the team shelf) it was in: that keeps the keyboard itself (`useFocusScope`). */
  let layer: Element | null = null;
  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === document.body) return;
    last = t;
    layer = t.closest('.mini-sheet[role="dialog"]');
    noteFocus(t);
    ring = t.matches(":focus-visible");
    // A row's menu opened from the sidebar still belongs to that row: "Close" in it takes the row away, and the menu with it.
    if (fromSidebar && t.closest(".mini-menu")) return;
    fromSidebar = !!t.closest(".sidebar");
    place = fromSidebar ? placeOf(t) : null;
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
    giveFocus(noViewStop());
  };
  const check = () => {
    queued = false;
    if (!last || !free()) return;
    // Still there and showing: the person clicked on empty ground, which is theirs to do.
    if (last.isConnected && shown(last)) return;
    if (layer?.isConnected && shown(layer)) return;
    last = null;
    // It was in the sidebar and the sidebar still shows (a row was closed or moved, it folded to a rail): stay there.
    const row = fromSidebar && place ? placeNow(place) : null;
    const side = row ?? (fromSidebar ? firstStop(document.querySelector(".sidebar")) : null);
    if (side) { side.focus({ preventScroll: true, ...(ring ? { focusVisible: true } : {}) }); if (row) row.scrollIntoView?.({ block: "nearest" }); }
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
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("mousedown", onFramePress, true);
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden", "inert"] });
  return () => { document.removeEventListener("focusin", onFocusIn); document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true); document.removeEventListener("mousedown", onFramePress, true); byKey = false; watch.disconnect(); last = null; };
}
