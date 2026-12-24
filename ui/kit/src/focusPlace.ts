// Where the keyboard can stop, and where it goes when the control it was on is gone. Used by the kit's overlays (what a dialog's
// Tab wraps between, where focus lands when an overlay's opener has left) and by lists whose rows come and go (`useKeepFocus`).
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** Everything the browser itself gives a Tab stop, plus anything with a `tabindex` (`isTabStop` leaves out -1). */
export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls],iframe,[tabindex]';

/** The `<summary>` that opens and closes `d`: its first one. Any other is plain text and no stop. */
const summaryOf = (d: Element): Element | null => [...d.children].find((c) => c.tagName === "SUMMARY") ?? null;

/** In a closed `<details>`, and not in the summary that opens it. Its boxes can still be measured, so it has to be asked. */
function folded(el: Element): boolean {
  for (let d = el.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) {
    if (!d.hasAttribute("open") && !summaryOf(d)?.contains(el)) return true;
  }
  return false;
}

/** In a `<fieldset disabled>` (its legend's own controls still work). */
function setOff(el: Element): boolean {
  for (let f = el.parentElement?.closest("fieldset[disabled]"); f; f = f.parentElement?.closest("fieldset[disabled]")) {
    if (!f.querySelector(":scope > legend")?.contains(el)) return true;
  }
  return false;
}

/** Could take focus if asked to: not disabled, folded away or inert. Says nothing about its box. */
export function canFocus(el: HTMLElement): boolean {
  if (el.tagName === "SUMMARY" && !el.hasAttribute("tabindex") && (el.parentElement?.tagName !== "DETAILS" || summaryOf(el.parentElement) !== el)) return false;
  if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "hidden") return false;
  return !(el as HTMLButtonElement).disabled && !setOff(el) && !folded(el) && !el.closest("[inert],[hidden]");
}

/** One of the page's Tab stops, wherever it is drawn. An editable or a player has none in its `tabIndex`, so only an attribute counts there. */
export const isTabStop = (el: HTMLElement): boolean => canFocus(el) && (!el.hasAttribute("tabindex") || el.tabIndex >= 0);

const isRadio = (el: Element): el is HTMLInputElement => el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio" && !!(el as HTMLInputElement).name;

/**
 * The Tab stops inside `root`, in page order, each one showing. A group of radios is one stop, as in the browser: the one
 * focus is on, else the chosen one, else the first.
 */
export function tabStops(root: ParentNode): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => isTabStop(x) && x.getClientRects().length > 0 && getComputedStyle(x).visibility !== "hidden");
  const groups = new Map<Element | null, Map<string, HTMLInputElement>>();
  for (const r of all) {
    if (!isRadio(r)) continue;
    const form = r.closest("form");
    const names = groups.get(form) ?? new Map<string, HTMLInputElement>();
    groups.set(form, names);
    const had = names.get(r.name);
    if (!had || document.activeElement === r || (r.checked && document.activeElement !== had)) names.set(r.name, r);
  }
  return groups.size ? all.filter((x) => !isRadio(x) || groups.get(x.closest("form"))?.get(x.name) === x) : all;
}

/** Put focus on the first of `list` that takes it. A radio gives way to the chosen one of its group. */
export function focusFirst(list: Iterable<HTMLElement>): boolean {
  for (const x of list) {
    if (!canFocus(x)) continue;
    let to = x;
    if (isRadio(x) && !x.checked) {
      const scope = x.closest("form") ?? x.ownerDocument;
      to = [...scope.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.name === x.name && r.checked && !r.disabled && r.closest("form") === x.closest("form")) ?? x;
    }
    to.focus({ preventScroll: true });
    if (document.activeElement === to) return true;
  }
  return false;
}

/** Whether nothing on the page has the keyboard. */
export const focusFree = (): boolean => {
  const a = document.activeElement;
  return !a || a === document.body || a === document.documentElement;
};

/** How many neighbours each way are remembered at each level: enough for a few rows that leave together. */
const NEAR = 6;

/** Where a control was: itself, then each thing it was inside, with what came after and before. Taken while it is there. */
export interface FocusPlace { el: HTMLElement; levels: { box: Element; after: Element[]; before: Element[] }[] }

/** Note the place of `el`, up to `within` (the page by default). Null for the page itself. */
export function focusPlace(el: Element | null, within?: Element | null): FocusPlace | null {
  if (!(el instanceof HTMLElement) || el === document.body || el === document.documentElement) return null;
  const levels: FocusPlace["levels"] = [];
  const walk = (from: Element, to: "nextElementSibling" | "previousElementSibling") => {
    const out: Element[] = [];
    for (let s = from[to]; s && out.length < NEAR; s = s[to]) out.push(s);
    return out;
  };
  for (let at: Element | null = el; at && at !== document.body && at !== within; at = at.parentElement) {
    levels.push({ box: at, after: walk(at, "nextElementSibling"), before: walk(at, "previousElementSibling") });
  }
  return { el, levels };
}

