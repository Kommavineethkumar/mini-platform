// Pins as places in Notes (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"): a pinned note keeps
// the spot it was pinned at (or last kept at) as a heading anchor that survives edits. The anchor is the nearest heading
// above the spot, by slug and which one of that slug it is, plus a few words before and after the spot inside that
// heading's section. Going back looks for those words under that heading, then for the heading alone, then (when the
// heading was renamed or removed) for the words anywhere in the note; when nothing is left the spot has "moved" and the
// note opens at the top with a quiet note. Pure: shared by the worker (the sidebar entries) and the view.
//
// Spots are kept in the app's own storage on this device, one key per note (`spot:<noteId>`), written only by the view on
// the person's press (pinning a note, or "Remember this spot" in the sidebar). No action reads or writes them, so the Agent
// never sees or moves a spot.
import { scanLines } from "./core";

export const SPOT_PREFIX = "spot:";
export const spotKey = (noteId: string) => `${SPOT_PREFIX}${noteId}`;

/** Words kept before and after the spot. */
export const SPOT_BEFORE = 32;
export const SPOT_AFTER = 48;
/** A selection longer than this is kept as a caret at its start. */
export const SPOT_MAX_SELECTION = 2000;
/** A lone snippet must hold at least this many characters that are not white space to be looked for anywhere in the note. */
const MIN_LOOSE = 8;

export interface SpotHeading {
  /** The heading's slug ("Bulk API" -> "bulk-api"). */
  slug: string;
  /** Which heading with that slug (0 for the first), so two "Notes" headings stay two places. */
  nth: number;
  /** The heading's words when the spot was kept, for the quiet note. */
  text: string;
}

export interface NoteSpot {
  v: 1;
  /** The nearest heading at or above the spot; absent when the spot is above every heading. */
  heading?: SpotHeading;
  /** Up to SPOT_BEFORE characters before the spot, inside the heading's section. */
  before: string;
  /** Up to SPOT_AFTER characters from the spot on, inside the heading's section. */
  after: string;
  /** The length of the selection kept at the spot; 0 for a caret. */
  sel: number;
  /** When it was kept (ms). */
  at: number;
  /** The spot was only the line or heading at the top of the view, not a caret or selection the person placed. Going back
   *  still opens there, but does not light it (placeLight.ts). Absent on older spots. */
  view?: true;
}

export interface NoteHeading {
  /** 0-based line. */
  line: number;
  /** Offset of the line's first character in the text. */
  start: number;
  level: number;
  text: string;
  slug: string;
  nth: number;
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

/** A heading's words as a slug: lower case, Markdown marks dropped, every run of other characters one hyphen, at most 80. */
export function slugOf(text: string): string {
  return text
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, t: string, label?: string) => label ?? t)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Every Markdown heading outside fenced code, in order, with its slug and which one of that slug it is. */
export function headingsOf(text: string): NoteHeading[] {
  const out: NoteHeading[] = [];
  const seen = new Map<string, number>();
  let start = 0;
  scanLines(text).forEach((l, line) => {
    const m = l.code ? null : l.text.match(HEADING);
    if (m && m[2]!.trim()) {
      const words = m[2]!.trim();
      const slug = slugOf(words);
      const nth = seen.get(slug) ?? 0;
      seen.set(slug, nth + 1);
      out.push({ line, start, level: m[1]!.length, text: words, slug, nth });
    }
    // `scanLines` splits on \r?\n: step over the \r too.
    start += l.text.length + (text[start + l.text.length] === "\r" ? 2 : 1);
  });
  return out;
}

/** The heading whose section holds `pos` (the last heading starting at or before it), and where that section ends. */
function sectionAt(hs: NoteHeading[], pos: number, length: number): { h: NoteHeading | null; start: number; end: number } {
  let i = -1;
  for (let k = 0; k < hs.length; k++) if (hs[k]!.start <= pos) i = k;
  const h = i >= 0 ? hs[i]! : null;
  return { h, start: h ? h.start : 0, end: hs[i + 1]?.start ?? length };
}

