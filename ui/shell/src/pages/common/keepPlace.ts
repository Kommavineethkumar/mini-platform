// The keyboard keeps its place on a page when the control that had it goes away. A row is removed (Unpin, Remove, Forget), a button
// is swapped for another or for plain words (Record becomes the recorder, "Use this theme" becomes "In use"), a row moves in its
// list, or a button is turned off while its action runs: each drops focus on <body>, and the shell's own keeper
// (frame/focusKeeper.ts) can then only give it to the pane, so the next Tab starts from the top of the page. `Page` uses this for
// every page: focus goes to what took the control's place, else the same kind of control on the next row, else the row before, else
// whatever comes next on the page. A component that moves focus itself as it draws (a layout effect) goes first and is left alone.
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import { ROW_OFF } from "./rowStops";

const STOPS = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]';
const MODAL = '[aria-modal="true"]';
/** A layer that takes focus for a while and gives it back: what has focus in one is not the person's place on the page. */
const PASSING = `${MODAL}, .mini-menu`;

/** A part that puts focus back itself, a moment after it draws, on something better than the nearest control. */
export const OWN_FOCUS = { "data-own-focus": "" } as const;

/** Nothing on the page has the keyboard: focus fell to the page, or the shell's keeper has since put it on the pane itself. */
export function focusIsLost(doc: Document = document): boolean {
  const a = doc.activeElement;
  return !a || a === doc.body || !a.isConnected || a.classList.contains("pane");
}

/** Where a control stood when it went: the box it was in and the boxes around that, its neighbours there, and what took its place. */
interface Spot { boxes: HTMLElement[]; swap: Element | null; after: Element | null; before: Element | null }

const outOfSight = (el: Element): boolean => {
  if (el.closest("[hidden],[inert],[aria-hidden='true']")) return true;
  for (let d = el.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])") ?? null) if (!d.querySelector(":scope > summary")?.contains(el)) return true;
  return false;
};

/** On screen, where there is a layout to ask (a page kept in a hidden tab is not). */
const drawn = (el: Element): boolean => el.getClientRects().length > 0 || document.documentElement.getClientRects().length === 0;

/** The first control of `el` (itself or inside) to land on; with `like`, only one of the same kind as the one that went. */
function stopIn(el: Element, like: HTMLElement | null): HTMLElement | null {
  const all = [...(el.matches(STOPS) ? [el as HTMLElement] : []), ...el.querySelectorAll<HTMLElement>(STOPS)]
    .filter((x) => (x.tabIndex >= 0 || x.hasAttribute(ROW_OFF)) && !x.classList.contains("set-help-btn") && !outOfSight(x) && drawn(x));
  // A row's button is named for its row, so "Unpin all" under a list is not taken for one more "Unpin".
  const kind = (x: HTMLElement) => `${x.tagName} ${x.className} ${x.getAttribute("aria-haspopup")} ${x.hasAttribute("aria-label")}`;
  return (like ? all.find((x) => kind(x) === kind(like)) : all[0]) ?? null;
}

function nearest(spot: Spot, like: HTMLElement | null, within: HTMLElement): HTMLElement | null {
  let box = spot.boxes.find((b) => within.contains(b));
  if (!box) return null;
  const known = box === spot.boxes[0];
  const inBox = (el: Element | null) => (known && el?.parentElement === box ? el : null);
  let after: Element | null = inBox(spot.after) ?? (known ? null : box.firstElementChild);
  let before: Element | null = inBox(spot.before);
  const beside = (kind: HTMLElement | null): HTMLElement | null => {
    for (let el = after; el; el = el.nextElementSibling) { const hit = stopIn(el, kind); if (hit) return hit; }
    for (let el = before; el; el = el.previousElementSibling) { const hit = stopIn(el, kind); if (hit) return hit; }
    return null;
  };
  const swap = inBox(spot.swap);
  const here = (swap && stopIn(swap, null)) ?? beside(like);
  if (here) return here;
  for (;;) {
    const hit = beside(null);
    if (hit) return hit;
    if (box === within) return null;
    // Nothing left to stop at here: go on from the box itself.
    after = box.nextElementSibling;
    before = box.previousElementSibling;
    const up: HTMLElement | null = box.parentElement;
    if (!up) return null;
    box = up;
  }
}

