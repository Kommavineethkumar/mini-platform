// A PDF opens again at the line it was left at (spot.ts holds the rules), when it opens at the page kept for it and nobody has
// moved meanwhile. The place is read as the view comes to rest after a scroll, and kept a little later, or when Mini goes away.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { PlaceKv } from "./filePlace";
import type { ViewShelf } from "./ownView";
import type { ReaderSession } from "./session";
import { keepSpot, readSpot, sameSpot, spotOf, type Spot } from "./spot";
import { blockAtLine } from "./useJumpBack";
import type { PageScrollerHandle } from "./view/PageScroller";

const REST_MS = 200, SAVE_MS = 600;
/** How long after a PDF opens its place may still come: later, the person is reading where it opened. */
const LATE_MS = 4000;

export interface SpotDeps {
  session: ReaderSession;
  view: "page" | "reflow";
  /** The view on screen has something to scroll. */
  shown: boolean;
  /** Something of its own is over the pages. */
  off: boolean;
  /** Something else says where this PDF opens: a pin keeps a spot of its own. */
  placed(): boolean;
  pages: { current: PageScrollerHandle | null };
  stage: { current: HTMLElement | null };
  /** The paragraph the reading view's next jump lands on. */
  block: { current: string | null };
}

interface Here { generation: number; shelf: ViewShelf | null; spot: Spot | null; /** The kept place was gone to, or is not wanted any more. */ settled: boolean }

export function useSpot(d: SpotDeps) {
  const deps = useRef(d); deps.current = d;
  const { session, view, shown, off } = d, { generation, status } = session.state, ready = status === "ready";
  const account = mini.context?.account, workspace = mini.context?.workspace;
  const here = useRef<Here | null>(null), [arrived, tell] = useState(0);
  const rest = useRef<ReturnType<typeof setTimeout>>(), waiting = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const flush = useCallback(() => { const w = waiting.current; if (w) { clearTimeout(w.timer); w.run(); } }, []);

  useEffect(() => {
    clearTimeout(rest.current);
    flush();
    here.current = null;
    const kv = (mini as { kv?: PlaceKv }).kv;
    if (!ready || !kv || !workspace) return;
    const mine: Here = here.current = { generation, shelf: null, spot: null, settled: false };
    const late = setTimeout(() => { mine.settled = true; }, LATE_MS);
    void session.fileId().then(async (id) => {
      if (!id) return;
      const shelf = { kv, workspace, account, id }, spot = session.startedAt === "saved" ? await readSpot(shelf) : null;
      if (here.current !== mine) return;
      Object.assign(mine, { shelf, spot, settled: mine.settled || !spot });
      tell((n) => n + 1);
    }).catch(() => { /* storage is away: the PDF opens at its page */ });
    return () => clearTimeout(late);
  }, [generation, ready, workspace, account]);

  // After the view's own first placement, and again when the PDF's own view comes in place of the last one used.
  useEffect(() => {
    const mine = here.current, { pages, block } = deps.current;
    if (!mine?.spot || mine.settled || !shown || off) return;
    const { page, y, block: at } = mine.spot;
    if (session.state.page !== page || deps.current.placed()) { mine.settled = true; return; }
    if (view === "page" && y !== undefined) { mine.settled = true; pages.current?.scrollToPage(page, { y }); }
    else if (view === "reflow" && at) { mine.settled = true; block.current = at; session.goto(page); }
  }, [arrived, view, shown, off, generation]);

  useEffect(() => {
    const el = deps.current.stage.current;
    if (!el || !ready) return;
    // The person moved before the place came: they stay where they went.
    const moved = () => { if (here.current) here.current.settled = true; };
    const read = () => {
      const mine = here.current, { off: away, view: now, pages, stage } = deps.current;
      if (!mine?.shelf || away || mine.generation !== session.state.generation || session.state.status !== "ready" || !el.clientHeight) return;
      const page = session.state.page, at = now === "page" ? pages.current?.where?.() : null;
      if (now === "page" && at?.page !== page) return;
      const block = now === "reflow" ? blockAtLine(stage.current, page) : undefined;
      const spot = spotOf({ page, ...(at ? { at } : {}), ...(block ? { block } : {}) }), shelf = mine.shelf;
      if (sameSpot(spot, mine.spot)) return;
      mine.spot = spot;
      if (waiting.current) clearTimeout(waiting.current.timer);
      const run = () => { waiting.current = null; void keepSpot(shelf, spot).catch(() => { /* a convenience: reading goes on */ }); };
      waiting.current = { run, timer: setTimeout(run, SAVE_MS) };
    };
    const scrolled = () => { if (!here.current?.settled) return; clearTimeout(rest.current); rest.current = setTimeout(read, REST_MS); };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const t of inputs) el.addEventListener(t, moved, { passive: true });
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      clearTimeout(rest.current);
      for (const t of inputs) el.removeEventListener(t, moved);
      el.removeEventListener("scroll", scrolled);
    };
  }, [generation, ready]);
  useEffect(() => flush, []);
  return { flush };
}
