// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in Notes (the note being written, the search field), by kind only, never the words. The shell records it as a seam only
// when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamUi } from "@mini/sdk";
import type { SeamQuote } from "@mini/types/seam";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  // `landing` lets the seam's ledger offer Undo for what lands in the note (see "Undo one item" below); only a token leaves.
  return seam?.watch?.(undefined, { landing: seamLanding }) ?? (() => {});
}

/**
 * Round fifteen: say which note a copy or drag in Notes comes from (`{ noteId }`, the id only, never the words), so the
 * seam's ledger can open that note again with "Go to where it came from" (through `view.params`, which Notes already takes).
 * `noteId` is asked at each copy or drag start; null when no note is open. Returns a function that stops it.
 */
export function placeSeams(noteId: () => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => { const id = noteId(); return id ? { noteId: id } : null; }) ?? (() => {});
}

/**
 * A living source: name what a copy or drag in Notes lifts (`mini.seam.source`), so the seam can say when it changes here.
 * `name` is asked at each copy, cut or drag start and returns Notes' own token for the passage, or nothing. Returns a
 * function that stops it.
 */
export function sourceSeams(name: (how: "copy" | "cut" | "drag") => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.source?.(name) ?? (() => {});
}

/** Say that the passage behind `token` changed here (`seam.changed`), the token only. */
export function sourceChangedSeam(token: string, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): void {
  seam?.changed?.(token);
}

// ---------------------------------------------------------------- Undo one item (the seam's ledger)
//
// When a paste or drop from another pane lands in the note being written, Notes keeps, in its own memory and only for this
// session, what changed and where (`Landing`), and tells the shell only a token for it (`seam.crossed` `landing`). The
// person's press of Undo in the seam's ledger sends `seam.undo { landing }` back; Notes then takes it back out, through the
// same path as typing, only while the note is open here and the text is still as it landed. The words never leave Notes.

export { SEAM_UNDO } from "@mini/types/seam";

/** What a paste or drop changed in a note: at `at`, `replaced` (the selection it replaced, often empty) became `inserted`. */
export interface Landing { noteId: string; at: number; inserted: string; replaced: string }

/** How many landings Notes keeps; the oldest go first. */
export const LANDINGS_KEPT = 20;

/** The edit that turned `before` into `after`, as the span between what they share at the start and at the end; null when nothing was added. */
export function landedEdit(before: string, after: string): { at: number; inserted: string; replaced: string } | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const inserted = after.slice(p, after.length - q);
  if (!inserted) return null;
  return { at: p, inserted, replaced: before.slice(p, before.length - q) };
}

/** A repeated passage is ambiguous even if one copy still starts at the old offset. */
function uniqueLandingAt(draft: string, inserted: string): number {
  if (!inserted) return -1;
  const at = draft.indexOf(inserted);
  return at < 0 || draft.indexOf(inserted, at + 1) >= 0 ? -1 : at;
}

/**
 * `draft` with the landing taken back out (what it replaced put back), or null when it is no longer there as it landed: at
 * its place or anywhere it moved, but only once. Twice or more, Notes cannot tell which, so null.
 */
export function undoLanding(draft: string, l: Pick<Landing, "at" | "inserted" | "replaced">): string | null {
  const at = uniqueLandingAt(draft, l.inserted);
  if (at < 0) return null;
  return draft.slice(0, at) + l.replaced + draft.slice(at + l.inserted.length);
}

/**
 * A few random letters and digits, made once per page load and put in every token this page hands out. The shell keeps
 * tokens for the session while this pane's counters restart on a reload, so without it a reloaded pane's first passage
 * would answer to the token of one copied before the reload, and "Take the change" would bring the wrong text across.
 */
export function pageNonce(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => (x % 36).toString(36)).join("");
}

/** The session's landings, by token, at most `cap`. `page` tells this page load's tokens from an earlier one's. */
export function createLandings(cap = LANDINGS_KEPT, page = pageNonce()) {
  const by = new Map<string, Landing>();
  let n = 0;
  return {
    add(l: Landing): string {
      const token = `n${page}.${++n}`;
      by.set(token, l);
      while (by.size > cap) { const oldest = by.keys().next().value; if (oldest === undefined) break; by.delete(oldest); }
      return token;
    },
    get: (token: unknown): Landing | undefined => (typeof token === "string" ? by.get(token) : undefined),
    drop: (token: string): void => { by.delete(token); },
    get size() { return by.size; },
  };
}

