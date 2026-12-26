// While the caret is in a quote that says where it came from, or on its source line, one quiet button by the quote opens the
// place again: "Open in Reader · p. 3". Alt+F10 goes to it from the text, as it does to the buttons of a table.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { sourceOpenLabel, type SourceRef } from "@mini/sdk";
import { Button, Portal, formatShortcut } from "@mini/kit";
import { caretBox, lineOf, lineStart } from "../placeView";
import type { Ref } from "../ui/types";
import { citesOf, sourceAtLine } from "./parse";
import "./sources.css";

const EDGE = 4, GAP = 1;

export function SourceBar({ taRef, text, noteId, onOpen }: {
  taRef: Ref<HTMLTextAreaElement | null>; text: string; noteId: string | null; onOpen: (source: SourceRef) => void;
}) {
  const cites = useMemo(() => citesOf(text), [text]);
  const any = cites.length > 0;
  // The line the caret is on, while the keyboard is in the text or on the button.
  const [line, setLine] = useState(-1);
  const [away, setAway] = useState(-1);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const told = useRef(false);
  const at = line >= 0 ? sourceAtLine(cites, line) : null;
  const shown = at !== null && away !== at.cite.line;
  const live = useRef({ shown, cite: -1 });
  live.current = { shown, cite: at?.cite.line ?? -1 };

  useEffect(() => {
    const ta = taRef.current;
    if (!ta || !any) { setLine(-1); return; }
    let composing = false;
    const follow = () => {
      const here = document.activeElement === ta || !!bar.current?.contains(document.activeElement);
      const a = here && !composing && !ta.disabled ? lineOf(ta.value, ta.selectionStart) : -1;
      // A selection over more than the one line is being copied or changed, not read.
      setLine(a >= 0 && (ta.selectionStart === ta.selectionEnd || lineOf(ta.value, ta.selectionEnd) === a) ? a : -1);
    };
    const onSelection = () => { if (document.activeElement === ta) follow(); };
    const onBlur = (e: FocusEvent) => { if (!bar.current?.contains(e.relatedTarget as Node | null)) setLine(-1); };
    const onStart = () => { composing = true; setLine(-1); };
    const onEnd = () => { composing = false; follow(); };
    const onKey = (e: KeyboardEvent) => {
      if (!live.current.shown || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey || ta.hasAttribute("aria-activedescendant")) return;
      if (e.key === "Escape" && !e.altKey) setAway(live.current.cite);
      else if (e.key === "F10" && e.altKey) bar.current?.querySelector("button")?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const on: [string, EventListener][] = [["input", follow], ["focus", follow], ["blur", onBlur as EventListener], ["keydown", onKey as EventListener], ["compositionstart", onStart], ["compositionend", onEnd]];
    for (const [name, fn] of on) ta.addEventListener(name, fn);
    document.addEventListener("selectionchange", onSelection);
    follow();
    return () => { for (const [name, fn] of on) ta.removeEventListener(name, fn); document.removeEventListener("selectionchange", onSelection); };
  }, [taRef, any, noteId]);
  useEffect(() => { told.current = false; setAway(-1); }, [noteId]);
  // Put away for the quote it was put away in, until the caret has left it.
  useEffect(() => { if (away >= 0 && at?.cite.line !== away) setAway(-1); }, [away, at?.cite.line]);

  // Over the first line of the quote where that line stands clear, under the last one otherwise, and always inside the text.
  const from = at?.quote?.from ?? at?.cite.line ?? 0, to = Math.max(at?.quote?.to ?? 0, at?.cite.line ?? 0);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !shown) { setPlace(null); return; }
    const put = () => {
      const el = bar.current;
      if (!el) return;
      const lines = ta.value.split("\n"), box = ta.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth;
      const first = caretBox(ta, lineStart(ta.value, from)), foot = box.bottom - h - EDGE;
      let top = first.top - h - GAP;
      if (top < box.top + EDGE || (lines[from - 1]?.trim() && !lines[to + 1]?.trim())) top = caretBox(ta, lineStart(ta.value, to) + (lines[to]?.length ?? 0)).bottom + GAP;
      if (top > foot) top = caretBox(ta, ta.selectionStart).bottom > foot - GAP ? box.top + EDGE : foot;
      setPlace({ left: Math.max(EDGE, Math.min(first.left, box.right - w - EDGE, window.innerWidth - w - EDGE)), top });
    };
    put();
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { ta.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [shown, from, to, text, taRef]);

  // How to reach it is said once in each note, not at every quote.
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!shown || told.current) return;
    told.current = true;
    setSaid("This quote says where it came from. Alt+F10 goes to the button that opens it.");
  }, [shown, noteId]);

  const back = () => taRef.current?.focus({ preventScroll: true });
  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {shown && at && (
        <Portal>
          <div ref={bar} role="toolbar" aria-label="Source" class="source-bar" style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
            onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab") return; e.preventDefault(); e.stopPropagation(); back(); }}>
            <Button size="sm" kind="ghost" icon="popout" title={`${at.quote ? "Open where this quote came from" : "Open the source"} (${formatShortcut("Alt+F10")})`} onClick={() => onOpen(at.open)}>{sourceOpenLabel(at.open)}</Button>
          </div>
        </Portal>
      )}
    </>
  );
}
