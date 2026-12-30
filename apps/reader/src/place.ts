// Pins as places in the Reader (design hub sidebar.html#gravity, #places, queue row 12 "Gravity, with Pins as places"; Notes
// did it first in apps/notes/src/place.ts, then the Editor in apps/editor/src/place.ts and Canvas in apps/canvas/src/place.ts).
// A workspace PDF the person pins in the Reader is a place: it is published to Mini's sidebar as an `item` row with the same
// action ids as a pinned note, file, board or tab (CONTRACT § 3.4), and keeps a spot, where the person was in it: the page,
// where on that page the view's top edge was (and its left edge when the page was wider than the pane), and the page view's
// fit and zoom. With the spot goes a mark of the document as it was then (its size, modified time and page count) and the
// first words of the kept page, so going back can tell when the document changed under the spot: then it says so plainly
// and falls back to the page (the page that still holds those words when it can find them, else the same page number).
//
// Going back only moves the view (and the page view's zoom): it never edits the document, its comments or its reviews. The
// pins and their spots are kept in the Reader's own storage on this device, one key per workspace (`placesKey`), written
// only by the view on the person's press (Pin, "Remember this spot", "Forget the moved spot", Unpin). No action reads or
// writes that key, so the Agent never sees or moves a spot, and nothing of the spot is in the published entry. Pure: no
// DOM, no host.
//
// More places (below): a pinned PDF keeps up to three more spots, each its own way back ("Back to Spec, page 12"), forgotten
// with Undo, as the Editor does for a file and Notes for a note. Unpinning keeps what it gave up for a minute (`given`), so
// Mini's Undo can pin the PDF again with its spots (`undoPin`, CONTRACT § 3.4 "Giving a place back").
import { folderLabel } from "./openPdfs";
import { basename } from "./policy";
import { ZOOM_MAX, ZOOM_MIN, type Fit } from "./core";
import { isPageRect, type PageRect } from "./placeLight";

export const PLACES_PREFIX = "mini.reader.places.v1:";
export const placesKey = (workspace: string): string => `${PLACES_PREFIX}${encodeURIComponent(workspace)}`;

/** Pinned PDFs kept per workspace. One more is refused: a pin holds the person's places, so none goes by itself. */
export const MAX_PINS = 50;
export const PINS_FULL = `You have ${MAX_PINS} pinned PDFs, which is the most. Unpin one to pin another.`;
/** Characters of the kept page's text kept with a spot, to find the page again in a changed document. */
export const SPOT_WORDS = 80;
/** Fewer marks than this are too few to tell one page from another. */
const MIN_WORD_MARKS = 16;
/** Most pages looked at for the kept words, nearest the kept page first. */
const MAX_PAGES_LOOKED = 5000;
/** The host's limit on an entry id (crates/mini-host/src/sidebar.rs MAX_ID): a longer path cannot be a sidebar row. */
const MAX_ID_BYTES = 200;
const MAX_TITLE = 120;
const FITS: readonly Fit[] = ["width", "page", "actual"];

/** What the file was when the spot was kept: a change to any of these is a changed document. `mtime` 0 is unknown. */
export interface DocMark { size: number; mtime: number; pages: number }

export interface PdfSpot {
  v: 1;
  /** 1-based page at the top of the view. */
  page: number;
  /** Where the view's top edge was on that page, 0..1 from its top. */
  y: number;
  /** Where the view's left edge was on that page, 0..1 from its left; only when the page was wider than the pane. */
  x?: number;
  /** The view it was kept in: a reading-view spot is a page and nothing finer. */
  view: "page" | "reflow";
  /** The page view's fit and zoom then (Prefs.fit, Prefs.zoom). */
  fit: Fit;
  zoom: number;
  /** The first words of the kept page's text, white space folded; empty when the page had none or it was not read yet. */
  words: string;
  doc: DocMark;
  /** When it was kept (ms). */
  at: number;
  /**
   * What the person pointed at as they kept it: the box round the words selected in the page view, on the page they start
   * on, for the light on going back (placeLight.ts). Absent when nothing was selected: then the spot is only the view's top.
   */
  lit?: PageRect;
}

