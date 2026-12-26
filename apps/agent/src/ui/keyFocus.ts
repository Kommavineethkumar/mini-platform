// Where the keyboard goes when the control it was on goes away (its row was deleted, its notice dismissed), and lists that
// are one Tab stop with arrow keys. Both watch the list itself, so rows that come and go on their own (a run that ends, a
// search that answers) are covered too. Neither takes focus from anywhere: they act only when it would fall to the page.
import { focusNear, focusPlace } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef } from "preact/hooks";

/** An arrow key moved the focus, so its ring is drawn, also when the last press before it was a click. */
export { BY_KEY };

/** The control that went (what was removed with it is still around it), its row while that is still in the list, and where the row stood. */
export interface LeftRow { gone: HTMLElement; row: HTMLElement | undefined; at: number }
export interface KeepFocusOptions {
  /** Rows in the list, so `next` can go to the one that took the place. */
  rows?: string;
  /** Only controls inside these are looked after; the others in `root` look after themselves. */
  only?: string;
  /** The control can go while the keyboard is in the shell (its review dialog, over this view): focus is then placed once it is back here. */
  whenBack?: boolean;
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
    last = !o.only || t === root || t.closest(o.only) ? t : undefined;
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
    if (o.whenBack && !doc.hasFocus()) {
      doc.defaultView?.addEventListener("focus", () => { if (owed === left) check(); }, { once: true });
      return;
    }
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

/**
 * `useKeepFocus` that goes to the control nearest the one that left (the kit's `focusNear`), for a panel of many small parts.
 * A button that only turns itself off for a while keeps the keyboard. `skip`: parts that look after the keyboard themselves.
 */
export function useKeepFocusNear<T extends HTMLElement>(ref: RefObject<T>, skip?: string): void {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let place: ReturnType<typeof focusPlace> = null;
    const into = (e: FocusEvent) => { const t = e.target as HTMLElement; place = skip && t.closest(skip) ? null : focusPlace(t, root); };
    root.addEventListener("focusin", into);
    const stop = keepFocus(root, ({ gone }) => { if (place?.el === gone && root.isConnected) focusNear(place, root); return null; });
    return () => { root.removeEventListener("focusin", into); stop(); };
  }, []);
}

/** `useKeepFocus` for an element that is not there from the start, or is swapped for another: the ref to put on it. */
export function useKeepFocusRef<T extends HTMLElement>(next: (left: LeftRow) => HTMLElement | null | undefined, o: KeepFocusOptions = {}): (el: T | null) => void {
  const live = useRef(next);
  live.current = next;
  const stop = useRef<() => void>();
  return useCallback((el: T | null) => {
    stop.current?.();
    stop.current = el ? keepFocus(el, (left) => live.current(left), o) : undefined;
  }, []);
}

/**
 * A box with a height of its own takes a Tab stop while it holds more than it shows, so the arrow keys can scroll it (WebKit
 * gives a scroller none by itself). What fits takes none. `named`: its role and name, when the element has none of its own.
 * `again`: what brings the box, or changes what is in it.
 */
export function useScrollStop(ref: RefObject<HTMLElement>, named: { role?: string; label?: string }, again: unknown): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const names = [["tabindex", "0"], ["role", named.role], ["aria-label", named.label]] as const;
    const measure = () => {
      const more = el.scrollHeight > el.clientHeight + 1;
      for (const [name, value] of names) if (value) { if (more) el.setAttribute(name, value); else el.removeAttribute(name); }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [again, named.role, named.label]);
}

/** The first control in `boxes` (in that order) that can take the keyboard now, else the first that will once it is on again. */
export function firstControl(boxes: Iterable<ParentNode | null | undefined>): HTMLElement | undefined {
  const all = [...boxes].flatMap((b) => (b ? [...b.querySelectorAll<HTMLElement>(CONTROLS)] : [])).filter((x) => x.tabIndex >= 0 && !(x as HTMLInputElement).hidden);
  return all.find((x) => !x.matches(":disabled")) ?? all[0];
}

/** The message box of the chat this view shows, when it can take typing. */
export const messageBox = (): HTMLElement | null => document.querySelector<HTMLTextAreaElement>("#ag-input:not(:disabled)");

