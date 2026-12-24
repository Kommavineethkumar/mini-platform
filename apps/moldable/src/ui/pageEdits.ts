// What the page on screen may change, whoever keeps it: the person's own book, or the shared one. Null where it may only be read.
import { newSnippet, type Page, type SnippetKind } from "../core/notebook";
import type { TeamBook } from "../teamBook";

export interface PageEdits {
  title(title: string): void;
  write(id: string, source: string): void;
  /** Adds an empty snippet at the foot of the page and gives its id. */
  add(kind: SnippetKind): string;
  move(id: string, by: -1 | 1): void;
  remove(id: string): void;
}

/** A page of the person's own is kept whole. */
export function ownEdits(page: Page, change: (page: Page) => void): PageEdits {
  const set = (snippets: Page["snippets"]) => change({ ...page, snippets });
  return {
    title: (title) => change({ ...page, title }),
    write: (id, source) => set(page.snippets.map((s) => (s.id === id ? { ...s, source } : s))),
    add: (kind) => { const made = newSnippet(kind); set([...page.snippets, made]); return made.id; },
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
  write: (id, source) => book.write(page, id, source),
  add: (kind) => book.add(page, kind),
  move: (id, by) => book.move(page, id, by),
  remove: (id) => book.removePart(page, id),
});
