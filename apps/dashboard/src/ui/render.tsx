// WidgetData, drawn natively: every kind of CONTRACT § 3.7, by the kit's shared widget system (`@mini/kit` widgets.tsx), the same one
// the shell uses. This file only adds the Dashboard's richer drawings: the interactive SVG chart and the safe Markdown reader.
// No HTML from widgets ever reaches the DOM (text nodes only), charts are SVG built by hand, numbers use tabular figures.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { WidgetBody, type WgActions, type WgData, type WgSize, type WgSlots } from "@mini/kit";
import { buildChart, nearestIndex, type Box } from "../core/chart";
import { fmtNumber, fmtShort } from "../core/format";
import { parseInline, parseMarkdown, type Block, type Inline } from "../core/markdown";
import type { ActionRef, OpenTarget, WidgetData } from "../core/types";

export interface Actions { open(t: OpenTarget): void; run(a: ActionRef): Promise<boolean>; /** Several at once: why each was not done, or null. */ runMany?(list: ActionRef[]): Promise<(string | null)[]> }

export const SERIES_COLORS = ["var(--wg-accent, var(--accent))", "var(--agent)", "var(--ok)", "var(--private)", "var(--progress)", "var(--warn-ink)"];

/** The kit's action shape over the Dashboard's. */
export const kitActions = (act: Actions): WgActions => ({ open: (t) => act.open(t), run: (a) => act.run(a as ActionRef), runMany: act.runMany && ((list) => act.runMany?.(list as ActionRef[]) ?? Promise.resolve([])) });
/** The Dashboard's richer chart (hover, axes, legend) and Markdown (links, lists) plugged into the kit's bodies. */
export const DASH_SLOTS: WgSlots = { chart: (d) => <Chart d={d as WidgetData} />, markdown: (src) => <Markdown src={src} /> };

/** One pane with the whole widget (a sheet, a test, a redacted body that is drawn as usual). */
export function WidgetView({ data, act, size }: { data: WidgetData; act: Actions; size?: WgSize }): ComponentChildren {
  return <WidgetBody data={data as WgData} size={size} act={kitActions(act)} slots={DASH_SLOTS} />;
}

// ---------------------------------------------------------------- markdown (text nodes only)
function Inl({ nodes }: { nodes: Inline[] }) {
  return <>{nodes.map((n) => {
    switch (n.t) {
      case "text": return n.v;
      case "br": return <br />;
      case "strong": return <strong><Inl nodes={n.c} /></strong>;
      case "em": return <em><Inl nodes={n.c} /></em>;
      case "code": return <code class="mono">{n.v}</code>;
      case "link": return <a href={n.href} target="_blank" rel="noopener noreferrer"><Inl nodes={n.c} /></a>;
    }
  })}</>;
}
function Blk({ b }: { b: Block }) {
  switch (b.t) {
    case "h": return b.level === 1 ? <h3><Inl nodes={b.c} /></h3> : b.level === 2 ? <h4><Inl nodes={b.c} /></h4> : <h5><Inl nodes={b.c} /></h5>;
    case "p": return <p><Inl nodes={b.c} /></p>;
    case "ul": return <ul>{b.items.map((i) => <li><Inl nodes={i} /></li>)}</ul>;
    case "ol": return <ol>{b.items.map((i) => <li><Inl nodes={i} /></li>)}</ol>;
    case "quote": return <blockquote><Inl nodes={b.c} /></blockquote>;
    case "code": return <pre class="mono">{b.v}</pre>;
    case "hr": return <hr />;
  }
}
/** One line of Markdown: bold, code and links, as text nodes. */
export function InlineText({ src }: { src: string }) { return <Inl nodes={useMemo(() => parseInline(src), [src])} />; }
export function Markdown({ src, breaks }: { src: string; breaks?: boolean }) {
  const blocks = useMemo(() => parseMarkdown(src, breaks), [src, breaks]);
  return <div class="md">{blocks.map((b) => <Blk b={b} />)}</div>;
}