/** The spot at `pos` (to `end` when text is selected) in `text`, kept at `now`; `view` when it is only the top of the view. */
export function spotAt(text: string, pos: number, end = pos, now = Date.now(), view = false): NoteSpot {
  const p = Math.max(0, Math.min(text.length, Math.floor(pos) || 0));
  const e = Math.max(p, Math.min(text.length, Math.floor(end) || 0));
  const hs = headingsOf(text);
  const s = sectionAt(hs, p, text.length);
  const sel = e - p <= SPOT_MAX_SELECTION ? e - p : 0;
  return {
    v: 1,
    ...(s.h ? { heading: { slug: s.h.slug, nth: s.h.nth, text: s.h.text.slice(0, 120) } } : {}),
    before: text.slice(Math.max(s.start, p - SPOT_BEFORE), p),
    after: text.slice(p, Math.min(s.end, p + SPOT_AFTER)),
    sel,
    at: now,
    ...(view ? { view: true as const } : {}),
  };
}

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isSpot(v: unknown): v is NoteSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<NoteSpot>;
  const h = s.heading;
  return s.v === 1 && typeof s.before === "string" && s.before.length <= SPOT_BEFORE && typeof s.after === "string" && s.after.length <= SPOT_AFTER
    && typeof s.sel === "number" && s.sel >= 0 && s.sel <= SPOT_MAX_SELECTION && typeof s.at === "number" && (s.view === undefined || s.view === true)
    && (h === undefined || (!!h && typeof h.slug === "string" && h.slug.length <= 80 && typeof h.nth === "number" && h.nth >= 0 && typeof h.text === "string" && h.text.length <= 120));
}

/**
 * Where a kept spot is in the note as it is now. `exact`: its words were found under its heading (or above every heading, as
 * kept); `heading`: the heading is there but the words are not, so the spot is the heading; `near`: the words moved and were found once elsewhere; `moved`: nothing is left, so the spot is the top of the note.
 */
export type SpotFound = "exact" | "heading" | "near" | "moved";
export interface Resolved {
  pos: number; end: number; found: SpotFound; heading?: NoteHeading;
  /** The spot was found by its own words (not the heading alone, nor the top of the note as a fallback). */
  words?: true;
}

const loose = (s: string) => s.replace(/\s/g, "").length >= MIN_LOOSE;
/** The one place `needle` occurs in `hay`, or -1 when it is not there or occurs more than once. */
const once = (hay: string, needle: string) => { const i = hay.indexOf(needle); return i >= 0 && hay.indexOf(needle, i + 1) < 0 ? i : -1; };

/** Look for the spot's words in `text.slice(from, to)`; `unique` asks a lone snippet to occur only once. */
function findWords(text: string, from: number, to: number, s: NoteSpot, unique: boolean): { pos: number; exact: boolean } | null {
  // `exact` when the words found start at the spot itself (both sides, or the words after it), so a kept selection can come back.
  const hay = text.slice(from, to);
  const both = s.before + s.after;
  if (both) {
    const i = unique ? once(hay, both) : hay.indexOf(both);
    if (i >= 0 && (!unique || loose(both))) return { pos: from + i + s.before.length, exact: true };
  }
  if (s.after && (unique ? loose(s.after) : s.after.trim().length >= 4)) {
    const i = unique ? once(hay, s.after) : hay.indexOf(s.after);
    if (i >= 0) return { pos: from + i, exact: true };
  }
  if (s.before && (unique ? loose(s.before) : s.before.trim().length >= 4)) {
    const i = unique ? once(hay, s.before) : hay.indexOf(s.before);
    if (i >= 0) return { pos: from + i + s.before.length, exact: false };
  }
  return null;
}

