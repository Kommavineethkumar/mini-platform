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
import { basename } from "./policy";
import { ZOOM_MAX, ZOOM_MIN, type Fit } from "./core";

export const PLACES_PREFIX = "mini.reader.places.v1:";
export const placesKey = (workspace: string): string => `${PLACES_PREFIX}${encodeURIComponent(workspace)}`;

/** Pinned PDFs kept per workspace (the oldest pin goes first). */
export const MAX_PINS = 50;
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
}

export interface PinnedPdf {
  path: string;
  /** The document's title when it was pinned (or last given a spot). */
  title: string;
  /** When it was pinned (ms). */
  at: number;
  spot?: PdfSpot;
}
export interface Places { v: 1; pins: PinnedPdf[] }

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
export function spotAt(at: ViewAt, sizing: { fit: Fit; zoom: number }, doc: DocMark, pageText: string | null | undefined, now = Date.now()): PdfSpot {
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
  return s.v === 1 && whole(s.page) && unit(s.y) && (s.x === undefined || unit(s.x)) && (s.view === "page" || s.view === "reflow")
    && FITS.includes(s.fit as Fit) && finite(s.zoom) && s.zoom >= ZOOM_MIN && s.zoom <= ZOOM_MAX
    && typeof s.words === "string" && s.words.length <= SPOT_WORDS && isMark(s.doc) && s.page <= s.doc.pages && finite(s.at);
}

/** A stored value read back defensively: a malformed pin is dropped, a malformed spot leaves the pin without one. */
export function readPlaces(raw: unknown): Places {
  const v = raw as { v?: unknown; pins?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.pins)) return { v: 1, pins: [] };
  const seen = new Set<string>();
  const pins: PinnedPdf[] = [];
  for (const p of v.pins as Partial<PinnedPdf>[]) {
    if (!p || typeof p.path !== "string" || !pinnable(p.path) || seen.has(p.path) || !finite(p.at)) continue;
    seen.add(p.path);
    const title = typeof p.title === "string" ? p.title.slice(0, MAX_TITLE) : "";
    pins.push({ path: p.path, title, at: p.at, ...(isSpot(p.spot) ? { spot: p.spot } : {}) });
  }
  return { v: 1, pins: pins.slice(-MAX_PINS) };
}

/** The PDF being pinned: its workspace path and its title. */
export interface PdfRef { path: string; title: string }

/** The places with `pdf` pinned (its spot replaced when one is given), newest pin last, at most MAX_PINS. */
export function withPin(places: Places, pdf: PdfRef, spot: PdfSpot | null, now = Date.now()): Places {
  if (!pinnable(pdf.path)) return places;
  const old = places.pins.find((p) => p.path === pdf.path);
  const rest = places.pins.filter((p) => p.path !== pdf.path);
  const keep = spot ?? old?.spot;
  const title = (pdf.title.trim() || old?.title || "").slice(0, MAX_TITLE);
  const pin: PinnedPdf = { path: pdf.path, title, at: old?.at ?? now, ...(keep ? { spot: keep } : {}) };
  return { v: 1, pins: [...rest, pin].slice(-MAX_PINS) };
}

/** The places without `path` (a pin is a place: unpinning ends it, and the spot goes with it). */
export const withoutPin = (places: Places, path: string): Places => ({ v: 1, pins: places.pins.filter((p) => p.path !== path) });

/** The places with `path`'s spot dropped, the pin kept. */
export const withoutSpot = (places: Places, path: string): Places =>
  ({ v: 1, pins: places.pins.map((p) => (p.path === path ? { path: p.path, title: p.title, at: p.at } : p)) });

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
 * PDF, `forgetSpot` drops a spot the document changed under, `unpin` ends the place. Each acts only on the person's press.
 */
export function placeActions(place: PlaceState): { id: string; label: string }[] {
  return [
    ...(place ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(place === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
  ];
}

/** A pinned PDF as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports from the sdk. */
export interface PdfEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[]; from?: PdfKin[] }
/** Kin (CONTRACT § 3.4 `from`): where a pinned PDF was opened from this session, another app's row (a Browser tab). Ids only. */
export interface PdfKin { rel: "opened"; id: string; appId?: string }

/** How a pinned PDF stands now: its place state, or `missing` when the file is no longer in the folder. */
export type PinStatus = PlaceState | "missing";

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/**
 * Pinned PDFs, newest pin first, for the sidebar's "Reader" section. The title is the document's title (its file name when it
 * has none); the subtitle its folder, led by "Changed since your spot" when the document changed under the kept spot. Never
 * the spot. `kinOf` gives the rows another app opened the PDF from (Kin), carried as the row's `from`.
 */
export function sidebarEntries(
  places: Places, statusOf: (p: PinnedPdf) => PinStatus = (p) => placeStateOf(p.spot, null), kinOf: (path: string) => readonly PdfKin[] | undefined = () => undefined,
): PdfEntry[] {
  return [...places.pins].reverse().map((p) => {
    const status = statusOf(p);
    const from = kinOf(p.path);
    const where = folderOf(p.path) || "Workspace folder";
    const subtitle = status === "missing" ? `Not in the folder now · ${where}` : status === "moved" ? `Changed since your spot · ${where}` : where;
    return {
      id: p.path, kind: "item" as const, title: p.title.trim() || basename(p.path), subtitle, lastActiveAt: p.at,
      actions: placeActions(status === "missing" ? null : status),
      ...(from?.length ? { from: [...from] } : {}),
    };
  });
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
}

/** What is kept for `workspace`; nothing (an empty list) when nothing was ever pinned there. `stored` says whether a value exists. */
export async function loadPlaces(kv: PlacesKv, workspace: string): Promise<{ places: Places; stored: boolean }> {
  const raw = await kv.get(placesKey(workspace), workspace);
  return { places: readPlaces(raw), stored: raw !== undefined && raw !== null };
}

export const savePlaces = (kv: PlacesKv, workspace: string, places: Places): Promise<void> => kv.set(placesKey(workspace), places, workspace);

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
