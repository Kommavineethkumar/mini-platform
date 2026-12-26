// Keeps the record of moves (boardHistory.ts) while a board is open, whichever view is shown: a move nobody wrote down cannot be
// counted later. It is written only when there is something new, a moment after the board has settled.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Column, Task } from "./core";
import { look, parseHistory, type BoardHistory } from "./boardHistory";
import type { KvStore } from "./personal";

export const SETTLE_MS = 3_000;
/** With nothing new, when it was last looked at is written this often: a move made later cannot be older than that. */
export const LOOKED_MS = 10 * 60_000;

export interface HistoryInput {
  store: Pick<KvStore, "get" | "set">; storeKey: string; boardId: string | undefined;
  tasks: readonly Task[]; columns: readonly Column[];
  /** What is shown is the board as it was last read, and no older copy of it. */ confirmed: boolean;
  /** A change is still on its way, or a card is held. */ busy: () => boolean;
  /** When the board was last read. */ readAt: number | null;
}

/** The record with what the board shows this moment. Undefined until it is read, and null when this device could not read it. */
export function useBoardHistory(p: HistoryInput): BoardHistory | null | undefined {
  const [failed, setFailed] = useState<string | null>(null);
  const [kept, setKept] = useState<{ key: string; store: HistoryInput["store"]; history: BoardHistory | null } | null>(null);
  const now = useRef(p);
  now.current = p;
  const { store, storeKey, boardId, tasks, columns, confirmed, readAt } = p;
  const mine = kept && kept.key === storeKey && kept.store === store ? kept : null;

  useEffect(() => {
    let off = false;
    // When it cannot be read it is not written either: what is there may be a longer record than the one this would begin.
    store.get(storeKey).then((raw) => { if (!off) setKept({ key: storeKey, store, history: parseHistory(raw) }); }, () => { if (!off) setFailed(storeKey); });
    return () => { off = true; };
  }, [store, storeKey]);

  const history = useRef(mine);
  history.current = mine;
  // One look waits at a time, and a board that keeps changing does not put it off.
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => { clearTimeout(timer.current); timer.current = undefined; }, [store, storeKey]);
  useEffect(() => {
    if (!mine || !boardId || !confirmed || readAt === null || timer.current !== undefined) return;
    const arm = () => { timer.current = setTimeout(() => void write(), SETTLE_MS); };
    const write = async () => {
      timer.current = undefined;
      const n = now.current, h = history.current;
      if (!h || !n.boardId || !n.confirmed) return;
      if (n.busy()) { arm(); return; }
      const at = Date.now(), next = look(h.history, n.boardId, n.tasks, n.columns, at);
      if (next === h.history && at - next.seen < LOOKED_MS) return;
      try {
        // Another window may have written since: its moves stay, and this one's are added.
        const stored = parseHistory(await store.get(storeKey));
        if (history.current !== h) return;
        const merged = { ...look(stored ?? h.history, n.boardId, n.tasks, n.columns, at), seen: at };
        await store.set(storeKey, merged);
        if (history.current === h) setKept({ key: storeKey, store, history: merged });
      } catch { /* storage is full or locked: the next look tries again */ }
    };
    arm();
  }, [mine, store, storeKey, boardId, confirmed, readAt, tasks, columns]);

  return useMemo(() => (mine && boardId ? look(mine.history, boardId, tasks, columns, Date.now()) : failed === storeKey ? null : undefined), [mine, boardId, tasks, columns, failed, storeKey]);
}
