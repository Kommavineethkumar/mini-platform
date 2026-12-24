// Keyboard focus stays near where it was when what had it goes away or is turned off: a sign-off that was removed, a list of
// checks that is read again after each change, a button that is off while its request runs. It goes back to the same control
// once that is there again, else to the next row, else to the first control of what is left round it.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

const STOPS = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary";
const ROW = "article, .signoff, .way-row";
interface Was { el: HTMLElement; name: string; row: string | null; at: number; kind: string; around: Element[] }

const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
const rowName = (row: Element): string => row.getAttribute("data-row") ?? row.getAttribute("aria-label") ?? row.querySelector("button[aria-label]")?.getAttribute("aria-label") ?? "";
/** An inert row is the picture of one that has just left (useListMotion). */
const rowsOf = (root: Element, kind: string): Element[] => [...root.querySelectorAll(ROW)].filter((r) => r.tagName === kind && !r.closest("[inert]"));

function landing(root: HTMLElement, was: Was): HTMLElement | null | undefined {
  if (was.row !== null) {
    const rows = rowsOf(root, was.kind);
    const row = rows.find((r) => rowName(r) === was.row) ?? rows[Math.min(was.at, rows.length - 1)];
    const stops = [...row?.querySelectorAll<HTMLElement>(STOPS) ?? []];
    const same = stops.find((s) => nameOf(s) === was.name) ?? (row && rowName(row) !== was.row ? stops.at(-1) : stops[0]);
    if (same) return same;
  }
  for (const el of was.around) if (el.isConnected) { const stop = el.querySelector<HTMLElement>(STOPS); if (stop) return stop; }
  return null;
}

/** Looks after focus inside `root`, after each draw. `busy`: its controls are off for now and will be on again. */
export function useKeepFocus(root: RefObject<HTMLElement>, busy: boolean): void {
  const last = useRef<Was | null>(null);
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target, box = root.current;
      if (!(el instanceof HTMLElement) || el === document.body || el.closest('[role="menu"], [role="dialog"]')) return;
      if (!box?.contains(el)) { last.current = null; return; }
      const row = el.closest(ROW), around: Element[] = [];
      for (let up = el.parentElement; up && box.contains(up); up = up.parentElement) around.push(up);
      last.current = { el, name: nameOf(el), row: row && rowName(row), at: row ? rowsOf(box, row.tagName).indexOf(row) : 0, kind: row?.tagName ?? "", around };
    };
    const letGo = () => { last.current = null; };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", letGo, true);
    return () => { document.removeEventListener("focusin", onFocusIn); document.removeEventListener("pointerdown", letGo, true); };
  }, []);
  useLayoutEffect(() => {
    const was = last.current, now = document.activeElement;
    // `hasFocus`: the person may have gone on to the shell round this frame, which also leaves the page without focus here.
    if (!was || busy || !root.current || !document.hasFocus() || (now && now !== document.body && now !== was.el)) return;
    const there = was.el.isConnected && !was.el.matches(":disabled");
    if (there && now === was.el) return;
    // Nothing to land on yet (the list is still being read): the next draw tries again.
    (there ? was.el : landing(root.current, was))?.focus();
  });
}

/** Where focus goes inside `root` once what was just asked for is on the page. Never taken from somewhere the person has gone since, unless `always`. */
export function useFocusNext(root: RefObject<HTMLElement>): { focus: { current: { to: string; always: boolean } | null }; focusOn(to: string, always?: boolean): void } {
  const focus = useRef<{ to: string; always: boolean } | null>(null);
  useLayoutEffect(() => {
    const next = focus.current, now = document.activeElement;
    if (!next) return;
    const target = root.current?.querySelector<HTMLElement>(next.to);
    if (!target) return;
    focus.current = null;
    if (next.always || !now || now === document.body || root.current?.contains(now)) target.focus();
  });
  return { focus, focusOn: (to, always = false) => { focus.current = { to, always }; } };
}
