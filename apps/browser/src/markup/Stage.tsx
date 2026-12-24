// Mark up a page (Labs, `labsMarkup`): the picture, its marks and the pointer. Marks are drawn as SVG from the same shapes the sent picture
// is drawn from (model.ts), each one a control the keyboard can reach. Places are page pixels everywhere; only this file turns them into
// screen pixels.
import { forwardRef } from "preact/compat";
import { useImperativeHandle, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import type { Shot } from "./live";
import { addMarks, arrowShape, BADGE, BADGE_TEXT, badgePlaces, clamp, clampPoint, covers, fitScale, HALO, handlesOf, isNoted, LINE, markFrom, meet, MIN_DRAG, moveMark, numbered, pullHandle, rectOf, replaceMark, type Doc, type Handle, type Mark, type Point, type Rect, type Tool } from "./model";

export interface StageHandle {
  /** What of the picture is in sight, and one screen pixel in page pixels. */
  view(): { view: Rect; unit: number };
  /** Drop a drag that is under way. False when there is none. */
  stop(): boolean;
  /** Scroll a mark into sight. */
  show(m: Mark): void;
}
interface Props {
  shot: Shot; doc: Doc; area: Rect; tool: Tool; picked: string | null; /** The part to keep, while the arrow keys choose it. */ part?: Rect | null; hint: string; still: boolean; narrow: boolean;
  /** Without them a box is only a ring (guide/). */
  numbers?: boolean;
  newId(): string;
  onPick(id: string | null): void;
  onChange(doc: Doc, tag?: string): void;
  onMade(id: string, noted: boolean): void;
  onRemove(id: string): void;
  onCut(cut: Rect | null): void;
}
type Drag = { pointer: number; from: Point; tag: string } & ({ kind: "draw" } | { kind: "move"; mark: Mark } | { kind: "pull"; mark: Mark; at: Handle });
let drags = 0;
/** The least a cut keeps, on each side, in screen pixels. */
const MIN_CUT = 24;

export const Stage = forwardRef<StageHandle, Props>(function Stage({ shot, doc, area, tool, picked, part, hint, still, narrow, numbers = true, newId, onPick, onChange, onMade, onRemove, onCut }, ref) {
  const box = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{ a: Point; b: Point } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => { const st = getComputedStyle(el), px = Number.parseFloat(st.paddingLeft) * 2 || 0, py = Number.parseFloat(st.paddingTop) * 2 || 0; setRoom({ w: Math.max(0, el.clientWidth - px), h: Math.max(0, el.clientHeight - py) }); };
    size();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  // While a part is being cut the whole picture is there to choose from.
  const view = tool === "cut" ? shot.area : area;
  const s = room.w && room.h ? fitScale(view, room.w, room.h, view === shot.area ? 1.25 : 1.6, narrow ? .9 : undefined) : 1, u = 1 / s;
  const x = (v: number) => (v - view.x) * s, y = (v: number) => (v - view.y) * s;

  useImperativeHandle(ref, () => ({
    view() {
      const el = box.current, p = svg.current?.getBoundingClientRect(), b = el?.getBoundingClientRect();
      const seen = p && b && meet({ x: p.left, y: p.top, w: p.width, h: p.height }, { x: b.left, y: b.top, w: b.width, h: b.height });
      return { view: seen && p ? { x: view.x + (seen.x - p.left) * u, y: view.y + (seen.y - p.top) * u, w: seen.w * u, h: seen.h * u } : view, unit: u };
    },
    stop() { if (!drag.current) return false; drag.current = null; setDraft(null); return true; },
    show(m) {
      const el = box.current;
      if (!el || el.scrollHeight <= el.clientHeight + 1) return;
      const at = m.kind === "arrow" ? { top: Math.min(m.from.y, m.to.y), low: Math.max(m.from.y, m.to.y) } : { top: m.rect.y, low: m.rect.y + m.rect.h };
      const top = y(at.top) - 40, low = y(at.low) + 40;
      if (top < el.scrollTop || low > el.scrollTop + el.clientHeight) el.scrollTo({ top: clamp((top + low) / 2 - el.clientHeight / 2, 0, el.scrollHeight), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    },
  }));

  const at = (e: PointerEvent): Point => { const r = svg.current?.getBoundingClientRect(); return { x: view.x + (e.clientX - (r?.left ?? 0)) * u, y: view.y + (e.clientY - (r?.top ?? 0)) * u }; };
  const begin = (e: PointerEvent, next: Drag) => { svg.current?.setPointerCapture?.(e.pointerId); drag.current = next; };
  const onDown = (e: PointerEvent) => {
    if (still || e.button !== 0 || drag.current) return;
    const el = e.target as Element, from = at(e), tag = `drag:${++drags}`;
    const pull = el.closest<SVGElement>("[data-handle]")?.dataset.handle as Handle | undefined, id = el.closest<SVGElement>("[data-mark]")?.dataset.mark;
    const mark = tool === "cut" ? undefined : doc.marks.find((m) => m.id === id);
    // A mark that is there is taken hold of, also with a tool in hand: drawing starts on the picture.
    if (mark && pull) { begin(e, { kind: "pull", mark, at: pull, pointer: e.pointerId, from, tag }); return; }
    if (mark) { onPick(mark.id); begin(e, { kind: "move", mark, pointer: e.pointerId, from, tag }); return; }
    if (tool === "none") { onPick(null); return; }
    begin(e, { kind: "draw", pointer: e.pointerId, from: clampPoint(from, view), tag });
    onPick(null);
    setDraft({ a: clampPoint(from, view), b: clampPoint(from, view) });
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = at(e);
    if (d.kind === "draw") { setDraft({ a: d.from, b: clampPoint(p, view) }); return; }
    if (d.kind === "move") {
      if (Math.hypot(p.x - d.from.x, p.y - d.from.y) < MIN_DRAG * .5 * u && !doc.marks.includes(d.mark)) return;
      if (Math.hypot(p.x - d.from.x, p.y - d.from.y) < MIN_DRAG * .5 * u) return;
      onChange(replaceMark(doc, moveMark(noteOf(doc, d.mark), p.x - d.from.x, p.y - d.from.y, area)), d.tag);
      return;
    }
    onChange(replaceMark(doc, pullHandle(noteOf(doc, d.mark), d.at, p, area)), d.tag);
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null; setDraft(null);
    if (d.kind !== "draw" || tool === "none") return;
    const p = clampPoint(at(e), view);
    if (tool === "cut") { const r = rectOf(d.from, p); if (r.w >= MIN_CUT * u && r.h >= MIN_CUT * u) onCut(r); return; }
    const made = markFrom(tool, newId(), d.from, p, area, u);
    if (!made) return;
    onChange(addMarks(doc, made)); onMade(made.id, isNoted(made));
  };
  const onLost = (e: PointerEvent) => { if (drag.current?.pointer === e.pointerId) { drag.current = null; setDraft(null); } };

  const list = numbered(doc, area), places = badgePlaces(list, area, u), chosen = doc.marks.find((m) => m.id === picked && tool !== "cut");
  const hidden = covers(doc).flatMap((c) => { const r = meet(c.rect, view); return r ? [{ c, r }] : []; });
  const drawn = draft && tool !== "none" && tool !== "cut" ? markFrom(tool, "draft", draft.a, draft.b, area, u) : null;
  const cutting = tool === "cut" ? (draft ? rectOf(draft.a, draft.b) : part ? meet(part, view) : doc.cut ? meet(doc.cut, view) : null) : null;
  const W = view.w * s, H = view.h * s;
  const line = (m: Mark, key: string) => {
    if (m.kind === "cover") return <g key={key}><rect class="mkp-cover" x={x(m.rect.x)} y={y(m.rect.y)} width={m.rect.w * s} height={m.rect.h * s} /><rect class="mkp-cover-edge" x={x(m.rect.x) + .5} y={y(m.rect.y) + .5} width={Math.max(0, m.rect.w * s - 1)} height={Math.max(0, m.rect.h * s - 1)} /></g>;
    if (m.kind === "box") {
      const r = { x: x(m.rect.x), y: y(m.rect.y), width: m.rect.w * s, height: m.rect.h * s, rx: 4 };
      return <g key={key}><rect class="mkp-halo" {...r} stroke-width={LINE + HALO * 2} /><rect class="mkp-line" {...r} stroke-width={LINE} /></g>;
    }
    const a = arrowShape(m.from, m.to, u), d = `M${x(m.from.x)} ${y(m.from.y)}L${x(a.end.x)} ${y(a.end.y)}`, head = a.head.map((p) => `${x(p.x)},${y(p.y)}`).join(" ");
    return <g key={key}><path class="mkp-halo" d={d} stroke-width={LINE + HALO * 2} /><polygon class="mkp-head-halo" points={head} stroke-width={HALO * 2} /><path class="mkp-line" d={d} stroke-width={LINE} /><polygon class="mkp-head" points={head} /></g>;
  };
  /** A wide unseen line to take hold of a thin one by. */
  const grip = (m: Mark) => m.kind === "arrow"
    ? <path class="mkp-grip" d={`M${x(m.from.x)} ${y(m.from.y)}L${x(m.to.x)} ${y(m.to.y)}`} stroke-width={18} />
    : <rect class="mkp-grip" data-solid={m.kind === "cover" ? "" : undefined} x={x(m.rect.x)} y={y(m.rect.y)} width={m.rect.w * s} height={m.rect.h * s} stroke-width={16} />;
  const bin = chosen ? trashPlace(chosen, x, y, W, H) : null;
  const named = (m: Mark) => { if (!numbers && m.kind !== "cover") return "The ring around what to press"; const n = list.find((l) => l.mark.id === m.id)?.n; return m.kind === "cover" ? "A covered place" : `${m.kind === "arrow" ? "Arrow" : "Box"} ${n}${m.note ? `: ${m.note}` : ""}`; };

  return (
    <div ref={box} class="mkp-stage">
      <div class="mkp-paper mini" style={{ width: W, height: H }}>
        <img src={shot.src} alt="" draggable={false} style={{ width: shot.area.w * s, height: shot.area.h * s, left: (shot.area.x - view.x) * s, top: (shot.area.y - view.y) * s }} />
        {/* biome-ignore lint/a11y/useSemanticElements: a drawing cannot be a fieldset */}
        <svg ref={svg} class="mkp-svg" data-tool={tool} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Marks on the picture"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onLost} onLostPointerCapture={onLost}>
          {hidden.map(({ c }) => line(c, c.id))}
          {tool !== "cut" && list.map(({ mark }) => line(mark, mark.id))}
          {drawn && line(drawn, "draft")}
          {tool !== "cut" && [...hidden.map((h) => h.c as Mark), ...list.map((l) => l.mark as Mark)].map((m) => (
            // biome-ignore lint/a11y/useSemanticElements: a mark in a drawing cannot be an HTML button
            <g key={m.id} data-mark={m.id} class="mkp-mark" role="button" tabIndex={still ? -1 : 0} aria-label={named(m)} aria-pressed={picked === m.id} onFocus={() => { if (!drag.current) onPick(m.id); }}>
              {grip(m)}
              {numbers && isNoted(m) && (() => {
                const p = places.get(m.id), n = list.find((l) => l.mark.id === m.id)?.n;
                return p && <g class="mkp-badge" transform={`translate(${x(p.x)} ${y(p.y)})`}><circle class="ring" r={BADGE + HALO} /><circle r={BADGE} /><text dy=".36em" font-size={BADGE_TEXT}>{n}</text></g>;
              })()}
            </g>
          ))}
          {chosen && !still && (
            <g data-mark={chosen.id}>
              {chosen.kind !== "arrow" && <rect class="mkp-frame" x={x(chosen.rect.x) - 4} y={y(chosen.rect.y) - 4} width={chosen.rect.w * s + 8} height={chosen.rect.h * s + 8} rx={6} />}
              {handlesOf(chosen).map((h) => {
                // The number sits on this corner or end: a ring around it says it can be taken hold of, and the number stays readable.
                const on = numbers && isNoted(chosen) && (h.at === "nw" || h.at === "from") ? places.get(chosen.id) : undefined;
                const near = on && Math.hypot(on.x - h.x, on.y - h.y) < BADGE * u;
                return <g key={h.at} class="mkp-handle" data-handle={h.at} transform={near ? `translate(${x(on.x)} ${y(on.y)})` : `translate(${x(h.x)} ${y(h.y)})`}><circle class="hit" r={near ? BADGE + 6 : 13} />{near ? <circle class="ring" r={BADGE + HALO + 2} /> : <circle r={5} />}</g>;
              })}
            </g>
          )}
          {tool === "cut" && cutting && <path class="mkp-dim" fill-rule="evenodd" d={`M0 0H${W}V${H}H0ZM${x(cutting.x)} ${y(cutting.y)}h${cutting.w * s}v${cutting.h * s}h${-cutting.w * s}Z`} />}
          {tool === "cut" && cutting && <rect class="mkp-cut" x={x(cutting.x)} y={y(cutting.y)} width={cutting.w * s} height={cutting.h * s} />}
        </svg>
        {bin && chosen && !still && !draft && <div class="mkp-bin" style={bin}><IconButton icon="trash" size={14} label={chosen.kind === "cover" ? "Uncover this place" : numbers ? "Remove this mark" : "Remove the ring"} onClick={() => onRemove(chosen.id)} /></div>}
      </div>
      {hint && !draft && !picked && (
        <div class="mkp-hint">
          <span class="chip">{hint}</span>
          {tool === "cut" && doc.cut && <Button size="sm" onClick={() => onCut(null)}>Use the whole picture</Button>}
        </div>
      )}
    </div>
  );
});

/** A drag starts from the mark as it was, but keeps the words it has now. */
const noteOf = (doc: Doc, m: Mark): Mark => { const now = doc.marks.find((q) => q.id === m.id); return now && isNoted(now) && isNoted(m) ? { ...m, note: now.note } : m; };
/** The remove button sits by the mark's top right corner, always on the picture. */
function trashPlace(m: Mark, x: (v: number) => number, y: (v: number) => number, W: number, H: number) {
  const right = m.kind === "arrow" ? Math.max(x(m.from.x), x(m.to.x)) : x(m.rect.x + m.rect.w), top = m.kind === "arrow" ? Math.min(y(m.from.y), y(m.to.y)) : y(m.rect.y);
  return { left: clamp(right + 12, 0, W - 30), top: clamp(top - 34, 0, H - 30) };
}
