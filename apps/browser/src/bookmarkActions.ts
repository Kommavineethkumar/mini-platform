// Bookmarking a page from one of Mini's own lists (a History row, a New Tab tile): saved at once, in no folder, and said in a toast.
// The star and Cmd+D ask for a name and a folder first (ui/BookmarkDialog.tsx). Taking back a bookmark removed there is here too: a toast on
// the shell (a native page would cover this view's own quiet toasts), whose button comes back as the shell's `command toast.action`.
import { bookmarkedToast, findBookmark } from "./core/bookmarks";
import type { Bookmark } from "./core/types";
import { hostOf } from "./core/url";
import { mini } from "./mini";
import { noteTrailSaved } from "./projectTrail";
import { activeTab, bm, mutateBookmarks, tabs, uid } from "./state";
import { tellBookmarked } from "./tellRoutines";

/** Save a page that is not bookmarked yet. One another view saved meanwhile keeps its own name and folder. `private`: asked from a private tab. */
export async function bookmarkPage(page: { url: string; title: string; private?: boolean }): Promise<void> {
  const title = page.title || hostOf(page.url) || page.url;
  let added = false;
  try {
    await mutateBookmarks((s) => {
      added = !findBookmark(s, page.url);
      return added ? bm.add(s, { id: uid("b"), url: page.url, title, at: Date.now(), private: page.private }) : s;
    });
  } catch {
    mini.ui.toastError("Could not confirm this bookmark. Check Bookmarks before trying again.");
    return;
  }
  if (added) tellBookmarked(page, title);
  if (added && !page.private) noteTrailSaved(activeTab.peek(), tabs.peek().tabs, page.url);
  mini.ui.toast(added ? bookmarkedToast(title, null) : "That page is already in your bookmarks.");
}

/** The toast's button. Its own words, not "Undo": the shell sends back only the label, and Gravity's toast listens for "Undo" (pagePlaceRun.ts). */
export const BOOKMARK_PUT_BACK = "Put it back";

/** A bookmark just removed, with its place in the list and the workspace it was in. */
export interface RemovedBookmark { item: Bookmark; index: number; workspace: string | undefined }

/** What the toasts can still put back, newest last. */
const removed: RemovedBookmark[] = [];

/** Say that a bookmark is gone, with the button that puts it back. */
export function sayBookmarkRemoved(gone: RemovedBookmark): void {
  removed.push(gone);
  mini.ui.toast("Bookmark removed", BOOKMARK_PUT_BACK);
}

/** Listen for the toast's button. Returns the unsubscribe. */
export function watchBookmarkPutBack(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== "toast.action" || (cmd.args as { action?: unknown } | undefined)?.action !== BOOKMARK_PUT_BACK) return;
    const gone = removed.pop(); // taken before it runs: with two toasts up, each press puts back one
    if (gone) void putBookmarkBack(gone);
  });
}

/** Back in its folder and its place, and never into another workspace's list. */
async function putBookmarkBack(gone: RemovedBookmark): Promise<void> {
  if (gone.workspace !== mini.context?.workspace) {
    mini.ui.toastError("That bookmark was in another workspace, so it was not put back.");
    return;
  }
  try {
    const next = await mutateBookmarks((s) => bm.restore(s, gone.item, gone.index));
    if (!next.items.some((x) => x.id === gone.item.id)) mini.ui.toast("That page is already in your bookmarks.");
  } catch {
    mini.ui.toastError("Could not bring the bookmark back. Check Bookmarks before trying again.");
  }
}