/** Why Notes cannot take something back out now, in words the seam's ledger shows, or null when it can. */
export function seamUndoRefusal(s: { readOnly: boolean; conflict: boolean; trash: boolean; locked: boolean; openNote: string | null }, noteId: string): string | null {
  if (s.trash) return "Notes is showing Trash.";
  if (s.openNote !== noteId) return "Open the note it went into in this pane, then try again.";
  if (s.readOnly) return "This note is view only.";
  if (s.conflict) return "Notes is waiting for you to settle two versions of this note.";
  if (s.locked) return "This note is being deleted.";
  return null;
}

/** The app's landing provider (App.tsx sets it): asked at each paste or drop the watch reports, before Notes takes it. */
let landingNow: ((e: Event) => (() => string | null | undefined) | null | undefined) | null = null;

/** Set where a paste or drop lands, for Undo; returns a function that stops it. */
export function landSeams(fn: (e: Event) => (() => string | null | undefined) | null | undefined): () => void {
  landingNow = fn;
  return () => { if (landingNow === fn) landingNow = null; };
}

/** The watch's `landing` option: asks the provider App.tsx set, if any. */
export const seamLanding = (e: Event) => landingNow?.(e) ?? null;

// ---------------------------------------------------------------- A living source (the seam's "Take the change")
//
// When the person copies or drags a passage out of the note being written, Notes keeps, in its own memory and only for this
// session, which note and where (`Source`), and tells the shell only a token for it (`seam.lifted` `source`). As the person
// keeps writing in this pane, Notes follows the passage through their edits; the first time it reads differently, Notes says
// `seam.changed { source }`, the token only. The person's "Take the change" in the seam's ledger then asks
// `seam.source { source }`, and Notes answers with the passage as it reads now; the pane it went into gets it from the
// shell with `seam.update { landing, text }` and swaps it in place of what landed, through the same path as typing, only
// while that is still as it landed. Edits made to the note in another pane or on another device are not followed here.

export { SEAM_SOURCE, SEAM_UPDATE } from "@mini/types/seam";

/** The edit that turned `before` into `after`: at `at`, `removed` characters became `inserted` ones; null when they are the same. */
export function editBetween(before: string, after: string): { at: number; removed: number; inserted: number } | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  return { at: p, removed: before.length - q - p, inserted: after.length - q - p };
}

/**
 * Where the passage `[start, end)` is after `edit`, and whether the edit reached into it. Typing right before it moves it;
 * typing right after it leaves it as it was; an edit that overlaps it grows or shrinks it to cover what the edit put there.
 */
export function mapRange(r: { start: number; end: number }, edit: { at: number; removed: number; inserted: number }): { start: number; end: number; touched: boolean } {
  const editEnd = edit.at + edit.removed;
  const delta = edit.inserted - edit.removed;
  if (editEnd <= r.start) return { start: r.start + delta, end: r.end + delta, touched: false };
  if (edit.at >= r.end) return { start: r.start, end: r.end, touched: false };
  const start = Math.min(r.start, edit.at);
  const end = Math.max(r.end, editEnd) + delta;
  return { start, end: Math.max(start, end), touched: true };
}

/** One passage lifted out of a note: where it is now, and how it read when it was lifted (or when its change was last taken). */
export interface Source { noteId: string; start: number; end: number; text: string; reported: boolean }

/** How many lifted passages Notes follows; the oldest go first. */
export const SOURCES_KEPT = 20;

/**
 * The session's lifted passages, by token, at most `cap`. `seen(noteId, text)` is told the note's text after each edit in
 * this pane, follows every passage of that note through it, and calls `onChanged(token)` once for each that now reads
 * differently. `take(token)` gives a passage as it reads now and starts following it afresh.
 */