export interface PinnedPdf {
  path: string;
  /** The document's title when it was pinned (or last given a spot). */
  title: string;
  /** When it was pinned (ms). */
  at: number;
  spot?: PdfSpot;
  /** More places in the PDF ("Two pins on one page are two different places"), each its own way back. At most MAX_MORE_PLACES. */
  more?: MorePlace[];
  /** The more place forgotten last, kept for PLACE_UNDO_MS so Undo can bring it back. */
  gone?: { place: MorePlace; at: number };
}
export interface Places {
  v: 1;
  pins: PinnedPdf[];
  /** The pin given up last by Unpin (with its spot and more places), kept for PLACE_UNDO_MS so Undo can pin it again. */
  given?: { pin: PinnedPdf; at: number };
}
/** Another place kept in a pinned PDF, by an id of the Reader's own (letters and digits). */
export interface MorePlace { id: string; spot: PdfSpot }

/** At most this many more places in one PDF (four in all with the first), as the Browser keeps on one page and the Editor in one file. */
export const MAX_MORE_PLACES = 3;
/** How long a forgotten place, or a pin given up by Unpin, can be brought back (Mini's toast offers Undo for less). */
export const PLACE_UNDO_MS = 60_000;
/** The action Mini's Undo sends after Unpin gave a place up (CONTRACT § 3.4, "Giving a place back"). */
export const UNDO_PLACE = "undoPlace";
/** The ids the Reader gives more places, as Mini's sidebar takes them after `place:` (ui/shell/src/state/places.ts). */
export const placeIdOk = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{1,40}$/i.test(id);

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
const unit = (n: unknown): n is number => finite(n) && n >= 0 && n <= 1;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
const marks = (s: string) => s.replace(/\s/g, "").length;

/** Text as words are compared: white space folded to one space, trimmed. */
export const foldWords = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Can this workspace path be a sidebar row (an id the host takes as it is). */
export function pinnable(path: string): boolean {
  return !!path && path === path.trim() && bytes(path) <= MAX_ID_BYTES && !/\p{Cc}/u.test(path);
}

/** Where the view is: the page, the point on it at the view's top-left (fractions of the page box), in which view. */
export interface ViewAt { page: number; y: number; x?: number; view: "page" | "reflow" }

/** The spot at `at`, with the page view's `fit` and `zoom`, the document's `doc` mark and its kept page's `pageText`. */
export function spotAt(
  at: ViewAt, sizing: { fit: Fit; zoom: number }, doc: DocMark, pageText: string | null | undefined, now = Date.now(), lit?: PageRect | null,
): PdfSpot {
  const pages = Math.max(1, Math.floor(doc.pages) || 1);
  const page = Math.min(pages, Math.max(1, Math.floor(at.page) || 1));
  const reflow = at.view === "reflow";
  return {
    v: 1, page, y: reflow ? 0 : clamp01(at.y),
    ...(!reflow && at.x !== undefined && Number.isFinite(at.x) ? { x: clamp01(at.x) } : {}),
    view: reflow ? "reflow" : "page",
    fit: FITS.includes(sizing.fit) ? sizing.fit : "width",
    zoom: Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, finite(sizing.zoom) ? sizing.zoom : 1)) * 100) / 100,
    words: foldWords(pageText ?? "").slice(0, SPOT_WORDS),
    doc: { size: Math.max(0, Math.floor(doc.size) || 0), mtime: Math.max(0, Math.floor(doc.mtime) || 0), pages },
    at: now,
    // Only a page view's selection, on a page this document has.
    ...(!reflow && lit && isPageRect(lit) && lit.page <= pages ? { lit: { ...lit } } : {}),
  };
}

function isMark(v: unknown): v is DocMark {
  const d = v as Partial<DocMark> | null;
  return !!d && typeof d === "object" && Number.isInteger(d.size) && (d.size as number) >= 0
    && Number.isInteger(d.mtime) && (d.mtime as number) >= 0 && whole(d.pages);
}

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isSpot(v: unknown): v is PdfSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<PdfSpot>;
  // `lit` is not checked here: a stray one never costs the spot, and the light reads it only through `isPageRect`.
  return s.v === 1 && whole(s.page) && unit(s.y) && (s.x === undefined || unit(s.x)) && (s.view === "page" || s.view === "reflow")
    && FITS.includes(s.fit as Fit) && finite(s.zoom) && s.zoom >= ZOOM_MIN && s.zoom <= ZOOM_MAX
    && typeof s.words === "string" && s.words.length <= SPOT_WORDS && isMark(s.doc) && s.page <= s.doc.pages && finite(s.at);
}

