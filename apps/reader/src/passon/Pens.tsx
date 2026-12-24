// Turn words into a task, event or card (Labs: `labsPassOn`): what the page itself shows of it. A pen loop round the words, or a
// loose line under each line of a longer passage, and a small note in the margin that says what came of them and where that
// stands now. Measured from the words as they stand, so it follows zoom, turning and the text's size. The strokes take no press,
// so the words stay selectable; a plain click on them opens the same card as the note.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { UnitBox } from "../labs/passage";
import type { DrawnPage } from "../view/PageView";
import { runsDown } from "../view/dotPlace";
import { useMarksOn } from "../view/onPage";
import { KIND_ICON, noteWords, type Status } from "./apps";
import type { Kind } from "./model";
import { penOf } from "./pen";
import { linesOnPage, notesBeside, readingText, WORDS_ROOM, type Look } from "./place";

/** One mark as a page draws it. */
export interface Pen {
  id: string;
  kind: Kind;
  title: string;
  /** Null for words that are gone: its note stands at the top of the page, with no stroke. */
  look: Look | null;
  status?: Status;
  /** Just made: its stroke is drawn on once. */
  fresh?: boolean;
  /** Its words are still being looked for: until they are found nothing is shown. */
  pending?: boolean;
  /** The words of a slip that is still open: a pencil line, and no note. */
  draft?: boolean;
  /** A date that is kept (dates/): its ring, and no note. */
  bare?: boolean;
}
export type OnPen = (id: string, at: { x: number; y: number }, from: HTMLElement | null) => void;

export const penWords = (p: Pen): string => `${noteWords(p.kind, p.status)}: “${p.title.length > 80 ? `${p.title.slice(0, 79).trimEnd()}…` : p.title}”${p.look ? "" : ". The words are not in this PDF any more"}`;

export function Note({ pen, onOpen, bare, style }: { pen: Pen; onOpen: OnPen; bare?: boolean; style?: Record<string, string> }) {
  const words = penWords(pen);
  return (
    <button type="button" class="pass-note" data-kind={pen.kind} data-gone={pen.status?.gone ? "" : undefined} data-fresh={pen.fresh ? "" : undefined} data-pass={pen.id} aria-label={words} title={words} aria-haspopup="dialog" style={style}
      onClick={(e) => {
        e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect();
        onOpen(pen.id, { x: b.left, y: b.bottom + 4 }, e.currentTarget);
      }}>
      <Icon name={KIND_ICON[pen.kind]} size={12} />{!bare && <span>{noteWords(pen.kind, pen.status)}</span>}
    </button>
  );
}

type Drawn = { pen: Pen; lines: UnitBox[] };

function Strokes({ drawn, size, down }: { drawn: readonly Drawn[]; size: { w: number; h: number }; down?: "left" | "right" }) {
  return (
    <svg class="pass-pen" aria-hidden="true" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none">
      {drawn.map(({ pen, lines }) => {
        const { strokes, tick } = penOf(pen.id, lines, { done: pen.status?.done, down });
        return (
          <g key={pen.id} data-kind={pen.kind} data-draft={pen.draft ? "" : undefined} data-fresh={pen.fresh ? "" : undefined}>
            {strokes.map((d, i) => <path key={i} d={d} pathLength={1} />)}
            {tick && <path class="pass-tick" d={tick} pathLength={1} />}
          </g>
        );
      })}
    </svg>
  );
}

/** A click beside or on the words opens their card, unless it was for something else: a selection, a link, a term's own card. */
function useWordPress(el: () => HTMLElement | null, drawn: readonly Drawn[], onOpen: OnPen) {
  const now = useRef({ drawn, onOpen });
  now.current = { drawn, onOpen };
  useEffect(() => {
    const page = el();
    if (!page) return;
    const click = (e: MouseEvent) => {
      const sel = page.ownerDocument.getSelection();
      if (e.defaultPrevented || e.button !== 0 || (sel && !sel.isCollapsed) || (e.target instanceof Element && e.target.closest("a, button, input, [data-term]"))) return;
      // Terms explained underlines the term the pointer is on: that press is for it.
      if (page.closest(".reader")?.querySelector(".term-under")) return;
      const b = page.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
      // In a longer passage only a press by a pen line counts: people put the caret down in a paragraph for other reasons.
      const hit = now.current.drawn.find(({ pen, lines }) => !pen.draft && lines.some((l) => x >= l.x - 8 && x <= l.x + l.w + 8 && y >= l.y + (lines.length > 1 ? l.h * 0.6 : -4) && y <= l.y + l.h + 5));
      if (hit) now.current.onOpen(hit.pen.id, { x: e.clientX, y: e.clientY + 8 }, null);
    };
    page.addEventListener("click", click);
    return () => page.removeEventListener("click", click);
  }, []);
}