// ---------------------------------------------------------------- chart (SVG by hand)
function useSize<T extends HTMLElement>(): [import("preact").RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    let raf = 0;
    const read = () => { raf = 0; const r = el.getBoundingClientRect(); setSize((s) => (Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: Math.round(r.width), h: Math.round(r.height) })); };
    read();
    const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(read); });
    ro.observe(el);
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);
  return [ref, size];
}

export function Chart({ d }: { d: WidgetData }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number>(-1);
  const series = d.series ?? [];
  const kind = d.chart ?? "line";
  const w = size.w || 280, h = size.h || 130;
  const box: Box = { w, h, left: 34, right: 8, top: 8, bottom: 20 };
  const geo = useMemo(() => buildChart(series, kind, box), [series, kind, w, h]);
  const total = series.reduce((n, s) => n + s.points.length, 0);
  const all = series.flatMap((s) => s.points.map((p) => p[1]));
  const summary = `${kind} chart${series.length === 1 && series[0].name ? ` of ${series[0].name}` : ""}, ${total} points, from ${fmtNumber(Math.min(...all))} to ${fmtNumber(Math.max(...all))}`;
  const idx = hover;
  // By its place: several points can have the same words, as those of one day do.
  const over = idx >= 0 && !geo.empty ? geo.lines[0].pts[idx]?.x : undefined;
  const tip = over !== undefined ? geo.lines.map((l, si) => ({ si, p: l.pts.find((p) => p.x === over)! })).filter((x) => x.p) : [];
  const pointerMove = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    setHover(nearestIndex(geo, e.clientX - r.left));
  };
  return (
    <div class="chart" ref={ref}>
      {series.length > 1 && <div class="legend">{series.map((s, i) => <span><i style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />{s.name || `Series ${i + 1}`}</span>)}</div>}
      <svg width={w} height={h} role="img" aria-label={summary} onPointerMove={pointerMove} onPointerLeave={() => setHover(-1)}>
        <title>{summary}</title>
        {geo.ticks.map((t) => <g><line x1={box.left} x2={w - box.right} y1={t.y} y2={t.y} class="gl" /><text x={box.left - 6} y={t.y + 3.5} class="ax num" text-anchor="end">{fmtShort(t.value)}</text></g>)}
        {geo.xTicks.map((t, i) => <text x={t.x} y={h - 5} class="ax num" text-anchor={i === 0 && kind !== "bar" ? "start" : i === geo.xTicks.length - 1 && kind !== "bar" ? "end" : "middle"}>{t.label}</text>)}
        {kind === "bar" && geo.bars.map((b) => <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(3, b.w / 2)} fill={SERIES_COLORS[b.series % SERIES_COLORS.length]} opacity={over !== undefined && b.at !== over ? 0.45 : 1} />)}
        {kind !== "bar" && geo.lines.map((l, si) => (
          <g>
            {kind === "area" && <path d={l.area} fill={SERIES_COLORS[si % SERIES_COLORS.length]} fill-opacity="0.14" />}
            <path d={l.d} fill="none" stroke={SERIES_COLORS[si % SERIES_COLORS.length]} stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" />
            {l.pts.length <= 24 && l.pts.map((p) => <circle cx={p.x} cy={p.y} r="2.2" fill="var(--wg-solid-pane, var(--raised))" stroke={SERIES_COLORS[si % SERIES_COLORS.length]} stroke-width="1.5" />)}
          </g>
        ))}
        {idx >= 0 && !geo.empty && <line x1={geo.lines[0].pts[idx].x} x2={geo.lines[0].pts[idx].x} y1={box.top} y2={geo.baseline} class="cursor" />}
      </svg>
      {tip.length > 0 && (
        <div class="tip num" style={{ left: Math.min(Math.max(tip[0].p.x, 60), w - 60), top: Math.max(0, Math.min(...tip.map((t) => t.p.y)) - 6) }} role="status">
          <b>{tip[0].p.label}</b>
          {tip.map(({ si, p }) => <span><i style={{ background: SERIES_COLORS[si % SERIES_COLORS.length] }} />{series.length > 1 ? `${geo.lines[si].name || `Series ${si + 1}`}: ` : ""}{fmtNumber(p.value)}</span>)}
        </div>
      )}
    </div>
  );
}
