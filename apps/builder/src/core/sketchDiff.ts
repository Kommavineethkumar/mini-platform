// The sketch beside the app (Trail, Labs: Builder `labsTrail`, no switch of its own; docs/design/trail.md "The sketch beside the
// app"). An app made from a sketch keeps that sketch (core/arrivedSketch.ts). This reads the sketch part for part against the
// app's parts as the preview has them now, so the panel beside the preview can say, for each sketched part, whether it is in
// the app as drawn, in the app with other words, or not in the app yet, and list what the app gained that the sketch never had.
//
// The matching itself is the SDK's (`compareWorkScreens`, sdk/js/src/workScreenCompare.ts), shared with Creative's review
// session, which marks the same changes on its small sketch of the app; this file keeps Builder's own words for the panel.
//
// Pure, no DOM. Both lists are read strictly: anything but a list of exactly `{ k, t }` with a known kind and words is no list,
// so a malformed sketch shows nothing rather than half a sketch.
import { compareWorkScreens, readWorkParts, WORK_COMPARE_LIMITS, type WorkCompareRow, type WorkScreenCompare, type WorkScreenPart } from "@mini/sdk";
import { addThemRequest, SKETCH_PART_WORD } from "./arrivedSketch";

/** At most this many of the app's parts are compared; a page with more is cut, in page order. */
export const SKETCH_DIFF_APP_PARTS = WORK_COMPARE_LIMITS.appParts;

/** How one row of the panel reads the part. `at` is the part's place in the sketch, `appAt` in the app (page order). */
export type SketchRow = WorkCompareRow;

/** The sketch as read, its rows (the sketch's parts in page order, then the parts only the app has) and their counts. */
export type SketchDiff = WorkScreenCompare;

/**
 * A list of parts read strictly: a list of at most `max` entries (`cutAt`: entries past it are left off instead), each exactly
 * `{ k, t }`, a known kind and words on one line, cut to 60 characters. Null for anything else, never throws.
 */
export const readSketchParts = (v: unknown, o: { max?: number; cutAt?: number } = {}): WorkScreenPart[] | null => readWorkParts(v, o);

/**
 * The sketch against the app. `sketch` is the kept sketch (1 to 40 parts), `app` the app's parts in page order (each `{ k, t }`,
 * as `screenOf` makes them, or `partsOf`'s mapped). Null when either does not read, or the sketch has no parts.
 */
export const sketchDiff = (sketch: unknown, app: unknown): SketchDiff | null => compareWorkScreens(sketch, app);

/** The sketched parts not in the app yet, in the sketch's order, as the sketch has them: the "From the sketch" note's list. */
export function missingOf(d: Pick<SketchDiff, "sketch" | "rows">): WorkScreenPart[] {
  return d.rows.flatMap((r) => { const p = r.state === "missing" ? d.sketch[r.at] : undefined; return p ? [p] : []; });
}

// ------------------------------------------------------------------ words

/** "4 of 6 sketched parts are in the app", with "; 1 has other words" when any was renamed. */
export function sketchSummary(d: Pick<SketchDiff, "counts">): string {
  const { sketched, same, renamed } = d.counts;
  const inApp = same + renamed;
  const other = renamed === 0 ? "" : renamed === 1 ? "; 1 has other words" : `; ${renamed} have other words`;
  if (sketched === 1) return inApp === 1 ? `The sketched part is in the app${other}.` : "The sketched part isn't in the app yet.";
  if (inApp === sketched) return `All ${sketched} sketched parts are in the app${other}.`;
  return `${inApp} of ${sketched} sketched parts ${inApp === 1 ? "is" : "are"} in the app${other}.`;
}

/** The words a row shows: the part's words, or "Sketch: Log in · App: Sign in" for a renamed one. */
export function rowWords(r: SketchRow): string {
  if (r.state === "renamed") return `Sketch: ${r.sketch} · App: ${r.app}`;
  return r.state === "added" ? r.app : r.sketch;
}

/** The row's state in a short phrase. */
export const ROW_STATE: Readonly<Record<SketchRow["state"], string>> = {
  same: "In the app", renamed: "Other words in the app", missing: "Not in the app yet", added: "Added in the app",
};

/** The row's quiet meta line: its kind and its state, "Button · Not in the app yet". */
export const rowMeta = (r: SketchRow): string => `${SKETCH_PART_WORD[r.k]} · ${ROW_STATE[r.state]}`;

/** The words of a part the app has, which the preview outlines (Point at the part); null for a part not in the app. */
export const rowAppWords = (r: SketchRow): string | null => (r.state === "missing" ? null : r.app);

/** The words of the one action of a part not in the app yet. */
export const ADD_IT_WORDS = "Add it";

/**
 * What Add it puts in the chat box for one sketched part, the same request the "From the sketch" note's Add them makes for one
 * part: "Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Export” after the field “Name”."
 * Null for a row that is not a missing part of this sketch.
 */
export function addItRequest(d: Pick<SketchDiff, "sketch">, r: SketchRow): string | null {
  if (r.state !== "missing") return null;
  const p = d.sketch[r.at];
  return p && p.k === r.k && p.t === r.sketch ? addThemRequest(d.sketch, [p]) : null;
}
