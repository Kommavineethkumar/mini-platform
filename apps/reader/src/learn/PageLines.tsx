// Learn a PDF's words (Labs), over one drawn page: a pencil line under the first use of each word being learned, as light as the
// word is known. Measured from the page's own text, as Find's marks are, so it follows zoom and turning. It takes no press: the
// words stay selectable, and resting on one opens its card (labs/TermLayer.tsx) whether it still has a line or not.
import { useLayoutEffect, useState } from "preact/hooks";
import { joinLines, type UnitBox } from "../labs/passage";
import type { TermIndex } from "../labs/terms";
import { rectsFor } from "../view/MarksLayer";
import { penUnder, usePensOn } from "../view/onPage";
import type { DrawnPage } from "../view/PageView";
import { lineOf, useKnown } from "./known";
import { wordsOn } from "./lines";

/** On a page turned on its side a line under the box would stand at the word's end, so there is none. */
const level = (b: UnitBox): boolean => b.w > 0 && b.h * PAGE < b.w * 1.5;
/** A page's height over its width, near enough: the boxes are fractions of each. */
const PAGE = 1.4;

export function PageLines({ drawn, index }: { drawn: DrawnPage; index: TermIndex }) {
  const { el, text, page } = drawn, known = useKnown(), words = [...known.steps.keys()].join("\n");
  const [placed, setPlaced] = useState<{ key: string; boxes: UnitBox[] }[]>([]);
  useLayoutEffect(() => {
    const over = el();
    setPlaced(over && text && words ? wordsOn(text.items, index, page, (k) => known.steps.has(k)).map((w) => ({ key: w.key, boxes: joinLines(rectsFor(text.divs, w.ranges, over)).filter(level) })) : []);
  }, [text, index, words]);
  // Words a pen line runs under already (passon/) have no second line. Their card still says how well they are known.
  const pens = usePensOn(el, placed.length > 0);
  return (
    <div class="learn-lines" aria-hidden="true">
      {placed.map((w) => w.boxes.map((b, i) => !penUnder(b, pens) && <i key={`${w.key} ${i}`} class="learn-line" data-term={w.key} {...lineOf(known, w.key)} style={{ left: `${b.x * 100}%`, top: `${(b.y + b.h) * 100}%`, width: `${b.w * 100}%` }} />))}
    </div>
  );
}
