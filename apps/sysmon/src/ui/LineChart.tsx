// A calm multi-series line chart drawn by hand in SVG (dataviz rules): 2 px lines, a hairline grid, an end dot with a surface
// ring, a crosshair that snaps to the nearest sample, ONE tooltip listing every series, and a keyboard path (arrow keys). Colours
// come from the --s1..--s5 slots (validated palette) in a fixed order; "Everything else" is grey. The values are always also
// available as a table (the card's "Show as table" switch).
import { useRef, useState } from "preact/hooks";
import { areaPath, linePath, nearestIndex, niceMax, ticks, innerH, xAt, yAt, type Box } from "../core/chart";
import { ago, clock } from "../core/format";
import type { Series } from "../core/model";

export const seriesColor = (slot: number) => (slot < 0 ? "var(--series-rest)" : `var(--s${slot + 1})`);

interface Props {
  times: number[];
  series: Series[];
  /** Format a value for axis, legend and tooltip. */
  format: (v: number) => string;
  /** Smallest top of the axis, so an idle chart is not stretched into noise. */
  floor: number;
  label: string;
  height?: number;
}

const BOX = (w: number, h: number): Box => ({ w, h, left: 44, right: 14, top: 10, bottom: 24 });

export function LineChart({ times, series, format, floor, label, height = 180 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [w, setW] = useState(560);
  const measured = useRef(false);
  const ref = (el: HTMLDivElement | null) => {
    (wrap as { current: HTMLDivElement | null }).current = el;
    if (el && !measured.current) {
      measured.current = true;
      setW(Math.max(260, el.clientWidth || 560));
      if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => setW(Math.max(260, el.clientWidth || 560))).observe(el);
    }
  };
  const n = times.length;
  const b = BOX(w, height);
  const top = niceMax(Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0))), floor);
  const grid = ticks(top, 4);
  const at = hover ?? (n ? n - 1 : null);
  const x0 = n ? times[0]! : 0, x1 = n ? times[n - 1]! : 0;
  // Two points have no middle: without the dedupe the first label was drawn twice, on top of itself.
  const xTicks = n > 1 ? [...new Set([0, Math.floor((n - 1) / 2), n - 1])] : [];

  const move = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    setHover(nearestIndex(b, ((clientX - r.left) / r.width) * w, n));
  };
  const key = (e: KeyboardEvent) => {
    if (n === 0) return;
    const cur = hover ?? n - 1;
    if (e.key === "ArrowLeft") { setHover(Math.max(0, cur - 1)); e.preventDefault(); }
    else if (e.key === "ArrowRight") { setHover(Math.min(n - 1, cur + 1)); e.preventDefault(); }
    else if (e.key === "Home") { setHover(0); e.preventDefault(); }
    else if (e.key === "End" || e.key === "Escape") { setHover(null); e.preventDefault(); }
  };
  const showTip = hover !== null && at !== null && n > 0;
  const tipX = at !== null && n > 0 ? xAt(b, at, n) : 0;

  return (
    <div class="lc" ref={ref} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${w} ${height}`} width={w} height={height} role="img" tabIndex={0} aria-label={`${label}. Use the arrow keys to read each sample.`}
        onPointerMove={(e) => move(e.clientX)} onKeyDown={key as never} onBlur={() => setHover(null)}>
        {grid.map((g, i) => (
          <g key={i}>
            <line class="grid" x1={b.left} x2={w - b.right} y1={yAt(b, g, top)} y2={yAt(b, g, top)} />
            <text class="axis" x={b.left - 8} y={yAt(b, g, top) + 3.5} text-anchor="end">{format(g)}</text>
          </g>
        ))}
        {xTicks.map((i, k) => (
          <text key={i} class="axis" x={xAt(b, i, n)} y={height - 6} text-anchor={k === 0 ? "start" : k === xTicks.length - 1 ? "end" : "middle"}>{k === xTicks.length - 1 ? "now" : ago(times[i]!, x1)}</text>
        ))}
        {series.length === 1 && series[0] && <path class="area" d={areaPath(b, series[0].values.map((v) => v ?? 0), top)} fill={seriesColor(series[0].slot)} />}
        {series.map((s) => <path key={s.id} class="line" d={linePath(b, s.values, top)} stroke={seriesColor(s.slot)} />)}
        {n > 0 && series.map((s) => {
          const i = at ?? n - 1;
          const v = s.values[i];
          return v === null || v === undefined ? null : <circle key={s.id} class="dot" cx={xAt(b, i, n)} cy={yAt(b, v, top)} r={4} fill={seriesColor(s.slot)} />;
        })}
        {showTip && <line class="cross" x1={tipX} x2={tipX} y1={b.top} y2={b.top + innerH(b)} />}
      </svg>
      {showTip && at !== null && (
        <div class="tip" role="status" style={{ left: `${Math.min(Math.max(tipX, 90), w - 90)}px` }}>
          <div class="tip-t">{clock(times[at]!)} · {ago(times[at]!, x1)}</div>
          {series.map((s) => (
            <div class="tip-r" key={s.id}>
              <i class="key" style={{ background: seriesColor(s.slot) }} />
              <b class="num">{s.values[at] === null || s.values[at] === undefined ? "–" : format(s.values[at]!)}</b>
              <span class="muted">{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The legend: a line key, the name, and the value now. Always shown for two or more series. */
export function Legend({ series, format }: { series: Series[]; format: (v: number) => string }) {
  if (series.length < 2) return null;
  return (
    <ul class="legend" aria-label="Series">
      {series.map((s) => (
        <li key={s.id}><i class="key" style={{ background: seriesColor(s.slot) }} /><span>{s.name}</span><b class="num">{format(s.current)}</b></li>
      ))}
    </ul>
  );
}
