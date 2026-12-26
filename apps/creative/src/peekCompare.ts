// What the app changed from the sketch (Trail, Labs: Creative `labsTrail`, no switch of its own; docs/design/trail.md "What the
// app changed from the sketch"). A review session that began on a board sketch keeps the app made from it too, and the peek's
// open card has one control, "The app" / "The sketch" (ScreenPeek.tsx). This reads the two part for part with the SDK's
// `compareWorkScreens`, the same answer Builder's Sketch panel gives, and says it in a few quiet words: one line for both sides,
// and a mark on each part that differs.
//
// - The app's side: a part with other words than the sketch had says "Sketch: Log in"; a part the sketch never had says
//   "Not in the sketch".
// - The sketch's side: a part the app does not have yet says "Not in the app yet"; one with other words says "App: Sign in".
// - Parts that are the same carry nothing. Each mark is words, never colour alone, and a screen reader hears it right after the
//   part's words (`markNote`).
//
// Pure, no DOM. Only the parts' kinds and words; no person, no id.
import { compareWorkScreens } from "@mini/sdk";
import type { ScreenWords } from "./model";

/** One part's mark: on the app's side `sketch` (its words in the sketch) or `added`; on the sketch's side `app` or `missing`. */
export type PeekMark = { kind: "sketch"; words: string } | { kind: "added" } | { kind: "app"; words: string } | { kind: "missing" };

export interface PeekCompare {
  /** The one line under the control, the same on both sides. */
  summary: string;
  /** A mark for each of the app's parts, in its order; null where the part is as sketched. */
  app: (PeekMark | null)[];
  /** A mark for each of the sketch's parts, in its order; null where the app has it as drawn. */
  sketch: (PeekMark | null)[];
}

const parts = (n: number) => (n === 1 ? "1 part" : `${n} parts`);

/**
 * "The app keeps 4 of 6 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch." Plain words, one sentence.
 */
export function compareSummary(c: { sketched: number; same: number; renamed: number; added: number }): string {
  const n = c.sketched;
  const kept = c.same + c.renamed;
  const head = kept === n
    ? n === 1 ? "The app keeps the sketched part" : `The app keeps all ${n} sketched parts`
    : kept === 0
      ? n === 1 ? "The app doesn't have the sketched part yet" : `The app doesn't have any of the ${n} sketched parts yet`
      : `The app keeps ${kept} of ${n} sketched parts`;
  const other = c.renamed === 0 ? "" : n === 1 ? ", with other words" : `, ${c.renamed} with other words`;
  const added = c.added === 0 ? "" : `, and adds ${parts(c.added)} that ${c.added === 1 ? "isn't" : "aren't"} in the sketch`;
  return `${head}${other}${added}.`;
}

/**
 * The sketch against the app's screen, as both sides of the peek show it. Null when either does not read as a screen (the SDK
 * reads both strictly), so a session with a bad entry simply shows no marks.
 */
export function peekCompare(sketch: ScreenWords, app: ScreenWords): PeekCompare | null {
  const d = compareWorkScreens(sketch, app);
  if (!d || d.sketch.length !== sketch.length || d.app.length !== app.length) return null;
  const onApp: (PeekMark | null)[] = app.map(() => null);
  const onSketch: (PeekMark | null)[] = sketch.map(() => null);
  for (const r of d.rows) {
    if (r.state === "renamed") { onApp[r.appAt] = { kind: "sketch", words: r.sketch }; onSketch[r.at] = { kind: "app", words: r.app }; }
    else if (r.state === "added") onApp[r.appAt] = { kind: "added" };
    else if (r.state === "missing") onSketch[r.at] = { kind: "missing" };
  }
  return { summary: compareSummary(d.counts), app: onApp, sketch: onSketch };
}

/** The comparison's state a mark stands for, as Canvas and Builder name their rows: it picks the mark's shape (Polish, trail.md). */
export function markState(m: PeekMark): "renamed" | "added" | "missing" {
  return m.kind === "sketch" || m.kind === "app" ? "renamed" : m.kind;
}

/** What the open card says, where the line would be, when the sketch and the app have no parts with words to compare. */
export const COMPARE_EMPTY = "There are no parts with words to compare in the sketch or the app.";

/** What the mark shows, after the part's words. */
export function markText(m: PeekMark): string {
  switch (m.kind) {
    case "sketch": return `Sketch: ${m.words}`;
    case "app": return `App: ${m.words}`;
    case "added": return "Not in the sketch";
    case "missing": return "Not in the app yet";
  }
}

/** What a screen reader hears right after the part's words. */
export function markNote(m: PeekMark): string {
  switch (m.kind) {
    case "sketch": return `, in the sketch: ${m.words}`;
    case "app": return `, in the app: ${m.words}`;
    case "added": return ", not in the sketch";
    case "missing": return ", not in the app yet";
  }
}
