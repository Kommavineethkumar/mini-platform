// The links of a prototype on the board, while its panel is open: an arrow from each shape to the frame it leads to, a flag on the
// frame it starts on, and on the selected shape a round handle to drag to a frame. The lines are laid again after every paint of the
// board (`paint`), so they pan and zoom with it.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { frameAt, type Rect, type ShapeId } from "./model";
import { allLinks, arrow, linkable, screenOf, startOf, triggerWords, type Linked } from "./prototype";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";

export interface LayerHost {
  layout(): Layout; shown(): Viewport; selection: readonly ShapeId[]; readOnly: boolean;
  stage: RefObject<HTMLDivElement>;
  /** The board calls this after each paint. */
  paint: { current: () => void };
  select(id: ShapeId): void;
  link(id: ShapeId, to: ShapeId): void;
  nameOf(id: ShapeId): string;
  /** The board is being changed or moved by hand: the handle waits. */
  busy(): boolean;
}
/** As large as `.proto-handle` in prototype.css; it stands beside the shape, clear of the handles that resize it. */
const HANDLE = 22;

export function PrototypeLayer(p: LayerHost) {
  const svg = useRef<SVGSVGElement>(null), handle = useRef<HTMLButtonElement>(null), flag = useRef<HTMLSpanElement>(null), live = useRef(p);
  live.current = p;
  const [drag, setDrag] = useState<{ from: ShapeId; at: Pt; over: ShapeId | null } | null>(null), dragRef = useRef(drag);
  dragRef.current = drag;
  const w = p.layout(), links = allLinks(w).filter((l) => l.screen && !w.hidden.has(l.id)), start = startOf(w);
  const one = p.selection.length === 1 ? p.selection[0] : undefined, from = one && !p.readOnly && linkable(w, one) && !w.hidden.has(one) ? one : null;
  const paint = () => {
    const el = svg.current, h = live.current, l = h.layout(), v = h.shown();
    if (!el) return;
    const on = (b: Rect): Rect => ({ x: (b.x - v.x) * v.zoom, y: (b.y - v.y) * v.zoom, w: b.w * v.zoom, h: b.h * v.zoom });
    for (const g of el.querySelectorAll<SVGGElement>("[data-link]")) {
      const id = g.dataset.link as ShapeId, to = g.dataset.to as ShapeId, a = l.bounds(id), b = l.bounds(to);
      g.style.display = a && b ? "" : "none";
      if (!a || !b) continue;
      const line = arrow(on(a), on(b));
      for (const path of g.querySelectorAll("path[data-line]")) path.setAttribute("d", line.d);
      const { tip: t, dir: d } = line, s = 7;
      g.querySelector("path[data-tip]")?.setAttribute("d", `M${t.x} ${t.y}L${t.x - d.x * s - d.y * s * 0.62} ${t.y - d.y * s - d.x * s * 0.62}L${t.x - d.x * s + d.y * s * 0.62} ${t.y - d.y * s + d.x * s * 0.62}Z`);
      const dot = g.querySelector("circle");
      dot?.setAttribute("cx", String(line.start.x)); dot?.setAttribute("cy", String(line.start.y));
    }
    const d = dragRef.current, from = handle.current?.dataset.from as ShapeId | undefined, box = from && l.bounds(from);
    if (handle.current && box) { const b = on(box); handle.current.style.transform = `translate(${b.x + b.w + 8}px, ${b.y + b.h / 2 - HANDLE / 2}px)`; handle.current.style.visibility = h.busy() && !d ? "hidden" : ""; }
    const f = flag.current, at = f?.dataset.start && l.bounds(f.dataset.start as ShapeId);
    if (f && at) { const b = on(at); f.style.transform = `translate(${b.x}px, ${b.y - 46}px)`; }
    const draw = el.querySelector("[data-draw]"), over = el.querySelector<SVGRectElement>("[data-over]");
    if (draw && over) {
      const a = d && l.bounds(d.from), b = d?.over ? l.bounds(d.over) : undefined;
      draw.setAttribute("d", a && d ? arrow(on(a), b ? on(b) : { x: (d.at.x - v.x) * v.zoom, y: (d.at.y - v.y) * v.zoom, w: 0, h: 0 }).d : "");
      over.style.display = b ? "" : "none";
      if (b) { const o = on(b); over.setAttribute("x", String(o.x - 3)); over.setAttribute("y", String(o.y - 3)); over.setAttribute("width", String(o.w + 6)); over.setAttribute("height", String(o.h + 6)); }
    }
  };
  p.paint.current = paint;
  useEffect(() => () => { p.paint.current = () => {}; }, []);
  useLayoutEffect(paint);
  const point = (e: PointerEvent): Pt => { const r = p.stage.current?.getBoundingClientRect(), v = live.current.shown(); return { x: v.x + (e.clientX - (r?.left ?? 0)) / v.zoom, y: v.y + (e.clientY - (r?.top ?? 0)) / v.zoom }; };
  const target = (from: ShapeId, at: Pt): ShapeId | null => { const l = live.current.layout(), f = frameUnder(l, at); return f && f !== screenOf(l, from) ? f : null; };
  const picked = new Set(p.selection), lit = (l: Linked) => picked.has(l.id) || (l.screen !== null && picked.has(l.screen)) || picked.has(l.link.to as ShapeId);
  const some = links.some(lit);
  return (
    <div class="proto-layer">
      <svg ref={svg} class="proto-lines" aria-hidden="true" focusable="false">
        {links.filter((l) => w.bounds(l.link.to as ShapeId)).map((l) => (
          <g key={l.id} data-link={l.id} data-to={l.link.to} class="proto-line" data-lit={lit(l) ? "" : undefined} data-dim={some && !lit(l) ? "" : undefined}>
            <path data-line="" class="proto-reach" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); p.select(l.id); }}><title>{`${p.nameOf(l.id)} to ${p.nameOf(l.link.to as ShapeId)}: ${triggerWords(l.link).toLowerCase()}`}</title></path>
            <path data-line="" class="proto-path" /><path data-tip="" class="proto-tip" /><circle r="3.5" class="proto-dot" />
          </g>
        ))}
        <path data-draw="" class="proto-path proto-draw" /><rect data-over="" class="proto-over" rx="6" />
      </svg>
      {start && <span ref={flag} class="proto-start" data-start={start.id} data-chosen={start.chosen ? "" : undefined}><Icon name="play" size={10} />Start</span>}
      {from && (
        // Dragged with a pointer; from the keyboard the panel's "Goes to" does the same.
        <button ref={handle} type="button" class="proto-handle" tabIndex={-1} data-from={from} data-dragging={drag ? "" : undefined} aria-label="Drag to the frame this leads to" title="Drag to the frame this leads to"
          onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture?.(e.pointerId); setDrag({ from, at: point(e), over: null }); }}
          onPointerMove={(e) => { if (!dragRef.current) return; const at = point(e); setDrag({ from: dragRef.current.from, at, over: target(dragRef.current.from, at) }); }}
          onPointerUp={(e) => { const d = dragRef.current; setDrag(null); const to = d && target(d.from, point(e)); if (d && to) p.link(d.from, to); }}
          onPointerCancel={() => setDrag(null)}><Icon name="right" size={12} /></button>
      )}
    </div>
  );
}
/** The screen under a board point: the frame at the top of the board there. A linked copy of a part is one too, though nothing is dropped into it. */
export function frameUnder(l: Layout, at: Pt): ShapeId | null {
  const f = frameAt(l, at);
  if (f !== "root") return screenOf(l, f);
  return [...(l.tree.children.get("root") ?? [])].reverse().find((id) => { const b = l.bounds(id); return screenOf(l, id) === id && b && at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h; }) ?? null;
}