const isTime = (n: unknown): n is number => finite(n) && n >= 0;
const isMorePlace = (v: unknown): v is MorePlace =>
  !!v && typeof v === "object" && !Array.isArray(v) && placeIdOk((v as MorePlace).id) && isSpot((v as MorePlace).spot);

/** What a pin was read from, so that one nobody changed is stored again as it is: a newer Reader may have written more on it. */
const storedAs = new WeakMap<PinnedPdf, unknown>();
/** One stored pin read back defensively, or null when it is malformed. A malformed spot or more place is left out. */
function readPin(v: unknown): PinnedPdf | null {
  const p = v as Partial<PinnedPdf> | null | undefined;
  if (!p || typeof p !== "object" || typeof p.path !== "string" || !pinnable(p.path) || !finite(p.at)) return null;
  const title = typeof p.title === "string" ? p.title.slice(0, MAX_TITLE) : "";
  const ids = new Set<string>();
  const more = Array.isArray(p.more) ? p.more.filter((m): m is MorePlace => isMorePlace(m) && !ids.has(m.id) && !!ids.add(m.id)).slice(0, MAX_MORE_PLACES) : [];
  const g = p.gone as { place?: unknown; at?: unknown } | null | undefined;
  const gone = g && typeof g === "object" && isMorePlace(g.place) && isTime(g.at) && !ids.has(g.place.id) ? { place: g.place, at: g.at } : undefined;
  const pin: PinnedPdf = { path: p.path, title, at: p.at, ...(isSpot(p.spot) ? { spot: p.spot } : {}), ...(more.length ? { more } : {}), ...(gone ? { gone } : {}) };
  storedAs.set(pin, v);
  return pin;
}
/** `next` as it is stored in place of `stored`: a pin that could not be read stays with the rest. */
export function writePlacesOver(stored: unknown, next: Places): object {
  const rows = (stored as { pins?: unknown } | null | undefined)?.pins, unread = Array.isArray(rows) ? rows.filter((r) => r !== null && !readPin(r)) : [];
  return { ...next, pins: [...unread, ...next.pins.map((p) => storedAs.get(p) ?? p)] };
}

/** A stored value read back defensively: a malformed pin is dropped, a malformed spot leaves the pin without one. */
export function readPlaces(raw: unknown): Places {
  const v = raw as { v?: unknown; pins?: unknown; given?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.pins)) return { v: 1, pins: [] };
  const seen = new Set<string>();
  const pins: PinnedPdf[] = [];
  for (const raw of v.pins) {
    const p = readPin(raw);
    if (!p || seen.has(p.path)) continue;
    seen.add(p.path);
    pins.push(p);
  }
  const g = v.given as { pin?: unknown; at?: unknown } | null | undefined;
  const given = g && typeof g === "object" && isTime(g.at) ? readPin(g.pin) : null;
  return { v: 1, pins: pins.slice(-MAX_PINS), ...(given && g && isTime(g.at) ? { given: { pin: given, at: g.at } } : {}) };
}

/** The PDF being pinned: its workspace path and its title. */
export interface PdfRef { path: string; title: string }

/** `places` with its pins replaced, keeping the pin given up last (for Undo) unless `given` says otherwise (null: none). */
const withPins = (places: Places, pins: PinnedPdf[], given: Places["given"] | null = places.given): Places =>
  ({ v: 1, pins: pins.slice(-MAX_PINS), ...(given ? { given } : {}) });

/** The places with `pdf` pinned (its spot replaced when one is given), newest pin last. Its more places stay. Throws when MAX_PINS others are pinned. */
export function withPin(places: Places, pdf: PdfRef, spot: PdfSpot | null, now = Date.now()): Places {
  if (!pinnable(pdf.path)) return places;
  const old = places.pins.find((p) => p.path === pdf.path);
  const rest = places.pins.filter((p) => p.path !== pdf.path);
  if (!old && rest.length >= MAX_PINS) throw Object.assign(new Error(PINS_FULL), { code: "conflict" });
  const keep = spot ?? old?.spot;
  const title = (pdf.title.trim() || old?.title || "").slice(0, MAX_TITLE);
  const pin: PinnedPdf = {
    path: pdf.path, title, at: old?.at ?? now, ...(keep ? { spot: keep } : {}),
    ...(old?.more?.length ? { more: old.more } : {}), ...(old?.gone ? { gone: old.gone } : {}),
  };
  // Pinned again by hand: the place given up earlier is not this one any more, so its Undo has nothing to bring back.
  return withPins(places, [...rest, pin], places.given?.pin.path === pdf.path ? null : places.given);
}

