// A note opened from a search opens where its words are, with them marked (found.ts), as the find bar marks its matches. The
// marks only show: the text box does not take the keyboard, so nothing typed can land on a word that was found, and they go
// at the first change to the note or when the search does. Mount it anew (`key`) for each press on a result.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { Mode, Ref } from "../ui/types";
import { foundIn, foundLine } from "./found";
import { BoxMarks, clearMarks, readPage } from "./marks";
import "./find.css";

export function FoundMarks({ query, line, draft, mode, off, onOver, taRef, previewRef }: {
  query: string; draft: string; mode: Mode;
  /** One line to mark, as the note has it and as the page shows it, in place of the words of `query`. */
  line?: { raw: string; shown: string; from: number };
  /** The find bar is up, and has marks of its own. */
  off: boolean;
  /** The note changed, or the bar took over: this search is done with it. */
  onOver: () => void;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
}) {
  const opened = useRef(draft);
  const on = !off && draft === opened.current;
  useEffect(() => { if (!on) onOver(); }, [on]);
  /** Brings the place the note opens at into view; set by the drawing below and used once. */
  const land = useRef<(() => void) | null>(null);
  const landed = useRef(false);
  useLayoutEffect(() => {
    if (!on) return;
    const ta = mode === "preview" ? null : taRef.current, page = previewRef.current;
    if (ta) {
      const { matches, at } = line ? foundLine(ta.value, line.raw, line.from) : foundIn(ta.value, query), here = matches[at];
      if (!here) return;
      const own = new BoxMarks(ta);
      own.draw(matches, at);
      land.current = () => {
        own.show(here);
        // Where the keyboard starts, once the person goes to the text.
        if (document.activeElement !== ta) ta.setSelectionRange(here.from, here.from);
        if (!page) return;
        const read = readPage(page), there = (line ? foundLine(read.text, line.shown, line.from) : foundIn(read.text, query)), spot = there.matches[there.at];
        if (spot) read.show(spot);
      };
      return () => own.leave();
    }
    if (!page) return;
    const read = readPage(page), { matches, at } = line ? foundLine(read.text, line.shown, line.from) : foundIn(read.text, query), here = matches[at];
    if (!here) return;
    read.draw(matches, at);
    land.current = () => read.show(here);
    return clearMarks;
  }, [on, mode, query]);
  // After the editor has put another note at its start. A change between Write and Preview keeps its own place.
  useEffect(() => {
    if (landed.current) return;
    landed.current = true;
    land.current?.();
  }, []);
  return null;
}