/** Watch `root` (a page). Returns the function that stops. */
export function installKeepPlace(root: HTMLElement): () => void {
  /** What had focus last, and what had it last outside a dialog or menu (the person's place on the page). */
  let last: HTMLElement | null = null;
  let ground: HTMLElement | null = null;
  const spots = new Map<HTMLElement, Spot>();
  // Focus moved here under a key that is still held: its repeats must not press the next row's button too.
  let moved = false;
  // The mouse took focus off the control (WebKit does not focus a button it clicks): there is no keyboard place to keep.
  let mouse = false;

  const nobody = () => { const a = document.activeElement; return !a || a === document.body; };
  const topModal = () => [...document.querySelectorAll<HTMLElement>(MODAL)].filter((m) => !m.closest("[inert]")).at(-1);
  const give = (el: HTMLElement | null): boolean => { if (!el) return false; el.focus(); moved = document.activeElement === el; return moved; };

  const place = (): boolean => {
    if (mouse || !drawn(root)) return false;
    const modal = topModal();
    // With a dialog open, what changed in it; with none, the page under the one that closed.
    for (const el of new Set(modal ? [last, ground] : [ground, last])) {
      if (!el || (modal && !modal.contains(el) && !spots.get(el)?.boxes.some((b) => modal.contains(b)))) continue;
      if (root.contains(el)) {
        // Still here: it moved in its list, or it was off while its action ran. Off for now, it is waited for.
        if ((el as HTMLButtonElement).disabled || el.closest("fieldset[disabled]")) return false;
        if (!outOfSight(el) && give(el)) return true;
        continue;
      }
      const spot = spots.get(el);
      if (el.closest("[data-own-focus]") || spot?.boxes.some((b) => b.hasAttribute("data-own-focus"))) return false;
      if (spot && give(nearest(spot, el, modal && root.contains(modal) ? modal : root))) return true;
    }
    return false;
  };

  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (root.contains(t) && t !== root) {
      mouse = false;
      last = t;
      if (!t.closest(PASSING)) ground = t;
      for (const el of spots.keys()) if (el !== last && el !== ground) spots.delete(el);
      return;
    }
    // The shell's keeper gave focus to the pane because the control on this page is gone (it went while a dialog was open).
    if (t.contains(root) && ground && !root.contains(ground)) place();
    // Focus is elsewhere in the shell: the person left, or a dialog drawn there is open and will give it back.
    else if (!t.closest(PASSING) && !t.contains(root)) { last = null; ground = null; spots.clear(); }
  };
  const onPointer = () => { mouse = true; };
  const onKeyDown = (e: KeyboardEvent) => {
    if (moved && e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); }
    else if (!e.repeat) moved = false;
  };
  const onKeyUp = () => { moved = false; };

  const watch = new MutationObserver((records) => {
    if (!last) return;
    const added = new Set<Node>(records.flatMap((r) => [...r.addedNodes]));
    for (const el of new Set([last, ground])) {
      if (!el || root.contains(el) || spots.has(el)) continue;
      const r = records.find((x) => root.contains(x.target) && [...x.removedNodes].some((n) => n.contains(el)))
        ?? records.find((x) => [...x.removedNodes].some((n) => n.contains(el)));
      if (!r) continue;
      const boxes: HTMLElement[] = [];
      for (let b = r.target instanceof HTMLElement ? r.target : null; b && b !== root.parentElement; b = b.parentElement) boxes.push(b);
      const prev = r.previousSibling instanceof Element ? r.previousSibling : null;
      const next = r.nextSibling instanceof Element ? r.nextSibling : r.nextSibling?.nextSibling instanceof Element ? r.nextSibling.nextSibling : null;
      // Preact draws what replaces a node before it takes the old one out: a new node just before this one stands in its place.
      spots.set(el, { boxes, swap: prev && added.has(prev) ? prev : null, after: next, before: prev });
    }
    // While Tab goes from one control to the next, nothing has focus for a moment, and what a control draws as it loses focus (its
    // tip goes away) lands in that moment. Only a change that took the control out, or turned it off or on, is the page losing its place.
    const touched = (el: HTMLElement | null) => !!el && (!root.contains(el) || records.some((r) => (r.type === "attributes" ? r.target.contains(el) : [...r.removedNodes].some((n) => n.contains(el)))));
    if (nobody() && (touched(last) || touched(ground))) place();
  });

  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => {
    watch.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
  };
}

/** The same for a dialog that opens outside every page: `dialog` is a selector for it. It must be one dialog from its first draw to its last. */
export function useKeepPlaceInDialog(dialog: string): void {
  useEffect(() => {
    // The copy of one that is fading out (`data-exit`) is not it.
    const el = [...document.querySelectorAll<HTMLElement>(`${dialog}:not([data-exit])`)].at(-1);
    return el ? installKeepPlace(el) : undefined;
  }, []);
}

/** `on` false: the page puts focus where it belongs itself, on every change (the setup). */
export function useKeepPlace(ref: RefObject<HTMLElement>, on = true): void {
  useEffect(() => (on && ref.current ? installKeepPlace(ref.current) : undefined), []);
}
