// Graph, bars and treemap as SVG. The drawing is for the eye: every chart has a table of the same data (`toTable`) that works with
// the keyboard and a screen reader, so the SVG itself is a single labelled image.
import { cut } from "../core/cut";
import { useId, useMemo, useState } from "preact/hooks";
import { numberInFull, numbersSaid, scaleOf } from "../core/lineScale";
import { layeredLayout, squarify } from "../core/layout";
import type { ViewSpec } from "../core/views";
import type { Inspect } from "./BasicViews";

type Chart = Extract<ViewSpec, { kind: "graph" | "bars" | "treemap" | "line" }>;
type Spec<K extends Chart["kind"]> = Extract<ViewSpec, { kind: K }>;

const MAX_NODES = 300;
const NODE_W = 160;
const NODE_H = 28;
/** Edge kinds differ by dash, not by colour. */
const DASHES = ["", "6 3", "2 3", "8 3 2 3"];


/** The same data as a table view: graph edges, treemap paths and sizes, bar labels and values. */
export function toTable(spec: Chart): Extract<ViewSpec, { kind: "table" }> {
  if (spec.kind === "bars") {
    return {
      kind: "table", columns: ["Label", "Value"],
      rows: spec.items.map((i) => ({ cells: [i.label, `${i.n}${spec.unit ? ` ${spec.unit}` : ""}`], value: i.value, ...(i.tone ? { tone: i.tone, note: i.note } : {}) })),
    };
  }
  if (spec.kind === "line") {
    return {
      kind: "table", columns: ["Point", ...spec.series.map((s) => s.name)],
      rows: spec.points.map((p, i) => ({ cells: [p.label, ...spec.series.map((s) => (s.values[i] == null ? "" : `${s.values[i]}${spec.unit ? ` ${spec.unit}` : ""}`))], value: p.value })),
    };
  }
  if (spec.kind === "treemap") {
    return { kind: "table", columns: ["Path", "Size"], rows: spec.items.map((i) => ({ cells: [i.path ?? i.label, String(i.size)], value: i.value })) };
  }
  const byId = new Map(spec.nodes.map((n) => [n.id, n]));
  const linked = new Set(spec.edges.flatMap((e) => [e.from, e.to]));
  const edges = spec.edges.map((e) => {
    const [from, to] = [byId.get(e.from), byId.get(e.to)];
    return { cells: [from?.label ?? e.from, to?.label ?? e.to, e.kind ?? ""], value: { from: from?.value, to: to?.value, kind: e.kind } };
  });
  const alone = spec.nodes.filter((n) => !linked.has(n.id)).map((n) => ({ cells: [n.label, "", ""], value: n.value }));
  return { kind: "table", columns: ["From", "To", "Kind"], rows: [...edges, ...alone] };
}

