// A calm multi-series line chart drawn by hand in SVG (dataviz rules): 2 px lines, a hairline grid, an end dot with a surface
// ring, a crosshair that snaps to the nearest sample, ONE tooltip listing every series, and a keyboard path (arrow keys). Colours
// come from the --s1..--s5 slots (validated palette) in a fixed order; "Everything else" is grey. The values are always also
// available as a table (the card's "Show as table" switch).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { areaPath, linePath, nearestIndex, niceMax, places, ticks, innerH, xAt, yAt, type Box } from "../core/chart";
import { ago, clock, duration } from "../core/format";
import type { Series } from "../core/model";

export const seriesColor = (slot: number) => (slot < 0 ? "var(--series-rest)" : `var(--s${slot + 1})`);

/** A dash per slot, so two lines are told apart by their shape as well as their hue; "Everything else" is the finest dots. */
const DASH = ["", "8 4", "3 4", "10 4 2 4", "14 4"];
export const seriesDash = (slot: number): string | undefined => (slot < 0 ? "1 4" : DASH[slot % DASH.length]) || undefined;

/** The short piece of a series' own line that names it in the legend and the tooltip. */
const Key = ({ slot }: { slot: number }) => (
  <svg class="key" viewBox="0 0 26 6" width="26" height="6" aria-hidden="true"><line x1="1" x2="25" y1="3" y2="3" stroke={seriesColor(slot)} stroke-dasharray={seriesDash(slot)} /></svg>
);

interface Props {
  times: number[];
  series: Series[];
  /** Format a value for axis, legend and tooltip. */
  format: (v: number) => string;
  /** Smallest top of the axis, so an idle chart is not stretched into noise. */
  floor: number;
  /** Where the value axis ends for this highest value: `niceBytes` for memory. */
  axisEnd?: (highest: number, floor: number) => number;
  label: string;
  height?: number;
}

/** The value axis needs at least this much room on the left; wider labels ("95.4 MB") widen it (see `gutter`). */
const MIN_LEFT = 44;
const BOX = (w: number, h: number, left = MIN_LEFT): Box => ({ w, h, left, right: 14, top: 10, bottom: 24 });

/** A mark on the axis is a round number: "5%" beside "10%", not "5.0%". */
const tick = (text: string): string => text.replace(/\.0(?=\D|$)/, "");

