// A small line: the best set of each workout over time. The list under it on the page holds the same numbers as text, so the
// drawing is one image for a screen reader, with a sentence that says where it began and where it is.
import { useEffect, useRef, useState } from "preact/hooks";
import { dayCount, shortDate } from "./days";
import type { Chart as ChartData } from "./history";

const HEIGHT = 148, TOP = 14, BOTTOM = 24, SIDE = 8;
/** About the width of one letter of the axis, which stands beside the line and never on it. */
const LETTER = 6.4;

/** `plain`: the page says already what the line shows. */
export function Chart({ data, name, today, plain }: { data: ChartData; name: string; today: string; plain?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(560), [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(() => { if (el.clientWidth) setWidth(el.clientWidth); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const { points } = data, first = points[0], last = points[points.length - 1];
  if (!first || !last) return null;
  const from = dayCount(first.date), days = Math.max(1, dayCount(last.date) - from), values = points.map((p) => p.value), low = Math.min(...values), high = Math.max(...values), flat = low === high;
  const up = (v: number): number => { const part = flat ? 0.5 : (v - low) / (high - low); return data.lowOnTop ? 1 - part : part; };
  const marks = flat ? [low] : [high, low], room = Math.max(...marks.map((v) => data.say(v).length)) * LETTER + 12, right = Math.max(120, width - room);
  const placed = points.map((p) => ({ p, x: SIDE + ((dayCount(p.date) - from) / days) * (right - 2 * SIDE), y: TOP + (1 - up(p.value)) * (HEIGHT - TOP - BOTTOM) }));
  const shown = at === null ? null : placed[at], best = placed.reduce((a, b) => (b.y < a.y ? b : a)), base = HEIGHT - BOTTOM;
  const nearest = (x: number): number => placed.reduce((n, p, i) => (Math.abs(p.x - x) < Math.abs((placed[n]?.x ?? 0) - x) ? i : n), 0);
  const said = `${data.label} of ${name}, from ${first.text} on ${shortDate(first.date, today)} to ${last.text} on ${shortDate(last.date, today)}. The best is ${best.p.text}.`;
  return (
    <figure class="chart" aria-label={said}>
      <figcaption><span class="muted">{plain ? "" : data.label}</span><span class="num" data-now={shown ? "" : undefined}>{shown ? `${shown.p.text}, ${shortDate(shown.p.date, today)}` : ""}</span></figcaption>
      <div ref={box} class="chart-box" onPointerMove={(e) => setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setAt(null)}>
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
          {marks.map((v) => { const y = TOP + (1 - up(v)) * (HEIGHT - TOP - BOTTOM); return <g key={v}><line class="chart-grid" x1={0} x2={right} y1={y} y2={y} /><text class="chart-text" x={width} y={y} text-anchor="end" dominant-baseline="middle">{data.say(v)}</text></g>; })}
          {shown && <line class="chart-cross" x1={shown.x} x2={shown.x} y1={TOP} y2={base} />}
          <polyline class="chart-line" points={placed.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} />
          {placed.map((p, i) => (placed.length <= 24 || i === at) && <circle key={i} class="chart-dot" data-on={i === at || undefined} cx={p.x} cy={p.y} r={i === at ? 5 : 3.5} />)}
          <text class="chart-text" x={0} y={HEIGHT - 6}>{shortDate(first.date, today)}</text>
          {last.date !== first.date && <text class="chart-text" x={right} y={HEIGHT - 6} text-anchor="end">{shortDate(last.date, today)}</text>}
        </svg>
      </div>
    </figure>
  );
}
