// Cover details in a PDF: what lies over one page while it is covered: the bars, and the words or the part being picked. It is laid
// out in points on a sheet that turns with the page, so nothing moves with the zoom.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import type { PageBox } from "../view/layout";
import type { Cover } from "./covers";
import type { CoverDesk } from "./desk";
import type { Rect } from "./glyphs";
import type { Word } from "./page";

/** Shown again whenever the desk changes. */
export function useDesk(desk: CoverDesk): CoverDesk {
  const [, tick] = useState(0);
  useEffect(() => desk.subscribe(() => tick((n) => n + 1)), [desk]);
  return desk;
}
type Point = { x: number; y: number };
const rectOf = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
const nameOf = (c: Cover) => (c.how === "area" ? `Covered part of page ${c.page}${c.text ? `: ${c.text.slice(0, 80)}` : ""}` : `Covered: ${c.text.slice(0, 80)}`);

export function CoverPage({ desk, box, rotation }: { desk: CoverDesk; box: PageBox; rotation: Rotation }) {
  useDesk(desk);
  const n = box.page, root = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), page = desk.pages.get(n);
  const [drag, setDrag] = useState<{ from: Point; to: Point; word: Word | null; moved: boolean } | null>(null), [over, setOver] = useState(false);
  useEffect(() => { void desk.load(n); }, [desk, n]);
  useLayoutEffect(() => {
    const want = desk.focus && sheet.current?.querySelector<HTMLElement>(`[data-cover="${CSS.escape(desk.focus)}"]`);
    if (!want) return;
    desk.focus = null;
    want.focus({ preventScroll: true });
  });
  if (!page) return null;
  const k = box.scale, W = page.width * k, H = page.height * k;
  const turn = rotation === 90 ? `translate(${H}px, 0) rotate(90deg)` : rotation === 180 ? `translate(${W}px, ${H}px) rotate(180deg)` : rotation === 270 ? `translate(0, ${W}px) rotate(270deg)` : undefined;
  /** Where a pointer is on the page, in points. */
  const point = (e: { clientX: number; clientY: number }): Point => {
    const r = (root.current as HTMLDivElement).getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    const [x, y] = rotation === 90 ? [v, 1 - u] : rotation === 180 ? [1 - u, 1 - v] : rotation === 270 ? [1 - v, u] : [u, v];
    return { x: Math.min(1, Math.max(0, x)) * page.width, y: Math.min(1, Math.max(0, y)) * page.height };
  };
  const at = (r: Rect): JSX.CSSProperties => ({ left: `${r.x * k}px`, top: `${r.y * k}px`, width: `${r.w * k}px`, height: `${r.h * k}px` });
  const words = (): Word[] => {
    if (!drag?.word) return [];
    const near = desk.wordAt(n, drag.to.x, drag.to.y) ?? [...page.words].filter((w) => w.angle === drag.word?.angle).sort((a, b) => away(a, drag.to) - away(b, drag.to))[0] ?? drag.word;
    return desk.between(n, drag.word, near);
  };
  const picked = drag?.moved && drag.word ? words() : [], part = drag?.moved && !drag.word ? rectOf(drag.from, drag.to) : null;
  const covers = desk.covers.filter((c) => c.page === n), chosen = covers.find((c) => c.id === desk.chosen), lit = desk.lit.filter((m) => m.page === n);
  const end = (e: PointerEvent) => {
    const d = drag;
    setDrag(null);
    if (!d || e.type === "pointercancel") return;
    if (!d.moved) { if (d.word) desk.coverWords(n, [d.word]); else desk.pick(null); return; }
    if (d.word) desk.coverWords(n, words()); else desk.coverArea(n, rectOf(d.from, d.to));
  };
  return (
    <div ref={root} class="cover-page" data-peek={desk.peek ? "" : undefined} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}>
      <div ref={sheet} class="cover-sheet" style={{ width: `${W}px`, height: `${H}px`, transform: turn }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the page itself, to press and drag over; from the keyboard, names are typed into the list and a part is added from the bar's menu. */}
        <div class="cover-paper" data-words={over || drag?.word ? "" : undefined}
          onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); const p = point(e); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that is gone already */ } setDrag({ from: p, to: p, word: e.shiftKey ? null : desk.wordAt(n, p.x, p.y), moved: false }); }}
          onPointerMove={(e) => { const p = point(e); if (drag) setDrag({ ...drag, to: p, moved: drag.moved || Math.hypot(p.x - drag.from.x, p.y - drag.from.y) * k > 4 }); else { const w = !!desk.wordAt(n, p.x, p.y); if (w !== over) setOver(w); } }}
          onPointerUp={end} onPointerCancel={end} />
        {lit.flatMap((m, i) => lines(m.glyphs).map((r, j) => <span key={`l${i}.${j}`} class="cover-lit" style={at(r)} aria-hidden="true" />))}
        {covers.map((c) => <Bar key={c.id} desk={desk} c={c} k={k} at={at} point={point} />)}
        {picked.map((w) => <span key={w.i} class="cover-pick" style={at(w)} aria-hidden="true" />)}
        {part && <span class="cover-part" style={at(part)} aria-hidden="true" />}
        {chosen && !drag && <Beside desk={desk} c={chosen} k={k} width={W} />}
      </div>
    </div>
  );
}
const away = (r: Rect, p: Point) => Math.max(0, r.x - p.x, p.x - r.x - r.w) + 4 * Math.max(0, r.y - p.y, p.y - r.y - r.h);
/** One box for each line of letters. */
function lines(glyphs: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const g of glyphs) { const r = out.find((o) => Math.abs(o.y - g.y) < g.h / 2 && g.x - o.x - o.w < 60); if (r) { const x = Math.min(r.x, g.x); r.w = Math.max(r.x + r.w, g.x + g.w) - x; r.x = x; } else out.push({ x: g.x, y: g.y, w: g.w, h: g.h }); }
  return out;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function Bar({ desk, c, k, at, point }: { desk: CoverDesk; c: Cover; k: number; at(r: Rect): JSX.CSSProperties; point(e: PointerEvent): Point }) {
  const move = useRef<{ from: Point; was: Rect; corner: boolean; moved: boolean } | null>(null), chosen = desk.chosen === c.id, area = c.how === "area", first = c.rects[0] as Rect;
  const start = (corner: boolean) => (e: PointerEvent) => { if (!area || e.button !== 0) return; e.stopPropagation(); move.current = { from: point(e), was: first, corner, moved: false }; try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* gone already */ } };
  const go = (e: PointerEvent) => {
    const m = move.current;
    if (!m) return;
    const p = point(e), dx = p.x - m.from.x, dy = p.y - m.from.y;
    if (!m.moved && Math.hypot(dx, dy) * k < 4) return;
    desk.reshape(c.id, m.corner ? { ...m.was, w: m.was.w + dx, h: m.was.h + dy } : { ...m.was, x: m.was.x + dx, y: m.was.y + dy }, m.moved);
    m.moved = true;
  };
  const drop = () => { const m = move.current; move.current = null; dragged.current = !!m?.moved; }, dragged = useRef(false);
  return (
    <>
      {c.rects.map((r, i) => (
        <button key={i} type="button" class="cover-bar" data-cover={i ? undefined : c.id} tabIndex={i ? -1 : 0} aria-hidden={i ? true : undefined} aria-label={nameOf(c)} aria-pressed={chosen} data-area={area ? "" : undefined} style={at(r)}
          onPointerDown={(e) => { e.stopPropagation(); start(false)(e); }} onPointerMove={go} onPointerUp={drop} onPointerCancel={drop}
          onClick={() => { if (dragged.current) { dragged.current = false; return; } desk.pick(chosen ? null : c.id); }}
          onKeyDown={(e) => {
            const by = ARROWS[e.key], step = e.altKey ? 1 : 6;
            if (e.ctrlKey || e.metaKey) return;
            if (by && area) { e.preventDefault(); e.stopPropagation(); const now = desk.covers.find((o) => o.id === c.id)?.rects[0] ?? first; desk.reshape(c.id, e.shiftKey ? { ...now, w: now.w + by[0] * step, h: now.h + by[1] * step } : { ...now, x: now.x + by[0] * step, y: now.y + by[1] * step }); }
            else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); const all = [...document.querySelectorAll<HTMLElement>("[data-cover]")], next = all[all.indexOf(e.currentTarget) + 1] ?? all[all.indexOf(e.currentTarget) - 1]; desk.focus = next?.dataset.cover ?? null; desk.uncover((o) => o.id === c.id); }
          }} />
      ))}
      {chosen && area && <span class="cover-corner" aria-hidden="true" style={{ left: `${(first.x + first.w) * k}px`, top: `${(first.y + first.h) * k}px` }} onPointerDown={start(true)} onPointerMove={go} onPointerUp={drop} onPointerCancel={drop} />}
    </>
  );
}

/** What can be done with the bar that is picked: take it off, or cover the same words everywhere else too. */
function Beside({ desk, c, k, width }: { desk: CoverDesk; c: Cover; k: number; width: number }) {
  const r = c.rects[0] as Rect, others = desk.others(c), above = r.y * k > 46, far = r.x * k > width * 0.55;
  return (
    <div class="cover-beside" role="toolbar" aria-label="This cover" data-below={above ? undefined : ""} data-end={far ? "" : undefined} style={{ left: `${(far ? r.x + r.w : r.x) * k}px`, top: `${(above ? r.y : r.y + r.h) * k}px` }} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {others.length > 0 && <button type="button" onClick={() => desk.coverName(c.text)}>{others.length === 1 ? "Cover the other one too" : `Cover the ${others.length} others too`}</button>}
      <button type="button" onClick={() => desk.uncover((o) => o.id === c.id)}><Icon name="x" size={13} />Uncover</button>
    </div>
  );
}
