// What someone decided about the checklist they had kept on this computer before the project had a shared one (SignoffList.tsx).
// Remembered on this device for each milestone. The checklist itself is never changed or deleted by it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Context } from "./core";
import { key, type Client } from "./service";

type Choice = "own" | "shared";

/** `known`: it may be offered. `folded`: they kept it to themselves, so it is one quiet link. */
export function useOwnChoice(on: boolean, client: Client, ctx: Context, milestone: string): { known: boolean; folded: boolean; choose(c: Choice): void; open(): void } {
  const k = key(ctx, `signoffs-choice:${milestone}`), [state, setState] = useState<{ key: string; choice: Choice | null } | null>(null);
  const [opened, setOpened] = useState(""), at = useRef(k);
  at.current = k;
  useEffect(() => {
    if (!on || state?.key === k) return;
    let live = true;
    client.get<unknown>(k).then(v => { if (live) setState({ key: k, choice: v === "own" || v === "shared" ? v : null }); }, () => { /* not offered while it cannot be read */ });
    return () => { live = false; };
  }, [on, k, client]);
  const choice = state?.key === k ? state.choice : undefined;
  return {
    known: choice !== undefined && choice !== "shared", folded: choice === "own" && opened !== k,
    choose: c => {
      setOpened("");
      setState({ key: k, choice: c });
      void client.set(k, c).catch(() => { /* asked again the next time */ });
    },
    open: () => setOpened(k),
  };
}
