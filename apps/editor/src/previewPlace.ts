// Preview opens at the lines that were on screen in the text, and Edit goes back to what was being read on the page. The two sides
// are lined up as Write beside the preview lines them up (beside/model.ts). A file shown in Preview after another one opens at its
// own place, not at the height the other was left at.
import type { EditorView } from "@codemirror/view";
import { useLayoutEffect, useRef } from "preact/hooks";
import { measureOf, spotsIn, textHeightOf, textLineAt } from "./beside/measure";
import { heightOfLine, lineAtHeight, readingPoint, scrollFor } from "./beside/model";

/** A source line, with its part, and how far down its side it is read. */
export interface Reading { line: number; part: number }

export function readingInText(v: EditorView): Reading {
  const at = readingPoint(measureOf(v.scrollDOM));
  return { line: textLineAt(v, at.y), part: at.part };
}
export function readingOnPage(el: HTMLElement, lines: number): Reading {
  const at = readingPoint(measureOf(el));
  return { line: lineAtHeight(spotsIn(el, lines), at.y), part: at.part };
}
export const showInText = (v: EditorView, at: Reading): void => { v.scrollDOM.scrollTop = scrollFor(textHeightOf(v, at.line), at.part, measureOf(v.scrollDOM)); };
export const showOnPage = (el: HTMLElement, lines: number, at: Reading): void => { el.scrollTop = scrollFor(heightOfLine(spotsIn(el, lines), at.line), at.part, measureOf(el)); };

/** What the person does to move the page themselves. */
const MOVES = ["wheel", "pointerdown", "touchstart", "keydown"] as const;

/**
 * `path`: the file whose page is showing, or null. `lines`: how long its text is. `topOf`: the first line that was on screen when
 * the file was last left. The page's pictures and code arrive late, so until the person moves it, it is put back in place as it grows.
 */
export function usePreviewPlace({ path, lines, topOf, view }: { path: string | null; lines: number; topOf: (path: string) => number | undefined; view: () => EditorView | null }) {
  const page = useRef<HTMLDivElement>(null), latest = useRef({ lines, topOf });
  latest.current = { lines, topOf };
  const left = useRef<{ path: string; at: Reading } | null>(null);
  /** The place read on the page, kept as it moves: once Edit is chosen the page is gone and has no height. */
  const read = useRef<{ path: string; at: Reading } | null>(null);

  useLayoutEffect(() => {
    const el = page.current;
    if (!path || !el) return;
    const from = left.current?.path === path ? left.current.at : { line: latest.current.topOf(path) ?? 1, part: 0 };
    left.current = null;
    read.current = null;
    let held = true, frame = 0, top = 0;
    const put = () => { if (held) { showOnPage(el, latest.current.lines, from); top = el.scrollTop; } };
    const freed = () => { held = false; };
    const scrolled = () => {
      if (held && Math.abs(el.scrollTop - top) < 1.5) return; // put there from here
      held = false;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (el.isConnected && el.clientHeight > 0) read.current = { path, at: readingOnPage(el, latest.current.lines) }; });
    };
    put();
    for (const type of MOVES) el.addEventListener(type, freed, { passive: true });
    el.addEventListener("scroll", scrolled, { passive: true });
    const grown = new ResizeObserver(put);
    if (el.firstElementChild) grown.observe(el.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      grown.disconnect();
      for (const type of MOVES) el.removeEventListener(type, freed);
      el.removeEventListener("scroll", scrolled);
    };
  }, [path]);

  return {
    page,
    /** The text is about to make way for the page of `file`. */
    leaveText(file: string): void {
      const v = view();
      if (v && v.scrollDOM.clientHeight > 0) left.current = { path: file, at: readingInText(v) };
    },
    /** The page of `file` is about to make way for its text: once the text is laid out it goes to what was read, if the page was moved. */
    leavePage(file: string): void {
      const was = read.current;
      read.current = null;
      if (was?.path !== file) return;
      requestAnimationFrame(() => { const v = view(); if (v && v.scrollDOM.clientHeight > 0) showInText(v, was.at); });
    },
  };
}
