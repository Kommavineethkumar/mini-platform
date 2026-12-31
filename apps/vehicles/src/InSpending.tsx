// In the window of a fill-up or work with a cost: whether that cost is in Spending, and the press that writes it there or takes it out.
import { Button, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { explain } from "./api";
import type { Spending } from "./useSpending";

/** What the forms are given: how Spending stands, and the press. */
export interface SpendingPress { spending: Spending; put: (id: string, there: boolean) => Promise<{ message: string; undo?: unknown }> }

export function InSpending({ row, spending, put }: SpendingPress & { row: { id: string; cost?: number } }) {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState(""), [error, setError] = useState("");
  const there = spending.ids.includes(row.id);
  if (!there && !row.cost) return null;
  const press = async (to: boolean) => {
    if (busy) return;
    setBusy(true); setError(""); setSaid("");
    // A message without a way back: nothing was done there, and it says why.
    try { const r = await put(row.id, to); if (!to && !r.undo) setSaid(r.message); } catch (e) { setError(explain(e)); }
    setBusy(false);
  };
  return (
    <div class="vh-what">
      {!spending.ready ? <p class="muted">{spending.why}</p> : <div class="vh-inline vh-spending" aria-live="polite">
        {there && <span>In Spending</span>}
        <Button key="press" size="sm" kind={there ? "ghost" : undefined} onClick={() => void press(!there)}>{there ? "Take out of Spending" : "Write in Spending"}</Button>
      </div>}
      {said && <p class="muted" role="status">{said}</p>}
      <ErrorNote error={error} />
    </div>
  );
}