/** The control in `box` like the one that left (the same button of the next row), else its first Tab stop, else nothing. */
function standIn(box: Element, was: HTMLElement): HTMLElement[] {
  const inside = [...(box.matches(FOCUSABLE) ? [box as HTMLElement] : []), ...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const live = inside.filter((x) => canFocus(x) && x.getClientRects().length > 0);
  const like = live.find((x) => x.tagName === was.tagName && x.className === was.className);
  const stops = live.filter(isTabStop);
  return like ? [like, ...stops] : stops;
}

const nameOf = (el: Element): string => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
/**
 * What the keyboard goes to beside a control that has turned itself off, as Move up does in the first row: its pair, the
 * one beside it whose name begins with the same word (Move down). Null for one without a pair, which may be only busy.
 */
export function pairOf({ el, levels }: FocusPlace): HTMLElement | null {
  if (!el.isConnected || canFocus(el) || el.closest('[aria-busy="true"],[inert],[hidden]')) return null;
  const next = (levels[0]?.before.length || levels[0]?.after.length ? levels[0] : levels[1]) ?? { before: [], after: [] };
  const near: HTMLElement[] = [];
  for (let i = 0; i < NEAR; i++) {
    for (const s of [next.before[i], next.after[i]]) {
      if (s instanceof HTMLElement && s.isConnected && s.matches(FOCUSABLE) && isTabStop(s) && s.getClientRects().length > 0) near.push(s);
    }
  }
  const word = nameOf(el).split(/\s/)[0];
  return near.find((x) => word && nameOf(x).split(/\s/)[0] === word) ?? null;
}

/**
 * Whether `el` was only moved, as a row is by its own Move down: a browser takes the keyboard off whatever is taken out of the page,
 * even when it is put back in the same moment. It has the keyboard again then.
 */
export function movedBack(el: HTMLElement, records: readonly MutationRecord[]): boolean {
  if (!el.isConnected || !canFocus(el) || !focusFree() || !document.hasFocus()) return false;
  if (!records.some((r) => [...r.removedNodes].some((n) => n === el || n.contains(el)))) return false;
  el.focus();
  return document.activeElement === el;
}

/** Gives focus back to where it was: that control, or when it is gone or cannot take focus, the nearest thing still there. */
export function focusNear(place: FocusPlace | null, within?: Element | null): boolean {
  if (!place) return false;
  const { el, levels } = place;
  if (el.isConnected && canFocus(el) && focusFirst([el])) return true;
  const beside = pairOf(place);
  if (beside && focusFirst([beside])) return true;
  for (const { box, after, before } of levels) {
    // Still there itself (a row whose button left): its own first control, unless it is the control that cannot take focus.
    if (box !== el && box.isConnected && focusFirst(standIn(box, el))) return true;
    for (const near of [after, before]) {
      for (const s of near) if (s.isConnected && s !== el && focusFirst(standIn(s, el))) return true;
    }
  }
  return !!within?.isConnected && within instanceof HTMLElement && focusFirst([...within.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isTabStop));
}

const afterEffects = (f: () => void): void => {
  let over = false;
  const go = () => { if (!over) { over = true; f(); } };
  // A window in the back gets no frames.
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(go, 0));
  setTimeout(go, 100);
};

/** How long a control that turned itself off may take to come back before the keyboard goes on to what is beside it. */
const OFF_WAIT_MS = 400;

/**
 * Watches `root` and keeps the keyboard in it (`useKeepFocus`). `wait`: a control that is only turned off, as Save is while it saves,
 * keeps its place and has the keyboard back once it is on again. In a dialog the next control is Cancel, and a second press must not
 * land there; one that stays off elsewhere hands on to its pair (`pairOf`). Returns the function that stops.
 */