/**
 * The places without `path` (a pin is a place: unpinning ends it, and its spot and more places go with it). What was given up
 * is kept as `given` until PLACE_UNDO_MS after `now`, so Mini's Undo can pin it again (`undoPin`).
 */
export function withoutPin(places: Places, path: string, now = Date.now()): Places {
  const pin = places.pins.find((p) => p.path === path);
  return withPins(places, places.pins.filter((p) => p.path !== path), pin ? { pin, at: now } : places.given);
}

/** Was a place given up by Unpin that `undoPin` can still bring back for `path`. */
export function canUndoPin(places: Places, path: string, now = Date.now()): boolean {
  const g = places.given;
  // Unlike an explicit new pin, Undo must not evict a different place when the freed slot was filled.
  if (!g || g.pin.path !== path || places.pins.length >= MAX_PINS || places.pins.some((p) => p.path === path)) return false;
  const age = now - g.at;
  return age >= 0 && age <= PLACE_UNDO_MS;
}

/** Undo Unpin: `path` pinned again with the spot and more places it had, only within PLACE_UNDO_MS while there is room and nothing pinned it since. Null otherwise. */
export function undoPin(places: Places, path: string, now = Date.now()): Places | null {
  if (!canUndoPin(places, path, now) || !places.given) return null;
  return withPins(places, [...places.pins, places.given.pin], null);
}

/** The places with `path`'s spot dropped, the pin and its more places kept. */
export const withoutSpot = (places: Places, path: string): Places =>
  withPins(places, places.pins.map((p) => {
    if (p.path !== path) return p;
    const { spot: _spot, ...rest } = p;
    return rest;
  }));

// ---------------------------------------------------------------- more places in one PDF
//
// "Two pins on one page are two different places" (design hub sidebar.html#places), for a PDF, as the Editor does for a file
// (apps/editor/src/place.ts) and Notes for a note: once its first spot is kept, a pinned PDF keeps up to MAX_MORE_PLACES more,
// each its own way back ("Back to Spec, page 12"). They are kept with the pin in the Reader's own storage on this device,
// written only by the view on the person's press ("Keep another place in this PDF"); no action reads or writes them, so the
// Agent never sees or moves one. Forgetting one keeps it as `gone` for PLACE_UNDO_MS, so Undo can bring it back.

/** How close two points on one page must be to be one place (a share of the page's height or width). */
const SAME_PLACE = 0.05;

/** Do two spots name the same place (the same page of the same view, at nearly the same point): a second press there keeps nothing new. */
export const sameSpot = (a: PdfSpot, b: PdfSpot): boolean =>
  a.page === b.page && a.view === b.view && Math.abs(a.y - b.y) < SAME_PLACE && Math.abs((a.x ?? 0) - (b.x ?? 0)) < SAME_PLACE;

const updatePin = (places: Places, path: string, fn: (p: PinnedPdf) => PinnedPdf | null): Places | null => {
  const i = places.pins.findIndex((p) => p.path === path);
  const cur = i < 0 ? undefined : places.pins[i];
  const pin = cur ? fn(cur) : null;
  if (!pin) return null;
  const pins = places.pins.slice();
  pins[i] = pin;
  return withPins(places, pins);
};

/**
 * Keep another place `id` at `spot` in the pinned PDF `path`. Null when the PDF is not pinned, has no first spot, already
 * keeps MAX_MORE_PLACES more, or already keeps a place there (the first spot included), or when `id` is taken.
 */
export function addMorePlace(places: Places, path: string, id: string, spot: PdfSpot): Places | null {
  return updatePin(places, path, (p) => {
    const more = p.more ?? [];
    if (!placeIdOk(id) || !p.spot || more.length >= MAX_MORE_PLACES || more.some((m) => m.id === id) || p.gone?.place.id === id) return null;
    if (sameSpot(p.spot, spot) || more.some((m) => sameSpot(m.spot, spot))) return null;
    return { ...p, more: [...more, { id, spot }] };
  });
}

