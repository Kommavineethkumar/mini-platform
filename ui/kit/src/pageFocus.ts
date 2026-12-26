// The keyboard's place in an app when nothing nearer looks after it. A press can take away the very control that was pressed: Back
// goes with the page it closes, Undo turns itself off with nothing left to undo, a tab's own button is drawn again. The engine
// then puts the keyboard on the page itself, the next Tab starts from the app's first button and a screen reader says nothing.
// Lists, dialogs and whole apps have their own rule for this (`useKeepFocus`, and several apps' keepFocus.ts), and they go first:
// this one acts only when the keyboard has been on nothing for a moment, and only for somebody who is using keys.
import { canFocus, focusFirst, focusFree, focusNear, focusPlace, movedBack, pairOf, type FocusPlace } from "./focusPlace";

/** How long the app has to put the keyboard somewhere itself. A view that is read first takes a moment. */
export const PLACE_WAIT_MS = 400;
/** A control that turned itself off may only be busy ("Saving…"): it has this long to come back. */
export const BUSY_WAIT_MS = 1500;

/** What opens over the page and goes again as a whole. */
const LAYER = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog';
/** A field that leaves was closed on purpose (a name was typed, a card on a board was written), and what follows is the app's to say. */
const TYPED = 'textarea,select,input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]),[contenteditable]:not([contenteditable="false"])';

/** Whether `el` comes after the place on the page, so that Tab from the place would have come to it. */
const isAfter = (place: FocusPlace, el: Element): boolean => place.levels.some((l) => l.after.some((s) => s === el || s.contains(el)));

const nameOf = (el: Element): string => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();

/** The same control where a view was drawn anew (a tab of a switch that belongs to each of its pages). Only when there is one of that name. */
function drawnAgain(was: HTMLElement): HTMLElement | null {
  const name = nameOf(was);
  if (was.isConnected || !name) return null;
  const same = [...was.ownerDocument.querySelectorAll<HTMLElement>(was.tagName)].filter((x) => nameOf(x) === name && canFocus(x) && x.getClientRects().length > 0);
  return (same.length === 1 && same[0]) || null;
}

/** Watches a whole page. Returns the function that stops. */
export function keepPageFocus(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win || typeof MutationObserver === "undefined") return () => {};
  /** Where the keyboard is, or was until the control under it left. */
  let place: FocusPlace | null = null;
  /** Where it was before it went into the layer that is open. */
  let opener: FocusPlace | null = null;
  let layer: Element | null = null;
  /** What the keyboard has just left, for the rest of this moment: it may only be on its way to another row. */
  let left: HTMLElement | null = null;
  let byKey = false;
  let held = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;

  const forget = () => { place = null; since = 0; clearTimeout(timer); timer = undefined; };
  const there = (p: FocusPlace) => p.el.isConnected && canFocus(p.el);
  /** Focus is on nothing, or still on the control that is off: an engine takes it from there only when it next draws. */
  const free = () => focusFree() || (!!place && doc.activeElement === place.el && !there(place));
  /** The place to go back to: what opened the layer, once that has closed. */
  const wanted = (): FocusPlace | null => (!layer || (layer.isConnected && !layer.closest("[inert],[hidden]")) ? place : opener ?? place);
  const lost = (): FocusPlace | null => (byKey && place && !there(place) && free() && doc.hasFocus() ? wanted() : null);

  const goTo = (p: FocusPlace): "same" | "near" | false => {
    const again = drawnAgain(p.el);
    if (again && focusFirst([again])) return "same";
    return focusNear(p) && "near";
  };

  const look = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!place) return;
    if (!free()) { since = 0; return; }
    if (there(place)) {
      // Back on after a pause: the keyboard was on it the whole time, as far as anybody could tell.
      if (since && byKey && !held && doc.hasFocus()) focusNear(place);
      since = 0;
      return;
    }
    since ||= Date.now();
    const off = place.el.isConnected && (place.el as HTMLButtonElement).disabled;
    // In a dialog's footer Cancel stands beside Save: the dialog keeps that place itself, for as long as it takes.
    if (off && place.el.closest(".df")) return;
    const wait = (off && !pairOf(place) ? BUSY_WAIT_MS : PLACE_WAIT_MS) - (Date.now() - since);
    // A key that is still down would go on pressing whatever the keyboard lands on.
    if (wait > 0 || held) { timer = setTimeout(look, Math.max(wait, 50)); return; }
    const to = lost();
    forget();
    if (to) goTo(to);
  };
  const watch = new MutationObserver((records) => {
    const mover = place?.el ?? left;
    if (mover && movedBack(mover, records)) since = 0;
    else if (place && (timer ? there(place) : free())) look();
  });
  // Only while keys are in use and there is a place to keep: a page that is drawn all the time costs nothing otherwise.
  let watching = false;
  const attend = () => {
    const on = byKey && !!place;
    if (on === watching) return;
    watching = on;
    if (on) watch.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "inert"] });
    else watch.disconnect();
  };

  const onIn = (e: FocusEvent) => {
    const el = e.target;
    if (!(el instanceof win.HTMLElement)) return;
    const into = el.closest(LAYER);
    if (into && into !== layer && !layer?.contains(into) && !place?.el.closest(LAYER)) opener = place;
    if (!into) opener = null;
    forget();
    layer = into;
    place = el.matches(TYPED) ? null : focusPlace(el);
    attend();
  };
  const onOut = (e: FocusEvent) => {
    const was = place;
    if (was && byKey) { left = was.el; setTimeout(() => { left = null; }, 0); }
    // Left on purpose: the control is still there and could still be used.
    queueMicrotask(() => { if (was && place === was && e.target === was.el && there(was) && focusFree()) forget(); });
    // The page is watched for the rest of this moment too, for what is only being moved.
    setTimeout(attend, 0);
  };
  const onKey = (e: KeyboardEvent) => {
    byKey = true;
    held = true;
    attend();
    if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
    // Tab before the wait is over goes on from the place, not from the top of the page.
    const from = lost();
    if (!from) return;
    forget();
    // On the same control again, the step itself is still to be made; on its neighbour it has been, if that was the way it went.
    if (goTo(from) !== "near" || !doc.activeElement) return;
    if (isAfter(from, doc.activeElement) !== e.shiftKey) { e.preventDefault(); e.stopPropagation(); }
  };
  const onKeyUp = () => { held = false; };
  const onPress = () => { byKey = false; forget(); attend(); };
  // A screen reader presses with a click that has no pointer behind it.
  const onClick = (e: MouseEvent) => { if (e.detail === 0 && !byKey) { byKey = true; attend(); } };

  doc.addEventListener("focusin", onIn, true);
  doc.addEventListener("focusout", onOut, true);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("keyup", onKeyUp, true);
  doc.addEventListener("pointerdown", onPress, true);
  doc.addEventListener("click", onClick, true);
  win.addEventListener("blur", onKeyUp);
  return () => {
    forget();
    watch.disconnect();
    doc.removeEventListener("focusin", onIn, true);
    doc.removeEventListener("focusout", onOut, true);
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("keyup", onKeyUp, true);
    doc.removeEventListener("pointerdown", onPress, true);
    doc.removeEventListener("click", onClick, true);
    win.removeEventListener("blur", onKeyUp);
  };
}

// Every app's frame has it from the kit's first import. The shell's own window has a keeper that knows its panes (focusKeeper.ts).
if (typeof window !== "undefined" && window.parent !== window) keepPageFocus(document);
