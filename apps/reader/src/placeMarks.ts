// Pins as places, the spot marked on a small page, for the Reader (design hub sidebar.html#places: a place is a tile with a
// small page and the spot marked on it, and it "works for Notes (a heading), Editor (a line) and PDFs (a page and rectangle)
// the same way"; Labs `labs.gravity`). The Browser already tells the shell how far down its page each kept spot is
// (apps/browser/src/core/placeMarks.ts); the Reader now does the same for its pinned PDFs, so Mini's Places section draws the
// same small page beside a pinned PDF. While the shell says Gravity is on, the Reader posts `gravity.spots`: for each kept spot
// in a pinned PDF that is still the document the spot was kept in, the PDF's sidebar row id (its path, as the row is
// published), which place (null for the first, else the Reader's id for another place in it) and how far through the document
// the spot is, as a share in twentieths. Never the page number, the words, the zoom or how many pages it has. Once, with
// nothing, when the lab goes off. Memory only on both sides; nothing is stored or published in the sidebar entry, and a press
// does what it did.
import { docChanged, isSpot, pinnable, placeIdOk, type PdfSpot, type Places } from "./place";

/** The message the shell reads (ui/shell/src/state/gravitySpotsMsg.ts `GRAVITY_SPOTS`). */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: the PDF's row id, which of its places (null for the first), and how far through it (0 to 1). */
export interface PlaceMark { row: string; place: string | null; at: number }

/** How fine the share is: never finer than a twentieth of the document. */
export const MARK_STEPS = 20;
/** At most this many marks in one message (the shell reads no more). */
export const MAX_PLACE_MARKS = 200;

/**
 * How far through its document a spot is, in twentieths: its page, and in the page view how far down that page the view's top
 * was. A reading-view spot is a page and nothing finer, so it marks the page's top.
 */
export function shareOfSpot(s: PdfSpot): number {
  const pages = Math.max(1, Math.floor(s.doc.pages) || 1);
  const within = s.view === "page" ? s.y : 0;
  const f = Math.min(1, Math.max(0, (s.page - 1 + within) / pages));
  return Math.round(f * MARK_STEPS) / MARK_STEPS;
}

/** What the file is now: its size and modified time (and page count when known), "missing", or null when unread just now. */
export type Stamp = { size: number; mtime: number; pages?: number } | "missing" | null;

/**
 * The marks for every place the pinned PDFs keep, in the order the pins are kept: a PDF's first spot, then each other place,
 * but only while the file is the very document the spot was kept in. `stampOf` gives what the file is now; a PDF not in the
 * folder, one that could not be read just now, and one that changed since get no mark, since where the spot is is not known.
 */
export function pdfMarks(places: Places, stampOf: (path: string) => Stamp | undefined): PlaceMark[] {
  const out: PlaceMark[] = [];
  const at = (s: unknown, now: { size: number; mtime: number; pages?: number }): number | null =>
    isSpot(s) && !docChanged(s.doc, now) ? shareOfSpot(s) : null;
  for (const p of places.pins) {
    if (out.length >= MAX_PLACE_MARKS) break;
    const now = stampOf(p.path);
    if (!pinnable(p.path) || !now || now === "missing") continue;
    const first = at(p.spot, now);
    if (first !== null) out.push({ row: p.path, place: null, at: first });
    for (const m of p.more ?? []) {
      if (out.length >= MAX_PLACE_MARKS) break;
      if (!placeIdOk(m.id)) continue;
      const share = at(m.spot, now);
      if (share !== null) out.push({ row: p.path, place: m.id, at: share });
    }
  }
  return out;
}

/** What the shell said of Gravity: on or off, and a way to hear it change (placeLight.ts `gravityLab`). */
export interface GravityWord { readonly on: boolean; subscribe(fn: (on: boolean) => void): () => void }

type Post = (msg: { type: string; marks: PlaceMark[] }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

export interface MarksTeller {
  /** The newest marks the Reader worked out (on each publish of its pinned PDFs). Told at once while the lab is on. */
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
