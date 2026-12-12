// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"), the words of a shape on both sides of a
// seam. Until now the Canvas gave a landing token only for a quote it put on the board, so a passage pasted or dropped into
// a shape's words from the pane beside it could be seen on the seam but not taken back out from it, and words copied out of
// a shape were a one-time copy. Notes and the Editor already do both sides; this is the same for the Canvas.
//
// A paste or drop the text field of the shape being edited takes gets a landing token (ids only): the seam's ledger then
// offers Undo, and Take the change when it came from a living source. A copy or drag of one selection out of that field
// (not a cut) gets a source token: once that passage reads differently in the shape, the Canvas says `seam.changed` with
// the token, nothing about how. Both are followed through every change to the shape's words this pane sees (typing in the
// field, a commit, the board's Undo, a collaborator's edit), by comparing the words each time.
//
// Only tokens reach the shell. On the person's press in the ledger the shell sends `seam.undo`, `seam.source` or
// `seam.update`; App.tsx answers them, changing the words in the field while the shape is being edited, or as one step of
// the board's own Undo otherwise, and only while what landed is still there as it landed.

export { SEAM_SOURCE, SEAM_TAKE_MAX, SEAM_UPDATE } from "@mini/types/seam";

/** One change: at `at`, `removed` characters became `inserted` ones. */
export interface WordsEdit { at: number; removed: number; inserted: number }

/** The edit that turned `before` into `after`, as the span between what they share at the start and at the end; null when they are the same. */
export function wordsEdit(before: string, after: string): WordsEdit | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  return { at: p, removed: before.length - q - p, inserted: after.length - q - p };
}

/**
 * Where `[start, end)` is after `edit`, and whether the edit reached into it. Typing right before it moves it; typing right
 * after it leaves it as it was; an edit that overlaps it grows or shrinks it to cover what the edit put there.
 */
export function mapWords(r: { start: number; end: number }, edit: WordsEdit): { start: number; end: number; touched: boolean } {
  const editEnd = edit.at + edit.removed;
  const delta = edit.inserted - edit.removed;
  if (editEnd <= r.start) return { start: r.start + delta, end: r.end + delta, touched: false };
  if (edit.at >= r.end) return { start: r.start, end: r.end, touched: false };
  const start = Math.min(r.start, edit.at);
  const end = Math.max(r.end, editEnd) + delta;
  return { start, end: Math.max(start, end), touched: true };
}

/** A few random letters and digits made once per page load, so a token from before a reload never names a later passage. */
export function wordsNonce(): string {
  const b = new Uint8Array(6);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return [...b].map((x) => (x % 36).toString(36)).join("");
}

/** What a paste or drop put in a shape's words: `[start, end)` now, where `inserted` arrived in place of `replaced`. */
export interface WordsLanding { board: string; id: string; start: number; end: number; inserted: string; replaced: string; words: string }
/** A passage copied or dragged out of a shape's words: `[start, end)` now, and how it read when lifted (or last taken). */
export interface WordsSource { board: string; id: string; start: number; end: number; passage: string; reported: boolean; words: string }

/** How many landings and how many sources the Canvas follows; the oldest go first. */
export const WORDS_FOLLOW_KEPT = 20;

const dropOldest = <T>(m: Map<string, T>, cap: number) => {
  while (m.size > cap) { const k = m.keys().next().value; if (k === undefined) break; m.delete(k); }
};

/**
 * The session's landings and sources in shapes' words, by token. `board` is the board's key (its room and copy), `id` the
 * shape. `onChanged(token)` is called once for each source that reads differently after a change (again only after its
 * change was taken).
 */