const CONTROLS = "a[href], button, select, input, textarea";

/**
 * A long list as one Tab stop: only the row the keyboard was last on (else the current one, else the first) is reached by
 * Tab, with the row's own buttons after it. Up, Down, Home and End move between rows unless the list has keys of its own
 * (`keys: false`), and a row that goes away hands focus to the one that takes its place. A field inside a row keeps its keys.
 */
export function useRovingRows<T extends HTMLElement = HTMLDivElement>(rowSelector: string, o: { keys?: boolean } = {}): RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let active: HTMLElement | undefined;
    let place = 0;
    const list = () => [...root.querySelectorAll<HTMLElement>(rowSelector)];
    const controls = (row: HTMLElement) => (row.matches(CONTROLS) ? [row] : [...row.querySelectorAll<HTMLElement>(CONTROLS)]);
    const sync = () => {
      const rows = list();
      if (!active?.isConnected) active = active ? rows[Math.min(place, rows.length - 1)] : rows.find((r) => r.hasAttribute("aria-current")) ?? rows[0];
      place = active ? Math.max(0, rows.indexOf(active)) : 0;
      for (const row of rows) for (const el of controls(row)) el.tabIndex = row === active ? 0 : -1;
    };
    const go = (row: HTMLElement | undefined) => { if (!row) return; active = row; sync(); controls(row)[0]?.focus(BY_KEY); };
    const follow = (e: Event) => {
      const row = list().find((r) => r.contains(e.target as Node));
      if (row && row !== active) { active = row; sync(); }
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as Element).closest("input, textarea, select")) return;
      const rows = list();
      const i = rows.findIndex((r) => r.contains(e.target as Node));
      const to = i < 0 ? -1 : e.key === "ArrowDown" ? Math.min(i + 1, rows.length - 1) : e.key === "ArrowUp" ? Math.max(i - 1, 0) : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      go(rows[to]);
    };
    sync();
    const seen = new MutationObserver(sync);
    seen.observe(root, { childList: true, subtree: true });
    root.addEventListener("focusin", follow);
    root.addEventListener("pointerdown", follow);
    if (o.keys !== false) root.addEventListener("keydown", key);
    const stop = keepFocus(root, ({ row, at }) => {
      const rows = list();
      const to = row ?? rows[Math.min(at, rows.length - 1)];
      if (to) { active = to; sync(); }
      return to && controls(to)[0];
    }, { rows: rowSelector, only: rowSelector });
    return () => {
      stop();
      seen.disconnect();
      root.removeEventListener("focusin", follow);
      root.removeEventListener("pointerdown", follow);
      root.removeEventListener("keydown", key);
    };
  }, []);
  return ref;
}

/**
 * The chat list as a drawer over a narrow chat. Opened from its button with the keyboard, focus goes in, to the open chat;
 * Escape closes it and gives focus back to the button. Escape in a field with text is the field's own.
 */
export function useDrawerKeys(open: boolean, close: () => void): void {
  const live = useRef(close);
  live.current = close;
  useEffect(() => {
    if (!open) return;
    const toggle = () => document.querySelector<HTMLElement>(".ag-list-toggle button");
    if (toggle()?.contains(document.activeElement)) (document.querySelector<HTMLElement>('.ag-list [tabindex="0"]') ?? document.querySelector<HTMLElement>(".ag-list button"))?.focus();
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || (at instanceof HTMLInputElement && at.value)) return;
      e.preventDefault();
      live.current();
      toggle()?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
}

/**
 * "Show more" goes with its own press once there is no more. Where that dropped the keyboard on the page, it goes on to the
 * first row that came: `rows` inside what the button is in (`within`). `at`: where that row will be; else after those there were.
 */
export function onToNew(e: Event, within: string, rows: string, at?: number): void {
  const box = (e.currentTarget as Element | null)?.closest(within), had = at ?? box?.querySelectorAll(rows).length ?? 0;
  setTimeout(() => {
    const now = document.activeElement;
    if (box && document.hasFocus() && (!now || now === document.body)) box.querySelectorAll<HTMLElement>(rows)[had]?.focus();
  }, 0);
}
