// Draw on the pages: what lies over one page. What was drawn shows whenever the PDF does; while drawing is on, a sheet on top takes the
// pointer. It is laid out in the page's own points and turns with the page, so nothing moves with the zoom. Two fingers move the page,
// and so does one once a pen has been used; the wheel and the middle button are left to the pages.
import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import { runsRtl } from "../fill/canvas";
import { svgPath, type Dot } from "../fill/look";
import { extent } from "../fill/items";
import { BASE, LEAD } from "../fill/text";
import type { PageBox } from "../view/layout";
import { DRAG_SLOP } from "../view/pan";
import type { DrawDesk } from "./desk";
import { strokeOf, straightened } from "./ink";
import { PAD, around, boundsOf, card, isShape, markAt, markedPages, pathOf, rubbed, said, shapeOf, within, wordsOf, type Mark, type NoteMark, type Rect, type Shape, type ShapeMark, type StrokeMark, type Tool } from "./marks";
import { sheetOf, toBox, toSheet, turnOf, type At } from "./turn";

/** Shown again whenever the desk changes. */
export function useDesk(desk: DrawDesk): DrawDesk {
  const [, tick] = useState(0);
  useEffect(() => desk.subscribe(() => tick((n) => n + 1)), [desk]);
  return desk;
}
/** How near a press has to be to a mark to mean it, and how wide the eraser is, in px on screen. */
const NEAR = 7, RUB = 9;
/** A stroke this long goes on as another, so a line drawn for minutes stays quick. */
const LONG = 4000;
type Gesture = { id: number; from: At; client: At; of: string } & (
  | { how: "ink"; kind: "pen" | "marker"; dots: Dot[]; t0: number }
  | { how: "shape"; kind: Shape; to: At; even: boolean }
  | { how: "rub"; last: At }
  | { how: "move"; marks: Mark[]; begun: boolean; id0: string; had: boolean }
  | { how: "frame"; to: At; keep: ReadonlySet<string> }
  | { how: "note"; on: string | null });

