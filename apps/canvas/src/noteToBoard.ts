// A note laid out on a board (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md, "A note laid out on a board"): one of the
// person's notes becomes one frame with the note's name, and in it a frame for each heading with a sticky for each line. What stands before
// the first heading is in the outer frame itself. The frame and the note are then a pair like any other, so the lines it answers are the
// words both have: laying a note out and comparing right after finds no change.
//
// - A line is what copyNote.ts reads as one: an item with what is indented under it, a paragraph, a quote. A long text, a table, code and
//   a picture stay in the note, as the sheet leaves them unticked (inStep.ts `LONG`).
// - One heading can be laid out alone, with the headings inside it. Past the limits the rest stays in the note. Either way `part` names the
//   frames that hold all their heading says, and `inPart` keeps new lines anywhere else in the note from being counted as changes.
//
// Pure: no DOM, no host.
import type { CopyLine } from "./copies";
import { noteSide, readNote, type NoteRead } from "./copyNote";
import { line, placeParts, type ArrivalPart, type ArrivalResult, type ArrivalTarget } from "./handoff";
import { LONG, type InStep } from "./inStep";
import { MAX_TEXT, type ShapeId } from "./model";
import { FRAME_GAP, GAP, layStickies, NOTE_MIN, NOTE_W } from "./stickyRows";

/** The most one press puts on a board, how many frames stand side by side, and how many stickies the outer frame's own rows have. */
export const LAY_LIMITS = { notes: 150, frames: 40, across: 4, loose: 4 } as const;
const UNTITLED = "Untitled note", UNNAMED = "Untitled heading";
/** Room for a frame's name above it, inside the outer frame, and above the first row of what a frame holds. */
const ROW_GAP = 48, TOP = GAP + 8;

export interface PlanGroup { key: string; title: string; lines: string[]; /** Every line that fits a sticky is here. */ whole: boolean }
export interface NotePlan {
  /** The outer frame's name. */
  title: string;
  /** What stands before the first heading. */
  top: PlanGroup;
  groups: PlanGroup[];
  /** How many stickies. */
  notes: number;
  /** Long texts, tables, code and pictures among what was asked for: they stay in the note. */
  stay: number;
  /** Lines and headings past the limits: they stay in the note too. */
  left: number; leftHeads: number;
  /** Not the whole note: one heading, or what the limits let in. */
  part: boolean;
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
  const taken = said.map((g) => take(g.key, (g.title ?? UNNAMED).slice(0, MAX_TEXT)));
  // Once a heading does not fit whole, a later one with nothing under it would stand on the board without the ones between.
  const cut = taken.findIndex((g) => !g.whole), groups = taken.slice(0, Math.min(LAY_LIMITS.frames, cut < 0 ? taken.length : cut + (taken[cut]?.lines.length ? 1 : 0)));
  for (const g of taken.slice(groups.length)) { left += g.lines.length; notes -= g.lines.length; }
  return {
    title: (line(side.groups[0]?.title ?? title) || UNTITLED).slice(0, MAX_TEXT), top, groups, notes, stay, left, leftHeads: taken.length - groups.length,
    part: only !== null || left > 0 || groups.length < taken.length,
  };
}
/** How many shapes it adds: the outer frame, a frame for each heading and the stickies. */
export const planSize = (p: NotePlan): number => 1 + p.groups.length + p.notes;
export const planEmpty = (p: NotePlan): boolean => !p.notes && !p.groups.length;

export interface Laid extends Pick<ArrivalResult, "ops" | "top" | "bounds"> {
  frame: ShapeId;
  /** The words both sides have now, as the record keeps them. */
  lines: CopyLine[];
  /** With only a part of the note on the board: the frames that hold all of their heading. */
  part?: ShapeId[];
}

/** The outer frame and what it holds, to the right of what is on the board; one list, one step of Undo. */
export function layNote(p: NotePlan, target: Omit<ArrivalTarget, "source">): Laid {
  const outer: ArrivalPart = { kind: "frame", x: 0, y: 0, w: 0, h: 0, text: p.title }, parts: ArrivalPart[] = [outer], frameOf: number[] = [];
  const put = (into: number, words: readonly string[], cols: number, y: number): number =>
    layStickies(words, cols, y, null, (_, x, sy, h, text) => { parts.push({ kind: "sticky", x, y: sy, w: NOTE_W, h, text, in: into }); });
  const wide = (cols: number) => cols * NOTE_W + (cols + 1) * GAP;
  const loose = Math.min(LAY_LIMITS.loose, Math.max(1, p.top.lines.length));
  let w = wide(loose), y = put(0, p.top.lines, loose, TOP);
  if (p.groups.length) {
    if (p.top.lines.length) y += ROW_GAP - GAP; else y = ROW_GAP;
    // Rows of about the same length: five headings are three and two, not four and one.
    const rows = Math.ceil(p.groups.length / LAY_LIMITS.across), across = Math.ceil(p.groups.length / rows);
    for (let r = 0; r < rows; r++) {
      let x = GAP, tall = 0;
      for (const g of p.groups.slice(r * across, (r + 1) * across)) {
        const cols = g.lines.length > 6 ? 2 : 1, at = parts.length, frame: ArrivalPart = { kind: "frame", x, y, w: wide(cols), h: 0, text: g.title, in: 0 };
        parts.push(frame);
        frame.h = Math.max(NOTE_MIN + 2 * GAP, put(at, g.lines, cols, TOP));
        frameOf.push(at);
        x += frame.w + FRAME_GAP;
        tall = Math.max(tall, frame.h);
      }
      w = Math.max(w, x - FRAME_GAP + GAP);
      y += tall + ROW_GAP;
    }
    y -= ROW_GAP - GAP;
  }
  outer.w = w; outer.h = Math.max(NOTE_MIN + 2 * GAP, y);
  // The ids are asked for once for each part, in order.
  const ids: ShapeId[] = [], placed = placeParts(parts, { w: outer.w, h: outer.h }, { ...target, nextId: () => { const id = target.nextId(); ids.push(id); return id; } });
  const idOf = (i: number) => ids[i] as ShapeId, frame = idOf(0), lines: CopyLine[] = [{ shape: frame, frame, words: p.title }];
  const under = (i: number) => parts.forEach((s, k) => { if (s.kind === "sticky" && s.in === i) lines.push({ shape: idOf(k), frame: idOf(i), words: s.text }); });
  under(0);
  for (const i of frameOf) { lines.push({ shape: idOf(i), frame: idOf(i), words: parts[i]?.text ?? "" }); under(i); }
  return { ...placed, frame, lines, ...(p.part ? { part: [...(p.top.whole ? [frame] : []), ...frameOf.filter((_, k) => p.groups[k]?.whole).map(idOf)] } : {}) };
}

/** With only a part of the note on the board, a new line outside that part is offered like a long text: not ticked, not counted. */
export function inPart(step: InStep, part: readonly ShapeId[] | undefined): InStep {
  if (!part) return step;
  const whole = new Set<string>(part), placeOf = new Map(step.inner.other.map((o) => [o.key, o.place]));
  return { ...step, changes: step.changes.map((c) => (c.kind === "new" && c.to === "board" && !c.quiet && !whole.has(placeOf.get(c.key ?? "") ?? "") ? { ...c, tick: false, quiet: true, outside: true } : c)) };
}

/** The note as it is laid out: read once, with the name Notes gives it. */
export const readForBoard = (now: { title: string; text: string }): NoteRead => readNote(now.text, { title: now.title });
