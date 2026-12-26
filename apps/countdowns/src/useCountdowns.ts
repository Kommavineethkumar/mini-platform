// The view's copy of the list. The worker keeps the countdowns; this reads them again when something else changed them, and tells them
// anew from the clock while it is open, so the last hours count down and midnight turns the day.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { rowsOf, type Row } from "./core";
import type { Actions } from "./worker";

export const counts = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const TICK_MS = 15_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

export function useCountdowns(): { rows: Row[] | null; deleted: number; error: string; reload: () => Promise<void> } {
  const [rows, setRows] = useState<Row[] | null>(null), [deleted, setDeleted] = useState(0), [error, setError] = useState(""), asked = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const { countdowns, deleted: gone } = await counts.call("countdowns.list.v1", {});
      if (turn === asked.current) { setRows(countdowns); setDeleted(gone ?? 0); setError(""); }
    } catch (e) { if (turn === asked.current) setError(explain(e)); }
  }, []);
  useEffect(() => {
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => { const c = e as { appId?: string; workspace?: string }; if (c.appId === mini.app.id && c.workspace === mini.context.workspace) soon(); }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setRows(null); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => setRows((was) => was && rowsOf(was.map((r) => ({ ...r, v: 1 as const })), Date.now())), TICK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { rows, deleted, error, reload };
}
