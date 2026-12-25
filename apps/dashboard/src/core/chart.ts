// Chart geometry for the hand-drawn SVG charts: scales, ticks, line/area/bar shapes. No DOM, no library.
import { fmtX, niceTicks } from "./format";
import type { WidgetData } from "./types";

export interface Box { w: number; h: number; left: number; right: number; top: number; bottom: number }
export interface Pt { x: number; y: number; label: string; value: number; series: number }
export interface Bar { /** Where its point stands on the axis: the same for every series. */ at: number; x: number; y: number; w: number; h: number; label: string; value: number; series: number }
export interface ChartGeo {
  labels: string[]; ticks: { value: number; y: number }[]; xTicks: { label: string; x: number }[];
  lines: { name: string; d: string; area: string; pts: Pt[] }[]; bars: Bar[]; baseline: number; empty: boolean;
}

/** x labels in first-seen order across all series; every series is placed on that shared axis. */
export function sharedLabels(series: NonNullable<WidgetData["series"]>): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const s of series) for (const [x] of s.points) { const k = String(x); if (!seen.has(k)) seen.set(k, fmtX(x)); }
  return [...seen].map(([key, label]) => ({ key, label }));
}

const r = (n: number) => Math.round(n * 100) / 100;

export function buildChart(series: NonNullable<WidgetData["series"]>, kind: "line" | "bar" | "area", box: Box): ChartGeo {
  const labels = sharedLabels(series);
  const n = labels.length;
  const pw = Math.max(1, box.w - box.left - box.right), ph = Math.max(1, box.h - box.top - box.bottom);
  const empty: ChartGeo = { labels: [], ticks: [], xTicks: [], lines: [], bars: [], baseline: box.top + ph, empty: true };
  if (!n) return empty;
  let min = Infinity, max = -Infinity;
  for (const s of series) for (const [, y] of s.points) { if (y < min) min = y; if (y > max) max = y; }
  if (kind !== "line") { min = Math.min(0, min); max = Math.max(0, max); } else if (min > 0 && min / max < 0.5) min = 0;
  const ticks = niceTicks(min, max, Math.max(2, Math.min(5, Math.round(ph / 38))));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const yOf = (v: number) => box.top + ph - ((v - lo) / (hi - lo || 1)) * ph;
  const slot = pw / n;
  const xOf = (i: number) => (kind === "bar" ? box.left + slot * (i + 0.5) : n === 1 ? box.left + pw / 2 : box.left + (pw * i) / (n - 1));
  const baseline = yOf(Math.max(lo, Math.min(hi, 0)));
  const index = new Map(labels.map((l, i) => [l.key, i]));
  const lines: ChartGeo["lines"] = [];
  const bars: Bar[] = [];
  series.forEach((s, si) => {
    const pts: Pt[] = s.points.map(([x, y]) => ({ x: r(xOf(index.get(String(x))!)), y: r(yOf(y)), label: labels[index.get(String(x))!].label, value: y, series: si }));
    pts.sort((a, b) => a.x - b.x);
    if (kind === "bar") {
      const group = Math.min(slot * 0.74, 56), bw = group / series.length;
      for (const p of pts) {
        const x = p.x - group / 2 + si * bw;
        const top = Math.min(p.y, baseline), h = Math.max(1, Math.abs(baseline - p.y));
        bars.push({ at: p.x, x: r(x + 0.5), y: r(top), w: r(Math.max(2, bw - 1)), h: r(h), label: p.label, value: p.value, series: si });
      }
      lines.push({ name: s.name, d: "", area: "", pts });
      return;
    }
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
    const area = pts.length ? `${d} L${pts[pts.length - 1].x} ${r(baseline)} L${pts[0].x} ${r(baseline)} Z` : "";
    lines.push({ name: s.name, d, area, pts });
  });
  // At most 7 x labels, as many as their words leave room for, always with the first and last: a week shows its seven days. Where some
  // are left out they are the same step apart when a step fits, and spread as evenly as they can be when none does.
  const widest = labels.reduce((m, l) => Math.max(m, l.label.length), 1) * 6 + 14;
  const want = Math.max(2, Math.min(n <= 7 ? 7 : 6, Math.floor(pw / widest)));
  let step = 1;
  while (step < n - 1 && ((n - 1) % step || (n - 1) / step + 1 > want)) step++;
  const even = n <= 2 || (n - 1) / step >= 2 || want === 2;
  const picks = even ? Array.from({ length: Math.round((n - 1) / step) + 1 }, (_, k) => k * step)
    : [...new Set(Array.from({ length: want }, (_, k) => Math.round((k * (n - 1)) / (want - 1))))];
  const xTicks = picks.map((i) => ({ label: labels[i].label, x: r(xOf(i)) }));
  return { labels: labels.map((l) => l.label), ticks: ticks.map((v) => ({ value: v, y: r(yOf(v)) })), xTicks, lines, bars, baseline: r(baseline), empty: false };
}

/** The data point nearest to an x position, per shared label (for the hover tooltip). */
export function nearestIndex(geo: ChartGeo, x: number): number {
  const ref = geo.lines[0]?.pts;
  if (!ref?.length) return -1;
  let best = 0, bd = Infinity;
  ref.forEach((p, i) => { const d = Math.abs(p.x - x); if (d < bd) { bd = d; best = i; } });
  return best;
}