export function LineChart({ times, series, format, floor, axisEnd = niceMax, label, height = 180 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const rectRef = useRef<{ left: number; width: number } | null>(null);
  // The sample being read, by its time: new samples push the lines along, and what a person stopped at stays the one they read.
  const [read, setRead] = useState<number | null>(null);
  const [w, setW] = useState(560);
  const cacheRect = () => {
    const r = wrap.current?.getBoundingClientRect();
    rectRef.current = r && r.width > 0 ? { left: r.left, width: r.width } : null;
  };
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      setW(Math.max(260, el.clientWidth || 560));
      rectRef.current = null;
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  // The left gutter fits the widest value label as drawn (font, text size): a fixed 44px cut "95.4 MB" to "5.4 MB".
  const [left, setLeft] = useState(MIN_LEFT);
  const n = times.length;
  const found = read === null ? -1 : times.indexOf(read), hover = found < 0 ? null : found;
  const setHover = (i: number | null) => setRead(i === null ? null : times[i] ?? null);
  const place = useMemo(() => places(times), [times]);
  const b = useMemo(() => BOX(w, height, left), [w, height, left]);
  const top = useMemo(() => {
    let maxVal = 0;
    for (const s of series) {
      for (const v of s.values) if (v !== null && v > maxVal) maxVal = v;
    }
    return axisEnd(maxVal, floor);
  }, [series, floor, axisEnd]);
  const grid = useMemo(() => ticks(top, 4), [top]);
  const at = hover ?? (n ? n - 1 : null);
  const x1 = n ? times[n - 1] : 0;
  // The two ends and the middle of the time between them. A second or two has no middle worth a label.
  const span = n > 1 ? x1 - (times[0] ?? x1) : 0;
  const xTicks = n > 1 ? [0, ...(span >= 4000 ? [0.5] : []), 1] : [];
  const area = useMemo(
    () => (series.length === 1 && series[0] ? areaPath(b, series[0].values.map((v) => v ?? 0), top, place) : null),
    [b, series, top, place],
  );
  const lines = useMemo(
    () => series.map((s) => ({ id: s.id, slot: s.slot, d: linePath(b, s.values, top, place) })),
    [b, series, top, place],
  );

  const move = (clientX: number) => {
    if (n === 0) return;
    if (!rectRef.current) cacheRect();
    const r = rectRef.current;
    if (!r || r.width <= 0) return;
    const next = nearestIndex(b, ((clientX - r.left) / r.width) * w, n, place);
    if (next !== hover) setHover(next);
  };
  // The sample the arrow keys last stopped at, in words. Set by a key only: the drawing moves on with every new sample,
  // and a value that changed with it would be read out every two seconds.
  const [stop, setStop] = useState<{ pct: number; text: string } | null>(null);
  const clearHover = () => { if (hover !== null) setHover(null); if (stop) setStop(null); };
  const key = (e: KeyboardEvent) => {
    if (n === 0) return;
    const cur = hover ?? n - 1;
    let next: number | null | undefined;
    if (e.key === "ArrowLeft") next = Math.max(0, cur - 1);
    else if (e.key === "ArrowRight") next = Math.min(n - 1, cur + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End" || e.key === "Escape") next = null;
    if (next !== undefined) {
      if (next !== hover) setHover(next);
      const i = next;
      setStop(i === null ? null : { pct: n > 1 ? Math.round((i / (n - 1)) * 100) : 100,
        text: `${clock(times[i] ?? 0)}. ${series.map((s) => { const v = s.values[i]; return `${s.name} ${v === null || v === undefined ? "not measured" : format(v)}`; }).join(", ")}` });
      e.preventDefault();
    }
  };
  useLayoutEffect(() => {
    const labels = wrap.current?.querySelectorAll<SVGTextElement>("text.axis.y") ?? [];
    let widest = 0;
    for (const t of labels) widest = Math.max(widest, typeof t.getComputedTextLength === "function" ? t.getComputedTextLength() : 0);
    const need = Math.max(MIN_LEFT, Math.ceil(widest) + 12);
    if (need !== left) setLeft(need);
  });
  const showTip = hover !== null && at !== null && n > 0;
  const tipX = at !== null && n > 0 ? xAt(b, at, n, place) : 0;

  return (
    <div class="lc" ref={wrap} onPointerEnter={cacheRect} onPointerLeave={() => { rectRef.current = null; clearHover(); }}>
      {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the arrows, Home and End step through the samples, so it is a slider, not a still image. */}
      {/* biome-ignore lint/a11y/useFocusableInteractive: it takes focus; an SVG element needs the attribute in lower case, which the check does not read. */}
      <svg viewBox={`0 0 ${w} ${height}`} width={w} height={height} role="slider" tabindex={0} aria-label={`${label}. Use the arrow keys to read each sample.`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={stop?.pct ?? 100} aria-valuetext={stop?.text ?? "Latest sample"}
        onPointerMove={(e) => move(e.clientX)} onKeyDown={key as never} onBlur={clearHover}>
        {grid.map((g, i) => (
          <g key={i}>
            <line class="grid" x1={b.left} x2={w - b.right} y1={yAt(b, g, top)} y2={yAt(b, g, top)} />
            <text class="axis y" x={b.left - 8} y={yAt(b, g, top) + 3.5} text-anchor="end">{tick(format(g))}</text>
          </g>
        ))}
        {xTicks.map((p) => (
          <text key={p} class="axis" x={b.left + p * (w - b.left - b.right)} y={height - 6} text-anchor={p === 0 ? "start" : p === 1 ? "end" : "middle"}>{p === 1 ? "now" : `${duration(Math.round((span * (1 - p)) / 1000) * 1000)} ago`}</text>
        ))}
        {area !== null && series[0] && <path class="area" d={area} fill={seriesColor(series[0].slot)} />}
        {lines.map((l) => <path key={l.id} class="line" d={l.d} stroke={seriesColor(l.slot)} stroke-dasharray={series.length > 1 ? seriesDash(l.slot) : undefined} />)}
        {n > 0 && series.map((s) => {
          const i = at ?? n - 1;
          const v = s.values[i];
          return v === null || v === undefined ? null : <circle key={s.id} class="dot" cx={xAt(b, i, n, place)} cy={yAt(b, v, top)} r={4} fill={seriesColor(s.slot)} />;
        })}
        {showTip && <line class="cross" x1={tipX} x2={tipX} y1={b.top} y2={b.top + innerH(b)} />}
      </svg>
      {showTip && at !== null && (
        <div class="tip" aria-hidden="true" style={{ left: `${Math.min(Math.max(tipX, 90), w - 90)}px` }}>
          <div class="tip-t">{clock(times[at])} · {ago(times[at], x1)}</div>
          {series.map((s) => (
            <div class="tip-r" key={s.id}>
              {series.length > 1 && <Key slot={s.slot} />}
              <b class="num">{s.values[at] === null || s.values[at] === undefined ? "–" : format(s.values[at])}</b>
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
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul class="legend" role="list" aria-label="Series">
      {series.map((s) => (
        <li key={s.id}><Key slot={s.slot} /><span>{s.name}</span><b class="num">{format(s.current)}</b></li>
      ))}
    </ul>
  );
}
