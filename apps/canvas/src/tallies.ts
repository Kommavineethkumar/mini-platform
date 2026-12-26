// Frame tallies (Labs, `labsTallies`, off by default): every frame's name on the board carries a small, quiet count of
// the things inside it, the way a column on a planning board says how many cards it holds. When what is inside is
// coloured in more than one way, a thin bar after the count shows the share of each colour, so a frame of green "done"
// notes and orange "doing" notes reads as a progress bar at a glance. When the count changes (a note dropped in, a
// note taken out, by me or by someone else on the board) the count gives one small pulse, so a change made far away is
// still noticed. Nothing on the board changes: it is worked out from the shapes already there, drawn only on the live
// board, never printed or exported.
import { FILLS, isBox, type Doc, type Fill, type ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsTallies`): only an explicit `true` turns it on. */
export const talliesLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsTallies === true;

/** How long the count's pulse lasts when it changes, in milliseconds. */
export const TALLY_PULSE_MS = 520;
/** The count is drawn in screen pixels: its text size, the gap after the frame's name, and the colour bar's size. */
export const TALLY_SIZE = 11;
export const TALLY_GAP = 8;
export const TALLY_BAR = { w: 28, h: 4 } as const;
/** Boards with more shapes than this are not counted: a frame's name is not the place for a whole board's census. */
export const TALLY_MAX_SHAPES = 20000;

/** The gap between the count and its colour bar. */
export const TALLY_BAR_GAP = 6;

/** What one frame holds: how many things, and how many of each colour, in the colour bar's order. */
export interface Tally { total: number; parts: readonly { fill: Fill; n: number }[] }

/** A tally as drawn: with `pulse` (0..1) while its count has just changed. */
export interface ShownTally extends Tally { pulse: number }

/** A thing counted in a frame: any box shape but a frame (counted on its own), a text label (a caption, not an item) and a drawing (a word by hand is many strokes). */
const counts = (kind: string): boolean => kind !== "frame" && kind !== "text" && kind !== "drawing";

/**
 * How many things each frame in `doc` holds, inside it or inside a frame within it. Frames that hold nothing are left
 * out. A parent chain that runs in a circle (a doc being repaired) counts each frame on it once.
 */
export function talliesOf(doc: Doc): Map<ShapeId, Tally> {
  const out = new Map<ShapeId, Tally>();
  if (doc.size > TALLY_MAX_SHAPES) return out;
  const byFrame = new Map<ShapeId, Map<Fill, number>>();
  for (const s of doc.values()) {
    if (!isBox(s) || !counts(s.kind)) continue;
    let up = s.parent.id;
    const passed = new Set<ShapeId>();
    while (up !== "root" && !passed.has(up)) {
      passed.add(up);
      const p = doc.get(up);
      if (!isBox(p)) break;
      if (p.kind === "frame") {
        const m = byFrame.get(up) ?? new Map<Fill, number>();
        m.set(s.fill, (m.get(s.fill) ?? 0) + 1);
        byFrame.set(up, m);
      }
      up = p.parent.id;
    }
  }
  for (const [id, m] of byFrame) {
    let total = 0;
    for (const n of m.values()) total += n;
    // The colour bar's order is the colour bar's own (FILLS), so two frames with the same colours draw them alike.
    const parts = FILLS.filter((f) => (m.get(f) ?? 0) > 0).map((fill) => ({ fill, n: m.get(fill) ?? 0 }));
    out.set(id, { total, parts });
  }
  return out;
}

/** The pulse (0..1) `since` milliseconds after the count changed: up quickly, then back down. 0 once it is over. */
export function tallyPulse(since: number): number {
  if (!(since >= 0) || since >= TALLY_PULSE_MS) return 0;
  const t = since / TALLY_PULSE_MS;
  return t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
}

/** How far a tally reaches after a frame's name, in screen pixels, its gap with it. `digits`: how wide its count is. */
export const tallyWidth = (t: Pick<Tally, "parts">, digits: number): number =>
  TALLY_GAP + digits + (t.parts.filter((p) => p.fill !== "none").length > 1 ? TALLY_BAR_GAP + TALLY_BAR.w : 0);
