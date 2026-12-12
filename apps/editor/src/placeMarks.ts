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
import { isSpot, lineColOf, pinnable, resolveSpot, type FileSpot, type Places } from "./place";

/** The message the shell reads (ui/shell/src/state/gravitySpotsMsg.ts `GRAVITY_SPOTS`). */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: the file's row id, which of its places (null for the first), and how far down the file (0 to 1). */
export interface PlaceMark { row: string; place: string | null; at: number }

/** How fine the share is: never finer than a twentieth of the file. */
export const MARK_STEPS = 20;
/** At most this many marks in one message (the shell reads no more). */
export const MAX_PLACE_MARKS = 200;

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

/** What the shell said of Gravity: on or off, and a way to hear it change (placeLight.ts `gravityLab`). */
export interface GravityWord { readonly on: boolean; subscribe(fn: (on: boolean) => void): () => void }

type Post = (msg: { type: string; marks: PlaceMark[] }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

export interface MarksTeller {
  /** The newest marks the Editor worked out (on each publish of its pinned files). Told at once while the lab is on. */
  set(marks: readonly PlaceMark[]): void;
  /** Stop hearing the lab. */
  stop(): void;
}

/**
 * Keep the shell told where the kept spots are while the lab is on: nothing said while it is off; when it goes on, the marks
 * known then; after that, only a change; once, with nothing, when it goes off.
 */
export function marksTeller(lab: GravityWord, post: Post = postToShell): MarksTeller {
  let marks: PlaceMark[] = [];
  let last: string | null = null;
  const tell = () => {
    const now = lab.on ? marks : [];
    const sig = JSON.stringify(now);
    if (last === null ? !lab.on : sig === last) return;
    last = sig;
    post({ type: GRAVITY_SPOTS, marks: now });
  };
  const off = lab.subscribe(tell);
  return {
    set(next) { marks = next.slice(0, MAX_PLACE_MARKS); tell(); },
    stop() { off(); },
  };
}
