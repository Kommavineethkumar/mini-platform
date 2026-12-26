// Where your notes quote this PDF (Labs: `labsEchoes`): the pencil brackets beside a page's lines, on the drawn pages and in the
// reading view. Measured from the words as they stand, so they follow zoom and the text's size. They stand in the white space
// left of the words and hold no text of their own: a note's words are only in the slip (Slip.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { readingText } from "../passon/place";
import type { DrawnPage } from "../view/PageView";
import { bracketWords, type Mark } from "./model";
import { bracket as pencil, PENCIL_W } from "./pencil";
import { bracketsOf, linesOf, wordBoxes, type Bracket, type Size } from "./place";

/** What a bracket does; the same object for the life of the tool. */
export interface BracketActs {
  /** The pointer rests on it, or (`null`) has left. */
  rest(el: HTMLElement | null, marks: readonly Mark[]): void;
  press(el: HTMLElement, marks: readonly Mark[], byKey: boolean): void;
  /** Brackets were drawn or moved. */
  placed(): void;
}
/** The brackets of a page, by the keys of what they stand for. */
export const KEYS = "data-echoes";

function Brackets({ list, size, acts }: { list: readonly Bracket[]; size: Size; acts: BracketActs }) {
  useEffect(() => { acts.placed(); }, [list]);
  return <>{list.map((b) => {
    const first = b.marks[0] as Mark, words = bracketWords(b.marks), h = Math.round(b.height);
    return (
      <button key={first.echo.key} type="button" class="echo-mark" {...{ [KEYS]: b.marks.map((m) => m.echo.key).join(" ") }} data-tick={b.tick ? "" : undefined} aria-label={words} aria-haspopup="dialog" aria-expanded="false"
        style={{ top: `${(b.top / size.h) * 100}%`, height: `${(b.height / size.h) * 100}%`, left: `${b.press - b.reach}px`, width: `${b.reach}px` }}
        onPointerEnter={(e) => { if (e.pointerType === "mouse" && e.buttons === 0) acts.rest(e.currentTarget, b.marks); }} onPointerLeave={() => acts.rest(null, b.marks)}
        onClick={(e) => { e.stopPropagation(); acts.press(e.currentTarget, b.marks, e.detail === 0); }}>
        <svg aria-hidden="true" viewBox={`0 0 ${PENCIL_W} ${h}`} preserveAspectRatio="none" style={{ right: `${b.press - b.right}px`, width: `${PENCIL_W}px` }}><path d={pencil(first.echo.key, h)} /></svg>
      </button>
    );
  })}</>;
}

/** Over one drawn page. `turned`: the page's lines run up or down the screen. `dots`: Study's marks are in the margin too. */
export function PageBrackets({ drawn, marks, turned, dots, acts }: { drawn: DrawnPage; marks: readonly Mark[]; turned: boolean; dots: boolean; acts: BracketActs }) {
  const { el, text, textless } = drawn;
  const [at, setAt] = useState<{ size: Size; list: Bracket[] } | null>(null);
  useLayoutEffect(() => {
    const page = el();
    // While a page is drawn again its words are away for a moment: the brackets stay as they were.
    if (!page || (!text && !textless)) return;
    const box = page.getBoundingClientRect(), size = { w: Math.max(1, box.width), h: Math.max(1, box.height) };
    setAt({ size, list: bracketsOf(marks.map((mark) => ({ mark, lines: text && mark.text !== null ? linesOf(text, mark.text, page) : [] })), text ? wordBoxes(text, page) : null, size, { turned, dots }) });
  }, [marks, text, textless, turned, dots]);
  return at && <div class="echo-layer"><Brackets list={at.list} size={at.size} acts={acts} /></div>;
}

/** The text column of the reading view, as one block of words: its margin begins at the section's own side. */
const WHOLE = [{ x: 0, y: 0, w: 1, h: 1 }];

/** Right before one page of the reading view, and laid out from its top. It is no part of the page's section, which may clip what
 *  stands outside its text and is laid out late, and it has no height, so nothing in the text moves for it. */
export function ReadingBrackets({ marks, acts }: { marks: readonly Mark[]; acts: BracketActs }) {
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ size: Size; list: Bracket[] } | null>(null);
  useLayoutEffect(() => {
    const section = root.current?.nextElementSibling as HTMLElement | null, stage = section?.closest<HTMLElement>(".stage");
    if (!section || !stage) return;
    const measure = () => {
      const box = section.getBoundingClientRect(), size = { w: Math.max(1, box.width), h: Math.max(1, box.height) }, text = readingText(section);
      setAt({ size, list: bracketsOf(marks.map((mark) => ({ mark, lines: mark.text === null ? [] : linesOf(text, mark.text, section) })), WHOLE, size, { outer: Math.max(0, box.left - stage.getBoundingClientRect().left) }) });
    };
    measure();
    // The text's size, the pane's width and a page laid out for the first time all change the section's own size.
    const observer = new ResizeObserver(measure);
    observer.observe(section);
    return () => observer.disconnect();
  }, [marks]);
  return <div ref={root} class="echo-reading">{at && <div class="echo-layer" style={{ height: `${at.size.h}px` }}><Brackets list={at.list} size={at.size} acts={acts} /></div>}</div>;
}
