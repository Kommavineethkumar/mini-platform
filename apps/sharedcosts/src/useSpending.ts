// Whether my shares of the open group can be written into Spending: the app has to be installed and on, and keep the group's
// currency. Asked for when a group opens and when the view comes back into sight. Without Spending nothing about it is shown.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { costs } from "./shared";

const SPENDING = "dev.mini.spending";
/** `why`: in words, when Spending is there but keeps another currency. */
export type Spending = { there: false } | { there: true; ready: boolean; why?: string };

export function useSpending(group: string | undefined): Spending {
  const [state, setState] = useState<Spending>({ there: false });
  useEffect(() => {
    if (!group) return;
    let turn = 0;
    const look = async () => {
      const mine = ++turn;
      let next: Spending = { there: false };
      try {
        const apps = await mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current");
        if (apps.some((a) => a?.id === SPENDING && a.enabled !== false)) {
          const s = await costs.call("sharedcosts.spending.state.v1", { group });
          // An older Spending that cannot take shares from here is as good as none.
          next = s.ready || s.differs ? { there: true, ready: s.ready, ...(s.why ? { why: s.why } : {}) } : next;
        }
      } catch { /* the list could not be read: nothing is offered */ }
      if (mine === turn) setState(next);
    };
    void look();
    const offs = [mini.on("visibility", (visible) => { if (visible) void look(); }), mini.on("context", () => void look())];
    return () => { turn = -1; for (const off of offs) off(); };
  }, [group]);
  return state;
}