/** Forget the more place `id` in `path`; it is kept as `gone` until PLACE_UNDO_MS after `now`. Null when there is no such place. */
export function forgetMorePlace(places: Places, path: string, id: string, now = Date.now()): Places | null {
  return updatePin(places, path, (p) => {
    const m = p.more?.find((x) => x.id === id);
    if (!m) return null;
    const more = (p.more ?? []).filter((x) => x.id !== id);
    const { more: _more, ...rest } = p;
    return { ...rest, ...(more.length ? { more } : {}), gone: { place: m, at: now } };
  });
}

/** Undo `forgetMorePlace`: only the place just forgotten, within PLACE_UNDO_MS, while there is room. Null otherwise. */
export function restoreMorePlace(places: Places, path: string, id: string, now = Date.now()): Places | null {
  return updatePin(places, path, (p) => {
    const g = p.gone;
    const more = p.more ?? [];
    if (!g || g.place.id !== id || now - g.at < 0 || now - g.at > PLACE_UNDO_MS || more.length >= MAX_MORE_PLACES) return null;
    // Undo must not add a duplicate if the reader kept this spot again in the meantime.
    const spot = g.place.spot;
    if ((p.spot && sameSpot(p.spot, spot)) || more.some(m => sameSpot(m.spot, spot))) return null;
    const { gone: _gone, ...rest } = p;
    return { ...rest, more: [...more, g.place] };
  });
}

/** What the sidebar says of one more place: its name ("Spec, page 12") and whether the PDF changed since it was kept. */
export interface MorePlaceState { id: string; name: string; moved: boolean }

/** Where on its page a point is, in words, to tell two places on one page apart. */
const whereOnPage = (y: number) => (y < 1 / 3 ? "near the top" : y < 2 / 3 ? "halfway down" : "near the bottom");

/**
 * Each more place's name and state, in order. `now` is the file as it is (its size and modified time), or null when it could
 * not be read just now: then nothing is said to have changed. A place on a page that another place of the PDF also keeps (the
 * first spot included) says where on the page it is; two that would still read the same get a number.
 */
