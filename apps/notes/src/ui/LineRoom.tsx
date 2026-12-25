// Room for the line being typed: Mini's notices and the widgets a person keeps on screen rest in the corners, where a long note is
// typed at its end. While the caret is in the note, its line is told to Mini as a message box is (`mini.ui.keepClear`, docs/CONTRACT.md
// § 5), and they stand beside it. It draws nothing: the mark is where the line is, and is measured by the kit's `useKeepClear`.
import { useEffect, useRef, useState } from "preact/hooks";
import { useKeepClear } from "@mini/kit";
import { mini } from "@mini/sdk";
import { caretBox } from "../placeView";

/** A line is measured with a copy of the text, so not at every letter. */
const REST_MS = 160;
interface Line { x: number; y: number; w: number; h: number }

export function LineRoom({ taRef, blocked }: { taRef: { current: HTMLTextAreaElement | null }; blocked: boolean }) {
  const [line, setLine] = useState<Line | null>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useKeepClear(mini.ui, () => mark.current);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta || blocked) return;
    let timer = 0;
    const put = (to: Line | null) => setLine((was) => (JSON.stringify(was) === JSON.stringify(to) ? was : to));
    const look = () => {
      if (document.activeElement !== ta || !document.hasFocus()) { put(null); return; }
      const box = ta.getBoundingClientRect(), { top, bottom } = caretBox(ta, ta.selectionEnd);
      const css = getComputedStyle(ta), left = parseFloat(css.paddingLeft) || 0, right = parseFloat(css.paddingRight) || 0;
      // Scrolled out of sight, there is nothing to keep clear.
      // With the line above it, which the words being typed go on from.
      const from = Math.max(box.top, top - (bottom - top));
      put(bottom <= box.top || top >= box.bottom ? null : { x: Math.round(box.left + left), y: Math.round(from), w: Math.round(box.width - left - right), h: Math.round(bottom - from) });
    };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(look, REST_MS); };
    const on = ["input", "keyup", "pointerup", "focus", "blur", "scroll"];
    for (const e of on) ta.addEventListener(e, soon, { passive: true });
    window.addEventListener("resize", soon);
    soon();
    return () => { window.clearTimeout(timer); for (const e of on) ta.removeEventListener(e, soon); window.removeEventListener("resize", soon); put(null); };
  }, [taRef.current, blocked]);
  return line && <span ref={mark} class="line-room" aria-hidden="true" style={{ left: `${line.x}px`, top: `${line.y}px`, width: `${line.w}px`, height: `${line.h}px` }} />;
}
