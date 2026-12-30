// A note laid out on a board (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md, "A note laid out on a board"): one of the
// person's notes becomes one frame with the note's name, and in it a frame for each heading with a sticky for each line. What stands before
// the first heading is in the outer frame itself. The frame and the note are then a pair like any other, so the lines it answers are the
// words both have: laying a note out and comparing right after finds no change.
//
// - A line is what copyNote.ts reads as one: an item with what is indented under it, a paragraph, a quote. A long text, a table, code and
//   a picture stay in the note, as the sheet leaves them unticked (inStep.ts `LONG`).
// - One heading can be laid out alone, with the headings inside it. Past the limits the rest stays in the note. How it stands on the
//   board is layPlan.ts.
//
// Pure: no DOM, no host.
import { noteSide, readNote, type NoteRead } from "./copyNote";
import { line } from "./handoff";
import { LONG } from "./inStep";
import { LAY_LIMITS, type LayPlan, type PlanGroup } from "./layPlan";
import { MAX_TEXT } from "./model";
import { cutText } from "./textLayout";

const UNTITLED = "Untitled note", UNNAMED = "Untitled heading";

export interface NotePlan extends LayPlan {
  /** Long texts, tables, code and pictures among what was asked for: they stay in the note. */
  stay: number;
  /** Headings past the limits: they stay in the note, as its `left` lines do. */
  leftHeads: number;
}

/** The headings one can be chosen from, by their own words. */
export const headingsOf = (note: NoteRead): { key: string; title: string }[] => noteSide(note).groups.slice(1).map((g) => ({ key: g.key, title: g.title ?? UNNAMED }));

/** How deep a heading is, by its marks. */
const levelOf = (note: NoteRead, key: string): number => { const g = note.groups.find((x) => x.key === key); return g ? /^ {0,3}(#+)/.exec(note.text.slice(g.from, g.to))?.[1]?.length ?? 1 : 1; };

/** What would go on the board: all of the note, or one heading (its key) with the headings inside it. */
export function planNote(note: NoteRead, title: string, only: string | null = null): NotePlan {
  const side = noteSide(note), [first, ...rest] = side.groups;
  let heads = rest;
  if (only !== null) {
    const from = rest.findIndex((g) => g.key === only), level = levelOf(note, only), to = rest.findIndex((g, i) => i > from && levelOf(note, g.key) <= level);
    heads = from < 0 ? [] : rest.slice(from, to < 0 ? undefined : to);
  }
  let notes = 0, stay = 0, left = 0;
  const take = (key: string, name: string): PlanGroup => {
    const all = side.lines.filter((l) => l.group === key), fit = all.filter((l) => !l.apart && l.words.length <= LONG), lines = fit.slice(0, LAY_LIMITS.notes - notes).map((l) => l.words);
    stay += all.length - fit.length; left += fit.length - lines.length; notes += lines.length;
    return { key, title: name, lines, whole: lines.length === fit.length };
  };
  const top = only === null && first ? take(first.key, "") : { key: first?.key ?? "", title: "", lines: [], whole: false };
  // A heading that says nothing and has nothing under it is not a frame.
  const said = heads.filter((g) => g.title !== null || side.lines.some((l) => l.group === g.key && !l.apart && l.words.length <= LONG));
  const taken = said.map((g) => take(g.key, cutText(g.title ?? UNNAMED, MAX_TEXT)));
  // Once a heading does not fit whole, a later one with nothing under it would stand on the board without the ones between.
  const cut = taken.findIndex((g) => !g.whole), groups = taken.slice(0, Math.min(LAY_LIMITS.frames, cut < 0 ? taken.length : cut + (taken[cut]?.lines.length ? 1 : 0)));
  for (const g of taken.slice(groups.length)) { left += g.lines.length; notes -= g.lines.length; }
  return {
    title: cutText(line(side.groups[0]?.title ?? title) || UNTITLED, MAX_TEXT), top, groups, notes, stay, left, leftHeads: taken.length - groups.length,
    part: only !== null || left > 0 || groups.length < taken.length,
  };
}
/** The note as it is laid out: read once, with the name Notes gives it. */
export const readForBoard = (now: { title: string; text: string }): NoteRead => readNote(now.text, { title: now.title });
