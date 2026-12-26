// Which rows of a long log are drawn. A log can be a hundred million pixels tall and grows at both ends, so the place is kept as a
// row and not as a scroll offset: small moves go row by row whatever the height, and only a drag of the bar goes in proportion.
import type { RefObject } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";

/** The tallest box a browser scrolls well. */
const TALLEST = 8_000_000;
const SPARE = 6;

export interface LineWindow {
  from: number; to: number; height: number;
  top(row: number): number;
  /** Bring a row into view; `centre` puts it in the upper middle when it was out of view. */
  reveal(row: number, centre?: boolean): void;
  /** Rows that fit. */
  page: number;
}
/** Where a list was left, kept by who draws it. `stick`: at the newest line, and staying there. */
export interface LinePlace { row: number; stick: boolean }

/** `olderRows`: rows in front of the place where reading began; when it grows, what is on screen stays. `onStick`: the person left the end, or came back to it. */
export function useLineWindow(box: RefObject<HTMLElement>, count: number, rowH: number, olderRows: number, listKey: unknown, place: LinePlace, onStick: (at: boolean) => void): LineWindow {
  const [, draw] = useState(0);
  const at = useRef({ set: 0, key: listKey, older: olderRows, height: 0, idle: 0 as unknown as ReturnType<typeof setTimeout> });
  const s = at.current;
  if (s.key === listKey) place.row += olderRows - s.older;
  s.key = listKey; s.older = olderRows;
  const view = s.height || 600, page = view / rowH, end = Math.max(0, count - page);
  if (place.stick || place.row > end) place.row = end;
  if (place.row < 0) place.row = 0;
  const full = count * rowH, height = Math.min(full, TALLEST), k = full > height ? (full - view) / (height - view) : 1;
  const now = useRef({ count, rowH, page, end, k, onStick });
  now.current = { count, rowH, page, end, k, onStick };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (el.clientHeight && el.clientHeight !== s.height) { s.height = el.clientHeight; draw((n) => n + 1); return; }
    // Within the long list the bar is let be until the person rests: it is only roughly where the place is.
    const want = Math.round((place.row * rowH) / k);
    if (k === 1 ? Math.abs(el.scrollTop - want) > 1 : place.stick && Math.abs(el.scrollTop - want) > 1) { el.scrollTop = want; s.set = el.scrollTop; draw((n) => n + 1); }
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const settle = () => { const n = now.current; if (n.k === 1) return; el.scrollTop = Math.round((place.row * n.rowH) / n.k); s.set = el.scrollTop; draw((x) => x + 1); };
    const onScroll = () => {
      const n = now.current, top = el.scrollTop, moved = top - s.set;
      if (Math.abs(moved) < 1) return;
      s.set = top;
      const before = place.row;
      if (n.k === 1) place.row = top / n.rowH;
      else if (Math.abs(moved) < (el.clientHeight || 600) * 2) place.row += moved / n.rowH;
      else place.row = (top * n.k) / n.rowH;
      place.row = Math.max(0, Math.min(n.end, place.row));
      const atEnd = place.row >= n.end - 0.5;
      if (place.stick && place.row < before) { place.stick = false; n.onStick(false); } else if (!place.stick && atEnd) { place.stick = true; n.onStick(true); }
      clearTimeout(s.idle);
      if (n.k !== 1) { if ((top <= 0 && place.row > 0) || (top >= el.scrollHeight - el.clientHeight - 1 && !atEnd)) settle(); else s.idle = setTimeout(settle, 220); }
      draw((x) => x + 1);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(() => { if (el.clientHeight && el.clientHeight !== s.height) { s.height = el.clientHeight; draw((x) => x + 1); } });
    ro.observe(el);
    return () => { clearTimeout(s.idle); el.removeEventListener("scroll", onScroll); ro.disconnect(); };
  }, [box, place]);

  const reveal = useCallback((row: number, centre = false) => {
    const n = now.current, el = box.current, first = place.row, last = place.row + n.page - 1;
    if (row >= first && row <= last) return;
    place.row = Math.max(0, Math.min(n.end, centre ? row - n.page / 2.5 : row < first ? row : row - n.page + 1));
    const stick = place.row >= n.end - 0.5;
    if (place.stick !== stick) { place.stick = stick; n.onStick(stick); }
    if (el) { el.scrollTop = Math.round((place.row * n.rowH) / n.k); s.set = el.scrollTop; }
    draw((x) => x + 1);
  }, [box, place]);
  const el = box.current, base = k === 1 ? 0 : (el?.scrollTop ?? 0) - place.row * rowH;
  return { from: Math.max(0, Math.floor(place.row) - SPARE), to: Math.min(count, Math.ceil(place.row + page) + SPARE), height, top: (row) => base + row * rowH, reveal, page: Math.max(1, Math.floor(page) - 1) };
}
