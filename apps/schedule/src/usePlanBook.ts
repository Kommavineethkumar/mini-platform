// The plan book (planRecord.ts) in this window. Every read and write names the workspace it is for, so one that lands after a
// switch is refused by the host. A change is made on what is stored at that moment and only if nobody else changed it since,
// so two windows never overwrite each other's plan. Off, nothing is read.
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { NO_PLANS, PLAN_KEY, parseBook, type PlanBook } from "./planRecord";

export interface PlanBookState {
  /** Null until it has been read. */
  book: PlanBook | null;
  /** What is stored now, which another window may have changed. */
  fresh(): Promise<PlanBook>;
  /** False when it could not be stored: the change then lasts as long as this window. */
  change(next: (book: PlanBook) => PlanBook): Promise<boolean>;
}

const field = (v: unknown, name: string): unknown => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[name] : undefined);
const slot = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
const TRIES = 5;

export function usePlanBook(on: boolean): PlanBookState {
  const workspace = mini.context?.workspace;
  const [held, setHeld] = useState<{ workspace: string; book: PlanBook }>();
  const mine = useRef<{ workspace: string; book: PlanBook }>();
  const at = useRef<string>();
  at.current = on ? workspace : undefined;
  const keep = (w: string, book: PlanBook) => {
    if (at.current !== w) return;
    mine.current = { workspace: w, book };
    setHeld(mine.current);
  };
  const read = async (w: string) => field(await mini.cap("storage.kv", "getGuarded", { key: PLAN_KEY, expectedWorkspace: w }), "value");
  useEffect(() => {
    if (!on || !workspace) { setHeld(undefined); return; }
    const load = () => read(workspace).then((v) => keep(workspace, parseBook(v)), () => { if (mine.current?.workspace !== workspace) keep(workspace, NO_PLANS); });
    void load();
    try { return mini.on("storage.changed", (e) => { if (e.workspace === workspace && e.key === PLAN_KEY) void load(); }); }
    catch { return undefined; }
  }, [on, workspace]);

  const book = on && held && held.workspace === workspace ? held.book : null;
  return useMemo(() => ({
    book,
    async fresh() {
      const w = at.current;
      if (!w) return NO_PLANS;
      try { keep(w, parseBook(await read(w))); } catch { /* what this window holds is all there is */ }
      return mine.current?.workspace === w ? mine.current.book : NO_PLANS;
    },
    async change(next) {
      const w = at.current;
      if (!w) return false;
      try {
        for (let i = 0; i < TRIES; i++) {
          const stored = await read(w);
          const after = next(parseBook(stored));
          const r = await mini.cap("storage.kv", "compareExchange", { key: PLAN_KEY, expected: slot(stored), replacement: slot(after), expectedWorkspace: w });
          if (field(r, "swapped") === true) { keep(w, after); return true; }
        }
      } catch { /* no storage, or locked: below */ }
      keep(w, next(mine.current?.workspace === w ? mine.current.book : NO_PLANS));
      return false;
    },
  }), [book]);
}
