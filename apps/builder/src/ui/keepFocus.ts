// Where the keyboard goes when the control it was on goes away (its row was deleted, its notice dismissed). It never takes
// focus from anywhere: it acts only when focus would fall to the page.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef } from "preact/hooks";

/** The control that went (what was removed with it is still around it), its row while that is still in the list, and where the row stood. */
export interface LeftRow { gone: HTMLElement; row: HTMLElement | undefined; at: number }
export interface KeepFocusOptions {
  /** Rows in the list, so `next` can go to the one that took the place. */
  rows?: string;
  /** Only controls inside these are looked after; the others in `root` look after themselves. */
  only?: string;
}

/**
 * Looks after focus inside `root`: when the focused control leaves the document and focus with it, `next` says where it goes.
 * A focus the person moved is left alone. Returns a function that stops; if `root` itself is leaving, focus is handed on.
 */
export function keepFocus(root: HTMLElement, next: (left: LeftRow) => HTMLElement | null | undefined, o: KeepFocusOptions = {}): () => void {
  const doc = root.ownerDocument;
  let last: HTMLElement | undefined;
  let row: HTMLElement | undefined;
  let at = -1;
  /** Gone, and where its keyboard goes cannot take it yet (its buttons are off while the work runs). */
  let owed: { gone: HTMLElement; row: HTMLElement | undefined; at: number } | undefined;
  /** The focused button turned itself off for a while ("Working…"): an engine may drop the focus then, so it is given back. */
  let off = false;
  const into = (e: FocusEvent) => {
    const t = e.target as HTMLElement;
    owed = undefined;
    off = false;
    last = !o.only || t.closest(o.only) ? t : undefined;
    const rows = o.rows ? [...root.querySelectorAll<HTMLElement>(o.rows)] : [];
    at = rows.findIndex((r) => r.contains(t));
    row = rows[at];
  };
  // Focus that left a control still on the page was moved by the person. (An engine may also say so while it takes the control out.)
  const out = (e: FocusEvent) => queueMicrotask(() => { if (last === e.target && last?.isConnected && !last.matches(":disabled") && doc.activeElement !== last) last = undefined; });
  // A press on the page moves on too: a control that had turned itself off never says that focus left it.
  const press = (e: Event) => { owed = undefined; if (last && !last.contains(e.target as Node)) last = undefined; };
  const check = () => {
    // Never from another part of Mini either: focus() in a frame takes the keyboard from the shell around it.
    const free = () => doc.hasFocus() && (!doc.activeElement || doc.activeElement === doc.body);
    if (last?.isConnected) {
      if (last.matches(":disabled")) off = true;
      else if (off) { off = false; if (free()) last.focus({ preventScroll: true }); }
      return;
    }
    if (last) owed = { gone: last, row, at };
    last = undefined;
    if (!owed) return;
    const left = owed;
    const to = free() ? next({ gone: left.gone, row: left.row?.isConnected ? left.row : undefined, at: left.at }) : undefined;
    if (to?.matches(":disabled")) return; // asked again as soon as something in the list changes
    owed = undefined;
    to?.focus({ preventScroll: false });
  };
  const seen = new MutationObserver(check);
  seen.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  root.addEventListener("focusin", into);
  root.addEventListener("focusout", out);
  doc.addEventListener("pointerdown", press, true);
  return () => {
    seen.disconnect();
    root.removeEventListener("focusin", into);
    root.removeEventListener("focusout", out);
    doc.removeEventListener("pointerdown", press, true);
    queueMicrotask(check);
  };
}

/** `keepFocus` for as long as the component is on screen. */
export function useKeepFocus<T extends HTMLElement>(ref: RefObject<T>, next: (left: LeftRow) => HTMLElement | null | undefined, o: KeepFocusOptions = {}): void {
  const live = useRef(next);
  live.current = next;
  useEffect(() => (ref.current ? keepFocus(ref.current, (left) => live.current(left), o) : undefined), []);
}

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
