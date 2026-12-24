// A Browser tab dropped on the board from outside its frame (CONTRACT § 5, "Pages dropped on a view"; the tab's menu has the same).
// While a tab is dragged Mini takes the pointer from every app, so useBoardDrops.tsx never sees it: Mini draws the drop area and
// hands over the page and the point. It becomes the same link card a dropped address does, one step of the board's Undo.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniPages, type PagesAnswer, type PagesTaken } from "@mini/sdk";

export interface PageDropState { readOnly: boolean; past: boolean; presenting: boolean; busy: boolean }

/** Why the board cannot take a page now, in the words Mini shows, or null when it can. */
export function pageRefusal(s: PageDropState): string | null {
  if (s.readOnly) return "This board is view only, so the page was not added.";
  if (s.past) return "This is an earlier version of the board. Go back to today's board, then add the page.";
  if (s.presenting) return "The board is being presented. End the show, then add the page.";
  return s.busy ? "Finish what you are writing or drawing on the board, then add the page." : null;
}

export interface PageDropHost {
  /** A board is open here, view only or not. */
  open: boolean;
  state: () => PageDropState;
  put: (taken: PagesTaken) => void;
}

export function usePageDrop(host: PageDropHost): void {
  const live = useRef(host);
  live.current = host;
  const api = (() => { try { return (mini as { pages?: MiniPages }).pages; } catch { return undefined; /* not hosted yet */ } })();
  useEffect(() => api?.onTake((taken): PagesAnswer => {
    const h = live.current, no = h.open ? pageRefusal(h.state()) : "Open a board first, then add the page.";
    if (no) return { ok: false, reason: no };
    h.put(taken);
    return { ok: true };
  }), []);
  useEffect(() => { api?.into(host.open ? "board" : null); }, [host.open]);
  useEffect(() => () => api?.into(null), []);
}