export function keepFocusIn(root: HTMLElement, { wait = false }: { wait?: boolean } = {}): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let place: FocusPlace | null = null;
  /** The control in `place` was turned off with the keyboard on it. */
  let off = false;
  /** What the keyboard has just left, for the rest of this moment: it may only be on its way to another row. */
  let left: HTMLElement | null = null;
  const at = (el: Element | null) => { place = focusPlace(el, root); off = false; };
  const onIn = (e: FocusEvent) => { if (e.target !== root) at(e.target as Element); else place = null; };
  // Leaving on purpose (another control, a click on empty ground) forgets the place. A control that is being removed or
  // disabled can lose focus the same way, and that one is still wanted.
  const onOut = (e: FocusEvent) => {
    const was = place?.el;
    const to = e.relatedTarget as Node | null;
    queueMicrotask(() => { if (was && place?.el === was && was.isConnected && canFocus(was) && (to || focusFree())) place = null; });
    if (was && !to) { left = was; setTimeout(() => { left = null; }, 0); }
  };
  // Enter that ends a name typed in place takes its box away, and the browser gives the rest of that same press to whatever has
  // the keyboard next: moved at once, it would press the button beside the name too. The move waits until the press is over.
  let pressing = false;
  const soon = (fn: () => void) => { if (pressing) setTimeout(fn, 0); else queueMicrotask(fn); };
  const watch = new MutationObserver((records) => {
    const mover = place?.el ?? left;
    if (mover && movedBack(mover, records)) return;
    if (!place) return;
    const there = place.el.isConnected, on = there && canFocus(place.el);
    if (on && !off) return;
    if (!focusFree() && document.activeElement !== place.el) { place = null; return; }
    if (wait && there && !place.el.closest("[hidden]") && !on) {
      if (!off) {
        const was = place;
        setTimeout(() => {
          const to = off && place === was && root.isConnected && document.hasFocus() && (focusFree() || document.activeElement === was.el) ? pairOf(was) : null;
          if (to) { moved = true; to.focus({ preventScroll: true }); }
        }, OFF_WAIT_MS);
      }
      off = true;
      return;
    }
    const was = place;
    // What is inside may look after the keyboard itself, and knows better where it goes: it has its turn first. Around a whole
    // dialog that is until the effects of what was drawn have run, which Preact does just after the next frame.
    (wait ? afterEffects : soon)(() => {
      if (place !== was || !root.isConnected) return;
      place = null;
      // The person is elsewhere, in another window or in Mini beside this app: focus given here would take the keyboard from them.
      if (!document.hasFocus()) return;
      if (!focusFree() && document.activeElement !== was.el) return;
      if (focusNear(was, root) && document.activeElement !== was.el) moved = true;
      const now = document.activeElement;
      if (now && now !== root && root.contains(now)) at(now);
    });
  });
  // Moved under a key that is still held down: its repeats must not press what it landed on.
  let moved = false;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") { pressing = true; setTimeout(() => { pressing = false; }, 0); }
    if (!e.repeat) moved = false; else if (moved && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); }
  };
  root.addEventListener("keydown", onKey, true);
  root.addEventListener("focusin", onIn);
  root.addEventListener("focusout", onOut);
  if (root !== document.activeElement && root.contains(document.activeElement)) at(document.activeElement);
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "inert"] });
  return () => { root.removeEventListener("focusin", onIn); root.removeEventListener("focusout", onOut); root.removeEventListener("keydown", onKey, true); watch.disconnect(); };
}

/**
 * Keeps the keyboard in a list whose rows come and go. While `ref` is on screen: when the control inside it that has focus is
 * removed or becomes disabled (a row deleted, a notice put away, a button that turns itself off), focus moves to the same
 * control of the next row, else of the one before, else to the nearest one left in `ref`. Focus that has gone somewhere else
 * is left alone, and so is a control that comes back in the same moment.
 */
export function useKeepFocus(ref: RefObject<HTMLElement>): void {
  useEffect(() => (ref.current ? keepFocusIn(ref.current) : undefined), []);
}

/**
 * A dialog whose body is still being read has nothing there to stop on, so it opens on its footer, and for a form that means on
 * Cancel. Once what was awaited is there, `go` puts the keyboard where it would have started. Only as long as the person has
 * done nothing yet: the first key or press, or focus that moved by itself, settles it. Returns the function that stops.
 */
export function startOnceRead(root: HTMLElement, waiting: () => boolean, go: () => void): () => void {
  const from = document.activeElement;
  if (typeof MutationObserver === "undefined" || !from || !root.contains(from) || !waiting()) return () => {};
  const watch = new MutationObserver(() => {
    if (document.activeElement !== from || !document.hasFocus()) { stop(); return; }
    if (waiting()) return;
    stop(); go();
  });
  const stop = () => { watch.disconnect(); for (const e of ["keydown", "pointerdown"]) document.removeEventListener(e, stop, true); };
  for (const e of ["keydown", "pointerdown"]) document.addEventListener(e, stop, true);
  watch.observe(root, { childList: true, subtree: true });
  return stop;
}

/** How long after an overlay closed its opener may still leave (the delete the overlay asked for has to reach the server first). */
const LEAVES_WITHIN_MS = 10_000;

/**
 * Focus goes back to where an overlay was opened from. When that is about to leave as well (the row a confirm just deleted), it
 * goes on to its neighbour once it has left, as long as the keyboard is still on it and nothing else has taken it.
 * `leaving` is the overlay on its way out: focus still inside it is as good as nowhere, and focus a person or the app has since
 * put on something else stays there.
 */
export function giveBack(place: FocusPlace | null, leaving?: Element | null): void {
  if (!place) return;
  const there = place.el.isConnected && canFocus(place.el);
  if ((leaving || !there) && !focusFree() && !leaving?.contains(document.activeElement)) return;
  if (!focusNear(place) || document.activeElement !== place.el || typeof MutationObserver === "undefined") return;
  const el = place.el;
  let t: ReturnType<typeof setTimeout> | undefined;
  const watch = new MutationObserver(() => {
    if (el.isConnected && canFocus(el)) return;
    stop();
    if (focusFree() || document.activeElement === el) focusNear(place);
  });
  const stop = () => { watch.disconnect(); clearTimeout(t); document.removeEventListener("focusin", moved, true); };
  const moved = (e: FocusEvent) => { if (e.target !== el) stop(); };
  t = setTimeout(stop, LEAVES_WITHIN_MS);
  document.addEventListener("focusin", moved, true);
  watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
}
