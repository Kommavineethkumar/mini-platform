// Bookmarking a page from one of Mini's own lists (a History row, a New Tab tile): saved at once, in no folder, and said in a toast.
// The star and Cmd+D ask for a name and a folder first (ui/BookmarkDialog.tsx).
import { bookmarkedToast, findBookmark } from "./core/bookmarks";
import { hostOf } from "./core/url";
import { mini } from "./mini";
import { bm, mutateBookmarks, uid } from "./state";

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
  mini.ui.toast(added ? bookmarkedToast(title, null) : "That page is already in your bookmarks.");
}
