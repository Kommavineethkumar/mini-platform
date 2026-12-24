// Where your notes quote this PDF (Labs: `labsEchoes`): Notes' answer read as untrusted data, and what the page says of it. Pure.
import { squashedText } from "../labs/passage";
import type { Placed } from "../passageSeek";

/** The one action asked. Notes answers `quotes` to the Reader alone (apps/notes/src/about/echoes.ts). */
export const NOTES_ABOUT = "notes.about.v1";

/** One place in the PDF that one note is about. No `quote`: the page as a whole. */
export interface Echo { key: string; noteId: string; title: string; quote?: string; page?: number; around?: string }

export const ECHO_MAX = { echoes: 200, notes: 60, each: 20, quote: 600, around: 300, title: 120, id: 100, page: 100_000 } as const;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is taken out
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]+/g;
/** One line of another app's text, cut to size, with nothing in it that cannot be seen. */
const words = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const s = v.slice(0, max * 4).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

/** What Notes answered, each note once. Anything it says oddly is left out. */
export function readEchoes(answer: unknown): Echo[] {
  const out: Echo[] = [], seen = new Set<string>();
  for (const section of list(rec(answer).sections)) for (const row of list(rec(section).notes)) {
    const n = rec(row), id = n.id;
    if (typeof id !== "string" || id.length > ECHO_MAX.id || !/^[\w-]+$/.test(id) || seen.has(id) || seen.size >= ECHO_MAX.notes) continue;
    seen.add(id);
    const title = words(n.title, ECHO_MAX.title) || "Untitled note", had = new Set<string>();
    list(n.quotes).slice(0, ECHO_MAX.each).forEach((raw, i) => {
      const q = rec(raw), quote = words(q.text, ECHO_MAX.quote), around = words(q.around, ECHO_MAX.around);
      const page = Number.isSafeInteger(q.page) && (q.page as number) >= 1 && (q.page as number) <= ECHO_MAX.page ? (q.page as number) : undefined;
      const letters = squashedText(quote), same = JSON.stringify([letters, page, around]);
      if ((!letters && !page) || had.has(same) || out.length >= ECHO_MAX.echoes) return;
      had.add(same);
      out.push({ key: `${id}.${i}`, noteId: id, title, ...(letters ? { quote } : {}), ...(page ? { page } : {}), ...(around ? { around } : {}) });
    });
  }
  return out;
}

/** An echo on a page: at its words, or (`text` null) at the top of the page the note names. */
export interface Mark { echo: Echo; page: number; text: string | null }

/**
 * The marks to draw. `at`: where each quote's words are now; null for words that are gone, nothing for one still looked for,
 * which waits so that no bracket jumps into place. Gone, and with no page named, there is nowhere to stand.
 */
export function marksOf(echoes: readonly Echo[], at: ReadonlyMap<string, Placed | null>, pages: number): Mark[] {
  return echoes.flatMap((echo): Mark[] => {
    const to = echo.quote ? at.get(echo.key) : null;
    if (to) return [{ echo, page: to.page, text: to.text }];
    return to === undefined || !echo.page || echo.page > pages ? [] : [{ echo, page: echo.page, text: null }];
  });
}

export const noteCount = (marks: readonly Mark[]): number => new Set(marks.map((m) => m.echo.noteId)).size;
/** The row in More. */
export function rowLabel(marks: readonly Mark[]): string {
  const n = noteCount(marks);
  return `${marks.some((m) => m.echo.quote) ? "Quoted" : "Named"} in ${n} ${n === 1 ? "note" : "notes"}`;
}

const short = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** A bracket in words: "In your note “Budget”: “the passage”", or "In 3 of your notes: …". */
export function bracketWords(marks: readonly Mark[]): string {
  const first = marks[0], n = noteCount(marks);
  if (!first) return "";
  const who = n === 1 ? `In your note “${first.echo.title}”` : `In ${n} of your notes`;
  return `${who}${first.text ? `: “${short(first.text, 80)}”` : `, about page ${first.page}`}`;
}

/** The marks in the order they are gone through: by page, a page's own first, then as the words stand in it. */
export function inOrder(marks: readonly Mark[], letters: (page: number) => string): Mark[] {
  const at = new Map(marks.map((m) => [m, m.text === null ? -1 : letters(m.page).indexOf(squashedText(m.text).slice(0, 24))]));
  return [...marks].sort((a, b) => a.page - b.page || (at.get(a) ?? 0) - (at.get(b) ?? 0));
}
