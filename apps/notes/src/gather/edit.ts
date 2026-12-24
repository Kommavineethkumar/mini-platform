// What adding a source writes into the note, and where (gather/). Pure. The quote and its citation are the ones "Save to Notes"
// writes (capture/), so sources/parse.ts reads them back and they open at the passage. It goes in as a block of its own at the
// caret, never through the middle of a sentence, a code block or another quote and its source; a second quote from the same
// place joins the first above their one source line.
import type { Edit } from "../insert/rules";
import { inFence, lineFrom } from "../insert/rules";
import { MAX_TEXT, titleOf } from "../core";
import { joinedText } from "../capture/add";
import { appendBlock, appendedText, type Capture } from "../capture/capture";
import { endBeforeList } from "../sources/list";
import { citesOf } from "../sources/parse";
import type { Gathered } from "./model";

const lineEnd = (text: string, at: number): number => { const i = text.indexOf("\n", at); return i < 0 ? text.length : i; };
const blankAt = (text: string, ls: number): boolean => !text.slice(ls, lineEnd(text, ls)).trim();

/** Words an app gave only the start of say so. */
export const saidWords = (g: Pick<Gathered, "words" | "cut">): string => (g.cut ? `${g.words}…` : g.words);

/**
 * The row as "Save to Notes" would have received it. `shared`: other people read the note, so a PDF is named by its title and
 * page; its path is about this computer (docs/design/sources.md).
 */
export function captureOf(g: Gathered, shared: boolean): Capture {
  const words = saidWords(g), p = g.place, base = { selection: words, pageText: "", ...(g.via ? { app: g.via } : {}) };
  if (p?.kind === "page") return { ...base, title: g.title, url: p.url };
  if (p?.kind !== "document") return { ...base, title: [g.title, g.book?.at].filter(Boolean).join(" · ") };
  const file = p.path.split(/[\\/]/).pop() ?? p.path;
  if (shared) return { ...base, title: `${(g.title || file).replace(/\.pdf$/i, "")}${p.page ? `, page ${p.page}` : ""}` };
  return { ...base, title: g.title === file ? "" : g.title, doc: { path: p.path, ...(p.page ? { page: p.page } : {}) } };
}

/** The row as Markdown: its quote and source line, or the source line alone. */
export const blockOf = (g: Gathered, shared: boolean): string => appendBlock(captureOf(g, shared), g.words ? "clip" : "bookmark", "");

/** The row as a note of its own: a title, the quote and where it came from, and a line to write on. */
export function noteOf(g: Gathered, shared: boolean): string {
  const title = (g.place || g.book) && g.title ? g.title : titleOf(saidWords(g));
  return `${title.replace(/^[>#\s]+/, "").slice(0, 200)}\n\n${blockOf(g, shared)}\n\n`;
}

/** Where a block goes for a caret: the empty line it is on, before the paragraph it stands at the start of, or after the one it is in. */
export function blockPlace(text: string, caret: number): number {
  // Past everything written: before the note's own source list, as anything added at the end.
  if (!text.slice(caret).trim() && caret >= text.trimEnd().length) return endBeforeList(text);
  const start = lineFrom(text, caret), above = start === 0 || blankAt(text, lineFrom(text, start - 1));
  // At the very start of a paragraph or a quote (where the caret is left by the one added before it): in front of it.
  if (caret === start && start > 0 && above && !inFence(text, caret)) return start;
  const line = text.slice(0, caret).split("\n").length - 1;
  const cite = citesOf(text).find((c) => line <= Math.max(c.line, ...c.quotes.map((q) => q.to)) && line >= Math.min(c.line, ...c.quotes.map((q) => q.from)));
  if (cite) {
    const last = Math.max(cite.line, ...cite.quotes.map((q) => q.to));
    return text.split("\n").slice(0, last + 1).join("\n").length;
  }
  let ls = start;
  if (inFence(text, caret)) {
    while (lineEnd(text, ls) < text.length && inFence(text, ls)) ls = lineEnd(text, ls) + 1;
    return inFence(text, ls) ? text.length : Math.max(0, ls - 1);
  }
  if (blankAt(text, ls)) return ls;
  while (lineEnd(text, ls) < text.length && !blankAt(text, lineEnd(text, ls) + 1)) ls = lineEnd(text, ls) + 1;
  return lineEnd(text, ls);
}

/** The edit that adds a row at `caret`; the caret then waits after it, on a line of its own. Null when the note would be too long. */
export function gatherEdit(text: string, caret: number, g: Gathered, shared: boolean): Edit | null {
  const at = blockPlace(text, caret), head = text.slice(0, at).trimEnd();
  const tail = text.slice(at), rest = tail.trimStart(), to = text.length - rest.length;
  const c = captureOf(g, shared);
  let next: string;
  try { next = (g.words ? joinedText(head, c, "clip", "") : null) ?? appendedText(head, blockOf(g, shared)); } catch { return null; }
  // Only what changes is replaced, so one Undo takes back one quote and nothing else moves.
  let from = 0;
  while (from < head.length && head[from] === next[from]) from++;
  const insert = `${next.slice(from)}\n\n`;
  if (text.length - (to - from) + insert.length > MAX_TEXT) return null;
  return { from, to, insert, selFrom: from + insert.length, selTo: from + insert.length };
}

/** Several rows in one edit, so one Undo takes them all back: those of one page or PDF stand over its one source line. */
export function gathersEdit(text: string, caret: number, rows: readonly Gathered[], shared: boolean): Edit | null {
  let next = text, at = caret;
  for (const g of rows) {
    const e = gatherEdit(next, at, g, shared);
    if (!e) return null;
    next = `${next.slice(0, e.from)}${e.insert}${next.slice(e.to)}`;
    at = e.selFrom;
  }
  if (next === text) return null;
  let from = 0, end = 0;
  while (from < text.length && text[from] === next[from]) from++;
  while (end < text.length - from && end < next.length - from && text[text.length - 1 - end] === next[next.length - 1 - end]) end++;
  return { from, to: text.length - end, insert: next.slice(from, next.length - end), selFrom: at, selTo: at };
}

/** The row handed to Notes' own "Save to Notes" sheet, open on the choice of a note to add it to. */
export function captureParams(g: Gathered): { capture: Record<string, unknown> } {
  const { title, selection, app, url, doc } = captureOf(g, false);
  return { capture: { title, selection, ...(app ? { app } : {}), ...(url ? { url } : {}), ...doc, prefer: g.words ? "clip" : "bookmark", into: "existing" } };
}
