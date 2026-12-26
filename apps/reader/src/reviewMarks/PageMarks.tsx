// Review notes on the page (Labs), over one drawn page: each passage underlined line by line, and its marker in the page's
// right margin beside the first line. Measured from the page's own text layer, as Find's marks are, so it follows zoom and
// turning. The lines take no press, so the words stay selectable; a plain click on them opens the comment all the same.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { joinLines, locatePassage, type UnitBox } from "../labs/passage";
import { rectsFor } from "../view/MarksLayer";
import type { DrawnPage } from "../view/PageView";
import { Marker } from "./Marker";
import { onceOnPage, spread, type NoteMark } from "./marks";

interface Placed { mark: NoteMark; lines: UnitBox[] }
/** Room for one marker, in px, and the first one's distance from the top of the page. */
const GAP = 24, TOP = 6;

export function PageMarks({ drawn, marks, current, onPick }: { drawn: DrawnPage; marks: readonly NoteMark[]; current: string | null; onPick(mark: NoteMark): void }) {
  const { el, text, textless, height } = drawn;
  const [placed, setPlaced] = useState<Placed[]>([]);
  useLayoutEffect(() => {
    const page = el();
    // Until the page's text is there, nobody knows where a passage is; its marker waits, and does not jump into place.
    setPlaced(marks.filter((mark) => text || textless || mark.quote === null).map((mark) => {
      const at = page && text && mark.quote !== null && onceOnPage(text.items, mark.quote) ? locatePassage(text.items, { text: mark.quote }).text : [];
      return { mark, lines: page && text && at.length ? joinLines(rectsFor(text.divs, at, page)) : [] };
    }));
  }, [marks, text, textless]);

  const now = useRef({ placed, onPick });
  now.current = { placed, onPick };
  useEffect(() => {
    const page = el();
    if (!page) return;
    const click = (e: MouseEvent) => {
      const sel = page.ownerDocument.defaultView?.getSelection();
      if (e.defaultPrevented || e.button !== 0 || (sel && !sel.isCollapsed) || (e.target instanceof Element && e.target.closest("a, button"))) return;
      const box = page.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
      const hit = now.current.placed.find((p) => p.lines.some((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h));
      if (hit) now.current.onPick(hit.mark);
    };
    page.addEventListener("click", click);
    return () => page.removeEventListener("click", click);
  }, []);

  const tops = spread(placed.map((p) => (p.lines[0] ? Math.max(TOP, p.lines[0].y * height) : TOP)), GAP);
  return (
    <div class="note-marks">
      {placed.map(({ mark, lines }, i) => (
        <div key={mark.key} data-current={mark.key === current ? "" : undefined} data-resolved={mark.resolved ? "" : undefined}>
          {lines.map((r, k) => <i key={k} class="note-line" aria-hidden="true" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />)}
          <Marker mark={mark} current={mark.key === current} onPick={onPick} style={{ top: `${tops[i]}px` }} />
        </div>
      ))}
    </div>
  );
}