export function resolveSpot(text: string, s: NoteSpot): Resolved {
  const hs = headingsOf(text);
  const at = (pos: number, exact: boolean, found: SpotFound, heading?: NoteHeading): Resolved => {
    const end = exact && s.sel && text.startsWith(s.after.slice(0, s.sel), pos) ? Math.min(text.length, pos + s.sel) : pos;
    return { pos, end, found, ...(heading ? { heading } : {}), words: true };
  };
  if (s.heading) {
    const h = hs.find((x) => x.slug === s.heading!.slug && x.nth === s.heading!.nth) ?? hs.find((x) => x.slug === s.heading!.slug);
    if (h) {
      const end = hs[hs.indexOf(h) + 1]?.start ?? text.length;
      const w = findWords(text, h.start, end, s, false);
      if (w) return at(w.pos, w.exact, "exact", h);
      // If the old heading remains, follow only the complete, unique saved context elsewhere.
      const context = s.before + s.after;
      const index = loose(context) ? once(text, context) : -1;
      if (index >= 0) {
        const pos = index + s.before.length;
        return at(pos, true, "near", sectionAt(hs, pos, text.length).h ?? undefined);
      }
      return { pos: h.start, end: h.start, found: "heading", heading: h };
    }
  } else {
    const end = hs[0]?.start ?? text.length;
    const w = findWords(text, 0, end, s, false);
    if (w) return at(w.pos, w.exact, "exact");
    // Kept at the very top: the top is still there.
    if (!s.before) return { pos: 0, end: 0, found: "exact" };
  }
  const w = findWords(text, 0, text.length, s, true);
  if (w) return at(w.pos, w.exact, "near", sectionAt(hs, w.pos, text.length).h ?? undefined);
  return { pos: 0, end: 0, found: "moved" };
}

/** What the quiet note says when a spot could not be found exactly. Empty when there is nothing to say. */
export function spotNote(r: Resolved, s: NoteSpot): string {
  if (r.found === "moved") return s.heading ? `The heading “${s.heading.text}” is gone, so the note opens at the top.` : "Your spot here moved, so the note opens at the top.";
  if (r.found === "heading") return `The words you were at under “${r.heading!.text}” changed, so the note opens at that heading.`;
  if (r.found === "near" && s.heading) return `The saved words moved from “${s.heading.text}”, so the note opens where they are now.`;
  return "";
}

/** What the sidebar says of a pinned note's place (core.ts `PlaceState`): kept, moved, or no spot. */
export function placeStateOf(text: string, spot: unknown): "kept" | "moved" | null {
  if (!isSpot(spot)) return null;
  return resolveSpot(text, spot).found === "moved" ? "moved" : "kept";
}

// ---------------------------------------------------------------- more places in one note
//
// "Two pins on one page are two different places" (design hub sidebar.html#places), for a note: besides its first spot, a
// pinned note keeps up to `MAX_MORE_PLACES` more, each its own way back ("Back to Queue notes, under Durable queues"). They
// are kept beside the first spot in the app's own storage on this device (`places:<noteId>`), written only by the view on the
// person's press ("Keep another place in this note"); no action reads or writes them, so the Agent never sees or moves one.
// Forgetting one keeps it as `gone` for `PLACE_UNDO_MS`, so Undo can bring it back. Unpinning or deleting the note drops them.

export const PLACES_PREFIX = "places:";
export const placesKey = (noteId: string) => `${PLACES_PREFIX}${noteId}`;
/** At most this many more places in one note (so four in all with the first), as the Browser keeps on one page. */
export const MAX_MORE_PLACES = 3;
/** How long a forgotten place can be brought back with Undo. */
export const PLACE_UNDO_MS = 60_000;

export interface MorePlace { id: string; spot: NoteSpot }
export interface MorePlaces { v: 1; more: MorePlace[]; gone?: { place: MorePlace; at: number } }

const placeIdOk = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{1,40}$/i.test(v);

export function isMorePlace(v: unknown): v is MorePlace {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  return placeIdOk(r.id) && isSpot(r.spot);
}

