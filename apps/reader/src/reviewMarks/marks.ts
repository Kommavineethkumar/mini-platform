// Review notes on the page (Labs: the Reader's `labsReviewMarks`): which marks the notes on the revision shown make, in
// reading order. Pure. Where a mark stands on the drawn page or in the reading view is worked out where it is drawn.
import { onceIn, squashedText } from "../labs/passage";
import { shownName } from "../live/people";
import type { PageItems } from "../pdf";
import type { Note, ReviewView, RevisionPages } from "../review";

export interface NoteMark {
  /** The same for the same passage as notes come and go; the number is not. */
  key: string;
  /** Its place in reading order through the whole revision, from 1: on the mark, and by its notes in the panel. */
  n: number;
  page: number;
  /** The passage's words, or null for notes on the page as a whole. */
  quote: string | null;
  notes: { id: string; author: string }[];
  /** Every comment here is resolved: it is drawn quietly, and only while those are shown. */
  resolved?: boolean;
  /** Each of its notes has a task that is done (Labs, `labsReviewWork`; reviewwork/). */
  done?: boolean;
}
export interface MarkIndex { all: readonly NoteMark[]; page(n: number): readonly NoteMark[]; of(noteId: string): NoteMark | undefined }

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
const NO_PAGE: readonly NoteMark[] = [];

/**
 * The marks for the notes written on this revision. Notes on one passage share a mark. A passage that is not on its page
 * exactly once cannot be pointed at, so its note is with the page's own, whose mark stands at the top of the page.
 */
export function indexMarks(view: ReviewView, revision: number, hash: string, pages: RevisionPages["pages"], pageCount: number): MarkIndex {
  const texts = new Map(pages.map((p) => [p.page, collapse(p.text)]));
  const groups = new Map<string, { page: number; quote: string | null; at: number; notes: Note[] }>();
  for (const note of view.comments) {
    const page = note.anchor?.page;
    if (note.revision !== revision || note.contentHash !== hash || !Number.isSafeInteger(page) || page < 1 || page > pageCount) continue;
    const words = note.anchor.kind === "passage" && typeof note.anchor.quote === "string" ? collapse(note.anchor.quote) : "";
    const text = texts.get(page) ?? "";
    const first = words ? text.indexOf(words) : -1;
    const at = first >= 0 && text.indexOf(words, first + 1) < 0 ? first : -1;
    const quote = at >= 0 ? words : null;
    const key = JSON.stringify([page, quote]);
    const group = groups.get(key);
    if (group) group.notes.push(note);
    else groups.set(key, { page, quote, at, notes: [note] });
  }
  const all = [...groups].sort(([, a], [, b]) => a.page - b.page || a.at - b.at || (a.quote?.length ?? 0) - (b.quote?.length ?? 0))
    .map(([key, g], i): NoteMark => ({ key, n: i + 1, page: g.page, quote: g.quote, notes: g.notes.map((n) => ({ id: n.id, author: shownName(n.author?.name) })) }));
  return indexOf(all);
}

/** The marks, looked up by page and by note. */
function indexOf(all: readonly NoteMark[]): MarkIndex {
  const byPage = new Map<number, NoteMark[]>(), byNote = new Map<string, NoteMark>();
  for (const mark of all) {
    byPage.set(mark.page, [...byPage.get(mark.page) ?? [], mark]);
    for (const note of mark.notes) byNote.set(note.id, mark);
  }
  return { all, page: (n) => byPage.get(n) ?? NO_PAGE, of: (id) => byNote.get(id) };
}

/** The same marks with their numbers, once some comments are resolved: a mark whose comments all are is quiet, or not on the page, and
 * the others name, count and lead to those still open. */
export function withResolved(index: MarkIndex, resolved: ReadonlySet<string>, shown: boolean): MarkIndex {
  if (!resolved.size) return index;
  const quiet = (m: NoteMark) => m.notes.every((n) => resolved.has(n.id));
  const open = (m: NoteMark) => (m.notes.some((n) => resolved.has(n.id)) ? { ...m, notes: m.notes.filter((n) => !resolved.has(n.id)) } : m);
  const all = index.all.flatMap((m) => (!quiet(m) ? open(m) : shown ? { ...m, resolved: true } : []));
  const byPage = new Map<number, NoteMark[]>();
  for (const m of all) byPage.set(m.page, [...byPage.get(m.page) ?? [], m]);
  // The panel numbers its comments by all of them.
  return { all, page: (n) => byPage.get(n) ?? NO_PAGE, of: index.of };
}

/** The marks with those whose notes are all `settled` marked done. */
export function withDone(index: MarkIndex, settled: ReadonlySet<string> | undefined): MarkIndex {
  if (!settled?.size) return index;
  return indexOf(index.all.map((m) => (m.notes.every((n) => settled.has(n.id)) ? { ...m, done: true } : m)));
}

/** A mark in words: "Mark 3, 2 comments from Asha and Ravi: “the passage”". */
export function markWords(mark: NoteMark): string {
  const names = [...new Set(mark.notes.map((n) => n.author))];
  const who = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  const what = mark.notes.length === 1 ? "comment" : `${mark.notes.length} comments`;
  const quote = mark.quote && (mark.quote.length > 80 ? `${mark.quote.slice(0, 79).trimEnd()}…` : mark.quote);
  return `Mark ${mark.n}${mark.done ? ", settled" : ""}, ${what} from ${who}${quote ? `: “${quote}”` : ` on page ${mark.page}`}${mark.resolved ? ", resolved" : ""}`;
}

/** True when the drawn page's own text holds the passage exactly once: only then is it sure what to underline. */
export function onceOnPage(items: PageItems, quote: string): boolean {
  const q = squashedText(quote), page = items.strs.map(squashedText).join("");
  const at = q ? page.indexOf(q) : -1;
  return at >= 0 && page.indexOf(q, at + 1) < 0;
}

/** Where a passage is in a run of text, spaces counting alike however many there are; null when it is not there exactly once. */
export function rangeIn(text: string, quote: string): [start: number, end: number] | null {
  let s = "";
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const space = /\s/.test(text[i] as string);
    if (space && (s === "" || s.endsWith(" "))) continue;
    s += space ? " " : text[i];
    from.push(i);
  }
  const q = collapse(quote), at = q ? s.indexOf(q) : -1;
  if (at < 0) return onceIn(text, quote);
  if (s.indexOf(q, at + 1) >= 0) return null;
  return [from[at] as number, (from[at + q.length - 1] as number) + 1];
}

/** The tops of markers in one margin, in the order given, moved down where they would lie on each other. */
export function spread(tops: readonly number[], gap: number): number[] {
  const order = tops.map((top, i) => ({ top, i })).sort((a, b) => a.top - b.top || a.i - b.i);
  const out = new Array<number>(tops.length);
  let free = Number.NEGATIVE_INFINITY;
  for (const { top, i } of order) { const y = Math.max(top, free); out[i] = y; free = y + gap; }
  return out;
}
