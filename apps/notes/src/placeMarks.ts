// Pins as places, the spot marked on a small page, for Notes (design hub sidebar.html#places: a place is a tile with a small
// page and the spot marked on it, and it "works for Notes (a heading), Editor (a line) and PDFs (a page and rectangle) the same
// way"; Labs `labs.gravity`). The Browser, the Editor and the Reader already tell the shell how far down each kept spot is
// (apps/browser/src/core/placeMarks.ts, apps/editor/src/placeMarks.ts, apps/reader/src/placeMarks.ts); Notes now does the same
// for its pinned notes, so Mini's Places section draws the same small page beside a pinned note. While the shell says Gravity
// is on, Notes posts `gravity.spots`: for each kept spot in a pinned note of the personal workspace that the note still holds
// (place.ts `resolveSpot`), the note's sidebar row id (its id, as worker.ts publishes the row), which place (null for the first,
// else Notes' id for another place in the note) and how far down the note the spot's line is, as a share in twentieths. Never
// the note's words, its heading, the line number or how long the note is. Once, with nothing, when the lab goes off. Memory only
// on both sides; nothing is stored or published in the sidebar entry, and a press does what it did.
import {
  GRAVITY_SPOTS,
  MARK_STEPS,
  MAX_PLACE_MARKS,
  marksTeller,
  type GravityWord,
  type MarksTeller,
  type PlaceMark,
  type PostMarks,
} from "@mini/sdk/gravity";
import { useEffect, useRef } from "preact/hooks";
import { isTrashed } from "./core";
import { isSpot, morePlacesIn, placesKey, resolveSpot, spotKey, type NoteSpot } from "./place";

export { GRAVITY_SPOTS, MARK_STEPS, MAX_PLACE_MARKS, marksTeller, type GravityWord, type MarksTeller, type PlaceMark };
export type Post = PostMarks;

/** The pinned notes the sidebar lists (core.ts `sidebarEntries`): only these have a row to draw a mark on. */
export const MARKED_NOTES = 50;
/** How long typing rests before the open note's marks are worked out again (gravityFront.ts waits as long). */
export const MARKS_SETTLE_MS = 600;

/** How far down `text` the line holding `pos` is, in twentieths: the first line is the top, the last the end. */
export function shareOfPos(text: string, pos: number): number {
  let lines = 1;
  let line = 1;
  const at = Math.max(0, Math.min(text.length, Number.isFinite(pos) ? pos : 0));
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) !== 10) continue;
    lines++;
    if (i < at) line++;
  }
  if (lines <= 1) return 0;
  return Math.round(((line - 1) / (lines - 1)) * MARK_STEPS) / MARK_STEPS;
}

/** Where a kept spot is in `text` now, as a share; null when the note lost it (the row then says the spot moved). */
function shareIn(text: string, spot: NoteSpot): number | null {
  const r = resolveSpot(text, spot);
  return r.found === "moved" ? null : shareOfPos(text, r.pos);
}

/** A note as the marks need it: the fields the sidebar row is chosen by, and its text as it is now. */
export interface MarkNote { id: string; text: string; pinned: boolean; updatedAt: number; trashedAt?: number }

/** The notes that have a row in Mini's sidebar, in its order: pinned, not in Trash, newest edit first, at most `MARKED_NOTES`. */
export const markedNotes = <T extends MarkNote>(notes: readonly T[]): T[] =>
  notes.filter((n) => n.pinned && !isTrashed(n)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MARKED_NOTES);

/**
 * The marks for every place the pinned notes keep, in the sidebar's order: a note's first spot unless the note lost it, then
 * each other place in it the note has not lost. `spotOf` and `placesOf` give what storage holds for a note (place.ts `spotKey`,
 * `placesKey`); anything malformed is no mark.
 */
export function noteMarks(notes: readonly MarkNote[], spotOf: (id: string) => unknown, placesOf: (id: string) => unknown): PlaceMark[] {
  const out: PlaceMark[] = [];
  for (const n of markedNotes(notes)) {
    if (out.length >= MAX_PLACE_MARKS) break;
    const first = spotOf(n.id);
    const at = isSpot(first) ? shareIn(n.text, first) : null;
    if (at !== null) out.push({ row: n.id, place: null, at });
    for (const m of morePlacesIn(placesOf(n.id))) {
      if (out.length >= MAX_PLACE_MARKS) break;
      const more = shareIn(n.text, m.spot);
      if (more !== null) out.push({ row: n.id, place: m.id, at: more });
    }
  }
  return out;
}

