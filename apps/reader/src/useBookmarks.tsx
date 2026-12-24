// The person's own bookmarks in the PDF on screen (bookmarks.ts holds the rules): B or More › Bookmark this page puts the page
// on the list over the Contents, and takes it off again; a row's × takes it off too, with a way to put it back.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { IconButton } from "@mini/kit";
import { bookmarksOf, setBookmark, type Shelf } from "./bookmarks";
import type { PlaceKv } from "./filePlace";
import type { ReaderSession } from "./session";

const PUT_BACK = "Put back";

export interface BookmarksDeps {
  session: ReaderSession;
  /** How a page is named to the person: its printed number. */
  label(page: number): string;
  say(text: string): void;
  problem(text: string): void;
  /** Counts the times something was brought here from the path the PDF had before (home/useHome.ts): the list is read again. */
  moves: number;
}

export function useBookmarks(d: BookmarksDeps) {
  const deps = useRef(d); deps.current = d;
  const { generation, status, pages: count } = d.session.state;
  const account = mini.context?.account, workspace = mini.context?.workspace;
  const [open, setOpen] = useState<{ generation: number; shelf: Shelf; pages: number[] } | null>(null);
  const now = useRef(open); now.current = open;

  useEffect(() => {
    setOpen(null);
    const kv = (mini as { kv?: PlaceKv }).kv;
    if (status !== "ready" || !kv || !workspace) return;
    let live = true;
    void deps.current.session.fileId().then(async (id) => {
      if (!id) return;
      const shelf = { kv, workspace, account, id };
      const pages = await bookmarksOf(shelf);
      if (live) setOpen({ generation, shelf, pages });
    }).catch(() => { /* storage is away: the PDF reads as before, and no bookmark is offered */ });
    return () => { live = false; };
  }, [generation, status, workspace, account, d.moves]);

  const here = open?.generation === generation && status === "ready" ? open : null;
  const put = useCallback(async (page: number, on: boolean): Promise<boolean> => {
    const at = now.current;
    if (!at || at.generation !== deps.current.session.state.generation) return false;
    try {
      const pages = await setBookmark(at.shelf, page, on);
      setOpen((o) => (o?.shelf === at.shelf ? { ...o, pages } : o));
      return true;
    } catch (e) {
      if (now.current?.shelf === at.shelf) deps.current.problem(`Could not ${on ? "keep" : "remove"} the bookmark. ${e instanceof Error ? e.message : ""}`.trim());
      return false;
    }
  }, []);

  const removed = useRef<{ shelf: Shelf; page: number } | null>(null);
  const remove = useCallback(async (page: number) => {
    const shelf = now.current?.shelf;
    if (!shelf || !await put(page, false)) return;
    removed.current = { shelf, page };
    mini.ui.toast(`Removed the bookmark on page ${deps.current.label(page)}`, PUT_BACK);
  }, []);
  const toggle = useCallback(async () => {
    const page = deps.current.session.state.page, at = now.current;
    if (!at) return;
    if (at.pages.includes(page)) return remove(page);
    if (await put(page, true)) mini.ui.toast(`Bookmarked page ${deps.current.label(page)}. It is at the top of Contents.`);
  }, []);
  /** A press of a button on one of Mini's messages (`toast.action`). */
  const pressed = useCallback((action: unknown) => {
    const was = removed.current;
    if (action !== PUT_BACK || !was) return;
    removed.current = null;
    if (now.current?.shelf === was.shelf) void put(was.page, true).then((ok) => { if (ok) deps.current.say(`Page ${deps.current.label(was.page)} is bookmarked again`); });
  }, []);

  // A PDF that lost its last pages keeps those bookmarks, unseen: the pages may come back with the next version.
  return { can: !!here, pages: here?.pages.filter((p) => p <= count) ?? [], toggle, remove, pressed };
}

export interface BookmarkRow { page: number; label: string; words: string }

/** The list over the Contents. Nothing without bookmarks. */
export function BookmarkList({ rows, current, onPage, onRemove }: { rows: readonly BookmarkRow[]; current: number; onPage: (n: number) => void; onRemove: (n: number) => void }) {
  const list = useRef<HTMLUListElement>(null);
  if (!rows.length) return null;
  const remove = (page: number, at: number) => {
    // The row goes with the button that was pressed: the keyboard moves to the next one, or on to the panel's tab.
    const all = [...list.current?.querySelectorAll<HTMLElement>(".bm-go") ?? []];
    (all[at + 1] ?? all[at - 1] ?? list.current?.closest(".side")?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus({ preventScroll: true });
    onRemove(page);
  };
  return (
    <section class="bookmarks" aria-label="Your bookmarks">
      <h2>Your bookmarks</h2>
      <ul class="outline" ref={list}>
        {rows.map(({ page, label, words }, i) => (
          <li key={page}>
            <button type="button" class={`bm-go${page === current ? " cur" : ""}`} aria-current={page === current ? "page" : undefined} onClick={() => onPage(page)}><span class="t">{words || `Page ${label}`}</span><span class="n">{label}</span></button>
            <span class="bm-x"><IconButton icon="x" size={12} label={`Remove the bookmark on page ${label}`} title="Remove bookmark" onClick={() => remove(page, i)} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}