/** Is a kept value the more places this version wrote: each valid, ids unique, at most `MAX_MORE_PLACES`. */
export function isMorePlaces(v: unknown): v is MorePlaces {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Partial<MorePlaces>;
  if (r.v !== 1 || !Array.isArray(r.more) || r.more.length > MAX_MORE_PLACES || !r.more.every(isMorePlace)) return false;
  if (new Set(r.more.map((p) => p.id)).size !== r.more.length) return false;
  const g = r.gone;
  return g === undefined || (!!g && typeof g === "object" && isMorePlace(g.place) && typeof g.at === "number" && Number.isFinite(g.at) && g.at >= 0);
}

/** The more places kept for a note (none when what storage held is missing or malformed). */
export const morePlacesIn = (v: unknown): MorePlace[] => (isMorePlaces(v) ? v.more : []);

/** Do two spots name the same place (same heading, same words around it): a second press there keeps nothing new. */
export const sameSpot = (a: NoteSpot, b: NoteSpot): boolean =>
  a.before === b.before && a.after === b.after && a.heading?.slug === b.heading?.slug && a.heading?.nth === b.heading?.nth;

/** Keep another place with `spot`, while there is room and `id` is new. Answers the record unchanged otherwise. */
export function addMorePlace(v: unknown, id: string, spot: NoteSpot): MorePlaces {
  const rec: MorePlaces = isMorePlaces(v) ? v : { v: 1, more: [] };
  if (!placeIdOk(id) || rec.more.length >= MAX_MORE_PLACES || rec.more.some((p) => p.id === id) || rec.gone?.place.id === id) return rec;
  return { ...rec, more: [...rec.more, { id, spot }] };
}

/** Forget one more place; it is kept as `gone` until `PLACE_UNDO_MS` after `now`. Null when there is no such place. */
export function forgetMorePlace(v: unknown, id: string, now: number): MorePlaces | null {
  if (!isMorePlaces(v)) return null;
  const p = v.more.find((x) => x.id === id);
  if (!p) return null;
  return { v: 1, more: v.more.filter((x) => x.id !== id), gone: { place: p, at: now } };
}

/** Undo `forgetMorePlace`: only the place just forgotten, within `PLACE_UNDO_MS`, while there is room. Null otherwise. */
export function restoreMorePlace(v: unknown, id: string, now: number): MorePlaces | null {
  if (!isMorePlaces(v) || !v.gone || v.gone.place.id !== id) return null;
  const age = now - v.gone.at;
  if (age < 0 || age > PLACE_UNDO_MS || v.more.length >= MAX_MORE_PLACES) return null;
  return { v: 1, more: [...v.more, v.gone.place] };
}

const cutName = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Roughly where in the note a spot is, in words: under its heading (unless that is the note's title), else how far down. */
function whereInNote(title: string, text: string, s: NoteSpot): string {
  const r = resolveSpot(text, s);
  const heading = r.found === "moved" ? s.heading : r.heading;
  if (heading?.text && heading.text.trim().toLowerCase() !== title.trim().toLowerCase()) return `under ${cutName(heading.text, 40)}`;
  const f = text.length ? r.pos / text.length : 0;
  return f < 0.1 ? "near the top" : f < 0.35 ? "a third of the way down" : f < 0.6 ? "halfway down" : f < 0.8 ? "further down" : "near the end";
}

/** What the sidebar says of one more place: its name ("Queue notes, under Durable queues") and whether the note lost it. */
export interface MorePlaceState { id: string; name: string; moved: boolean }

/**
 * Each more place's name and state, in order. Two that would read the same get a number ("Queue notes, under Ring buffers 2"),
 * so every one can be told apart in a menu.
 */
export function morePlaceStates(title: string, text: string, v: unknown): MorePlaceState[] {
  const used = new Map<string, number>();
  return morePlacesIn(v).map((p) => {
    const base = cutName(`${cutName(title || "Untitled", 40)}, ${whereInNote(title, text, p.spot)}`, 80);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { id: p.id, name: n === 1 ? base : `${base} ${n}`, moved: resolveSpot(text, p.spot).found === "moved" };
  });
}