/** A bar marked by a change made by talking is drawn in its tone and always carries its word after the value. */
function BarsChart({ items, unit, onInspect }: Spec<"bars"> & { onInspect: Inspect }) {
  const noteW = items.reduce((w, i) => Math.max(w, i.note ? i.note.length * 7 + 14 : 0), 0);
  const said = (n: number) => `${numberInFull(n)}${unit ? ` ${unit}` : ""}`;
  // The longest bar leaves room for its own figure, however long that is.
  const [rowH, labelW, valueW] = [24, 120, items.reduce((w, i) => Math.max(w, said(i.n).length * 7 + 14), 90) + noteW];
  const W = 330 + valueW;
  // The bars share the room from the lowest number to the highest, with zero always in it: one below zero grows to the left of it.
  const size = (n: number) => (Number.isFinite(n) ? n : 0);
  const low = items.reduce((a, i) => Math.min(a, size(i.n)), 0), high = items.reduce((a, i) => Math.max(a, size(i.n)), 0);
  // Halved, so that the two ends together are a number too.
  const room = W - labelW - valueW, across = (n: number) => (size(n) / 2 / (high / 2 - low / 2 || 1)) * room, zero = labelW - across(low);
  const top = items.reduce((a, b) => (b.n > a.n ? b : a), items[0]);
  const marked = items.filter((i) => i.note).length;
  const summary = `Bar chart, ${items.length} bars${top ? `, largest ${top.label} at ${said(top.n)}` : ""}${marked ? `, ${marked} marked` : ""}.`;
  return (
    <svg class="mo-chart" role="img" style={{ maxWidth: W * 1.2 }} aria-label={summary} viewBox={`0 0 ${W} ${Math.max(rowH, items.length * rowH)}`}>
      {items.map((it, i) => {
        const w = Math.abs(across(it.n)), left = it.n < 0 ? zero - w : zero;
        return (
          <g transform={`translate(0 ${i * rowH})`} onClick={() => onInspect(it.value, it.label)}>
            <text class="mo-svg-text" x={labelW - 8} y={16} text-anchor="end">{cut(it.label, 18)}</text>
            <rect class={`mo-bar${it.tone ? ` mo-bar-${it.tone}` : ""}`} x={left} y={5} width={w} height={14} rx={2} />
            <text class="mo-svg-text mo-num" x={left + w + 6} y={16}>
              {said(it.n)}
              {it.note && <tspan class={`mo-bar-note mo-bar-note-${it.tone ?? "warn"}`} dx={8}>{it.note}</tspan>}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** `small`: a glance under a script, lower and with fewer steps. Lines over the same points, on one scale. The nearest point follows the pointer; a press inspects it. */
function LineChart({ points, series, unit, small, onInspect }: Spec<"line"> & { small?: boolean; onInspect: Inspect }) {
  const [at, setAt] = useState<number | null>(null);
  const one = series.length === 1;
  const nameW = one ? 14 : Math.min(120, 16 + Math.max(...series.map((s) => Math.min(s.name.length, 14))) * 7);
  const [W, H, top, foot] = [560, small ? 132 : 220, 12, 24];
  const scale = useMemo(() => scaleOf(series.flatMap((s) => s.values), small ? 2 : 4), [series, small]);
  const marks = numbersSaid(scale.ticks);
  const left = 12 + Math.max(...marks.map((m) => m.length)) * 7;
  const [plotW, plotH] = [W - left - nameW, H - top - foot];
  const x = (i: number) => left + (points.length < 2 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (n: number) => top + plotH - ((n - scale.min) / (scale.max - scale.min)) * plotH;
  const path = (values: readonly (number | null)[]) => {
    let d = "", pen = false;
    values.forEach((n, i) => { if (n === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`; pen = true; });
    return d;
  };
  // The name of each line at its end, kept apart when two end close together.
  const ends = series.map((s, k) => { let i = s.values.length - 1; while (i > 0 && s.values[i] === null) i--; return { k, name: s.name, y: y(s.values[i] ?? scale.min) }; }).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { const over = ends[i - 1]; if (over && e.y - over.y < 14) e.y = over.y + 14; });
  const nearest = (e: { currentTarget: Element; clientX: number }) => {
    const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / (box.width || 1)) * W;
    return Math.max(0, Math.min(points.length - 1, Math.round(((px - left) / plotW) * (points.length - 1))));
  };
  const said = (n: number | null | undefined) => (n == null ? "none" : `${numberInFull(n)}${unit ? ` ${unit}` : ""}`);
  const first = points[0], last = points[points.length - 1], here = at === null ? undefined : points[at];
  const tip = here ? [here.label, ...series.map((s) => (one ? said(s.values[at!]) : `${s.name}  ${said(s.values[at!])}`))] : [];
  const tipW = Math.max(0, ...tip.map((t) => t.length * 6.6)) + 16, tipX = at === null ? 0 : x(at) + 10 + tipW > W ? x(at) - 10 - tipW : x(at) + 10;
  return (
    <svg class="mo-chart mo-lines" role="img" style={{ maxWidth: W * 1.2 }} viewBox={`0 0 ${W} ${H}`}
      aria-label={`Line chart, ${points.length} points${first && last ? `, ${first.label} to ${last.label}` : ""}. ${series.map((s) => `${one ? "" : `${s.name} `}from ${said(s.values[0])} to ${said(s.values[s.values.length - 1])}`).join(", ")}.`}
      onPointerMove={(e) => setAt(nearest(e))} onPointerLeave={() => setAt(null)}
      onClick={(e) => { const p = points[nearest(e)]; if (p) onInspect(p.value, p.label); }}>
      {scale.ticks.map((t, i) => <g key={t}>
        <line class={t === 0 ? "mo-base" : "mo-gridline"} x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} />
        <text class="mo-svg-text mo-num" x={left - 8} y={y(t) + 4} text-anchor="end">{marks[i]}</text>
      </g>)}
      {first && <text class="mo-svg-text mo-faint" x={left} y={H - 6}>{cut(first.label, 16)}</text>}
      {last && points.length > 1 && <text class="mo-svg-text mo-faint" x={left + plotW} y={H - 6} text-anchor="end">{cut(last.label, 16)}</text>}
      {here && <line class="mo-cross" x1={x(at!)} x2={x(at!)} y1={top} y2={top + plotH} />}
      {series.map((s, k) => <path key={s.name} class={`mo-line mo-line-${k % 3}`} d={path(s.values)} />)}
      {/* A number with none on either side has no line to be seen by. */}
      {series.flatMap((s, k) => s.values.map((n, i) => (n !== null && (at === i || (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null)
        ? <circle key={`${k}:${i}`} class={`mo-dot mo-dot-${k % 3}`} cx={x(i)} cy={y(n)} r={4} /> : null)))}
      {!one && ends.map((e) => <text key={e.name} class="mo-svg-text" x={left + plotW + 8} y={e.y + 4}>{cut(e.name, 14)}</text>)}
      {here && <g class="mo-tip" transform={`translate(${tipX} ${top})`}>
        <rect width={tipW} height={tip.length * 16 + 10} rx={6} />
        {tip.map((t, i) => <text key={i} class={`mo-svg-text${i ? " mo-tip-n" : " mo-faint"}`} x={8} y={18 + i * 16}>{t}</text>)}
      </g>}
    </svg>
  );
}

function TreemapChart({ items, onInspect }: Spec<"treemap"> & { onInspect: Inspect }) {
  const [W, H] = [420, 280];
  const rects = useMemo(() => squarify(items.map((i) => i.size), W, H), [items]);
  const total = items.reduce((s, i) => s + i.size, 0);
  return (
    <svg class="mo-chart" role="img" style={{ maxWidth: W * 1.2 }} aria-label={`Treemap, ${items.length} items, total size ${total}.`} viewBox={`0 0 ${W} ${H}`}>
      {items.map((it, i) => {
        const r = rects[i];
        if (r.w < 1 || r.h < 1) return null;
        return (
          <g onClick={() => onInspect(it.value, it.label)}>
            <rect class="mo-tile" x={r.x} y={r.y} width={r.w} height={r.h} />
            {r.h > 16 && r.w > 40 && <text class="mo-svg-text" x={r.x + 5} y={r.y + 14}>{cut(it.label, Math.floor(r.w / 7))}</text>}
            {r.h > 32 && r.w > 40 && <text class="mo-svg-text mo-faint" x={r.x + 5} y={r.y + 28}>{it.size}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function GraphChart({ nodes, edges, onInspect }: Spec<"graph"> & { onInspect: Inspect }) {
  const arrow = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const shown = useMemo(() => nodes.slice(0, MAX_NODES), [nodes]);
  const ids = useMemo(() => new Set(shown.map((n) => n.id)), [shown]);
  const drawn = useMemo(() => edges.filter((e) => ids.has(e.from) && ids.has(e.to)), [edges, ids]);
  const layout = useMemo(() => layeredLayout(shown.map((n) => n.id), drawn, { nodeW: NODE_W, nodeH: NODE_H }), [shown, drawn]);
  const kinds = [...new Set(drawn.map((e) => e.kind).filter((k): k is string => !!k))];
  const dash = (kind?: string) => DASHES[kind ? kinds.indexOf(kind) % DASHES.length : 0];
  const [pad, W, H] = [6, layout.width + 12, layout.height + 12];
  return (
    <>
      {/* A graph wider than the pane scrolls: with the keyboard on it, the arrows do that. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it */}
      <section class="mo-scroll" aria-label="Graph" tabIndex={0}>
        <svg class="mo-chart mo-graph" role="img" width={W} height={H} viewBox={`${-pad} ${-pad} ${W} ${H}`}
          aria-label={`Graph, ${nodes.length} nodes and ${edges.length} edges.`}>
          <defs>
            <marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path class="mo-arrow" d="M0 0L8 4L0 8z" /></marker>
          </defs>
          {drawn.map((e) => {
            const [a, b] = [layout.positions.get(e.from)!, layout.positions.get(e.to)!];
            const [x1, y1, x2, y2] = [a.x + NODE_W, a.y + NODE_H / 2, b.x, b.y + NODE_H / 2];
            const mid = (x1 + x2) / 2;
            return <path class="mo-edge" d={`M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} stroke-dasharray={dash(e.kind)} marker-end={`url(#${arrow})`} />;
          })}
          {shown.map((n) => {
            const p = layout.positions.get(n.id)!;
            return (
              <g transform={`translate(${p.x} ${p.y})`} onClick={() => { setSelected(n.id); onInspect(n.value, n.label); }}>
                <rect class={`mo-node${selected === n.id ? " sel" : ""}`} width={NODE_W} height={NODE_H} rx={5} />
                <text class="mo-svg-text" x={8} y={18}>{cut(n.label, 22)}</text>
              </g>
            );
          })}
        </svg>
      </section>
      {nodes.length > MAX_NODES && <p class="mo-note">Showing the first {MAX_NODES} of {nodes.length} nodes. The table lists them all.</p>}
      {kinds.length > 1 && (
        <ul class="mo-legend" aria-label="Edge kinds">
          {kinds.map((k) => (
            <li><svg width="28" height="8" aria-hidden="true"><line class="mo-edge" x1="0" y1="4" x2="28" y2="4" stroke-dasharray={dash(k)} /></svg> {k}</li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ChartView({ spec, small, onInspect }: { spec: Chart; small?: boolean; onInspect: Inspect }) {
  return spec.kind === "bars" ? <BarsChart {...spec} onInspect={onInspect} />
    : spec.kind === "line" ? <LineChart {...spec} small={small} onInspect={onInspect} />
    : spec.kind === "treemap" ? <TreemapChart {...spec} onInspect={onInspect} />
    : <GraphChart {...spec} onInspect={onInspect} />;
}
