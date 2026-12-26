// Labs: Where today's spending is heading (app setting `labsSpendPace`, off by default). One sentence and a thin bar under
// today's background AI spend line; the pure part is spendPaceModel.ts.
import { useEffect, useState } from "preact/hooks";
import type { Controller } from "./controller";
import { paceBar, paceWords, spendPace, spendPaceOn } from "./spendPaceModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown };
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function useSpendPace(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => spendPaceOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(spendPaceOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

export function SpendPace({ c, usedUsd, capUsd, now }: { c: Controller; usedUsd: number | undefined; capUsd: number; now?: Date }) {
  const on = useSpendPace(c);
  if (!on) return null;
  const p = spendPace(usedUsd, capUsd, now ?? new Date());
  if (!p) return null;
  const bar = paceBar(p);
  return (
    <div class="spend-pace" data-kind={p.kind}>
      <div class="spend-pace-bar" aria-hidden="true">
        <span class="spend-pace-spent" style={{ width: `${(bar.spent * 100).toFixed(1)}%` }} />
        <span class="spend-pace-ahead" style={{ width: `${(bar.ahead * 100).toFixed(1)}%` }} />
      </div>
      <div class="muted">{paceWords(p)}</div>
    </div>
  );
}
