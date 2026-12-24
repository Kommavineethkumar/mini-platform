// Pins as places, the spot marked on a small page, for the Editor (design hub sidebar.html#places: a place is a tile with a
// small page and the spot marked on it, and it "works for Notes (a heading), Editor (a line) and PDFs (a page and rectangle)
// the same way"; Labs `labs.gravity`). The Browser already tells the shell how far down its page each kept spot is
// (apps/browser/src/core/placeMarks.ts); the Editor now does the same for its pinned files, so Mini's Places section draws the
// same small page beside a pinned file. While the shell says Gravity is on, the Editor posts `gravity.spots`: for each kept
// spot in a pinned file whose text it read and that still holds the spot, the file's sidebar row id (its path, as the row is
// published), which place (null for the first, else the Editor's id for another place in the file) and how far down the file
// the spot's line is, as a share in twentieths. Never the file's words, the line number or how long the file is. Once, with
// nothing, when the lab goes off. Memory only on both sides; nothing is stored or published in the sidebar entry, and a press
// does what it did.
import {
  GRAVITY_SPOTS,
  MARK_STEPS,
  MAX_PLACE_MARKS,
  marksTeller,
  type GravityWord,
  type MarksTeller,
  type PlaceMark,
} from "@mini/sdk/gravity";
import { isSpot, lineColOf, pinnable, resolveSpot, type FileSpot, type Places } from "./place";

export { GRAVITY_SPOTS, MARK_STEPS, MAX_PLACE_MARKS, marksTeller, type GravityWord, type MarksTeller, type PlaceMark };

/** How far down a file of `lines` lines its `line` is (both 1-based), in twentieths: the first line is the top, the last the end. */
export function shareOfLine(line: number, lines: number): number {
  if (!Number.isFinite(line) || !Number.isFinite(lines) || lines <= 1) return 0;
  const f = Math.min(1, Math.max(0, (line - 1) / (lines - 1)));
  return Math.round(f * MARK_STEPS) / MARK_STEPS;
}

/** Where a kept spot is in `text` now, as a share; null when the file lost it (the row then says the spot moved). */
function shareIn(text: string, lines: number, spot: FileSpot): number | null {
  const r = resolveSpot(text, spot);
  if (r.found === "moved") return null;
  return shareOfLine(lineColOf(text, r.pos).line, lines);
}

const PLACE_ID = /^[a-z0-9]{1,40}$/i;

/**
 * The marks for every place the pinned files keep, in the order the pins are kept: a file's first spot unless the file lost it,
 * then each other place in it the file has not lost. `textOf` gives a pinned file's text as it is now, or null/undefined when it
 * was not read (too large, unreadable, not in the folder): such a file gets no mark, since where its spot is is not known.
 */
export function fileMarks(places: Places, textOf: (path: string) => string | null | undefined): PlaceMark[] {
  const out: PlaceMark[] = [];
  for (const p of places.pins) {
    if (out.length >= MAX_PLACE_MARKS) break;
    if (!pinnable(p.path)) continue;
    const raw = textOf(p.path);
    if (typeof raw !== "string") continue;
    const text = raw.replace(/\r\n?/g, "\n");
    const lines = text.split("\n").length;
    const first = isSpot(p.spot) ? shareIn(text, lines, p.spot) : null;
    if (first !== null) out.push({ row: p.path, place: null, at: first });
    for (const m of p.more ?? []) {
      if (out.length >= MAX_PLACE_MARKS) break;
      if (!PLACE_ID.test(m.id) || !isSpot(m.spot)) continue;
      const at = shareIn(text, lines, m.spot);
      if (at !== null) out.push({ row: p.path, place: m.id, at });
    }
  }
  return out;
}
