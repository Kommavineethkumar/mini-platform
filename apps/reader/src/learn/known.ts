// Learn a PDF's words (Labs: the Reader's `labsLearnWords`): the small part every Reader loads. What the rest (LearnLayer.tsx),
// fetched only with the switch on, gives the terms' list and card, and how well each word is known, for the marks under them in
// the reading view. That is held here and not handed down, so a word that moves a step redraws its marks and nothing else.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import type { Term } from "../labs/terms";
import type { DrawnPage } from "../view/PageView";

/** 0 new, 1 learning, 2 nearly known, 3 known. */
export type Step = 0 | 1 | 2 | 3;

export interface LearnApi {
  /** At the foot of a term's card. */
  card(t: Term): ComponentChildren;
  /** Under a term's name in the list. */
  row(t: Term): ComponentChildren;
  /** The list while the person picks what to learn, in place of its rows; null otherwise. */
  picking: ((found: readonly Term[]) => ComponentChildren) | null;
  /** After the list. */
  tally: ComponentChildren;
  /** The panel's foot. */
  foot: ComponentChildren;
  /** Over a drawn page: the lines under the words being learned. */
  over(drawn: DrawnPage): ComponentChildren;
}

export interface Known {
  /** Only the words that have a card. */
  steps: ReadonlyMap<string, Step>;
  /** Words that moved on since the person last looked, with the step their line still shows until it has been rubbed. */
  rub: ReadonlyMap<string, Step>;
  /** Rubs a line lighter once it is in sight. */
  watch(el: HTMLElement | null): void;
}

const NOTHING: Known = { steps: new Map(), rub: new Map(), watch() {} };
let now = NOTHING;
const drawn = new Set<() => void>();
export function setKnown(known: Known | null): void {
  now = known ?? NOTHING;
  for (const redraw of [...drawn]) redraw();
}

export function useKnown(): Known {
  const [, setSeen] = useState(now);
  useLayoutEffect(() => {
    const redraw = () => setSeen(now);
    drawn.add(redraw);
    redraw();
    return () => { drawn.delete(redraw); };
  }, []);
  return now;
}

/** The lines join whatever else is laid over a drawn page. */
export const withLines = (learn: LearnApi | null, over: ((d: DrawnPage) => ComponentChildren) | undefined) =>
  (learn ? (d: DrawnPage): ComponentChildren => [over?.(d), learn.over(d)] : over);

/** What marks one word's line: its step, and the one it is rubbed from. */
export const lineOf = (known: Known, key: string) => {
  const step = known.steps.get(key), was = known.rub.get(key);
  return step === undefined ? {} : { "data-known": step, ...(was === undefined ? {} : { "data-rub": was, ref: known.watch }) };
};
