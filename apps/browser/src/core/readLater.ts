// "Read later": pages put aside in one plain bookmarks folder of that name, so they are ordinary bookmarks on the Bookmarks page and
// a file export takes them along. The widget lists them, ticks them off and takes a pasted link; the command bar adds the page in
// front. Pure: the worker and the view write through their own compare-and-swap.
import { addBookmark, addFolder, findBookmark, removeBookmark } from "./bookmarks";
import type { Bookmark, BookmarksState } from "./types";

export const READ_LATER_FOLDER = "Read later";

/** The folder's id, or null when nothing was ever put aside (the name is matched as `addFolder` does). */
export const readLaterFolder = (s: BookmarksState): string | null =>
  s.folders.find((f) => f.name.trim().toLowerCase() === READ_LATER_FOLDER.toLowerCase())?.id ?? null;

/** What is waiting to be read, newest first. A page saved from a private tab is left out: this list is drawn on shared screens. */
export function readLaterItems(s: Pick<BookmarksState, "folders" | "items"> | null | undefined): Bookmark[] {
  if (!Array.isArray(s?.folders) || !Array.isArray(s.items)) return [];
  const folder = readLaterFolder(s);
  if (!folder) return [];
  return s.items.filter((b) => !!b && b.folder === folder && !b.private && typeof b.url === "string").sort((a, b) => b.addedAt - a.addedAt);
}

/** `added` now; `there`: already waiting; `bookmarked`: kept in another place, and left there (moving it would lose its folder). */
export type ReadLaterAdd = { state: BookmarksState; id: string; how: "added" | "there" | "bookmarked" };

export function addReadLater(s: BookmarksState, page: { url: string; title: string; at: number }, newId: (prefix: string) => string): ReadLaterAdd {
  const have = findBookmark(s, page.url);
  if (have) return { state: s, id: have.id, how: have.folder !== null && have.folder === readLaterFolder(s) ? "there" : "bookmarked" };
  const withFolder = readLaterFolder(s) ? s : addFolder(s, newId("f"), READ_LATER_FOLDER);
  const id = newId("b");
  return { state: addBookmark(withFolder, { id, url: page.url, title: page.title.trim().slice(0, 300), folder: readLaterFolder(withFolder), at: page.at }), id, how: "added" };
}

/** Tick one off: only a page still in the folder goes (one moved to another folder since is a bookmark to keep). */
export function doneReadLater(s: BookmarksState, id: string): BookmarksState {
  const folder = readLaterFolder(s);
  const b = s.items.find((x) => x.id === id);
  return folder && b?.folder === folder ? removeBookmark(s, id) : s;
}
