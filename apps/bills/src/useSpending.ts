// Whether payments can be written into Spending: the app has to be installed and on, and keep the same currency. Asked for when
// Bills opens and when it comes back into sight. Without Spending nothing about it is shown.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { SpendingState } from "./spending";
import { bills } from "./useBills";

const SPENDING = "dev.mini.spending";
/** `why`: in words, when Spending is there but keeps another currency. */
export type Spending = { there: false } | { there: true; ready: boolean; why?: string };

/** `currency`: that of Bills, so a change of it is seen. */
export function useSpending(currency: string | undefined): Spending {
  const [state, setState] = useState<Spending>({ there: false });
  useEffect(() => {
    if (!currency) return;
    let turn = 0;
    const look = async () => {
      const mine = ++turn;
      let next: Spending = { there: false };
      try {
        const apps = await mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current");
        if (apps.some((a) => a?.id === SPENDING && a.enabled !== false)) {
          const s: SpendingState = await bills.call("bills.spending.state.v1", {});
          // An older Spending that cannot take payments from here is as good as none.
          next = s.ready || s.differs ? { there: true, ready: s.ready, ...(s.why ? { why: s.why } : {}) } : next;
        }
      } catch { /* the list could not be read: nothing is offered */ }
      if (mine === turn) setState(next);
    };
    void look();
    const offs = [mini.on("visibility", (visible) => { if (visible) void look(); }), mini.on("context", () => void look())];
    return () => { turn = -1; for (const off of offs) off(); };
  }, [currency]);
  return state;
}
