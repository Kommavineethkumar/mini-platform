// "Move words to another note" (labs): one quiet button by a selection the person made in the text, and the key that asks the
// same question of a selection or a caret. A selection made for them (Tab from cell to cell, the next match of a search) shows
// none. With the format bar on (format/), that bar holds the button and only the key is left here: there is never a second bar.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Portal, formatShortcut } from "@mini/kit";
import { caretBox } from "../placeView";
import type { Ref } from "../ui/types";
import { MOVE_KEY } from "./key";
import { offerFor } from "./model";

const EDGE = 4, GAP = 3, PAUSE_MS = 220;
/** Bars other features put by the text (tables/, sources/): this one gives way to a table's and stands clear of a quote's. */
const TABLE = ".table-bar", OTHERS = ".source-bar";
const GROW = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

export function MoveBar({ taRef, text, noteId, blocked, quiet, onMove }: {
  taRef: Ref<HTMLTextAreaElement | null>; text: string; noteId: string | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  blocked: boolean;
  /** Another bar stands by the words and holds the button. */
  quiet: boolean;
  onMove: () => void;
}) {
  const [at, setAt] = useState<{ from: number; to: number } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [said, setSaid] = useState("");
  const bar = useRef<HTMLDivElement>(null);
  const told = useRef(false);
  const live = useRef({ blocked, quiet, shown: false, onMove });
  live.current = { blocked, quiet, shown: at !== null, onMove };

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    // `meant`: the person is selecting. `away`: the selection the bar was put away for.
    let meant = false, pressing = false, away = "", timer = 0;
    const read = () => {
      const { selectionStart: from, selectionEnd: to, value } = ta;
      const mine = meant && !pressing && !live.current.blocked && !live.current.quiet && document.activeElement === ta && from !== to && away !== `${from} ${to}` && !document.querySelector(TABLE);
      setAt(mine && offerFor(value, from, to) ? { from, to } : null);
    };
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(read, PAUSE_MS); };
    const hide = () => { window.clearTimeout(timer); setAt(null); };
    const changed = () => {
      if (document.activeElement !== ta) return;
      if (ta.selectionStart === ta.selectionEnd) { away = ""; hide(); if (!pressing) meant = false; } else later();
    };
    const down = () => { pressing = true; meant = true; hide(); };
    const up = () => { if (pressing) { pressing = false; later(); } };
    const typed = () => { meant = false; hide(); };
    const blur = (e: FocusEvent) => { if (!bar.current?.contains(e.relatedTarget as Node | null)) hide(); };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        if (live.current.blocked) return;
        e.preventDefault(); e.stopPropagation(); hide(); live.current.onMove();
      } else if ((e.shiftKey && GROW.has(e.key)) || (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a")) { meant = true; away = ""; later(); }
      else if (live.current.shown && e.key === "Escape") { away = `${ta.selectionStart} ${ta.selectionEnd}`; hide(); }
      else if (live.current.shown && e.key === "F10" && e.altKey && !mod && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); bar.current?.querySelector("button")?.focus(); }
    };
    const on: [EventTarget, string, EventListener][] = [[ta, "pointerdown", down], [window, "pointerup", up], [window, "pointercancel", up], [ta, "input", typed], [ta, "blur", blur as EventListener], [ta, "keydown", key as EventListener], [document, "selectionchange", changed]];
    for (const [el, name, fn] of on) el.addEventListener(name, fn);
    return () => { window.clearTimeout(timer); for (const [el, name, fn] of on) el.removeEventListener(name, fn); };
  }, [taRef]);
  useEffect(() => { setAt(null); told.current = false; }, [noteId]);
  useEffect(() => { if (blocked || quiet) setAt(null); }, [blocked, quiet]);
  // How to reach it is said once in each note, not at every selection.
  useEffect(() => {
    if (!at || told.current) return;
    told.current = true;
    setSaid(`Press ${formatShortcut(MOVE_KEY)} to move this to another note.`);
  }, [at]);

  // Over the first line of the selection; under its last one where that is cut off or taken; always inside the text.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !at) { setPlace(null); return; }
    const put = () => {
      const el = bar.current;
      if (!el) return;
      const box = ta.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth, first = caretBox(ta, at.from), last = caretBox(ta, at.to);
      const left = Math.max(EDGE, Math.min(first.left, box.right - w - EDGE, window.innerWidth - w - EDGE));
      // Scrolled out of sight, a selection has no button: it would stand by other words.
      if (last.bottom <= box.top || first.top >= box.bottom) { setPlace(null); return; }
      const others = [...document.querySelectorAll(OTHERS)].map((o) => o.getBoundingClientRect());
      const clear = (top: number) => top >= box.top + EDGE && top + h <= box.bottom - EDGE && !others.some((o) => o.width > 0 && left < o.right && left + w > o.left && top < o.bottom && top + h > o.top);
      const over = first.top - h - GAP, under = last.bottom + GAP;
      setPlace({ left, top: [over, under, box.top + EDGE].find(clear) ?? Math.max(box.top + EDGE, Math.min(over, box.bottom - h - EDGE)) });
    };
    put();
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { ta.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [at, text, taRef]);

  const back = () => taRef.current?.focus({ preventScroll: true });
  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {at && !blocked && !quiet && (
        <Portal>
          <div ref={bar} class="move-bar" role="toolbar" aria-label="Selected text" tabIndex={-1} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
            onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab") return; e.preventDefault(); e.stopPropagation(); back(); }}>
            <Button size="sm" kind="ghost" title={`Move this to another note (${formatShortcut(MOVE_KEY)})`} onClick={() => { back(); setAt(null); onMove(); }}>Move to…</Button>
          </div>
        </Portal>
      )}
    </>
  );
}