export interface GravityMarksInput {
  /** The notes the list holds (null before the first read). */
  notes: readonly MarkNote[] | null;
  /** The note open in this pane, and its text as typed so far (unsaved words count: going back lands in them). */
  openId: string | null;
  draft: string;
  /** Spots are kept only for the notes of the personal workspace (App.tsx `keepsSpots`). */
  personal: boolean;
  /** The workspace the spots are read in: a change reads them again. */
  workspace: string | undefined;
  /** Read one key of Notes' own storage on this device (`mini.kv.get`). */
  read: (key: string) => Promise<unknown>;
  lab: GravityWord;
  post?: Post;
}

/**
 * Tell the shell where the pinned notes' kept spots are while Gravity is on. Storage is read only while the lab is on, and only
 * the spot keys of the notes the sidebar lists; what was read is reused until the pinned notes, the workspace or a kept place
 * change (call the answered function after writing a spot). Typing in the open note is worked out again once it rests.
 */
export function useGravityMarks(o: GravityMarksInput): () => void {
  const live = useRef(o);
  live.current = o;
  const teller = useRef<MarksTeller | null>(null);
  const cache = useRef<{ tag: string; got: Map<string, unknown> } | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = useRef<() => void>(() => {});
  const schedule = useRef((wait: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; run.current(); }, wait);
  });

  run.current = () => {
    const t = teller.current;
    const s = live.current;
    const mine = ++seq.current;
    if (!t) return;
    if (!s.lab.on || !s.personal || !s.notes) { t.set([]); return; }
    const shown = markedNotes(s.notes);
    const tag = `${s.workspace ?? ""}\u001f${shown.map((n) => n.id).join(",")}`;
    if (cache.current?.tag !== tag) cache.current = { tag, got: new Map() };
    const got = cache.current.got;
    const keys = shown.flatMap((n) => [spotKey(n.id), placesKey(n.id)]).filter((k) => !got.has(k));
    void Promise.all(keys.map(async (k) => {
      try { got.set(k, await s.read(k)); } catch { /* not read: no mark for it this time */ }
    })).then(() => {
      const now = live.current;
      if (mine !== seq.current || !now.lab.on || !now.personal || !now.notes || cache.current?.got !== got) return;
      const textOf = (n: MarkNote) => (n.id === now.openId ? now.draft : n.text);
      t.set(noteMarks(markedNotes(now.notes).map((n) => ({ ...n, text: textOf(n) })), (id) => got.get(spotKey(id)), (id) => got.get(placesKey(id))));
    });
  };

  useEffect(() => {
    const t = marksTeller(o.lab, o.post);
    teller.current = t;
    const off = o.lab.subscribe((on) => {
      // Off: forget what was read, so a spot written meanwhile is read afresh when the lab comes back.
      if (!on) cache.current = null;
      schedule.current(0);
    });
    schedule.current(0);
    return () => {
      off();
      seq.current++;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      t.stop();
      if (teller.current === t) teller.current = null;
    };
  }, []);

  const sig = o.notes ? markedNotes(o.notes).map((n) => `${n.id}:${n.updatedAt}:${n.text.length}`).join(",") : "-";
  useEffect(() => { schedule.current(0); }, [sig, o.personal, o.workspace, o.openId]);
  // Typing in the same note waits for a rest; a note just opened is worked out at once (above).
  const typed = useRef({ id: o.openId, draft: o.draft });
  useEffect(() => {
    const was = typed.current;
    typed.current = { id: o.openId, draft: o.draft };
    if (was.id === o.openId && was.draft !== o.draft) schedule.current(MARKS_SETTLE_MS);
  }, [o.openId, o.draft]);

  // A kept place changed: read the spots again.
  return useRef(() => { cache.current = null; schedule.current(0); }).current;
}
