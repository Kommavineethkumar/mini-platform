// What the page on screen may change, whoever keeps it: the person's own book, or the shared one. Null where it may only be read.
import type { Page, Snippet } from "../core/notebook";
import type { TeamBook } from "../teamBook";

export interface PageEdits {
  title(title: string): void;
  /** `from`: what the field showed before this change. */
  write(id: string, source: string, from: string): void;
  /** Adds a snippet at this place and gives the id it has there. `undone`: it is one the person deleted a moment ago. */
  insert(snippet: Snippet, at: number, undone?: boolean): string;
  move(id: string, by: -1 | 1): void;
  remove(id: string): void;
}

/** A page of the person's own is kept whole. */
export function ownEdits(page: Page, change: (page: Page) => void): PageEdits {
  const set = (snippets: Page["snippets"]) => change({ ...page, snippets });
  return {
    title: (title) => change({ ...page, title }),
    write: (id, source) => set(page.snippets.map((s) => (s.id === id ? { ...s, source } : s))),
    insert: (snippet, at) => { set([...page.snippets.slice(0, at), snippet, ...page.snippets.slice(at)]); return snippet.id; },
    move(id, by) {
      const next = [...page.snippets], i = next.findIndex((s) => s.id === id);
      [next[i], next[i + by]] = [next[i + by], next[i]];
      set(next);
    },
    remove: (id) => set(page.snippets.filter((s) => s.id !== id)),
  };
}

export const teamEdits = (book: TeamBook, page: string): PageEdits | null => (!book.canWrite ? null : {
  title: (title) => book.setTitle(page, title),
  write: (id, source, from) => book.write(page, id, source, from),
  insert: (snippet, at, undone) => book.insert(page, snippet.kind, snippet.source, at, undone ? "undone" : "added"),
  move: (id, by) => book.move(page, id, by),
  remove: (id) => book.removePart(page, id),
});
