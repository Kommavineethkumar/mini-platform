// "Outline of a long note" (labs, `labsOutline`): what the outline shows and where the person is in it. With the switch off,
// or in a note with few headings, it reads nothing and listens to nothing. The text comes from the deferred draft, so typing
// is never held up; a press reads the text again, so it goes to where the heading is now.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { showSpot } from "../placeView";
import type { Mode, Ref } from "../ui/types";
import { OUTLINE_FROM, headingAt, headingAtHeight, headingsOf, readingHeight, sameHeading, type Heading } from "./headings";

/** The column shows from this width of the note's text on; under it a button opens the same list. Two texts side by side need more. */
export const COLUMN_FROM = { one: 620, split: 900 };
const NONE: Heading[] = [];

export interface Outline {
  /** "column" beside the text, a "button" that opens it, or nothing (a short note, or the switch is off). */
  shown: "column" | "button" | null;
  headings: Heading[];
  /** The heading the person is under, or -1 above them all. */
  current: number;
  go: (index: number) => void;
}

/** How far down a text box each offset of `at` is, measured together on one hidden copy styled like it. */
function topsIn(ta: HTMLTextAreaElement, at: readonly number[]): number[] {
  const cs = getComputedStyle(ta), copy = document.createElement("div");
  for (const p of ["font-family", "font-size", "font-weight", "font-style", "font-kerning", "font-feature-settings", "line-height", "letter-spacing", "word-spacing", "tab-size", "padding-top", "padding-right", "padding-bottom", "padding-left"]) copy.style.setProperty(p, cs.getPropertyValue(p));
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", boxSizing: "border-box", width: `${ta.clientWidth}px`, whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  let from = 0;
  const marks = at.map((pos) => {
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    copy.append(ta.value.slice(from, pos), mark);
    from = pos;
    return mark;
  });
  document.body.append(copy);
  const tops = marks.map((m) => m.offsetTop);
  copy.remove();
  return tops;
}

export function useOutline({ on, text, draft, mode, visit, editor, taRef, previewRef }: {
  /** The switch is on and a note's own text is shown (not Trash, not an earlier version). */
  on: boolean;
  /** The deferred draft the outline is drawn from, and the draft itself. */
  text: string; draft: string;
  mode: Mode;
  /** Changes when another note is shown. */
  visit: string;
  editor: Ref<HTMLElement | null>; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLDivElement | null>;
}): Outline {
  const all = useMemo(() => (on ? headingsOf(text) : NONE), [on, text]);
  const headings = all.length >= OUTLINE_FROM ? all : NONE;
  const some = headings.length > 0;
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(-1);
  const live = useRef({ headings, draft }); live.current = { headings, draft };
  /** What last said where the person is: it is asked again when the headings change under it. */
  const locate = useRef<() => void>(() => {});
  /** The heading just gone to stays the marked one until the person moves, though a short last section cannot reach the top. */
  const held = useRef(0);

  useLayoutEffect(() => {
    const el = editor.current;
    if (!some || !el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, [some, editor]);

  useEffect(() => {
    if (!some) return;
    const ta = taRef.current, preview = previewRef.current;
    let tops: { text: string; width: number; of: Heading[]; at: number[] } | null = null;
    let frame = 0;
    const byCaret = () => { if (ta) setCurrent(headingAt(live.current.headings, ta.selectionStart)); };
    const byText = () => {
      if (!ta) return;
      const of = live.current.headings;
      // Measured once for a text and a width, and again only when one of them has changed.
      if (!tops || tops.of !== of || tops.text !== ta.value || tops.width !== ta.clientWidth) tops = { text: ta.value, width: ta.clientWidth, of, at: topsIn(ta, of.map((h) => h.at)) };
      setCurrent(headingAtHeight(tops.at, readingHeight(ta.scrollTop, ta.clientHeight, ta.scrollHeight)));
    };
    const byPreview = () => {
      if (!preview) return;
      const top = preview.getBoundingClientRect().top;
      const at = live.current.headings.map((h) => { const el = preview.querySelector(`[data-line="${h.line}"]`); return el ? el.getBoundingClientRect().top - top : Number.NaN; });
      setCurrent(headingAtHeight(at, readingHeight(preview.scrollTop, preview.clientHeight, preview.scrollHeight) - preview.scrollTop));
    };
    const later = (read: () => void) => () => {
      if (performance.now() < held.current) return;
      locate.current = read;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    const onText = later(byText), onPreview = later(byPreview);
    let last = ta ? `${ta.selectionStart}:${ta.selectionEnd}` : "";
    const onCaret = () => {
      if (!ta || document.activeElement !== ta) return;
      const now = `${ta.selectionStart}:${ta.selectionEnd}`;
      if (now === last) return;
      last = now;
      // The text box scrolls to follow its caret: that scroll says nothing new.
      held.current = performance.now() + 120;
      cancelAnimationFrame(frame);
      locate.current = byCaret;
      byCaret();
    };
    locate.current = ta && document.activeElement === ta ? byCaret : ta ? byText : byPreview;
    locate.current();
    ta?.addEventListener("scroll", onText, { passive: true });
    preview?.addEventListener("scroll", onPreview, { passive: true });
    document.addEventListener("selectionchange", onCaret);
    return () => {
      cancelAnimationFrame(frame);
      locate.current = () => {};
      ta?.removeEventListener("scroll", onText);
      preview?.removeEventListener("scroll", onPreview);
      document.removeEventListener("selectionchange", onCaret);
    };
  }, [some, mode, visit, taRef, previewRef]);
  useEffect(() => { if (some) locate.current(); }, [some, headings]);

  const go = useCallback((index: number) => {
    const want = live.current.headings[index], ta = taRef.current;
    if (!want) return;
    const now = ta?.value ?? live.current.draft;
    const to = sameHeading(headingsOf(now), want, index);
    if (!to) return;
    held.current = performance.now() + 250;
    const end = now.indexOf("\n", to.at);
    const pos = end < 0 ? now.length : end;
    // The caret waits at the end of the heading's line: nothing is chosen, so nothing typed next replaces it.
    showSpot(now, pos, pos, ta, previewRef.current);
    locate.current = () => setCurrent((c) => Math.min(c, live.current.headings.length - 1));
    setCurrent(index);
  }, [taRef, previewRef]);

  const shown = !some ? null : width >= (mode === "split" ? COLUMN_FROM.split : COLUMN_FROM.one) ? "column" : "button";
  return { shown, headings, current, go };
}
