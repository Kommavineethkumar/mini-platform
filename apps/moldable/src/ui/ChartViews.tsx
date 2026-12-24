// Graph, bars and treemap as SVG. The drawing is for the eye: every chart has a table of the same data (`toTable`) that works with
// the keyboard and a screen reader, so the SVG itself is a single labelled image.
import { useId, useMemo, useState } from "preact/hooks";
import { layeredLayout, squarify } from "../core/layout";
import type { ViewSpec } from "../core/views";
import type { Inspect } from "./BasicViews";

type Chart = Extract<ViewSpec, { kind: "graph" | "bars" | "treemap" }>;
type Spec<K extends Chart["kind"]> = Extract<ViewSpec, { kind: K }>;

const MAX_NODES = 300;
const NODE_W = 160;
const NODE_H = 28;
/** Edge kinds differ by dash, not by colour. */
const DASHES = ["", "6 3", "2 3", "8 3 2 3"];

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The same data as a table view: graph edges, treemap paths and sizes, bar labels and values. */
export function toTable(spec: Chart): Extract<ViewSpec, { kind: "table" }> {
  if (spec.kind === "bars") {
    return {
      kind: "table", columns: ["Label", "Value"],
      rows: spec.items.map((i) => ({ cells: [i.label, `${i.n}${spec.unit ? ` ${spec.unit}` : ""}`], value: i.value, ...(i.tone ? { tone: i.tone, note: i.note } : {}) })),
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
  const noteW = Math.max(0, ...items.map((i) => (i.note ? i.note.length * 7 + 14 : 0)));
  const [rowH, labelW, valueW] = [24, 120, 90 + noteW];
  const W = 330 + valueW;
  const max = Math.max(1, ...items.map((i) => i.n));
  const top = items.reduce((a, b) => (b.n > a.n ? b : a), items[0]);
  const marked = items.filter((i) => i.note).length;
  const summary = `Bar chart, ${items.length} bars${top ? `, largest ${top.label} at ${top.n}${unit ? ` ${unit}` : ""}` : ""}${marked ? `, ${marked} marked` : ""}.`;
  return (
    <svg class="mo-chart" role="img" style={{ maxWidth: W * 1.2 }} aria-label={summary} viewBox={`0 0 ${W} ${Math.max(rowH, items.length * rowH)}`}>
      {items.map((it, i) => {
        const w = (Math.max(0, it.n) / max) * (W - labelW - valueW);
        return (
          <g transform={`translate(0 ${i * rowH})`} onClick={() => onInspect(it.value, it.label)}>
            <text class="mo-svg-text" x={labelW - 8} y={16} text-anchor="end">{clip(it.label, 18)}</text>
            <rect class={`mo-bar${it.tone ? ` mo-bar-${it.tone}` : ""}`} x={labelW} y={5} width={w} height={14} rx={2} />
            <text class="mo-svg-text mo-num" x={labelW + w + 6} y={16}>
              {it.n}{unit ? ` ${unit}` : ""}
              {it.note && <tspan class={`mo-bar-note mo-bar-note-${it.tone ?? "warn"}`} dx={8}>{it.note}</tspan>}
            </text>
          </g>
        );
      })}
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
        const r = rects[i]!;
        if (r.w < 1 || r.h < 1) return null;
        return (
          <g onClick={() => onInspect(it.value, it.label)}>
            <rect class="mo-tile" x={r.x} y={r.y} width={r.w} height={r.h} />
            {r.h > 16 && r.w > 40 && <text class="mo-svg-text" x={r.x + 5} y={r.y + 14}>{clip(it.label, Math.floor(r.w / 7))}</text>}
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
                <text class="mo-svg-text" x={8} y={18}>{clip(n.label, 22)}</text>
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

export function ChartView({ spec, onInspect }: { spec: Chart; onInspect: Inspect }) {
  return spec.kind === "bars" ? <BarsChart {...spec} onInspect={onInspect} />
    : spec.kind === "treemap" ? <TreemapChart {...spec} onInspect={onInspect} />
    : <GraphChart {...spec} onInspect={onInspect} />;
}
