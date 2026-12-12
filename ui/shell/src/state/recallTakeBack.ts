// Half-remembered, take back a Not it (labs.recall; docs/design/mini-vision/command.html#recall: "Each clue carries how sure
// you are, so a wrong guess teaches Mini which clue to relax", and "Fuzzy scoring must stay explainable: every result says
// which clues matched"). Since round five a layout said Not it, and since round sixty-five a thing said Not it, keeps a mark
// on this device that lowers it in every later search. A Not it pressed by mistake (Delete is one key away from the list)
// had no way back but Forget, which takes the thing itself away, and the palette's typed rows listed a marked thing lower
// without saying why.
//
// Now:
//   - right after a Not it in the clue form or the sketch, the line that says it was noted has Undo: the result shows again
//     and its mark is as it was before the press;
//   - a result marked in an earlier search says "You said Not it before." on the clue form, the sketch and the palette's
//     typed rows, and has Take back (T in the lists, a button in the palette's detail): the mark comes off this device and
//     it ranks as before. In the clue form and the sketch, Undo puts the mark back while the list is open.
// Only on the person's press. Nothing opens, is restored, fetched or sent; only the local mark changes. Pure: the store
// (state/layoutRecallStore.ts `setLayoutNotItMark`, `setThingNotItMark`) writes the marks; the lists say these lines.
import type { NotItMark, NotItMarks } from "./layoutRecall";

/** The marks with `key`'s mark set to `mark`, or taken off when `mark` is undefined (the same object when nothing changes). */
export function withNotItMark(m: NotItMarks, key: string, mark: NotItMark | undefined): NotItMarks {
  const cur = m[key];
  if (!mark) {
    if (!cur) return m;
    const { [key]: _gone, ...rest } = m;
    return rest;
  }
  if (cur && cur.n === mark.n && cur.at === mark.at) return m;
  return { ...m, [key]: { n: mark.n, at: mark.at } };
}

/**
 * One change to a Not it mark made by a press in an open list, held there so Undo can set the mark back. `said`: a Not it
 * just pressed ("noted", which also hid the result) or a Take back ("taken back").
 */
export interface NotItChange {
  key: string;
  name: string;
  said: "noted" | "taken back";
  /** The mark before the press (none when this was the first Not it). */
  before?: NotItMark;
}

/** The button on a result said Not it in an earlier search. */
export const TAKE_BACK = "Take back";
/** Its accessible name: "Take back Not it: Files, budget-q3.csv". */
export const takeBackLabel = (name: string): string => `Take back Not it: ${name}`;
/** Said after Take back. */
export const takenBackLine = (name: string): string => `Took back your Not it on ${name}. It ranks as before.`;
/** Said after Undo on a Not it just pressed. */
export const notItUndoneLine = (name: string): string => `Undid Not it on ${name}. It shows here again.`;
/** Said after Undo on a Take back. */
export const notItAgainLine = (name: string): string => `Your Not it on ${name} stands again.`;
/** What Undo says it puts back. */
export const undoLine = (c: Pick<NotItChange, "name" | "said">): string => (c.said === "noted" ? notItUndoneLine(c.name) : notItAgainLine(c.name));
/** The words beside that Undo. */
export const undoHint = (c: Pick<NotItChange, "said">): string => (c.said === "noted" ? "Pressed it by mistake? Undo shows it again." : "Undo puts your Not it back.");
/** The accessible name of that Undo. */
export const undoLabel = (c: Pick<NotItChange, "name" | "said">): string => (c.said === "noted" ? `Undo Not it: ${c.name}` : `Undo take back: ${c.name}`);
/** Is this key Take back on a list (T, nothing held)? */
export const isTakeBackKey = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">): boolean => (e.key === "t" || e.key === "T") && !e.metaKey && !e.ctrlKey && !e.altKey;
