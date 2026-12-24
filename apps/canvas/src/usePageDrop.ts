// A Browser tab dropped on the board from outside its frame (CONTRACT § 5, "Pages dropped on a view"; the tab's menu has the same).
// While a tab is dragged Mini takes the pointer from every app, so useBoardDrops.tsx never sees it: Mini draws the drop area and
// hands over the page and the point. It becomes the same link card a dropped address does, one step of the board's Undo. The other rows
// of Mini's sidebar (a note, a task, a file, a chat) come the same way while the board takes them, as cards (useThings.tsx).
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniPages, type PagesAnswer, type PagesTaken, type RowsInto, type TakenRow } from "@mini/sdk";

export interface PageDropState { readOnly: boolean; past: boolean; presenting: boolean; busy: boolean }

/** Why the board cannot take a page, or the row's thing, now, in the words Mini shows, or null when it can. */
export function pageRefusal(s: PageDropState, page = true): string | null {
  const what = page ? "the page" : "it";
  if (s.readOnly) return `This board is view only, so ${what} was not added.`;
  if (s.past) return `This is an earlier version of the board. Go back to today's board, then add ${what}.`;
  if (s.presenting) return `The board is being presented. End the show, then add ${what}.`;
  return s.busy ? `Finish what you are writing or drawing on the board, then add ${what}.` : null;
}

export interface PageDropHost {
  /** A board is open here, view only or not. */
  open: boolean;
  state: () => PageDropState;
  put: (taken: PagesTaken) => void;
  /** The other rows it takes (useThings.tsx `rows`), and putting them down; null while it takes none. */
  rows: RowsInto | null;
  putRows: (rows: readonly TakenRow[], at: PagesTaken["at"]) => Promise<PagesAnswer>;
}

export function usePageDrop(host: PageDropHost): void {
  const live = useRef(host);
  live.current = host;
  const api = (() => { try { return (mini as { pages?: MiniPages }).pages; } catch { return undefined; /* not hosted yet */ } })();
  useEffect(() => api?.onTake((taken): PagesAnswer | Promise<PagesAnswer> => {
    const h = live.current, page = taken.pages.length > 0, no = h.open ? pageRefusal(h.state(), page) : `Open a board first, then add ${page ? "the page" : "it"}.`;
    if (no) return { ok: false, reason: no };
    if (page) h.put(taken);
    return taken.rows?.length ? h.putRows(taken.rows, taken.at) : { ok: true };
  }), []);
  const rows = JSON.stringify(host.rows);
  useEffect(() => { api?.into(host.open ? "board" : null, { rows: live.current.rows }); }, [host.open, rows]);
  useEffect(() => () => api?.into(null), []);
}
