// "Put a PDF where it belongs" (Labs), the front of the tag: a small paper label on a string at the top of the first page, or a
// slim line where there is no room for it to hang. It is measured against the page as it is drawn, so it never lies on the
// words. Added, it wears its stamp.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { useMarksOn } from "../view/onPage";
import type { DrawnPage } from "../view/PageView";
import { hang, hasInk, type Hung, LINE, type Rect } from "./hang";
import type { Front } from "./places";

export interface TagFace {
  kind: string;
  front: Front;
  /** Where it goes: "Bills". */
  to: string;
  /** "24 Dec", once it is there. */
  stamped: string | null;
  open: boolean;
  /** It swings once, the first time it shows for this PDF. */
  fresh: boolean;
  /** The stamp has just come down. */
  inked: boolean;
  button: RefObject<HTMLButtonElement>;
  press(): void;
  close(): void;
}

/** The words of a text layer are measured down to here, in px. */
const LOOK_DOWN = 200;
const NARROW = 640;

/** What the page has at its top: its words, and a look at the picture for what is no word. */
function measure(page: HTMLElement, divs: readonly HTMLElement[], marks: readonly Rect[]): Hung {
  const box = page.getBoundingClientRect(), pages = page.closest<HTMLElement>(".pages"), pane = pages?.parentElement;
  if (!pages || !pane || box.width <= 0) return null;
  const words: Rect[] = [...marks];
  for (const d of divs) {
    const r = d.getBoundingClientRect();
    if (r.width > 0 && r.top - box.top < LOOK_DOWN) words.push({ x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height });
  }
  // The room ends at the pane, or at the page beside this one.
  let right = Math.min(pages.getBoundingClientRect().right, pane.getBoundingClientRect().left + pane.clientWidth);
  for (const other of pages.querySelectorAll<HTMLElement>(".page")) {
    const r = other.getBoundingClientRect();
    if (other !== page && r.left >= box.right && r.top < box.bottom && r.bottom > box.top) right = Math.min(right, r.left);
  }
  const inked = (at: Rect): boolean | null => {
    const from = page.querySelector("canvas"), k = from && from.width > 0 ? from.width / box.width : 0;
    if (!from || !k) return null;
    try {
      // A small copy is read, so the page's own picture stays where it is drawn fastest.
      const small = page.ownerDocument.createElement("canvas");
      small.width = Math.max(1, Math.round(at.w / 2)); small.height = Math.max(1, Math.round(at.h / 2));
      const ctx = small.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(from, at.x * k, at.y * k, at.w * k, at.h * k, 0, 0, small.width, small.height);
      return hasInk(ctx.getImageData(0, 0, small.width, small.height).data);
    } catch { return null; }
  };
  const scale = Number.parseFloat(getComputedStyle(page).getPropertyValue("--text-scale")) || 1;
  return hang({ w: box.width, gutter: right - box.right, words, inked, scale, narrow: pane.clientWidth < NARROW });
}

export function PageTag({ face, drawn }: { face: TagFace; drawn: DrawnPage | null }) {
  const [hung, setHung] = useState<Hung>(null);
  const text = drawn?.text ?? null, width = drawn?.el()?.clientWidth ?? 0, was = useRef<Hung>(null);
  const marks = useMarksOn(() => drawn?.el() ?? null);
  // Only once the page's words are there: before that every place looks free. While they are drawn again it stays where it was.
  useLayoutEffect(() => {
    const page = drawn?.el();
    if (!page || !text) return;
    was.current = measure(page, text.divs, marks);
    setHung(was.current);
  }, [text, width, marks]);
  if (drawn && !hung) return null;
  const { front: { word, facts }, to, stamped, open } = face;
  const says = stamped ? `${word}, ${facts.join(", ")}. In ${to} since ${stamped}. Open it in ${to}` : `${word}, ${facts.join(", ")}. Look it over to add it to ${to}`;
  const shut = stamped ? "Take the stamp off" : "Not this one";
  return (
    <div class="paper" data-as={hung?.as ?? "reading"} data-side={hung?.side} data-kind={face.kind} data-fresh={face.fresh ? "" : undefined} data-open={open ? "" : undefined}
      data-stamped={stamped ? "" : undefined} data-inked={face.inked ? "" : undefined} style={{ "--paper-line": `${LINE.w}px` } as never}>
      <div class="paper-tag">
        <button ref={face.button} type="button" class="paper-front" aria-label={says} title={stamped ? `Open in ${to}` : "Look it over"} aria-haspopup={stamped ? undefined : "dialog"} aria-expanded={stamped ? undefined : open} onClick={(e) => { e.stopPropagation(); face.press(); }}>
          <span class="paper-hole" aria-hidden="true" />
          <b class="paper-word">{word}</b>
          {facts.map((f, i) => <span key={i} class="paper-fact">{f}</span>)}
          {!stamped && <span class="paper-to">{to}<Icon name="right" size={12} /></span>}
          {stamped && <span class="paper-stamp">In {to} · {stamped}</span>}
        </button>
        <button type="button" class="paper-shut" aria-label={shut} title={shut} onClick={(e) => { e.stopPropagation(); face.close(); }}><Icon name="x" size={12} /></button>
      </div>
      {/* Drawn over the tag, as it goes through the hole. */}
      <svg class="paper-string" viewBox="0 0 40 24" aria-hidden="true"><path d="M2 1C10 14 20 6 30 23" /></svg>
    </div>
  );
}