export function DrawPage({ desk, box, rotation, on, label }: { desk: DrawDesk; box: PageBox; rotation: Rotation; on: boolean; label: string }) {
  useDesk(desk);
  const n = box.page, k = box.scale, sheet = sheetOf(box, rotation), W = sheet.width * k, H = sheet.height * k;
  const root = useRef<HTMLDivElement>(null), catcher = useRef<HTMLDivElement>(null), tip = useRef<HTMLElement>(null), now = useRef<Gesture | null>(null), due = useRef(0);
  const [live, setLive] = useState<{ mark?: StrokeMark | ShapeMark; frame?: Rect } | null>(null);
  useLayoutEffect(() => { desk.sheets.set(n, { width: sheet.width, height: sheet.height }); desk.rotation = rotation; }, [desk, n, sheet.width, sheet.height, rotation]);
  useEffect(() => () => cancelAnimationFrame(due.current), []);
  useEffect(() => { if (!on) { now.current = null; setLive(null); } }, [on]);
  // The keyboard lands on what was just put on the page.
  useLayoutEffect(() => {
    const want = desk.focus && root.current?.querySelector<HTMLElement>(`[data-draw="${CSS.escape(desk.focus)}"]`);
    if (want) { desk.focus = null; want.focus({ preventScroll: true }); }
  });

  const { marks } = desk, writing = desk.typing?.page === n ? desk.typing : null, writingId = writing?.id;
  const here = useMemo(() => marks.filter((m) => m.page === n), [marks, n]);
  const ink = useMemo(() => here.filter((m) => m.kind !== "marker" && m.id !== writingId).map((m) => <Ink key={m.id} m={m} desk={desk} />), [here, writingId]);
  const wash = useMemo(() => here.filter((m) => m.kind === "marker").map((m) => <Ink key={m.id} m={m} desk={desk} />), [here]);
  const words = useMemo(() => { const [p] = markedPages(here); return p ? `Your marks on page ${label}: ${p.what}. ${here.flatMap((m) => (m.kind === "note" ? [said(m)] : [])).join(". ")}` : ""; }, [here, label]);
  if (!on && !here.length) return null;

  const turned: JSX.CSSProperties = { width: `${W}px`, height: `${H}px`, transform: turnOf(rotation, W, H) };
  const placed: JSX.CSSProperties = { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` };
  const view = { viewBox: `0 0 ${sheet.width} ${sheet.height}`, width: W, height: H } as const;
  const picked = on ? here.filter((m) => desk.chosen.has(m.id)) : [], lit = around(picked, desk.deps.measure);

  // ---------------------------------------------------------------- the pointer
  const at = (e: { clientX: number; clientY: number }): At => {
    const r = (root.current as HTMLDivElement).getBoundingClientRect();
    return toSheet((e.clientX - r.left) / (r.width || 1), (e.clientY - r.top) / (r.height || 1), rotation, sheet);
  };
  /** The page may be shown larger for a moment, while a zoom settles. */
  const zoom = () => { const w = root.current?.getBoundingClientRect().width; return w ? (w / box.w) * k : k; };
  const later = (fn: () => void) => { cancelAnimationFrame(due.current); due.current = requestAnimationFrame(fn); };
  const drop = () => { now.current = null; cancelAnimationFrame(due.current); setLive(null); };
  const inkOf = (g: Extract<Gesture, { how: "ink" }>): StrokeMark | null => {
    const { colour, width } = desk.pens[g.kind], points = strokeOf(g.dots, width, zoom(), g.kind === "marker").flat();
    return points.length ? { id: "live", kind: g.kind, page: n, colour, width, points: g.kind === "marker" ? straightened(points, width) : points } : null;
  };
  const frameOf = (a: At, b: At): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const long = (g: Gesture, e: { clientX: number; clientY: number }) => Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) > DRAG_SLOP;

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return; // the middle button moves the pages
    e.stopPropagation(); // and so does the hand tool, but not while drawing
    // The hand that holds the pen may touch first, or while it writes: it never draws and never takes the line away.
    if (e.pointerType === "pen") { desk.penSeen = true; desk.penDown = e.pointerId; if (now.current && desk.fingers.has(now.current.id)) drop(); }
    if (e.pointerType === "touch") {
      desk.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (desk.fingers.size > 1 || desk.penSeen) { if (now.current && desk.fingers.has(now.current.id)) drop(); hold(e); return; }
    }
    if (now.current) return;
    if (desk.typing) { desk.commit(); return; } // the press beside a note ends it
    hold(e);
    const from = at(e), base = { id: e.pointerId, from, client: { x: e.clientX, y: e.clientY }, of: desk.gesture() }, { tool } = desk, near = NEAR / zoom();
    if (tool === "pen" || tool === "marker") { now.current = { ...base, how: "ink", kind: tool, dots: [{ ...from, t: e.timeStamp, p: e.pressure }], t0: e.timeStamp }; draw(); }
    else if (tool === "eraser") { now.current = { ...base, how: "rub", last: from }; desk.erase(rubbed(desk.on(n), from, from, RUB / zoom(), desk.deps.measure), base.of); }
    else if (isShape(tool)) now.current = { ...base, how: "shape", kind: tool, to: from, even: e.shiftKey };
    else if (tool === "note") now.current = { ...base, how: "note", on: markAt(desk.on(n).filter((m) => m.kind === "note"), from.x, from.y, 0, desk.deps.measure)?.id ?? null };
    else {
      const hit = markAt(desk.on(n), from.x, from.y, near, desk.deps.measure), had = !!hit && desk.chosen.has(hit.id);
      if (!hit) { now.current = { ...base, how: "frame", to: from, keep: e.shiftKey ? desk.chosen : new Set() }; if (!e.shiftKey && desk.chosen.size) desk.choose([]); return; }
      if (!had) desk.choose(e.shiftKey ? [...desk.chosen, hit.id] : [hit.id]);
      now.current = { ...base, how: "move", marks: desk.picked.filter((m) => m.page === n), begun: false, id0: hit.id, had: had && e.shiftKey };
    }
  };
  const hold = (e: PointerEvent) => { try { catcher.current?.setPointerCapture(e.pointerId); } catch { /* the pointer has gone */ } };
  const draw = () => {
    const g = now.current;
    if (g?.how === "ink") { const mark = inkOf(g); setLive(mark && { mark }); }
    else if (g?.how === "shape") setLive({ mark: shapeOf(g.kind, n, desk.pens.pen, g.from, g.to, g.even) });
    else if (g?.how === "frame") setLive({ frame: frameOf(g.from, g.to) });
  };
  const move = (e: PointerEvent) => {
    const finger = desk.fingers.get(e.pointerId);
    if (finger) {
      if (desk.fingers.size > 1 || desk.penSeen) {
        const all = desk.fingers.size;
        if (now.current?.id === e.pointerId) drop(); // the second finger came down on another page
        if (desk.penDown === null) root.current?.closest(".stage")?.scrollBy((finger.x - e.clientX) / all, (finger.y - e.clientY) / all);
      }
      desk.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const el = tip.current;
    if (el && e.pointerType !== "touch") { const p = at(e); el.style.transform = `translate(${p.x * k}px, ${p.y * k}px) translate(-50%, -50%)`; el.dataset.seen = ""; }
    const g = now.current;
    if (!g || g.id !== e.pointerId) return;
    const to = at(e);
    if (g.how === "ink") {
      // A pen says more often where it is than the screen is drawn; all of it is in the line.
      const each = e.getCoalescedEvents?.() ?? [];
      for (const c of each.length ? each : [e]) g.dots.push({ ...at(c), t: c.timeStamp || e.timeStamp, p: c.pressure });
      if (g.dots.length > LONG) { desk.stroke(g.kind, n, g.dots, zoom(), g.of); g.dots = g.dots.slice(-1); }
      later(draw);
    } else if (g.how === "shape") { g.to = to; g.even = e.shiftKey; later(draw); }
    else if (g.how === "frame") { g.to = to; later(draw); }
    else if (g.how === "rub") { desk.erase(rubbed(desk.on(n), g.last, to, RUB / zoom(), desk.deps.measure), g.of); g.last = to; }
    else if (g.how === "move" && (g.begun || long(g, e))) { g.begun = true; desk.carry(g.marks, to.x - g.from.x, to.y - g.from.y, g.of); }
  };
  const up = (e: PointerEvent) => {
    desk.lift(e.pointerId);
    const g = now.current;
    if (!g || g.id !== e.pointerId) return;
    cancelAnimationFrame(due.current);
    now.current = null;
    if (g.how === "ink") desk.stroke(g.kind, n, g.dots, zoom(), g.of);
    else if (g.how === "shape") { if (long(g, e)) desk.add([shapeOf(g.kind, n, desk.pens.pen, g.from, at(e), e.shiftKey)], g.of); }
    else if (g.how === "frame") { if (long(g, e)) desk.choose([...g.keep, ...within(desk.on(n), frameOf(g.from, at(e)), desk.deps.measure).map((m) => m.id)]); }
    else if (g.how === "move") { if (!g.begun && g.had) desk.choose([...desk.chosen].filter((id) => id !== g.id0)); }
    else if (g.how === "note" && !long(g, e)) { if (g.on) desk.edit(g.on); else desk.write(n, g.from); }
    setLive(null);
  };
  /** The keyboard goes to the pages, from a field or a mark it was in. A finger's own late press does not take it from the note it just began. */
  const toPages = (e?: MouseEvent) => { e?.preventDefault(); if (!desk.typing) root.current?.closest<HTMLElement>(".stage")?.focus({ preventScroll: true }); };
  const lost = (e: PointerEvent) => { desk.lift(e.pointerId); if (now.current?.id === e.pointerId) drop(); };

  const { tool } = desk, tipWide = tool === "eraser" ? 2 * RUB : tool === "marker" ? desk.pens.marker.width * k : tool === "pen" ? Math.max(4, desk.pens.pen.width * k) : 0;
  return (
    <>
      {(wash.length > 0 || live?.mark?.kind === "marker") && (
        <div class="draw-wash" style={placed} aria-hidden="true"><svg {...view} style={turned} aria-hidden="true">{wash}{live?.mark?.kind === "marker" && <Ink m={live.mark} desk={desk} />}</svg></div>
      )}
      <div ref={root} class="draw-page" data-draw-page={n} data-on={on ? "" : undefined} data-tool={tool} style={placed}>
        {words && <p class="sr-only">{words}</p>}
        <div class="draw-sheet" style={turned}>
          <svg class="draw-ink" {...view} aria-hidden="true">
            {ink}
            {live?.mark && live.mark.kind !== "marker" && <Ink m={live.mark} desk={desk} />}
            {picked.length > 1 && picked.map((m) => <Around key={m.id} r={boundsOf(m, desk.deps.measure)} k={k} each />)}
            {lit && <Around r={lit} k={k} />}
            {live?.frame && <rect class="draw-frame" x={live.frame.x} y={live.frame.y} width={live.frame.w} height={live.frame.h} />}
          </svg>
          {on && (
            // biome-ignore lint/a11y/noStaticElementInteractions: from the keyboard, Enter puts the tool's mark on the page and each mark is a button.
            <div ref={catcher} class="draw-catch" onPointerDown={down} onMouseDown={toPages} onPointerMove={move} onPointerUp={up} onPointerCancel={lost}
              onPointerLeave={() => { if (tip.current) delete tip.current.dataset.seen; }}
              onDblClick={(e) => { const p = at(e), m = tool === "select" ? markAt(desk.on(n), p.x, p.y, NEAR / k, desk.deps.measure) : null; if (m?.kind === "note") desk.edit(m.id); }} />
          )}
          {on && tipWide > 0 && <i ref={tip} class="draw-tip" data-tool={tool} style={{ width: `${tipWide}px`, height: `${tipWide}px`, "--draw-tip": tool === "eraser" ? "transparent" : `var(--draw-${tool === "marker" ? "wash" : "ink"}-${desk.pens[tool === "marker" ? "marker" : "pen"].colour})` } as JSX.CSSProperties} aria-hidden="true" />}
          {on && tool === "select" && here.map((m) => m.id !== writingId && <Stop key={m.id} desk={desk} m={m} k={k} />)}
          {on && writing && <Writing key={writing.id} desk={desk} m={writing} k={k} />}
        </div>
        {on && lit && !live && <Acts desk={desk} picked={desk.picked} onDeleted={toPages} b={lit} at={(p) => toBox(p, rotation, sheet)} box={box} />}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- what is on the page, as it will be in the copy

const Around = ({ r, k, each }: { r: Rect; k: number; each?: boolean }) => { const p = 4 / k; return <rect class="draw-around" data-each={each ? "" : undefined} x={r.x - p} y={r.y - p} width={r.w + 2 * p} height={r.h + 2 * p} rx={3 / k} />; };
const texts = new WeakMap<Mark, string>();
function Ink({ m, desk }: { m: Mark; desk: DrawDesk }) {
  if (m.kind === "note") return <Note m={m} desk={desk} />;
  let d = texts.get(m);
  if (d === undefined) { d = svgPath(pathOf(m)); texts.set(m, d); }
  return m.kind === "pen" ? <path d={d} style={{ fill: `var(--draw-ink-${m.colour})` }} /> : <path d={d} class="draw-line" style={{ stroke: `var(--draw-${m.kind === "marker" ? "wash" : "ink"}-${m.colour})`, strokeWidth: m.width }} />;
}
function Note({ m, desk }: { m: NoteMark; desk: DrawDesk }) {
  const { measure } = desk.deps, b = boundsOf(m, measure), t = wordsOf(m), { lines } = extent(t, measure);
  return (
    <g>
      <path d={svgPath(card(b.x, b.y, b.w, b.h))} class="draw-paper" style={{ "--draw-paper": `var(--draw-wash-${m.colour})` } as JSX.CSSProperties} />
      <g class="draw-words" style={{ fontSize: `${m.width}px` }}>{lines.map((l, i) => <text key={i} x={t.x} y={t.y + (BASE + i * LEAD) * t.size} {...(runsRtl(l) ? { direction: "rtl", "text-anchor": "end" } : {})}>{l}</text>)}</g>
    </g>
  );
}

// ---------------------------------------------------------------- the keyboard's way to each mark

function Stop({ desk, m, k }: { desk: DrawDesk; m: Mark; k: number }) {
  const b = boundsOf(m, desk.deps.measure), on = desk.chosen.has(m.id);
  return <button type="button" class="draw-stop" data-draw={m.id} aria-pressed={on} aria-label={said(m)} style={{ left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px` }}
    onFocus={() => { if (!desk.chosen.has(m.id)) desk.choose([m.id]); }} onClick={() => { if (m.kind === "note") desk.edit(m.id); else desk.choose([m.id]); }} />;
}

