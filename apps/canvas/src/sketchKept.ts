// The board remembers the sketch (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "The board remembers
// the sketch"). A frame a Builder app was made from says so ("Made in Builder · Tally", MadeMark.tsx), and Builder's Update and Put
// on a board then keep that frame in step with the app (screenSketch.ts): new parts go in, gone ones are dimmed. So the board
// slowly stops showing what was first drawn. Now the frame keeps it: when it is first marked as made, the same op writes its parts
// as drawn beside the mark (`sketched`: kinds and words only, page order, 1 to 40, never rewritten; madeIn.ts `madeInOps`).
//
// Here the kept parts are read against the parts the frame shows now (the parts not dimmed as "Not in the app now", top to
// bottom), with the SDK's `compareWorkScreens`. Builder and Creative can use other input pairs; this one is strictly board-local:
//
// - one quiet line beside the mark, "Keeps 4 of 6 sketched parts" (nothing when the frame still shows exactly the sketch);
// - a short list for the small popover the line opens: the sketch's parts in order with their state ("In this frame", "Other words in
//   this frame" as "Sketch: Log in · Frame: Sign in", "Not in the current sketch"), then parts only in this frame.
//
// Pure, no DOM. Only kinds and words; no person, no id leaves here but the frame's own.
import { compareWorkScreens, type WorkCompareRow, type WorkScreenCompare } from "@mini/sdk";
import { isBox, readSketched, type Doc, type Shape, type ShapeId, type SketchedKind, type SketchedPart } from "./model";
import { framedParts } from "./sketchMade";
import { talkCards, type TalkCard } from "./talkOver";

/** The parts a frame keeps as its sketch: only a frame's, and only when they read (a malformed field is read as none). */
export function sketchedOf(s: Shape | undefined): SketchedPart[] | undefined {
  return isBox(s) && s.kind === "frame" ? readSketched(s.sketched) : undefined;
}

/** The parts the frame shows now, by kind and words, top to bottom; those dimmed as not in the app now are left out. */
export const shownParts = (doc: Doc, frame: ShapeId): SketchedPart[] => framedParts(doc, frame).map(([, k, t]) => ({ k, t }));

/** A part's kind in a plain word. */
export const KIND_WORD: Readonly<Record<SketchedKind, string>> = { heading: "Heading", button: "Button", field: "Field" };

/** A row compares the saved sketch with this frame, not a live Builder app. */
export const STATE_WORDS: Readonly<Record<WorkCompareRow["state"], string>> = {
  same: "In this frame", renamed: "Other words in this frame", missing: "Not in the current sketch", added: "Only in this frame",
};

/** One row of the list: its words, and its kind and state in one quiet line ("Button · Not in the app yet"). */
export interface KeptRow { state: WorkCompareRow["state"]; words: string; meta: string }

/** The kept sketch against the frame now, in words. */
export interface KeptCompare {
  /** The quiet line beside the mark: "Keeps 4 of 6 sketched parts". */
  line: string;
  /** The list's one sentence: "This frame keeps 4 of 6 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch." */
  summary: string;
  /** The sketch's parts, in its order. */
  sketch: KeptRow[];
  /** The parts only in the current frame, in its order. */
  added: KeptRow[];
  counts: WorkScreenCompare["counts"];
  /** Talk over the differences (talkOver.ts): one card per difference, at most 12, for "Talk it over". */
  talk: TalkCard[];
}

const parts = (n: number) => (n === 1 ? "1 part" : `${n} parts`);

/** "Keeps 4 of 6 sketched parts", ", adds 1" when the app has parts the sketch did not. Short: it sits beside the made mark. */
export function keptLine(c: WorkScreenCompare["counts"]): string {
  const n = c.sketched, kept = c.same + c.renamed;
  const head = kept === n
    ? n === 1 ? "Keeps the sketched part" : `Keeps all ${n} sketched parts`
    : kept === 0
      ? n === 1 ? "Doesn't keep the sketched part" : `Keeps none of the ${n} sketched parts`
      : `Keeps ${kept} of ${n} sketched parts`;
  return c.added ? `${head}, adds ${c.added}` : head;
}

/** "This frame keeps 4 of 6 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch." One plain sentence. */
export function keptSummary(c: WorkScreenCompare["counts"]): string {
  const n = c.sketched, kept = c.same + c.renamed;
  const head = kept === n
    ? n === 1 ? "This frame keeps the sketched part" : `This frame keeps all ${n} sketched parts`
    : kept === 0
      ? n === 1 ? "This frame doesn't keep the sketched part" : `This frame doesn't keep any of the ${n} sketched parts`
      : `This frame keeps ${kept} of ${n} sketched parts`;
  const other = c.renamed === 0 ? "" : n === 1 ? ", with other words" : `, ${c.renamed} with other words`;
  const added = c.added === 0 ? "" : `, and adds ${parts(c.added)} that ${c.added === 1 ? "isn't" : "aren't"} in the sketch`;
  return `${head}${other}${added}.`;
}

/** A row in words: the part's words, or "Sketch: Log in · Frame: Sign in" for one the frame shows with other words. */
export function keptRow(r: WorkCompareRow): KeptRow {
  const words = r.state === "renamed" ? `Sketch: ${r.sketch} · Frame: ${r.app}` : r.state === "added" ? r.app : r.sketch;
  return { state: r.state, words, meta: `${KIND_WORD[r.k]} · ${STATE_WORDS[r.state]}` };
}

/**
 * What the frame keeps as its sketch against what it shows now. Null when the frame keeps no sketch (made before this, or the field
 * does not read), when what it shows does not read, or when it still shows exactly the sketch: then there is nothing to say.
 */
export function keptCompare(doc: Doc, frame: ShapeId): KeptCompare | null {
  const sketched = sketchedOf(doc.get(frame));
  if (!sketched) return null;
  const d = compareWorkScreens(sketched, shownParts(doc, frame));
  if (!d) return null;
  const c = d.counts;
  if (c.same === c.sketched && c.added === 0) return null;
  return {
    line: keptLine(c), summary: keptSummary(c), counts: c,
    sketch: d.rows.filter((r) => r.state !== "added").map(keptRow),
    added: d.rows.filter((r) => r.state === "added").map(keptRow),
    talk: talkCards(d.rows),
  };
}
