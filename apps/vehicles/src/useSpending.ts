// Whether a cost can be written into Spending, and which are there: the app has to be installed and on, and keep the vehicle's
// currency. Asked for when a vehicle is read and when the page comes back into sight. Without Spending nothing about it is shown.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { vehicles } from "./api";
import type { SpendingState } from "./spending";
import type { Shown } from "./useBook";

const SPENDING = "dev.mini.spending";
/** `why`: in words, when Spending is there but keeps another currency. */
export interface Spending { ready: boolean; why?: string; ids: readonly string[] }

export function useSpending(shown: Shown | null): { spending: Spending | null; /** Writes the cost of an entry there, or takes it out. */ put: (id: string, there: boolean) => Promise<{ message: string; undo?: { input: Record<string, unknown> } }> } {
  const [state, setState] = useState<Spending | null>(null), turn = useRef(0), car = useRef("");
  car.current = shown?.book?.vehicle.id ?? "";
  const look = useCallback(async () => {
    const mine = ++turn.current, vehicle = car.current;
    let next: Spending | null = null;
    if (vehicle) try {
      const apps = await mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current");
      if (apps.some((a) => a?.id === SPENDING && a.enabled !== false)) {
        const s: SpendingState = await vehicles.call("vehicles.spending.state.v1", { vehicle });
        // An older Spending that cannot take entries from here is as good as none.
        if (s.ready || s.differs) next = { ready: s.ready, ids: s.ids, ...(s.why ? { why: s.why } : {}) };
      }
    } catch { /* the list could not be read: nothing is offered */ }
    if (mine === turn.current) setState(next);
  }, []);
  useEffect(() => { void look(); }, [shown]);
  useEffect(() => {
    const off = mini.on("visibility", (visible) => { if (visible) void look(); });
    return () => { turn.current = -1; off(); };
  }, [look]);
  const put = useCallback(async (id: string, there: boolean) => {
    try { return await vehicles.call("vehicles.spending.set.v1", { id, there }); } finally { await look(); }
  }, [look]);
  return { spending: state, put };
}
