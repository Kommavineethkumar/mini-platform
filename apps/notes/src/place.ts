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

/** The spot at `pos` (to `end` when text is selected) in `text`, kept at `now`. */
export function spotAt(text: string, pos: number, end = pos, now = Date.now()): NoteSpot {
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
  };
}

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isSpot(v: unknown): v is NoteSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<NoteSpot>;
  const h = s.heading;
  return s.v === 1 && typeof s.before === "string" && s.before.length <= SPOT_BEFORE && typeof s.after === "string" && s.after.length <= SPOT_AFTER
    && typeof s.sel === "number" && s.sel >= 0 && s.sel <= SPOT_MAX_SELECTION && typeof s.at === "number"
    && (h === undefined || (!!h && typeof h.slug === "string" && h.slug.length <= 80 && typeof h.nth === "number" && h.nth >= 0 && typeof h.text === "string" && h.text.length <= 120));
}

/**
 * Where a kept spot is in the note as it is now. `exact`: its words were found under its heading (or above every heading, as
 * kept); `heading`: the heading is there but the words are not, so the spot is the heading; `near`: the heading is gone or
 * renamed but the words were found once elsewhere; `moved`: nothing is left, so the spot is the top of the note.
 */
export type SpotFound = "exact" | "heading" | "near" | "moved";
export interface Resolved { pos: number; end: number; found: SpotFound; heading?: NoteHeading }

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
    return { pos, end, found, ...(heading ? { heading } : {}) };
  };
  if (s.heading) {
    const h = hs.find((x) => x.slug === s.heading!.slug && x.nth === s.heading!.nth) ?? hs.find((x) => x.slug === s.heading!.slug);
    if (h) {
      const end = hs[hs.indexOf(h) + 1]?.start ?? text.length;
      const w = findWords(text, h.start, end, s, false);
      return w ? at(w.pos, w.exact, "exact", h) : { pos: h.start, end: h.start, found: "heading", heading: h };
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
  if (r.found === "near" && s.heading) return `The heading “${s.heading.text}” is gone, so the note opens where your words are now.`;
  return "";
}

/** What the sidebar says of a pinned note's place (core.ts `PlaceState`): kept, moved, or no spot. */
export function placeStateOf(text: string, spot: unknown): "kept" | "moved" | null {
  if (!isSpot(spot)) return null;
  return resolveSpot(text, spot).found === "moved" ? "moved" : "kept";
}