export function createWordsFollow(onChanged: (token: string) => void, cap = WORDS_FOLLOW_KEPT, page = wordsNonce()) {
  const landings = new Map<string, WordsLanding>();
  const sources = new Map<string, WordsSource>();
  let n = 0;
  const all = () => [...landings.values(), ...sources.values()];
  /** Bring every item in the words of `id` on `board` to `now`. */
  const move = (board: string, id: string, now: string) => {
    for (const it of all()) {
      if (it.board !== board || it.id !== id || it.words === now) continue;
      const e = wordsEdit(it.words, now);
      if (e) {
        const mapped = mapWords(it, e);
        // A single received snapshot can contain edits on both sides of unchanged text. Keep that exact passage
        // when it has one unambiguous match inside the replacement, rather than treating the surrounding edits as part of it.
        const passage = it.words.slice(it.start, it.end);
        if (passage.trim() && e.at < it.start && e.at + e.removed > it.end &&
            it.words.indexOf(passage) === it.start && it.words.lastIndexOf(passage) === it.start) {
          const match = now.indexOf(passage);
          if (match >= e.at && match + passage.length <= e.at + e.inserted && now.lastIndexOf(passage) === match) {
            mapped.start = match;
            mapped.end = match + passage.length;
          }
        }
        it.start = mapped.start;
        it.end = mapped.end;
      }
      it.start = Math.max(0, Math.min(it.start, now.length)); it.end = Math.max(it.start, Math.min(it.end, now.length));
      it.words = now;
    }
    for (const [token, s] of sources) {
      if (s.board !== board || s.id !== id || s.reported) continue;
      // A passage that is gone (deleted, or dragged out, which moves it) is not a change to take.
      const passage = now.slice(s.start, s.end);
      if (passage !== s.passage && passage.trim()) { s.reported = true; onChanged(token); }
    }
  };
  return {
    /** The words of `id` on `board` read `now` (typed, committed, undone or changed by someone else). */
    sync(board: string, id: string, now: string): void { move(board, id, now); },
    /** Whether anything is followed in the words of `id` on `board`. */
    follows(board: string, id: string): boolean { return all().some((it) => it.board === board && it.id === id); },
    /** The shapes on `board` whose words are followed. */
    shapes(board: string): string[] { return [...new Set(all().filter((it) => it.board === board).map((it) => it.id))]; },
    /** A paste or drop turned `before` into `after` in the words of `id`: its token, or null when nothing arrived. */
    land(board: string, id: string, before: string, after: string): string | null {
      const e = wordsEdit(before, after);
      if (!e?.inserted) return null;
      move(board, id, after);
      const token = `canvas.w${page}.${++n}`;
      landings.set(token, {
        board, id, start: e.at, end: e.at + e.inserted, words: after,
        inserted: after.slice(e.at, e.at + e.inserted), replaced: before.slice(e.at, e.at + e.removed),
      });
      dropOldest(landings, cap);
      return token;
    },
    /** Follow `words.slice(start, end)` in the words of `id`: its token, or null when nothing is selected. */
    source(board: string, id: string, words: string, start: number, end: number): string | null {
      if (!(end > start) || start < 0 || end > words.length || !words.slice(start, end).trim()) return null;
      move(board, id, words);
      const token = `canvas.s${page}.${++n}`;
      sources.set(token, { board, id, start, end, passage: words.slice(start, end), reported: false, words });
      dropOldest(sources, cap);
      return token;
    },
    landing: (token: unknown): WordsLanding | undefined => (typeof token === "string" ? landings.get(token) : undefined),
    sourceOf: (token: unknown): WordsSource | undefined => (typeof token === "string" ? sources.get(token) : undefined),
    /** The landing behind `token` was taken back out; it is no longer followed. */
    dropLanding(token: string): void { landings.delete(token); },
    /**
     * The landing behind `token` was swapped for `put`, turning its shape's words into `after`: every other item in those
     * words is brought to `after`, and the landing then covers exactly `put`.
     */
    swapped(token: string, after: string, put: string): void {
      const l = landings.get(token);
      if (!l) return;
      const start = l.start;
      move(l.board, l.id, after);
      l.start = start; l.end = start + put.length; l.inserted = put; l.words = after;
    },
    /**
     * The passage behind `token` as `now` (its shape's words now) reads, or why not; it is then followed afresh from how it
     * reads now. `board` is the board open here (null when none), `now` undefined when the shape is not on it.
     */
    take(token: unknown, board: string | null, now: string | undefined): { ok: true; text: string } | { ok: false; reason: string } {
      const s = typeof token === "string" ? sources.get(token) : undefined;
      if (!s) return { ok: false, reason: "Canvas no longer knows where that came from." };
      if (board !== s.board) return { ok: false, reason: "Open the board it came from in that pane, then try again." };
      if (now === undefined) return { ok: false, reason: "That shape is no longer on the board." };
      move(s.board, s.id, now);
      const passage = now.slice(s.start, s.end);
      if (!passage.trim()) return { ok: false, reason: "That passage is no longer in the shape." };
      s.passage = passage; s.reported = false;
      return { ok: true, text: passage };
    },
    /** Forget them all. */
    clear(): void { landings.clear(); sources.clear(); },
    get size() { return { landings: landings.size, sources: sources.size }; },
  };
}
export type WordsFollow = ReturnType<typeof createWordsFollow>;

/** What the board open here is doing, for telling whether a landing in a shape's words can be changed now. */
export interface WordsBoardNow {
  /** The board open here (its key, as a landing has it), or null when none is open. */
  board: string | null;
  team: boolean;
  readOnly: boolean;
  /** The board's history is open. */
  past: boolean;
  /** The shape's words now (in its field while it is being edited), or undefined when it is not on the board. */
  words: string | undefined;
}

/**
 * Why the Canvas will not take a landing back out (`take` false) or swap a change in (`take` true) now, in words the seam's
 * ledger shows, or null when it can. A change goes only onto the person's own boards: on a team's board it would reach the
 * team without the press saying so. Taking back out what the person put there is fine on any board they can edit.
 */
export function wordsRefusal(l: WordsLanding, now: WordsBoardNow, change: boolean): string | null {
  if (now.board !== l.board) return "Open the board it went onto in this pane, then try again.";
  if (now.readOnly) return "That board is view only now.";
  if (now.past) return "Canvas is showing an earlier version of that board. Close it, then try again.";
  if (change && now.team) return "That board is shared with a team. Canvas takes a change only on your own boards.";
  if (now.words === undefined) return "That shape is no longer on the board.";
  if (now.words.slice(l.start, l.end) !== l.inserted) return "It was changed since, so Canvas left it as it is.";
  return null;
}

/** The shape's words `now` with landing `l` swapped for `put` (its `replaced` to take it back out), or null when it is not there as it landed. */
export function wordsSwap(l: Pick<WordsLanding, "start" | "end" | "inserted">, now: string, put: string): string | null {
  if (l.end > now.length || now.slice(l.start, l.end) !== l.inserted) return null;
  return now.slice(0, l.start) + put + now.slice(l.end);
}

/** The app's landing provider (App.tsx sets it): asked at each paste or drop the watch reports, before the field takes it. */
let landingNow: ((e: Event) => (() => string | null | undefined) | null | undefined) | null = null;

/** Set where a paste or drop lands, for Undo and Take the change; returns a function that stops it. */
export function landWords(fn: (e: Event) => (() => string | null | undefined) | null | undefined): () => void {
  landingNow = fn;
  return () => { if (landingNow === fn) landingNow = null; };
}

/** The watch's `landing` option: asks the provider App.tsx set, if any. */
export const wordsLanding = (e: Event) => landingNow?.(e) ?? null;
