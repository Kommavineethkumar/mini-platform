// Keep a page beside (Labs, `labsPageBeside`): which page is held, where on it, and how much of the window it has. Held in
// memory only, for the PDF it belongs to. BesidePanel.tsx draws it.
import { useCallback, useMemo, useState } from "preact/hooks";
import type { LabDeps } from "./useReaderLabs";

/** The pane's share of the window, in percent. */
export const SHARE = { min: 25, max: 70, start: 44, step: 5 } as const;
export const cleanShare = (n: number): number => (Number.isFinite(n) ? Math.round(Math.min(SHARE.max, Math.max(SHARE.min, n)) * 10) / 10 : SHARE.start);

export interface Kept {
  page: number;
  /** How far down the page the pane starts, 0 to 1. */
  y: number;
  /** Counts the times a page was put in the pane, so the pane scrolls to `y` once for each. */
  visit: number;
}
export interface BesideApi {
  kept: Kept;
  share: number;
  /** Hold the page being read. */
  keep(): void;
  /** Hold another page of the same PDF. Outside the PDF, the nearest one. */
  show(page: number): void;
  /** Read the kept page, from `y` down it, and keep the one that was being read. */
  swap(y: number): void;
  resize(share: number): void;
}

export function useBeside(deps: { current: LabDeps }): BesideApi {
  const [kept, setKept] = useState<Kept>({ page: 1, y: 0, visit: 0 });
  const [share, setShare] = useState<number>(SHARE.start);
  const put = useCallback((page: number, y: number) => {
    const { pages } = deps.current.session.state, n = Math.min(Math.max(1, pages), Math.max(1, Math.round(page)));
    setKept((k) => ({ page: n, y, visit: k.visit + 1 }));
  }, []);
  const keep = useCallback(() => put(deps.current.session.state.page, 0), [put]);
  const show = useCallback((page: number) => { if (Number.isFinite(page)) put(page, 0); }, [put]);
  const { page: held } = kept;
  const swap = useCallback((y: number) => {
    const d = deps.current, { status, page } = d.session.state;
    if (status !== "ready" || held === page) return;
    const inPages = d.view() === "page" && d.pages.current;
    const spot = inPages ? inPages.where?.() : null;
    d.closeFind();
    put(page, spot?.page === page ? spot.y : 0);
    // A page left at its top lands the way any jump to a page does, clear of the toolbar.
    if (inPages) { inPages.scrollToPage(held, y > 0.01 ? { y } : undefined); d.observe(held); }
    else { d.block.current = null; d.session.goto(held); }
    d.say(`Reading page ${held}. Page ${page} is beside it.`);
  }, [held, put]);
  const resize = useCallback((n: number) => setShare(cleanShare(n)), []);
  return useMemo(() => ({ kept, share, keep, show, swap, resize }), [kept, share, keep, show, swap, resize]);
}