/** Text boxes of a page looked at to know how wide its margins are. A page with more is a drawing: its notes are icons. */
const BOXES_MAX = 4000;

/** Over one drawn page. */
export function PagePens({ drawn, pens, rotation, onOpen }: { drawn: DrawnPage; pens: readonly Pen[]; rotation: 0 | 90 | 180 | 270; onOpen: OnPen }) {
  const { el, text, textless } = drawn;
  const [at, setAt] = useState<{ size: { w: number; h: number }; drawn: Drawn[]; words: UnitBox[] | null } | null>(null);
  useLayoutEffect(() => {
    const page = el();
    // While a page is drawn again its words are away for a moment: the strokes stay as they were, stretched with the page.
    if (!page || (!text && !textless)) return;
    const box = page.getBoundingClientRect(), size = { w: Math.max(1, box.width), h: Math.max(1, box.height) };
    const part = (b: DOMRect) => ({ x: (b.left - box.left) / size.w, y: (b.top - box.top) / size.h, w: b.width / size.w, h: b.height / size.h });
    setAt({
      size, drawn: pens.map((pen) => ({ pen, lines: text && pen.look ? linesOnPage(text, pen.look, page) : [] })),
      words: text && text.divs.length <= BOXES_MAX ? text.divs.filter((d) => d.firstChild && d.textContent?.trim()).map((d) => part(d.getBoundingClientRect())) : null,
    });
  }, [pens, text, textless]);
  useWordPress(el, at?.drawn ?? [], onOpen);
  const taken = useMarksOn(el, ".paper-tag");
  if (!at) return null;
  const { size } = at, noted = at.drawn.filter((d) => !d.pen.draft && !d.pen.bare && (d.lines.length || !d.pen.pending)), first = at.drawn.find((d) => d.lines.length)?.lines[0];
  const down = first && runsDown({ w: first.w / size.w, h: first.h / size.h }, size, rotation) ? (rotation === 90 ? "left" as const : "right" as const) : undefined;
  const places = notesBeside(noted.map(({ pen, lines }) => ({ lines, words: noteWords(pen.kind, pen.status) })), at.words ?? [{ x: 0, y: 0, w: 1, h: 1 }], size, taken);
  return (
    <div class="pass-pens">
      <Strokes drawn={at.drawn} size={size} down={down} />
      {noted.map(({ pen }, i) => {
        const p = places[i];
        return p && <Note key={pen.id} pen={pen} onOpen={onOpen} bare={p.room < WORDS_ROOM} style={{ top: `${(p.top / size.h) * 100}%`, [p.side]: "4px", ...(p.room >= WORDS_ROOM ? { maxWidth: `${Math.round(p.room)}px` } : {}) }} />;
      })}
    </div>
  );
}

/** The strokes over one page of the reading view. Its notes stand in the text's own flow, before their paragraph (PassOn.tsx). */
export function ReadingPens({ pens, onOpen }: { pens: readonly Pen[]; onOpen: OnPen }) {
  const root = useRef<HTMLDivElement>(null), el = () => root.current?.closest<HTMLElement>(".rpage") ?? null;
  const [at, setAt] = useState<{ size: { w: number; h: number }; drawn: Drawn[] } | null>(null);
  useLayoutEffect(() => {
    const section = el();
    if (!section) return;
    const measure = () => {
      const box = section.getBoundingClientRect(), text = readingText(section);
      setAt({ size: { w: Math.max(1, box.width), h: Math.max(1, box.height) }, drawn: pens.map((pen) => ({ pen, lines: pen.look ? linesOnPage(text, pen.look, section) : [] })) });
    };
    measure();
    // The text's size, the pane's width and a page laid out for the first time all change the section's own size.
    const observer = new ResizeObserver(measure);
    observer.observe(section);
    return () => observer.disconnect();
  }, [pens]);
  useWordPress(el, at?.drawn ?? [], onOpen);
  return <div ref={root} class="pass-pens">{at && <Strokes drawn={at.drawn} size={at.size} />}</div>;
}
