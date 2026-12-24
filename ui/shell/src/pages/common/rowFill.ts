// A long list that fills after its first paint (round two hundred and ninety-two, from rounds two hundred and eighty-three and two
// hundred and eighty-six). The Trust ledger first drew its first `FIRST_ROWS` rows at once and the rest after the first paint,
// `ROWS_PER_CHUNK` at a time, in reading order; while some were still to be drawn, the keyboard entering the list, Tab in it, the
// browser's find keys and printing drew them all at once first. The helpers here are the ledger's own, moved so the Requests page's
// lists can fill the same way (`useRowFill`). No module-level effect, listener or subscription: a list's listeners are added while it
// is open and filling, and removed once every row is drawn or the list closes.
import { options } from "preact";
import { isTab } from "./rowKeys";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Rows drawn at once as a long list first fills; the rest come after the first paint, `ROWS_PER_CHUNK` at a time. */
export const FIRST_ROWS = 60;
export const ROWS_PER_CHUNK = 120;

/**
 * Round two hundred and eighty-six: the keys that open or step the browser's own find (Ctrl or Cmd with F, F3 and Shift with F3).
 * A key that only looks like one draws every row a little early, which is harmless.
 */
export const isFindKey = (e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean =>
  e.key === "F3" || ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "f" || e.key === "F" || e.code === "KeyF"));

/** What sequential focus navigation stops on, for the list's last stop after a Shift+Tab into it from below. */
const TAB_STOPS = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]';
export const lastStop = (box: HTMLElement): HTMLElement | undefined =>
  [...box.querySelectorAll<HTMLElement>(TAB_STOPS)].filter((el) => el.tabIndex >= 0).at(-1);

/**
 * Run `set` and draw what it changes now, before the event that asked returns (a key's own default, the print's layout), as the
 * shell's `openOnStage` does: Preact draws a change on its next turn, which is too late for a Tab or the browser's find. Only
 * from an event's listener, never while Preact is drawing.
 */
export function drawNow(set: () => void): void {
  const previous = options.debounceRendering;
  let draw: (() => void) | undefined;
  options.debounceRendering = (render) => { draw = render; };
  try { set(); draw?.(); } finally { options.debounceRendering = previous; }
}

/** Run `fn` once the next frame has been painted (a frame, then a task); returns a cancel, so an effect can return it. */
export function afterPaint(fn: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => { t = setTimeout(fn, 0); }) : undefined;
  if (raf === undefined) t = setTimeout(fn, 0);
  return () => { if (raf !== undefined) cancelAnimationFrame(raf); if (t !== undefined) clearTimeout(t); };
}

export interface RowFill {
  /** How many rows to draw now, in reading order: `Infinity` once every row has been drawn. */
  upTo: number;
  /** Draw every row (on Preact's next turn), as a press that lands on a row far down needs. */
  drawAll: () => void;
  /** For the element that holds the rows: the keyboard entering it, and Tab in it, draw every row first. Empty once all are drawn. */
  listProps: { onFocusIn?: (e: FocusEvent) => void; onKeyDown?: (e: KeyboardEvent) => void };
}

/**
 * Round two hundred and ninety-two: a list of `total` rows that fills as the ledger's does. Each new `start` (the list shown afresh:
 * another tab, the list back after a narrow pane's detail) draws the first `FIRST_ROWS` rows at once and the rest after each paint;
 * `whole` (a link that lands on one row) draws them all at once. A new `refill` (the same list narrowed another way, as by a filter
 * chip) fills the same way but keeps every row already drawn, at least as many as were drawn: narrowing a whole list draws no row
 * again, and widening it draws only the first rows it adds at once. From then on every list is drawn whole. While some rows are still to be drawn, the keyboard entering the list draws the rest on Preact's next turn, a Tab in it and
 * the browser's find keys draw them before the key's default, and `beforeprint` before the print reads the page; a Shift+Tab into
 * the list from below then goes on to its last stop, as it would have with every row there. The window's listeners are added only
 * while the list is open and filling, and removed as soon as every row is drawn or the list closes.
 */
export function useRowFill(total: number, start: unknown, whole = false, refill?: unknown): RowFill {
  const [upTo, setUpTo] = useState(() => (whole ? Infinity : FIRST_ROWS));
  // A new `start` fills afresh, a new `refill` from the rows drawn last: worked out while drawing, so the first draw of the new list
  // never holds every row.
  const started = useRef(start);
  const refilled = useRef(refill);
  const drawnLast = useRef(0);
  let now = upTo;
  if (started.current !== start || refilled.current !== refill) {
    now = started.current !== start ? (whole ? Infinity : FIRST_ROWS) : Math.max(FIRST_ROWS, drawnLast.current);
    started.current = start;
    refilled.current = refill;
    if (now !== upTo) setUpTo(now);
  }
  drawnLast.current = Math.min(now, total);
  const drawAll = () => setUpTo(Infinity);
  const filling = now !== Infinity && now < total;
  useEffect(() => {
    if (now === Infinity || total === 0) return;
    if (!filling) { drawAll(); return; }
    return afterPaint(() => setUpTo((n) => n + ROWS_PER_CHUNK));
  }, [now, filling, total > 0]);
  const allDrawn = now === Infinity || !filling;
  const drawnWhole = useRef(allDrawn);
  drawnWhole.current = allDrawn;
  // `redraw` makes sure the list is asked to draw now even when every row was already asked for (the keyboard entered the list just
  // before), which Preact would otherwise leave to its next turn.
  const [, redraw] = useState(0);
  const drawAllNow = () => { if (!drawnWhole.current) drawNow(() => { drawAll(); redraw((n) => n + 1); }); };
  const shiftTabbing = useRef(false);
  useEffect(() => {
    if (allDrawn) return;
    let unmark: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (isFindKey(e)) drawAllNow();
      if (!isTab(e) || !e.shiftKey) return;
      shiftTabbing.current = true;
      clearTimeout(unmark);
      unmark = setTimeout(() => { shiftTabbing.current = false; }, 0);
    };
    const onPrint = () => drawAllNow();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeprint", onPrint);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeprint", onPrint);
      clearTimeout(unmark);
      shiftTabbing.current = false;
    };
  }, [allDrawn]);
  const enteredFromBelow = useRef<{ box: HTMLElement; at: EventTarget | null } | undefined>(undefined);
  const enterList = (e: FocusEvent) => {
    const box = e.currentTarget as HTMLElement;
    const from = e.relatedTarget;
    if (shiftTabbing.current && from instanceof Node && !box.contains(from) && box.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING) {
      enteredFromBelow.current = { box, at: e.target };
    }
    drawAll();
  };
  const tabInList = (e: KeyboardEvent) => { if (isTab(e)) drawAllNow(); };
  useLayoutEffect(() => {
    const below = enteredFromBelow.current;
    if (!allDrawn || !below) return;
    enteredFromBelow.current = undefined;
    if (document.activeElement === below.at && below.box.isConnected) lastStop(below.box)?.focus();
  }, [allDrawn]);
  return { upTo: allDrawn ? Infinity : now, drawAll, listProps: allDrawn ? {} : { onFocusIn: enterList, onKeyDown: tabInList } };
}
