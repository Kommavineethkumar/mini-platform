// WidgetData, drawn natively: every kind of CONTRACT § 3.7. No HTML from widgets ever reaches the DOM (text nodes only),
// charts are SVG built by hand, numbers use tabular figures.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Pill, ago } from "@mini/kit";
import { ICONS } from "@mini/kit";
import { buildChart, nearestIndex, type Box } from "../core/chart";
import { fmtNumber, fmtShort, fmtValue } from "../core/format";
import { parseMarkdown, type Block, type Inline } from "../core/markdown";
import type { ActionRef, OpenTarget, Tint, WidgetData, WidgetItem } from "../core/types";

export interface Actions { open(t: OpenTarget): void; run(a: ActionRef): Promise<boolean> }

export const TINT_VAR: Record<Tint, string> = { accent: "var(--accent)", agent: "var(--agent)", ok: "var(--ok)", warn: "var(--warn-ink)", danger: "var(--danger)" };
const TINT_PILL: Record<Tint, "progress" | "agent" | "ok" | "warn" | "danger"> = { accent: "progress", agent: "agent", ok: "ok", warn: "warn", danger: "danger" };
export const SERIES_COLORS = ["var(--accent)", "var(--agent)", "var(--ok)", "var(--private)", "var(--progress)", "var(--warn-ink)"];

