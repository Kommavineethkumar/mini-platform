// A price in the form for a watch (WatchDialog.tsx): which one is meant when the page has several, and how it has moved since Mini began
// to look. The reading is watch/core/shop.ts, the chart's numbers watch/core/priceChart.ts.
import { useEffect, useState } from "preact/hooks";
import type { Choice } from "../shop/core/read";
import { choiceOf } from "../watch/core/priceChoice";
import { chartOf, historyWords, stepWords, type Step } from "../watch/core/priceChart";
import { choiceState, priceWords } from "../watch/core/shop";
import type { PricePoint, ShopState, Watch } from "../watch/core/types";
import { watchedPrices } from "../watchPages";
import "./WatchPrice.css";

export function PriceChoices({ choices, onPick }: { choices: readonly Choice[]; onPick(s: ShopState): void }) {
  return (
    <ul class="wd-choices" aria-label="Prices on the page">
      {choices.map((c, i) => <li key={`${i} ${c.n}`}><button type="button" onClick={() => onPick(choiceState(c))}><b class="num">{priceWords(c)}</b><span dir="auto">{choiceOf(c)}</span></button></li>)}
    </ul>
  );
}

/** Only for a price or stock that has been looked at. Says nothing while it loads, and nothing when it can't. */
export function PriceHistory({ watch }: { watch: Pick<Watch, "id" | "rule" | "lastOkAt"> }) {
  const [points, setPoints] = useState<readonly PricePoint[]>([]);
  useEffect(() => { let live = true; watchedPrices(watch.id).then((p) => { if (live) setPoints(p); }, () => {}); return () => { live = false; }; }, [watch.id]);
  return <PriceTrail points={points} until={watch.lastOkAt ?? 0} {...(watch.rule.kind === "price" && watch.rule.below !== undefined ? { target: watch.rule.below } : {})} />;
}

export function PriceTrail({ points, until, target }: { points: readonly PricePoint[]; until: number; target?: number }) {
  const [at, setAt] = useState<Step | null>(null), now = Date.now(), words = historyWords(points, now);
  if (!words.now) return null;
  const chart = chartOf(points, until, now, target);
  // Along the line; where it drops, straight down to the next price.
  const path = (steps: readonly Step[]) => steps.map((s, i) => `${i && steps[i - 1]?.x2 === s.x1 ? "L" : "M"}${s.x1} ${s.y}L${s.x2} ${s.y}`).join("");
  const last = chart?.steps.at(-1);
  const find = (e: PointerEvent) => {
    const box = (e.currentTarget as Element).getBoundingClientRect(), x = ((e.clientX - box.left) / box.width) * 100;
    setAt(chart?.steps.find((s) => x >= s.x1 && x <= s.x2) ?? null);
  };
  return (
    <section class="wd-price" aria-label="Price so far">
      <p><b class="num">{words.now}</b> <span class="muted">{at ? stepWords(at, points, now) : words.about}</span></p>
      {chart && last && <>
        <div class="wd-trail" aria-hidden="true" onPointerMove={find} onPointerLeave={() => setAt(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {chart.target !== undefined && <path class="goal" d={`M0 ${chart.target}H100`} />}
            <path d={path(chart.steps)} />
            {chart.steps.some((s) => s.out) && <path class="out" d={chart.steps.filter((s) => s.out).map((s) => `M${s.x1} ${s.y}H${s.x2}`).join("")} />}
            {at && <path class="at" d={`M${at.x1} ${at.y}H${at.x2}`} />}
          </svg>
          {/* Not in the drawing, which is stretched to the room there is: WebKit stretched a round dot in it to a diamond. */}
          <span class="now" style={{ top: `${last.y}%` }} />
          {chart.target !== undefined && <span class="goal" style={{ top: `${chart.target}%` }} data-under={chart.target < 30 ? "" : undefined}>Your target</span>}
        </div>
        {/* The same in words, for whoever does not see the line. */}
        <ul class="sr-only">{chart.steps.slice(-20).map((s) => <li key={s.from}>{stepWords(s, points, now)}</li>)}</ul>
      </>}
    </section>
  );
}
