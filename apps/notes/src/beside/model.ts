// "Take notes beside this": the one note a page or a PDF writes into while the person reads it (docs/design/sources.md, "The
// note beside what you read"). Browser and Reader hand over the chosen words; what goes into the note, and where, is decided
// here with the rules "Save to Notes" has (capture/), so a quote reads, joins and opens again the same way. Pure: the worker,
// the view and the tests share it.
//
// The choice is kept in Notes' own storage on this device, one record for each page or PDF. A note of the person's own is written
// by the worker, so it works with Notes closed. A team's note lives in the team's room, which only a view can write: its record
// says so (`team`), and the add goes through the view.
import { parseSource, sourceKey, type SourceRef } from "@mini/sdk/source";
import { MAX_TEXT } from "../core";
import { addedText } from "../capture/add";
import { MAX_SELECTION, kept, parseCapture, type Capture } from "../capture/capture";
import { citesOf } from "../sources/parse";
import { oddRows } from "../unread";

export const BESIDE_KEY = "beside:notes";
/** What the last add put in, so its Undo takes out exactly that. */
export const BESIDE_UNDO_KEY = "beside:undo";
const MOST = 300;

/** The page or PDF being read. `page` is the page of the PDF the words are on. */
export interface Reading { key: string; title: string; url?: string; path?: string; page?: number; web?: string }

/** The note chosen for a page or PDF. */
export interface Notebook {
  key: string; noteId: string; at: number;
  /** The note's title when it was last seen: a team's note cannot be read by the worker. */
  title: string;
  /** Kept in a room (a team's notes, or the person's copy of them): only the view can write it. */
  room?: true;
  /** Whose notes they are, when other people see them. */
  team?: string;
  /** The project the room belongs to: storage is per workspace, and its projects have notes of their own. */
  project?: string;
  /** Made for this reading and not written in yet: the text it was made with. */
  made?: string;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max: number): string => (typeof v === "string" && v ? v.slice(0, max) : "");
const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

/** The place words come from, without the words. */
export const placeOfReading = (r: Reading): SourceRef | null =>
  parseSource(r.url ? { kind: "page", url: r.url, title: r.title } : { kind: "document", path: r.path, page: r.page, title: r.title });

/** What another app said is being read, or null. Untrusted: read through `parseSource`, so an address loses a session. */
export function readingOf(raw: unknown): Reading | null {
  const r = rec(raw);
  const s = typeof r.url === "string" ? parseSource({ kind: "page", url: r.url, title: r.title })
    : parseSource({ kind: "document", path: r.path, page: r.page, title: r.title });
  if (s?.kind === "page") return { key: sourceKey(s), title: s.title || s.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""), url: s.url };
  if (s?.kind !== "document") return null;
  const web = parseSource({ kind: "page", url: r.web });
  return { key: sourceKey(s), title: s.title || fileOf(s.path), path: s.path, ...(s.page ? { page: s.page } : {}), ...(web?.kind === "page" ? { web: web.url } : {}) };
}

/** The first line of a new note for it. A PDF's file name goes without its ending. */
export const noteTitleFor = (r: Reading): string => r.title.replace(/^[>#\s]+/, "").replace(/\.pdf$/i, "").trim() || (r.path ? "Notes on a PDF" : "Notes on a page");
export const newNoteText = (r: Reading): string => `${noteTitleFor(r)}\n\n`;

// ---------------------------------------------------------------- the choices

export function notebooksOf(raw: unknown): Notebook[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x): Notebook[] => {
    const r = rec(x), key = str(r.key, 2100), noteId = str(r.noteId, 200);
    if (!key || !noteId) return [];
    const team = str(r.team, 200), project = str(r.project, 200), made = str(r.made, 400);
    return [{ key, noteId, title: str(r.title, 300), at: typeof r.at === "number" ? r.at : 0, ...(r.room === true ? { room: true as const } : {}), ...(team ? { team } : {}), ...(project ? { project } : {}), ...(made ? { made } : {}) }];
  });
}
/** A note's own home: the personal notes of the workspace, or the room of a team or one of its projects. */
export interface Home { room: boolean; project?: string }
const lives = (n: Notebook, home?: Home): boolean => !home || (!!n.room === home.room && (!home.room || n.project === home.project));
/** The note chosen for `key`; with `home`, only one that is there. */
export const notebookFor = (all: readonly Notebook[], key: string, home?: Home): Notebook | undefined => all.find((n) => n.key === key && lives(n, home));
/** One choice for a place in each home: a project's and its workspace's are kept side by side. */
export const withoutNotebook = (all: readonly Notebook[], key: string, home: Home): Notebook[] => all.filter((n) => n.key !== key || !lives(n, home));
export const withNotebook = (all: readonly Notebook[], n: Notebook): Notebook[] =>
  [n, ...withoutNotebook(all, n.key, { room: !!n.room, ...(n.project ? { project: n.project } : {}) })].slice(0, MOST);