export function createSources(onChanged: (token: string) => void, cap = SOURCES_KEPT, page = pageNonce()) {
  const by = new Map<string, Source>();
  /** The last text each note was seen with, for the notes that have a passage followed. */
  const base = new Map<string, string>();
  let n = 0;
  const seen = (noteId: string, text: string): void => {
    const was = base.get(noteId);
    if (was === undefined) return;
    base.set(noteId, text);
    const edit = editBetween(was, text);
    if (!edit) return;
    for (const [token, s] of by) {
      if (s.noteId !== noteId) continue;
      const r = mapRange(s, edit);
      s.start = r.start; s.end = r.end;
      // A passage that is gone (deleted, or dragged out of the note, which moves it) is not a change to take: saying
      // so would offer "Take the change" on a row whose press can only be refused.
      const now = text.slice(s.start, s.end);
      if (!s.reported && now !== s.text && now.trim()) { s.reported = true; onChanged(token); }
    }
  };
  const prune = () => {
    while (by.size > cap) { const oldest = by.keys().next().value; if (oldest === undefined) break; by.delete(oldest); }
    const live = new Set([...by.values()].map((s) => s.noteId));
    for (const id of [...base.keys()]) if (!live.has(id)) base.delete(id);
  };
  return {
    seen,
    /** Follow `text.slice(start, end)` in note `noteId` (whose whole text is `text`); the token for it, or null when nothing is selected. */
    add(noteId: string, text: string, start: number, end: number): string | null {
      if (!(end > start) || start < 0 || end > text.length) return null;
      if (base.has(noteId)) seen(noteId, text); else base.set(noteId, text);
      const token = `s${page}.${++n}`;
      by.set(token, { noteId, start, end, text: text.slice(start, end), reported: false });
      prune();
      return token;
    },
    /** The passage behind `token` as it reads now, or why not; it is then followed afresh from how it reads now. */
    take(token: unknown): { ok: true; text: string } | { ok: false; reason: string } {
      const s = typeof token === "string" ? by.get(token) : undefined;
      const text = s ? base.get(s.noteId) : undefined;
      if (!s || text === undefined) return { ok: false, reason: "Notes no longer knows where that came from." };
      const now = text.slice(s.start, s.end);
      if (!now.trim()) return { ok: false, reason: "That passage is no longer in the note." };
      s.text = now; s.reported = false;
      return { ok: true, text: now };
    },
    get size() { return by.size; },
  };
}

/**
 * `draft` with what landed swapped for `text`, and where it now sits; null when what landed is no longer there as it
 * landed exactly once, as for Undo.
 */
export function swapLanding(draft: string, l: Pick<Landing, "at" | "inserted">, text: string): { draft: string; at: number } | null {
  const at = uniqueLandingAt(draft, l.inserted);
  if (at < 0) return null;
  return { draft: draft.slice(0, at) + text + draft.slice(at + l.inserted.length), at };
}

// ---------------------------------------------------------------- Quote the selection (round thirty-seven)
//
// With Living seams on, the Lasso card beside text selected in a pane next to this one offers "Quote into Notes", and only
// the person's press of it sends this pane `seam.quote { text, title?, url?, from? }`. Notes puts it in the note open here,
// where the person was writing (or at its end), as a quote with its source line under it, through the same path as typing,
// and answers with a landing token so the seam's ledger can Undo it. Refused, with words the card shows, when no note is
// open, in Trash, on a view-only note, during a conflict and while the note is being deleted.

export { parseSeamQuote, SEAM_QUOTE } from "@mini/types/seam";

/** Words that would read as markdown in a link's label, escaped. */
const linkLabel = (s: string): string => s.replace(/[\\[\]]/g, (c) => `\\${c}`);
/** An address safe inside a markdown link: brackets and spaces that would end it early are escaped. */
const linkTarget = (u: string): string => u.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** "Tideline Coffee · tideline.example": a quote's source in words, or "" when it has none. */
export function quoteSourceWords(q: Pick<SeamQuote, "title" | "url" | "from">): string {
  let host = "";
  if (q.url) { try { host = new URL(q.url).host; } catch { host = ""; } }
  const parts = [q.title, host].filter((p): p is string => !!p && !!p.trim());
  if (parts.length) return parts.join(" · ");
  return q.from ? `From ${q.from}` : "";
}

