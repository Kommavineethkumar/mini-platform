// The drawing of a chart, and what is under the pointer or the arrow keys told in full beside it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Chart, ChartType } from "../../core/pieces/chart";
import { chartWords, drawChart, pointWords, type Role, type Shape, type Spot } from "../../core/pieces/draw";

const NONE: ReadonlySet<number> = new Set();
export const swatch = (role: Role) => <i class={`pc-dot pc-${role}`} aria-hidden="true" />;

function Drawn({ s, on, dim }: { s: Shape; on: boolean; dim: boolean }) {
  const cls = `pc-${s.role}${s.line ? " line" : ""}${s.wash ? " wash" : ""}${dim ? " dim" : ""}${on ? " on" : ""}`;
  if (s.tag === "text") return <text {...s.at} class={cls} data-i={s.i}>{s.text}</text>;
  if (s.tag === "circle") return <circle {...s.at} class={cls} data-i={s.i} />;
  if (s.tag === "line") return <line {...s.at} class={cls} />;
  return <path {...s.at} class={cls} data-i={s.i} />;
}

export function ChartPlot({ chart, type, hidden = NONE, height = 240, fill, live }: { chart: Chart; type: ChartType; hidden?: ReadonlySet<number>; height?: number; /** As tall as the place it is in. */ fill?: boolean; /** It is being written now: what comes in grows. */ live?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 640, h: height }), [at, setAt] = useState<number | null>(null), [keyed, setKeyed] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => { const w = Math.round(el.clientWidth) || 640, h = fill ? Math.max(200, Math.round(el.clientHeight) - 4) : w < 420 ? Math.min(height, 210) : height; setSize((s) => (s.w === w && s.h === h ? s : { w, h })); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [fill, height]);
  const d = useMemo(() => drawChart(chart, type, { width: size.w, height: size.h }, hidden), [chart, type, size, hidden]);
  const words = useMemo(() => chartWords(chart, type), [chart, type]);
  useEffect(() => setAt(null), [type, hidden]);
  const spot: Spot | undefined = at === null ? undefined : d.spots.find((s) => s.i === at), point = spot ? pointWords(chart, type, spot.i, hidden) : undefined;

  const over = (e: PointerEvent) => {
    const el = box.current?.querySelector("svg"), r = el?.getBoundingClientRect();
    if (!r) return;
    const x = e.clientX - r.left, y = e.clientY - r.top, own = (e.target as Element | null)?.closest?.("[data-i]")?.getAttribute("data-i");
    const found = own && d.way === "round" ? Number(own) : d.spots.find((s) => (d.way === "across" ? x >= s.x && x <= s.x + s.w : d.way === "down" ? y >= s.y && y <= s.y + s.h : x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h))?.i;
    setKeyed(false);
    setAt(found ?? null);
  };
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const last = d.spots.length - 1, now = at === null ? -1 : d.spots.findIndex((s) => s.i === at);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? Math.min(last, now + 1) : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (now < 0 ? last : Math.max(0, now - 1)) : e.key === "Home" ? 0 : e.key === "End" ? last : undefined;
    if (e.key === "Escape" && at !== null) { e.preventDefault(); e.stopPropagation(); setAt(null); return; }
    if (next === undefined || last < 0) return;
    e.preventDefault();
    e.stopPropagation();
    setKeyed(true);
    setAt(d.spots[next]?.i ?? null);
  };
  const cross = spot && d.way === "across" && (type === "lines" || type === "area");
  // Beside the group of bars it tells about, not over it.
  const right = !!spot && spot.tipX > d.width / 2, edge = !spot ? 0 : d.way === "across" && !cross ? (right ? spot.x : spot.x + spot.w) - (right ? -6 : 6) : spot.tipX;
  return (
    <div ref={box} class={`pc-plot pc-off${fill ? " fill" : ""}`} data-live={live ? "" : undefined} data-way={d.way} data-on={at !== null && !cross ? "" : undefined}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys read each point, so it has to take the keyboard */}
      <div class="pc-draw" role="img" tabIndex={0} aria-label={`${words} Use the arrow keys to hear each one.`} onKeyDown={key} onBlur={() => setAt(null)} onPointerMove={over} onPointerDown={over} onPointerLeave={() => { if (!keyed) setAt(null); }}>
        <svg width={d.width} height={d.height} viewBox={`0 0 ${d.width} ${d.height}`} aria-hidden="true" focusable="false">
          {spot && d.way !== "round" && !cross && <rect class="pc-band" x={d.way === "across" ? spot.x : 0} y={spot.y - (d.way === "across" ? 6 : 0)} width={spot.w} height={spot.h + (d.way === "across" ? 6 : 0)} rx={6} />}
          {cross && spot && <line class="pc-cross" x1={spot.tipX} x2={spot.tipX} y1={d.plot.y} y2={d.plot.y + d.plot.h} />}
          {d.shapes.map((s, k) => <Drawn key={s.i === undefined ? `${s.tag}${k}` : `${s.tag}${s.role}${s.i}${s.at["text-anchor"] ?? ""}`} s={s} on={at !== null && s.i === at} dim={at !== null && s.i !== undefined && s.i !== at && s.tag !== "text"} />)}
          {cross && d.dots?.filter((p) => p.i === at).map((p) => <circle key={p.role} class={`pc-${p.role} pc-here`} cx={p.x} cy={p.y} r={5} />)}
        </svg>
      </div>
      {spot && point && point.rows.length > 0 && (
        <div class="pc-tip" aria-hidden="true" style={{ [right ? "right" : "left"]: `${Math.max(0, (right ? size.w - edge : edge) + 12)}px`, top: `${Math.max(0, Math.min(d.height - 34 - point.rows.length * 20, d.way === "down" ? spot.y + spot.h / 2 - 16 : spot.tipY - 24))}px` }}>
          <b dir="auto">{point.label}</b>
          {point.rows.map((r) => <span key={r.name}>{swatch(r.role)}{r.name && <em dir="auto">{r.name}</em>}<strong>{r.said}</strong></span>)}
        </div>
      )}
      <span class="sr-only" role="status">{keyed && point ? `${point.label}: ${point.rows.map((r) => `${r.name} ${r.said}`.trim()).join(", ")}` : ""}</span>
    </div>
  );
}
