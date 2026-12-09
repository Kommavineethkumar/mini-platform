import { useEffect, useRef, useState } from "preact/hooks";
import type { Weekly } from "./core";
import { PlainSentences } from "./PlainSentences";
import type { Sentence } from "./sentences";

export function PatternsView({weekly, sentences}: {weekly: Weekly; sentences?: Sentence[] | null}) {
  const max = Math.max(weekly.count, 1);
  const dayMax = Math.max(1, ...weekly.days.map((d) => d.hours));
  // Capital in plain sentences: the row a tapped number came from, lit until another is tapped.
  const [lit, setLit] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!lit) return;
    const el = [...(root.current?.querySelectorAll<HTMLElement>("[data-ref]") ?? [])].find((e) => e.dataset.ref === lit);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [lit]);
  const ref = (r: string) => ({ "data-ref": r, class: lit === r ? "cw-lit" : undefined });
  const split = (label: string, value: number, r: string) => <li {...ref(r)}>{label} <b>{value}</b></li>;
  const kpi = (r: string) => `kpi${lit === r ? " cw-lit" : ""}`;
  return <section class="patterns" ref={root}>
    <h2>7-Day Patterns</h2>
    {sentences && <PlainSentences sentences={sentences} onShow={setLit} />}
    <p>{weekly.recommendation}</p>
    <dl class="kpis" aria-label="This week">
      <div class={kpi("closed")} data-ref="closed"><dt class="kpi-l">Closed hours</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.count}</dd></div>
      <div class="kpi"><dt class="kpi-l">Average value</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.averageValue?.toFixed(1) ?? "—"}</dd></div>
      <div class={kpi("outputs")} data-ref="outputs"><dt class="kpi-l">Outputs</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.outputCount}</dd>{weekly.outputCount > 0 && <span class="delta up">Shipped</span>}</div>
      <div class={kpi("interruptions")} data-ref="interruptions"><dt class="kpi-l">Interruptions</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.interruptions}</dd>{weekly.interruptions > 0 && <span class="delta down">Focus lost</span>}</div>
    </dl>
    <h3>Weekly leverage</h3>
    <ul class="leverage" aria-label="Closed hours per day, and how many compound">
      {weekly.days.map((d) => {
        const name = new Date(`${d.date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
        return <li key={d.date} {...ref(`day:${d.date}`)}><span>{name}</span><progress max={dayMax} value={d.leverage} aria-label={`${name}: ${d.leverage} of ${d.hours} closed ${d.hours === 1 ? "hour" : "hours"} compound`} /><span class="cat-n">{d.hours} h</span></li>;
      })}
    </ul>
    <h3>Categories</h3>
    {Object.entries(weekly.categoryCounts).map(([k, v]) => <p key={k} data-ref={`cat:${k}`} class={`cat${lit === `cat:${k}` ? " cw-lit" : ""}`}><span>{k}</span><span class="cat-n">{v}</span><progress max={max} value={v} aria-label={`${k}: ${v} of ${weekly.count} closed hours`} /></p>)}
    <h3>Work modes</h3>
    <ul class="splits">{split("Human", weekly.modes.human, "mode:human")}{split("Agent", weekly.modes.agent, "mode:agent")}{split("Oversight", weekly.modes.oversight, "mode:oversight")}</ul>
    <h3>Time of day</h3>
    <ul class="splits">{split("Morning", weekly.timeBands.morning, "band:morning")}{split("Afternoon", weekly.timeBands.afternoon, "band:afternoon")}{split("Evening", weekly.timeBands.evening, "band:evening")}</ul>
  </section>;
}
