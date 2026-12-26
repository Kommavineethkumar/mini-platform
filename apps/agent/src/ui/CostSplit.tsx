// Labs: Where the money went (app setting `labsCostSplit`, off by default; Settings › Labs). Under the time strip in a run's
// details: a small waterfall, one column per model call, each starting where the run's spending stood before it and split
// by what it paid for, a key with each share, and the sentence that says it. The pure part is costSplitModel.ts; this file
// follows the switch and draws. Reads the run it is given and nothing else; changes nothing.
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller } from "./controller";
import { COST_ORDER, COST_WORDS, columns, costShares, costSplit, costSplitOn, costWords, dollars } from "./costSplitModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown };
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function useCostSplit(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => costSplitOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(costSplitOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

/** A part's share of its column. Shares and not dollars: grow factors that add up to less than 1 fill only that much of the column, so a call
 * of a few cents was drawn as a hairline. */
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 1);
const pct = (n: number) => `${Math.max(0, Math.min(100, n * 100))}%`;

export function CostWaterfall({ run }: { run: Run }) {
  const t = costSplit(run);
  if (!t) return null;
  const live = run.status === "running" || run.status === "waiting";
  const cols = columns(t);
  const shares = costShares(t);
  return (
    <div class="cs">
      <div class="cs-fall" aria-hidden="true">
        {cols.map((c) => (
          <span key={c.from} class="cs-col" title={`${c.from === c.to ? `Call ${c.from}` : `Calls ${c.from} to ${c.to}`}, ${dollars(c.usd)}`}>
            <span class="cs-bar" style={{ bottom: pct(c.before / t.total), height: pct(c.usd / t.total) }}>
              {COST_ORDER.filter((k) => c.parts[k] > 0).map((k) => <span key={k} class={`cs-part cs-${k}`} style={{ flexGrow: share(c.parts[k], c.usd) }} />)}
            </span>
          </span>
        ))}
      </div>
      {shares.length > 1 && (
        <ul class="cs-key" aria-hidden="true">
          {shares.map((p) => <li key={p.kind}><span class={`cs-dot cs-${p.kind}`} />{COST_WORDS[p.kind]} <span class="num">{p.pct}%</span></li>)}
        </ul>
      )}
      <p class="cs-words">{costWords(t, live)}</p>
    </div>
  );
}
