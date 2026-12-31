// Each PDF opens in the view it was left in (ownView.ts holds the rules); one never opened takes the view last used anywhere.
import { useCallback, useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Prefs } from "./core";
import type { PlaceKv } from "./filePlace";
import { keepOwn, ownOf, readOwn, touchesOwn, type OwnView, type ViewShelf } from "./ownView";
import type { ReaderSession } from "./session";

const SAVE_MS = 400;

/** `last`: the view last used anywhere. `show`: put a view on screen without keeping it as a choice of the person's. */
export function useOwnView({ session, last, show }: { session: ReaderSession; last: () => Prefs; show: (own: OwnView) => void }) {
  const deps = useRef({ last, show }); deps.current = { last, show };
  const { generation, status } = session.state, open = status !== "idle", ready = status === "ready";
  const account = mini.context?.account, workspace = mini.context?.workspace;
  const here = useRef<{ generation: number; workspace: string | undefined; shelf: ViewShelf | null; own: OwnView | null; chosen: boolean } | null>(null);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const flush = useCallback(() => { const w = waiting.current; if (w) { clearTimeout(w.timer); w.run(); } }, []);

  useEffect(() => {
    const kv = (mini as { kv?: PlaceKv }).kv;
    if (here.current?.generation !== generation || here.current.workspace !== workspace) {
      flush();
      here.current = open ? { generation, workspace, shelf: null, own: null, chosen: false } : null;
    }
    const mine = here.current;
    if (!mine || mine.shelf || !kv || !workspace) return;
    // Asked while it opens, so the first page is drawn the right size; a file from the computer is known only once it is read.
    void session.fileId().then(async (id) => {
      if (here.current !== mine || mine.shelf || (!id && !ready)) return;
      if (id) mine.shelf = { kv, workspace, account, id };
      const own = mine.shelf && await readOwn(mine.shelf).catch(() => null);
      if (here.current !== mine) return;
      // A size chosen while this was read stands, and is this PDF's from now on.
      if (mine.chosen) { keep(); return; }
      mine.own = own;
      deps.current.show(own ?? ownOf(deps.current.last()));
    }).catch(() => { /* storage is away: the PDF opens in the view last used */ });
  }, [generation, open, ready, workspace, account]);
  useEffect(() => flush, []);

  const keep = () => {
    const mine = here.current;
    if (!mine?.shelf || !mine.own) return;
    const { shelf, own } = mine;
    if (waiting.current) clearTimeout(waiting.current.timer);
    const run = () => { waiting.current = null; void keepOwn(shelf, own).catch(() => { /* a convenience: reading goes on */ }); };
    waiting.current = { run, timer: setTimeout(run, SAVE_MS) };
  };
  /** The person changed something: what of it is this PDF's own is kept with it. */
  const changed = useCallback((edits: Partial<Prefs>, next: Prefs) => {
    const mine = here.current;
    if (!mine || mine.generation !== session.state.generation || !touchesOwn(edits)) return;
    mine.own = ownOf(next);
    mine.chosen = true;
    keep();
  }, []);
  /** What was kept for this PDF at the path it had before came along: it is shown so, unless the person chose a view here. */
  const again = useCallback(async () => {
    const mine = here.current;
    if (!mine?.shelf || mine.own) return;
    const own = await readOwn(mine.shelf).catch(() => null);
    if (here.current !== mine || mine.own || !own) return;
    mine.own = own;
    deps.current.show(own);
  }, []);
  /** The view of the PDF that is open, for preferences that come in after it. */
  const now = useCallback((): OwnView | null => here.current?.own ?? null, []);
  return { changed, now, flush, again };
}