/** The quote as markdown: each line of the text quoted, a blank quoted line, and the source (a link when it has an address). */
export function quoteBlock(q: SeamQuote): string {
  const lines = q.text.split("\n").map((l) => l.trimEnd());
  const kept: string[] = [];
  for (const l of lines) if (l || kept[kept.length - 1] !== "") kept.push(l);
  const body = kept.map((l) => (l ? `> ${l}` : ">")).join("\n");
  const words = quoteSourceWords(q);
  if (!words) return body;
  const source = q.url ? `[${linkLabel(words)}](${linkTarget(q.url)})` : words;
  return `${body}\n>\n> ${source}`;
}

/**
 * `draft` with `block` put in at `at` (kept inside the text) as a paragraph of its own: a blank line before it unless it starts
 * the note, and one after it. `inserted` is everything added, so Undo (`undoLanding`) takes exactly that back out.
 */
export function insertQuote(draft: string, at: number, block: string): { draft: string; at: number; inserted: string } {
  const p = Math.max(0, Math.min(Number.isFinite(at) ? Math.floor(at) : draft.length, draft.length));
  const before = draft.slice(0, p), after = draft.slice(p);
  const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const inserted = `${lead}${block}${trail}`;
  return { draft: before + inserted + after, at: p, inserted };
}

/** Why Notes cannot take a quote now, in words the Lasso card shows, or null when it can. */
export function seamQuoteRefusal(s: { readOnly: boolean; conflict: boolean; trash: boolean; locked: boolean; openNote: string | null }): string | null {
  if (s.trash) return "Notes is showing Trash.";
  if (!s.openNote) return "Open a note in that pane, then quote into it.";
  if (s.readOnly) return "That note is view only.";
  if (s.conflict) return "Notes is waiting for you to settle two versions of that note.";
  if (s.locked) return "That note is being deleted.";
  return null;
}

/**
 * Where a quote goes in note `noteId` whose text is now `draft`: where the caret was when the note's text box last lost the
 * keyboard (`caret`), while the text is still as it was then; otherwise at the end.
 */
export function quoteAt(caret: { noteId: string; at: number; text: string } | null, noteId: string, draft: string): number {
  return caret && caret.noteId === noteId && caret.text === draft ? Math.min(caret.at, draft.length) : draft.length;
}

// ---------------------------------------------------------------- the note a quote names (round seventy-four)
//
// A quote out of Notes (the Lasso card's "Quote into Editor on the right") landed as "From Notes": a selection in a note's
// text carries no title or address, so the person had to find the note again to say where the passage came from. The
// Reader already names its paper and page (round seventy-two). On the person's press of that row, and only with the lab
// on, the shell asks this pane alone `seam.cite { place }`, the place a selection here gave itself (`{ noteId }`), and
// Notes answers one plain line: that note's title as Notes lists it. Only for a note this pane still has, and not for an
// untitled one, where "From Notes" says as much. The line passes through the shell for that press only; Notes opens,
// edits and keeps nothing for it.
export { SEAM_CITE } from "@mini/types/seam";

/** The longest line Notes answers with (the quote title's own limit). */
export const NOTES_CITE_MAX = 120;

export type NotesCite = { ok: true; title: string } | { ok: false; reason: string };

/**
 * Notes' answer to `seam.cite { place }`: the title of note `place.noteId`, read with `titleOf` (null when this pane does
 * not have that note now); a reason otherwise.
 */
export function notesCite(input: unknown, titleOf: (noteId: string) => string | null): NotesCite {
  const place = input && typeof input === "object" && !Array.isArray(input) ? (input as { place?: unknown }).place : undefined;
  const id = place && typeof place === "object" && !Array.isArray(place) ? (place as { noteId?: unknown }).noteId : undefined;
  if (typeof id !== "string" || !id) return { ok: false, reason: "That is not a place in Notes." };
  const raw = titleOf(id);
  if (raw === null) return { ok: false, reason: "That note is not in Notes now." };
  const title = raw.replace(/\s+/g, " ").trim();
  if (!title || title === "Untitled") return { ok: false, reason: "That note has no title." };
  if (title.length <= NOTES_CITE_MAX) return { ok: true, title };
  const cut = title.slice(0, NOTES_CITE_MAX - 3);
  const at = cut.lastIndexOf(" ");
  return { ok: true, title: `${(at > cut.length / 3 ? cut.slice(0, at) : cut).replace(/[\s.,;:]+$/, "")}...` };
}