export function WidgetView({ data, act }: { data: WidgetData; act: Actions }) {
  let body: ComponentChildren;
  switch (data.kind) {
    case "metric": body = <Metric d={data} />; break;
    case "list": body = <List d={data} act={act} />; break;
    case "timeline": body = <Timeline d={data} act={act} />; break;
    case "chart": body = <Chart d={data} />; break;
    case "table": body = <TableView d={data} />; break;
    case "markdown": body = <Markdown src={data.markdown ?? ""} />; break;
    case "progress": body = <Progress d={data} />; break;
    default: body = <EmptyView d={data} act={act} />;
  }
  return (
    <div class={`wv wv-${data.kind}`}>
      <div class="wv-main">{body}</div>
      {data.footer && (data.footer.open
        ? <button type="button" class="wv-foot link" onClick={() => act.open(data.footer!.open!)}>{data.footer.text}<Icon name="right" size={12} /></button>
        : <div class="wv-foot">{data.footer.text}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- metric
function Metric({ d }: { d: WidgetData }) {
  const v = d.value;
  return (
    <div class="metric">
      <div class="m-row">
        <span class="m-val num" aria-label={`${d.title ?? ""} ${fmtValue(v)} ${d.unit ?? ""}`.trim()}>{typeof v === "number" ? fmtNumber(v) : fmtValue(v)}</span>
        {d.unit && <span class="m-unit">{d.unit}</span>}
        {d.delta && <span class={`m-delta num ${d.delta.good === false ? "bad" : d.delta.good ? "good" : ""}`}><Icon name={d.delta.value >= 0 ? "up" : "down"} size={11} stroke={1.8} />{fmtNumber(Math.abs(d.delta.value))}</span>}
      </div>
      {d.caption && <div class="m-cap">{d.caption}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- list and timeline
const iconName = (s?: string) => (s && s in ICONS ? s : undefined);

function ItemMain({ it, act, timeline }: { it: WidgetItem; act: Actions; timeline?: boolean }) {
  const inner = (
    <>
      {it.icon && iconName(it.icon)
        ? <span class="li-ic" style={it.tint ? { color: TINT_VAR[it.tint] } : undefined}><Icon name={it.icon} size={15} /></span>
        : !timeline && <span class="li-dot" style={{ background: it.tint ? TINT_VAR[it.tint] : "var(--hair2)" }} aria-hidden="true" />}
      <span class="li-tx">
        <span class="li-t">{it.title}</span>
        {it.subtitle && <span class="li-s">{it.subtitle}</span>}
      </span>
      {it.badge && <Pill kind={it.tint ? TINT_PILL[it.tint] : "neutral"}>{it.badge}</Pill>}
      {it.time !== undefined && <span class="li-time num">{ago(it.time)}</span>}
    </>
  );
  return it.open
    ? <button type="button" class="li-main" onClick={() => act.open(it.open!)} title={`Open ${it.title}`}>{inner}</button>
    : <div class="li-main static">{inner}</div>;
}

function ActionButton({ a, act }: { a: ActionRef; act: Actions }) {
  const [busy, setBusy] = useState(false);
  return <Button size="sm" disabled={busy} onClick={async () => { setBusy(true); try { await act.run(a); } finally { setBusy(false); } }}>{busy ? "Working…" : a.label}</Button>;
}

function List({ d, act }: { d: WidgetData; act: Actions }) {
  return (
    <ul class="list" role="list">
      {(d.items ?? []).map((it, i) => (
        <li class="li" key={it.id ?? `${i}-${it.title}`}>
          <ItemMain it={it} act={act} />
          {it.action && <ActionButton a={it.action} act={act} />}
        </li>
      ))}
    </ul>
  );
}

function Timeline({ d, act }: { d: WidgetData; act: Actions }) {
  return (
    <ol class="tl" role="list">
      {(d.items ?? []).map((it, i) => (
        <li class="tl-i" key={it.id ?? `${i}-${it.title}`}>
          <span class="tl-dot" style={{ background: it.tint ? TINT_VAR[it.tint] : "var(--faint)" }} aria-hidden="true" />
          <div class="tl-b"><ItemMain it={{ ...it, time: undefined }} act={act} timeline />{it.action && <ActionButton a={it.action} act={act} />}</div>
          {it.time !== undefined && <time class="tl-time num mono">{new Date(it.time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- table
function TableView({ d }: { d: WidgetData }) {
  const cols = d.columns ?? [];
  const numeric = cols.map((_, c) => (d.rows ?? []).length > 0 && (d.rows ?? []).every((r) => typeof r[c] === "number"));
  return (
    <div class="tbl-wrap">
      <table class="tbl dtbl">
        <thead><tr>{cols.map((c, i) => <th scope="col" class={numeric[i] ? "r" : ""}>{c}</th>)}</tr></thead>
        <tbody>{(d.rows ?? []).map((r) => <tr>{cols.map((_, i) => <td class={numeric[i] ? "r num" : ""} title={String(r[i] ?? "")}>{typeof r[i] === "number" ? fmtNumber(r[i] as number) : String(r[i] ?? "")}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- progress
function Progress({ d }: { d: WidgetData }) {
  const p = d.progress ?? { value: 0, max: 100 };
  const frac = Math.max(0, Math.min(1, p.max > 0 ? p.value / p.max : 0));
  return (
    <div class="prog">
      <div class="p-top"><span class="p-val num">{fmtNumber(p.value)}</span><span class="p-of">of {fmtNumber(p.max)}</span><span class="p-pct num">{Math.round(frac * 100)}%</span></div>
      <div class="p-bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.max} aria-valuenow={p.value} aria-label={p.label ?? d.title ?? "Progress"}><span style={{ width: `${frac * 100}%` }} /></div>
      {p.label && <div class="p-label">{p.label}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- empty
export function EmptyView({ d, act }: { d: WidgetData; act: Actions }) {
  const e = d.empty ?? { text: "Nothing here yet." };
  return (
    <div class="empty">
      <span class="e-ic"><Icon name="check" size={16} /></span>
      <div class="e-tx">{e.text}</div>
      {e.action && <ActionButton a={e.action} act={act} />}
    </div>
  );
}

// ---------------------------------------------------------------- markdown (text nodes only)
function Inl({ nodes }: { nodes: Inline[] }) {
  return <>{nodes.map((n) => {
    switch (n.t) {
      case "text": return n.v;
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
export function Markdown({ src }: { src: string }) {
  const blocks = useMemo(() => parseMarkdown(src), [src]);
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
  const hoverLabel = idx >= 0 && !geo.empty ? geo.lines[0].pts[idx]?.label : undefined;
  const tip = hoverLabel !== undefined ? geo.lines.map((l, si) => ({ si, p: l.pts.find((p) => p.label === hoverLabel)! })).filter((x) => x.p) : [];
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
        {kind === "bar" && geo.bars.map((b) => <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(3, b.w / 2)} fill={SERIES_COLORS[b.series % SERIES_COLORS.length]} opacity={idx >= 0 && geo.lines[0].pts[idx]?.label !== b.label ? 0.45 : 1} />)}
        {kind !== "bar" && geo.lines.map((l, si) => (
          <g>
            {kind === "area" && <path d={l.area} fill={SERIES_COLORS[si % SERIES_COLORS.length]} fill-opacity="0.14" />}
            <path d={l.d} fill="none" stroke={SERIES_COLORS[si % SERIES_COLORS.length]} stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" />
            {l.pts.length <= 24 && l.pts.map((p) => <circle cx={p.x} cy={p.y} r="2.2" fill="var(--raised)" stroke={SERIES_COLORS[si % SERIES_COLORS.length]} stroke-width="1.5" />)}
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
