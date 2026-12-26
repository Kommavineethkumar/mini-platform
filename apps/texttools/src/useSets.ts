// The view's copy of the saved steps. The worker keeps them; this reads them again whenever something else may have changed them.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { call } from "./api";
import type { StepSet } from "./sets";

const GATHER_MS = 60;
export function useSets(): { sets: StepSet[]; reload: () => Promise<void> } {
  const [sets, setSets] = useState<StepSet[]>([]), asked = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    // Without an answer the ones that show stay: changing a text needs none of them.
    try { const l = await call("texttools.sets.list.v1", {}); if (turn === asked.current) setSets(l.sets); } catch { /* the app says so where it matters */ }
  }, []);
  useEffect(() => {
    void reload();
    let timer = 0;
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => { const c = e as { appId?: string; key?: string }; if (c.appId === mini.app.id && c.key?.startsWith("set:")) soon(); }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setSets([]); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
    ];
    return () => { window.clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { sets, reload };
}