export function morePlaceStates(pin: PinnedPdf, now: { size: number; mtime: number; pages?: number } | null): MorePlaceState[] {
  const title = pin.title.trim() || basename(pin.path);
  const more = pin.more ?? [];
  const pages = [...(pin.spot ? [pin.spot.page] : []), ...more.map((m) => m.spot.page)];
  const shared = (page: number) => pages.filter((x) => x === page).length > 1;
  const used = new Map<string, number>();
  return more.map((m) => {
    const s = m.spot;
    const base = `${title}, page ${s.page}${shared(s.page) && s.view === "page" ? `, ${whereOnPage(s.y)}` : ""}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { id: m.id, name: n === 1 ? base : `${base} ${n}`, moved: !!now && docChanged(s.doc, now) };
  });
}

/** Is the document now `now` another one than the spot's mark says (a different size, modified time or page count)? */
export function docChanged(was: DocMark, now: { size: number; mtime: number; pages?: number }): boolean {
  if (was.size !== now.size) return true;
  if (was.mtime && now.mtime && was.mtime !== now.mtime) return true;
  return now.pages !== undefined && now.pages !== was.pages;
}

/**
 * Where a kept spot is in the document as it is now. `exact`: the document is the one the spot was kept in, so the page,
 * the point on it and the zoom come back. `page`: the document changed, and the kept page's words are on `page` (the same
 * number or not): the view goes to that page's top. `moved`: the document changed and the words are not found (or there
 * were none), so the view goes to the same page number's top, or the last page when the document is shorter now.
 */
export type SpotFound = "exact" | "page" | "moved";
export interface Resolved {
  page: number;
  /** The point on the page to put at the view's top-left; only for `exact`. */
  pos?: { x?: number; y: number };
  found: SpotFound;
}

/** The page whose text holds `words` nearest `near`, or 0 when none does. */
function pageWith(words: string, near: number, pages: number, textOf: (page: number) => string | null | undefined): number {
  for (let d = 0, looked = 0; d < pages && looked < MAX_PAGES_LOOKED; d++) {
    for (const p of d === 0 ? [near] : [near - d, near + d]) {
      if (p < 1 || p > pages) continue;
      looked++;
      const text = textOf(p);
      if (text && foldWords(text).includes(words)) return p;
    }
  }
  return 0;
}

/** `now` is the open document: its mark and pages, and `textOf` its pages' text when it has been read (null: not read). */
export function resolveSpot(s: PdfSpot, now: { size: number; mtime: number; pages: number }, textOf?: ((page: number) => string | null | undefined) | null): Resolved {
  const pages = Math.max(1, Math.floor(now.pages) || 1);
  if (!docChanged(s.doc, now)) {
    const page = Math.min(pages, s.page);
    return { page, pos: { y: s.y, ...(s.x !== undefined ? { x: s.x } : {}) }, found: "exact" };
  }
  if (textOf && marks(s.words) >= MIN_WORD_MARKS) {
    const p = pageWith(s.words, Math.min(pages, s.page), pages, textOf);
    if (p) return { page: p, found: "page" };
  }
  return { page: Math.min(pages, s.page), found: "moved" };
}

/** What the quiet note says after going back. Empty when there is nothing to say. */
export function spotNote(r: Resolved, kept: PdfSpot): string {
  if (r.found === "exact") return "";
  if (r.found === "page") {
    return r.page === kept.page
      ? `This PDF changed since you kept your spot, so it opens at the top of page ${r.page}.`
      : `This PDF changed since you kept your spot. Your page is now page ${r.page}, so it opens at its top.`;
  }
  return r.page === kept.page
    ? `This PDF changed since you kept your spot, so your spot may have moved. It opens at the top of page ${r.page}.`
    : `This PDF changed since you kept your spot and is shorter now, so it opens at its last page, page ${r.page}.`;
}

/** Pins as places: whether a pinned PDF keeps a spot in the document as it was (`kept`), in one that changed since (`moved`), or none (null). */
export type PlaceState = "kept" | "moved" | null;

/** `now` is the file as it is (its size and modified time), or null when it could not be read just now: then nothing new is said. */
export function placeStateOf(spot: unknown, now: { size: number; mtime: number; pages?: number } | null): PlaceState {
  if (!isSpot(spot)) return null;
  if (!now) return "kept";
  return docChanged(spot.doc, now) ? "moved" : "kept";
}

/**
 * A pinned PDF's menu, with the same ids as a pinned note, file, board or tab so Mini's Places section reads them alike:
 * `place` goes back to the kept spot (in a changed document, to its page), `spot` keeps where the person is in the open
 * PDF, `forgetSpot` drops a spot the document changed under, `unpin` ends the place. More places in one PDF: `addPlace` keeps
 * another where the person is, once the first spot is kept; each one kept is `place:<id>` ("Back to Spec, page 12"), and in a
 * PDF that changed since it was kept also `movedPlace:<id>` ("Forget the moved place …"): going back still finds its page, as
 * the first spot's does. Each acts only on the person's press.
 */
export function placeActions(place: PlaceState, more: readonly MorePlaceState[] = []): { id: string; label: string }[] {
  return [
    ...(place ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(place === "kept" && more.length < MAX_MORE_PLACES ? [{ id: "addPlace", label: "Keep another place in this PDF" }] : []),
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
    ...more.flatMap((p) => [
      { id: `place:${p.id}`, label: `Back to ${p.name}` },
      ...(p.moved ? [{ id: `movedPlace:${p.id}`, label: `Forget the moved place ${p.name}` }] : []),
    ]),
  ];
}

/** A pinned PDF as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports from the sdk. */
export interface PdfEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[]; from?: PdfKin[] }
/** Kin (CONTRACT § 3.4 `from`): where a pinned PDF was opened from this session, another app's row (a Browser tab). Ids only. */
export interface PdfKin { rel: "opened"; id: string; appId?: string }

/** How a pinned PDF stands now: its place state, or `missing` when the file is no longer in the folder. */
export type PinStatus = PlaceState | "missing";

/**
 * Pinned PDFs, newest pin first, for the sidebar's "Reader" section. The title is the document's title (its file name when it
 * has none); the subtitle its folder, led by "Changed since your spot" when the document changed under the kept spot. Never
 * the spot. `kinOf` gives the rows another app opened the PDF from (Kin), carried as the row's `from`. `held`, while the
 * person has the folder taken back (accessTaken.ts `pinsHeldLine`), leads every subtitle: the rows keep what they last showed
 * and say why their files are not checked.
 */
export function sidebarEntries(
  places: Places, statusOf: (p: PinnedPdf) => PinStatus = (p) => placeStateOf(p.spot, null), kinOf: (path: string) => readonly PdfKin[] | undefined = () => undefined,
  moreOf: (p: PinnedPdf) => readonly MorePlaceState[] = (p) => morePlaceStates(p, null), held?: string,
): PdfEntry[] {
  return [...places.pins].reverse().map((p) => {
    const status = statusOf(p);
    const from = kinOf(p.path);
    const where = folderLabel(p.path);
    const shown = status === "missing" ? `Not in the folder now · ${where}` : status === "moved" ? `Changed since your spot · ${where}` : where;
    const subtitle = held ? `${held} · ${shown}` : shown;
    return {
      id: p.path, kind: "item" as const, title: p.title.trim() || basename(p.path), subtitle, lastActiveAt: p.at,
      actions: status === "missing" ? placeActions(null) : placeActions(status, moreOf(p)),
      ...(from?.length ? { from: [...from] } : {}),
    };
  });
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

/** What is kept for `workspace`; nothing (an empty list) when nothing was ever pinned there. `stored` says whether a value exists. */
export async function loadPlaces(kv: PlacesKv, workspace: string): Promise<{ places: Places; stored: boolean }> {
  const raw = await kv.get(placesKey(workspace), workspace);
  return { places: readPlaces(raw), stored: raw !== undefined && raw !== null };
}

export const savePlaces = (kv: PlacesKv, workspace: string, places: Places): Promise<void> => kv.set(placesKey(workspace), places, workspace);

/** Merge the person's operation into the last saved list, including writes from another open Reader pane. */
export async function updatePlaces(kv: PlacesKv, workspace: string, current: () => boolean, change: (p: Places) => Places): Promise<Places> {
  const key = placesKey(workspace);
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!current()) throw new Error("The workspace changed. Try again.");
    const raw = await kv.get(key, workspace);
    if (!current()) throw new Error("The workspace changed. Try again.");
    // Reading can fall back to an empty view, but a write must not replace an unknown envelope.
    const stored = raw as { v?: unknown; pins?: unknown } | null | undefined;
    if (stored != null && (typeof stored !== "object" || stored.v !== 1 || !Array.isArray(stored.pins))) {
      throw new Error("Existing saved places could not be read. Nothing was changed.");
    }
    const next = change(readPlaces(raw));
    const store = writePlacesOver(raw, next);
    if (!kv.compareExchange) {
      await kv.set(key, store, workspace);
      return next;
    }
    const saved = await kv.compareExchange(key, raw, store, workspace);
    if (saved === true) return next;
    if (saved !== false) throw new Error("Mini could not confirm the change. Check the saved places before trying again.");
  }
  throw new Error("Another Reader pane kept changing the saved places. Try again.");
}

/** Most PDFs whose source is remembered this session (the oldest goes first). */
const MAX_OPENED_FROM = 200;

/**
 * Kin: the rows other apps opened PDFs from this session (the Browser tab a download came from), newest first, at most 3
 * per PDF. Kept in memory only; a PDF shows them only while it is pinned (only a pinned PDF is a sidebar row).
 */
export class OpenedFrom {
  private by = new Map<string, PdfKin[]>();
  /** Remember that `path` was opened from `link`. True when that changed what the PDF's row would carry. */
  note(path: string, link: { rel: string; id: string; appId?: string }): boolean {
    if (link.rel !== "opened" || !pinnable(path)) return false;
    const k: PdfKin = { rel: "opened", id: link.id, ...(link.appId ? { appId: link.appId } : {}) };
    const had = this.by.get(path) ?? [];
    const next = [k, ...had.filter((x) => !(x.id === k.id && (x.appId ?? "") === (k.appId ?? "")))].slice(0, 3);
    if (had.length === next.length && had.every((x, i) => x.id === next[i]?.id && x.appId === next[i]?.appId)) return false;
    this.by.delete(path);
    this.by.set(path, next);
    while (this.by.size > MAX_OPENED_FROM) this.by.delete(this.by.keys().next().value as string);
    return true;
  }
  of = (path: string): readonly PdfKin[] | undefined => this.by.get(path);
  clear(): void { this.by.clear(); }
}
