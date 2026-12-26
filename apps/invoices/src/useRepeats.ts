// The view's copy of the repeating invoices, read again with every read of the list. When a date has come its draft is made here:
// Invoices has no timer of its own, so this happens as the app opens, and as the day turns while it is open.
import { useEffect, useRef, useState } from "preact/hooks";
import { api, messageOf } from "./shared";
import type { MakeOut, RepeatActions } from "./repeatActions";

export type RepeatsOut = RepeatActions["invoices.repeat.list.v1"]["output"];

export function useRepeats(version: number | undefined, on: { made: (m: MakeOut) => void; fail: (e: unknown) => void }): { got: RepeatsOut | null; error: string } {
  const [got, setGot] = useState<RepeatsOut | null>(null), [error, setError] = useState(""), asked = useRef(0), making = useRef(false), failed = useRef(""), then = useRef(on);
  then.current = on;
  useEffect(() => {
    if (version === undefined) return;
    const turn = ++asked.current;
    void (async () => {
      try {
        const now = await api.call("invoices.repeat.list.v1", {});
        if (turn === asked.current) { setGot(now); setError(""); }
        const due = now.repeats.some((r) => r.state === "active" && !r.missed && r.next !== null && r.next <= now.today);
        // What failed is said once a day, not with every read.
        if (!due || making.current || failed.current === now.today) return;
        making.current = true;
        try { const m = await api.call("invoices.repeat.make.v1", {}); if (m.made.length) then.current.made(m); } catch (e) { failed.current = now.today; then.current.fail(e); } finally { making.current = false; }
      } catch (e) { if (turn === asked.current) setError(messageOf(e)); }
    })();
  }, [version]);
  return { got, error };
}
