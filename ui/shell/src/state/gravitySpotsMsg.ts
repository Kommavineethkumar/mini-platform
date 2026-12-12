// Gravity, with Pins as places (lab `labs.gravity`; design hub sidebar.html#places, where each place is a tile with a small page
// and the spot marked on it: "Favourites that remember where you were"). The `gravity.spots` message the Browser posts while the
// lab is on (apps/browser/src/placeMarks.ts): for each place it keeps on a pinned tab, the tab's sidebar row id, which of the
// page's places it is (null for the first, else the Browser's id for another place on the page) and roughly how far down the
// page the spot is, as a share from 0 (top) to 1 (end) in steps of a twentieth. Never the page's words, scroll offsets or the
// page's height. The Editor and the Reader post the same message for their pinned files and PDFs (apps/editor/src/placeMarks.ts,
// apps/reader/src/placeMarks.ts): the row id is the file's path, and the share is how far down the file the spot's line is, or
// how far through the PDF its page is. Checked here before anything reads it (state/bridgeMsg.ts). Pure, no imports.

/** The message the Browser posts. */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: which place, and how far down its page. */
export interface PlaceMark {
  /** The tab's sidebar row id (`row`, not `id`: the bridge reads a message's `id` as a request id). */
  row: string;
  /** Null for the page's first place; the Browser's id for another place on the same page. */
  place: string | null;
  /** How far down the page, 0 to 1, rounded to a twentieth. */
  at: number;
}

export interface GravitySpotsMessage { type: "gravity.spots"; marks: PlaceMark[] }

/** At most this many marks are read from one message (the Browser keeps at most four places on each of its pinned tabs). */
export const MAX_PLACE_MARKS = 200;
/** How fine the share is: never finer than a twentieth of the page. */
export const MARK_STEPS = 20;

/** The host's limit on a sidebar row id (crates/mini-host/src/sidebar.rs), in bytes. */
const MAX_ID_BYTES = 200;
const PLACE_ID = /^[a-z0-9]{1,40}$/i;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;

const rowOk = (v: unknown): v is string =>
  typeof v === "string" && !!v && v.trim() === v && !CONTROL.test(v) && new TextEncoder().encode(v).length <= MAX_ID_BYTES;

/** A share fit to draw: finite, between 0 and 1, rounded to a twentieth; null for anything else. */
export function markShare(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) return null;
  return Math.round(v * MARK_STEPS) / MARK_STEPS;
}

/** Check a `gravity.spots` message from a frame; null when it is not one. Marks that do not fit are left out, as is a repeat. */
export function parseGravitySpots(d: Record<string, unknown>): GravitySpotsMessage | null {
  if (!Array.isArray(d.marks)) return null;
  const marks: PlaceMark[] = [];
  const seen = new Set<string>();
  for (const m of d.marks.slice(0, MAX_PLACE_MARKS)) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    const place = r.place === null || r.place === undefined ? null : r.place;
    const at = markShare(r.at);
    if (!rowOk(r.row) || at === null || (place !== null && (typeof place !== "string" || !PLACE_ID.test(place)))) continue;
    const key = markKey(r.row, place);
    if (seen.has(key)) continue;
    seen.add(key);
    marks.push({ row: r.row, place, at });
  }
  return { type: GRAVITY_SPOTS, marks };
}

/** The key a mark is kept under: the row, then the place's id for another place on the page. */
export const markKey = (row: string, place: string | null): string => `${row}\u001f${place ?? ""}`;
