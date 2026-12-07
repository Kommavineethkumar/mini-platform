import type { Weekly } from "./core";

const split = (label: string, value: number) => <li>{label} <b>{value}</b></li>;

export function PatternsView({weekly}: {weekly: Weekly}) {
  const max = Math.max(weekly.count, 1);
  const dayMax = Math.max(1, ...weekly.days.map((d) => d.hours));
  return <section class="patterns">
    <h2>7-Day Patterns</h2>
    <p>{weekly.recommendation}</p>
    <dl class="kpis" aria-label="This week">
      <div class="kpi"><dt class="kpi-l">Closed hours</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.count}</dd></div>
      <div class="kpi"><dt class="kpi-l">Average value</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.averageValue?.toFixed(1) ?? "—"}</dd></div>
      <div class="kpi"><dt class="kpi-l">Outputs</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.outputCount}</dd>{weekly.outputCount > 0 && <span class="delta up">Shipped</span>}</div>
      <div class="kpi"><dt class="kpi-l">Interruptions</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.interruptions}</dd>{weekly.interruptions > 0 && <span class="delta down">Focus lost</span>}</div>
    </dl>
    <h3>Weekly leverage</h3>
    <ul class="leverage" aria-label="Closed hours per day, and how many compound">
      {weekly.days.map((d) => {
        const name = new Date(`${d.date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
        return <li key={d.date}><span>{name}</span><progress max={dayMax} value={d.leverage} aria-label={`${name}: ${d.leverage} of ${d.hours} closed ${d.hours === 1 ? "hour" : "hours"} compound`} /><span class="cat-n">{d.hours} h</span></li>;
      })}
    </ul>
    <h3>Categories</h3>
    {Object.entries(weekly.categoryCounts).map(([k, v]) => <p class="cat" key={k}><span>{k}</span><span class="cat-n">{v}</span><progress max={max} value={v} aria-label={`${k}: ${v} of ${weekly.count} closed hours`} /></p>)}
    <h3>Work modes</h3>
    <ul class="splits">{split("Human", weekly.modes.human)}{split("Agent", weekly.modes.agent)}{split("Oversight", weekly.modes.oversight)}</ul>
    <h3>Time of day</h3>
    <ul class="splits">{split("Morning", weekly.timeBands.morning)}{split("Afternoon", weekly.timeBands.afternoon)}{split("Evening", weekly.timeBands.evening)}</ul>
  </section>;
}