// ---------------------------------------------------------------- writing a note

function Writing({ desk, m, k }: { desk: DrawDesk; m: NoteMark; k: number }) {
  const el: RefObject<HTMLTextAreaElement> = useRef(null), b = boundsOf(m, desk.deps.measure);
  useLayoutEffect(() => { const e = el.current; if (e) { e.focus({ preventScroll: true }); e.setSelectionRange(e.value.length, e.value.length); } }, []);
  return <textarea ref={el} dir="auto" class="draw-writing" aria-label="Note" placeholder="Write here" rows={1} spellcheck={false} value={m.text}
    style={{ left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px`, padding: `${PAD * k}px`, fontSize: `${m.width * k}px`, "--draw-paper": `var(--draw-wash-${m.colour})` } as JSX.CSSProperties}
    onPointerDown={(e) => e.stopPropagation()} onInput={(e) => desk.type(e.currentTarget.value)}
    onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest(".draw-bar, .mini-menu")) desk.commit(); }} />;
}

/** Delete, and Edit for a note: beside what is picked up, upright however the page is turned. */
function Acts({ desk, picked, onDeleted, b, at, box }: { desk: DrawDesk; picked: Mark[]; onDeleted(): void; b: Rect; at(p: At): { u: number; v: number }; box: PageBox }) {
  const p = at({ x: b.x, y: b.y }), q = at({ x: b.x + b.w, y: b.y + b.h }), left = Math.min(p.u, q.u) * box.w, top = Math.min(p.v, q.v) * box.h, foot = Math.max(p.v, q.v) * box.h, below = top < 48;
  const [one] = picked, what = picked.length === 1 && one ? said(one) : `${picked.length} marks`;
  return (
    <div class="draw-acts" role="toolbar" aria-label={`Change ${what}`} data-below={below ? "" : undefined} style={{ left: `${Math.max(4, Math.min(left, box.w - 76))}px`, top: `${below ? foot : top}px` }} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {picked.length === 1 && one?.kind === "note" && <button type="button" class="draw-act" aria-label="Edit this note" title="Edit this note" onClick={() => desk.edit(one.id)}><Icon name="edit" size={14} /></button>}
      <button type="button" class="draw-act" aria-label={picked.length === 1 ? "Delete this mark" : `Delete ${picked.length} marks`} title="Delete" onClick={() => { desk.remove(); onDeleted(); }}><Icon name="trash" size={14} /></button>
    </div>
  );
}
export const TOOL_NAMES: Record<Tool, string> = { pen: "Pen", marker: "Highlighter", eraser: "Eraser", select: "Select and move", note: "Note", line: "Line", arrow: "Arrow", box: "Box", circle: "Circle" };
