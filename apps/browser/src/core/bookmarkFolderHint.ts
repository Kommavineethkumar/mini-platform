// The bookmark sheet's folder suggestion: a folder whose name appears as a word in the page's title.
import type { BookmarkFolder } from "./types";

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The folder whose name's words all appear in the title, preferring the longest name; none for short or missing matches. */
export function suggestFolder(title: string, folders: Pick<BookmarkFolder, "id" | "name">[]): Pick<BookmarkFolder, "id" | "name"> | undefined {
  const inTitle = new Set(words(title));
  let best: Pick<BookmarkFolder, "id" | "name"> | undefined;
  for (const f of folders) {
    const name = words(f.name);
    if (!name.length || name.join("").length < 3 || !name.every(w => inTitle.has(w))) continue;
    if (!best || f.name.length > best.name.length) best = f;
  }
  return best;
}