/** What to store in place of `stored`. A choice in it that cannot be read stays; throws when none of them can be. */
export const notebooksOver = (stored: unknown, next: readonly Notebook[]): unknown[] => [...next, ...oddRows(stored, (r) => notebooksOf([r]).length > 0, "The notes you chose for pages and PDFs")];

// ---------------------------------------------------------------- the words

/**
 * The words as "Save to Notes" would have received them, or null when there are none. `shared`: other people read the note, so
 * a PDF is named by its title and page, never by its path, which is about this computer.
 */
export function captureFor(r: Reading, text: unknown, shared: boolean): Capture | null {
  const selection = typeof text === "string" ? text.trim().slice(0, MAX_SELECTION) : "";
  if (!selection) return null;
  const said = r.url ? { url: r.url, title: r.title, app: "Browser" }
    : shared ? { title: `${noteTitleFor(r)}${r.page ? `, page ${r.page}` : ""}`, app: "Reader" }
    : { path: r.path, page: r.page, title: r.title === fileOf(r.path ?? "") ? "" : r.title, app: "Reader", ...(r.web ? { web: r.web } : {}) };
  return parseCapture({ capture: { ...said, selection, prefer: "clip" } });
}

/** What an add changed: at `at`, `removed` gave way to `inserted`. */
export interface Landed { at: number; removed: string; inserted: string }

const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Whether the note has these words from this place already. */
export function hasPassage(text: string, c: Capture, place: SourceRef | null): boolean {
  const words = flat(c.selection);
  if (place && citesOf(text).some((k) => sourceKey(k.place) === sourceKey(place) && k.quotes.some((q) => flat(q.text) === words))) return true;
  // A PDF in a note other people read has no path to compare: the same quote right above the same citation.
  return !c.url && !c.doc && `${text}\n`.includes(`${kept(c, "clip")}\n`) && text.includes(c.title);
}

/** The note with the words added, or null when it has them. Throws when it would be too long. */
export function addPassage(text: string, r: Reading, words: unknown, shared: boolean): { text: string; landed: Landed } | null {
  const c = captureFor(r, words, shared);
  if (!c) throw new Error("Select some words first.");
  if (hasPassage(text, c, shared && r.path ? null : placeOfReading(r))) return null;
  // A line to write on follows, as after a quote from "Your sources".
  const next = `${addedText(text, c, "clip", "").trimEnd()}\n\n`;
  if (next.length > MAX_TEXT) throw new Error("That note has no room for these words. Choose another note.");
  return { text: next, landed: landedIn(text, next) };
}

export function landedIn(was: string, now: string): Landed {
  let from = 0, end = 0;
  const most = Math.min(was.length, now.length);
  while (from < most && was[from] === now[from]) from++;
  while (end < most - from && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { at: from, removed: was.slice(from, was.length - end), inserted: now.slice(from, now.length - end) };
}

/** `text` with an add taken back out, wherever it now stands; null when it no longer reads as it was put in. */
export function takeOut(text: string, l: Landed): string | null {
  let at = text.startsWith(l.inserted, l.at) ? l.at : text.indexOf(l.inserted);
  if (!l.inserted || at < 0) return null;
  // Moved, and there twice: which of them it was cannot be told.
  if (at !== l.at && text.indexOf(l.inserted, at + 1) >= 0) return null;
  at = Math.max(0, at);
  return text.slice(0, at) + l.removed + text.slice(at + l.inserted.length);
}

export interface UndoRecord extends Landed { id: string; noteId: string }
export function undoRecordOf(raw: unknown): UndoRecord | null {
  const r = rec(raw);
  return typeof r.id === "string" && typeof r.noteId === "string" && typeof r.at === "number" && typeof r.removed === "string" && typeof r.inserted === "string"
    ? { id: r.id, noteId: r.noteId, at: r.at, removed: r.removed, inserted: r.inserted } : null;
}
