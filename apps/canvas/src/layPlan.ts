// A note or a table laid out on a board (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): one frame with its name, in it a frame
// for each heading or group, and a sticky for each line. What each kind puts there is its own (noteToBoard.ts, tableToBoard.ts); how it
// stands on the board, and which words both sides have from then on, is here and the same for both.
//
// Past the limits, or with one heading chosen, only a part is laid out. `part` names the frames that hold all of what they are named after,
// and `inPart` keeps new lines anywhere else on the other side from being counted as changes.
//
// Pure: no DOM, no host.
import type { CopyLine } from "./copies";
import { placeParts, type ArrivalPart, type ArrivalResult, type ArrivalTarget } from "./handoff";
import type { InStep } from "./inStep";
import type { ShapeId } from "./model";
import { FRAME_GAP, GAP, layStickies, NOTE_MIN, NOTE_W } from "./stickyRows";

/** The most one press puts on a board, how many frames stand side by side, and how many stickies the outer frame's own rows have. */
export const LAY_LIMITS = { notes: 150, frames: 40, across: 4, loose: 4 } as const;
/** Room for a frame's name above it, inside the outer frame, and above the first row of what a frame holds. */
const ROW_GAP = 48, TOP = GAP + 8;
/** How many stickies stand side by side in a frame of this many: a long one grows wide too, not only tall. */
const colsFor = (n: number): number => (n > 36 ? 4 : n > 18 ? 3 : n > 6 ? 2 : 1);

export interface PlanGroup { key: string; title: string; lines: string[]; /** Every line that fits a sticky is here. */ whole: boolean }
export interface LayPlan {
  /** The outer frame's name. */
  title: string;
  /** What stands in the outer frame itself. */
  top: PlanGroup;
  groups: PlanGroup[];
  /** How many stickies. */
  notes: number;
  /** Lines past the limits: they stay where they are. */
  left: number;
  /** Not all of it: one heading, or what the limits let in. */
  part: boolean;
}
/** How many shapes it adds: the outer frame, a frame for each group and the stickies. */
export const planSize = (p: LayPlan): number => 1 + p.groups.length + p.notes;
export const planEmpty = (p: LayPlan): boolean => !p.notes && !p.groups.length;

export interface Laid extends Pick<ArrivalResult, "ops" | "top" | "bounds"> {
  frame: ShapeId;
  /** The words both sides have now, as the record keeps them. */
  lines: CopyLine[];
  /** With only a part of it on the board: the frames that hold all of what they are named after. */
  part?: ShapeId[];
}

/** The outer frame and what it holds, to the right of what is on the board; one list, one step of Undo. */
export function layPlan(p: LayPlan, target: Omit<ArrivalTarget, "source">): Laid {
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
        const cols = colsFor(g.lines.length), at = parts.length, frame: ArrivalPart = { kind: "frame", x, y, w: wide(cols), h: 0, text: g.title, in: 0 };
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

/** With only a part of the other side on the board, a new line outside that part is offered like a long text: not ticked, not counted. */
export function inPart(step: InStep, part: readonly ShapeId[] | undefined): InStep {
  if (!part) return step;
  const whole = new Set<string>(part), placeOf = new Map(step.inner.other.map((o) => [o.key, o.place]));
  return { ...step, changes: step.changes.map((c) => (c.kind === "new" && c.to === "board" && !c.quiet && !whole.has(placeOf.get(c.key ?? "") ?? "") ? { ...c, tick: false, quiet: true, outside: true } : c)) };
}
