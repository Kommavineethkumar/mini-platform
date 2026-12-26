// The two charts of command insights and the one of a single command's runs: plain boxes, drawn by CSS. A bar that can be pressed narrows
// everything below to it. A chart is one stop for Tab, the arrows go from bar to bar, and each bar says its own numbers.
import { useRovingGrid } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

export interface BarView {
  key: string;
  /** What it stands for ("Tue, 22 Dec") and what it says ("14 commands, 2 failed"). */
  name: string;
  says: string;
  count: number;
  failed: number;
  on: boolean;
}

export function BarChart({ title, bars, ticks, rest, onPress }: { title: string; bars: readonly BarView[]; ticks: readonly string[]; /** Said over the chart while no bar is looked at. */ rest: ComponentChildren; onPress(at: number): void }) {
  const [seen, setSeen] = useState<string | null>(null);
  const grid = useRovingGrid<HTMLDivElement>(bars.length, { columns: bars.length || 1 });
  const top = Math.max(1, ...bars.map((b) => b.count)), look = bars.find((b) => b.key === seen), any = bars.some((b) => b.on);
  return (
    <section class="ins-chart" aria-label={title}>
      <div class="ins-chart-h"><h3>{title}</h3><span class="ins-look" aria-hidden="true">{look ? <><b>{look.name}</b> {look.says}</> : rest}</span></div>
      <div class="ins-plot" data-any={any ? "" : undefined} onPointerLeave={() => setSeen(null)}>
        <span class="ins-top num" aria-hidden="true">{top}</span>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a row of bars in every browser */}
        <div {...grid.props} class="ins-bars" role="group" aria-label={`${title}. Press a bar to see only that part.`} onFocusOut={() => setSeen(null)}>
          {bars.map((b, i) => (
            <button key={b.key} type="button" class="ins-bar" data-grid-cell data-grid-focus tabIndex={grid.tabIndex(i)} aria-pressed={b.on} aria-disabled={!b.count && !b.on ? "true" : undefined} aria-label={`${b.name}: ${b.says}`}
              onPointerEnter={() => setSeen(b.key)} onFocus={() => setSeen(b.key)} onClick={() => { if (b.count || b.on) onPress(i); }}>
              <span class="ins-col" style={{ "--ins-h": b.count / top }}>
                {b.failed > 0 && <span class="ins-bad" style={{ flexGrow: b.failed }} />}
                {b.count > b.failed && <span class="ins-good" style={{ flexGrow: b.count - b.failed }} />}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div class="ins-ticks num" aria-hidden="true">{ticks.map((t, i) => <span key={`${i}-${t}`}>{t}</span>)}</div>
    </section>
  );
}

const KINDS = [{ kind: "ok", cls: "ins-good", word: "Worked" }, { kind: "failed", cls: "ins-bad", word: "Failed" }, { kind: "stopped", cls: "ins-off", word: "Stopped" }] as const;
export interface RunBar { key: string; says: string; ms: number; kind: "ok" | "failed" | "stopped" }
/** The time of each run, oldest first. The list under it has the same runs in words, so this is one picture to a screen reader. */
export function RunChart({ label, bars, usual, rest }: { label: string; bars: readonly RunBar[]; /** What is usual, as a line across. */ usual: number | null; rest: string }) {
  const [seen, setSeen] = useState<string | null>(null);
  const top = Math.max(1, ...bars.map((b) => b.ms)), look = bars.find((b) => b.key === seen);
  return (
    <div class="ins-chart">
      <div class="ins-chart-h"><h3>Time of each run</h3><span class="ins-look" aria-hidden="true">{look ? look.says : rest}</span></div>
      <div class="ins-plot" role="img" aria-label={label} onPointerLeave={() => setSeen(null)}>
        <div class="ins-bars ins-runs">
          {bars.map((b) => <span key={b.key} class="ins-bar" onPointerEnter={() => setSeen(b.key)}><span class="ins-col" style={{ "--ins-h": Math.max(0.03, b.ms / top) }}><span class={KINDS.find((k) => k.kind === b.kind)?.cls} style={{ flexGrow: 1 }} /></span></span>)}
          {usual !== null && <span class="ins-usual" style={{ "--ins-h": usual / top }} />}
        </div>
      </div>
      <div class="ins-ticks" aria-hidden="true"><span>Oldest</span><span>Newest</span></div>
      {bars.some((b) => b.kind !== "ok") && <p class="ins-key" aria-hidden="true">{KINDS.map(({ kind, cls, word }) => bars.some((b) => b.kind === kind) && <span key={kind}><i class={cls} />{word}</span>)}</p>}
    </div>
  );
}
