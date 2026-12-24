// "Cut out a figure" (Labs, `labsCutOut`): what lies over one drawn page while the tool is on. A veil of the page's own paper lets
// the words step back and leaves the figures clear, each with a dashed cut line; a drag draws a line of one's own. Boxes are kept as
// parts of the page (box.ts) and drawn in percent, so nothing here is measured again at another zoom.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import type { PdfDocument } from "../pdf";
import { DRAG_SLOP } from "../view/pan";
import type { DrawnPage } from "../view/PageView";
import { between, drawn, LEAST, meant, moved, pulled, shared, undrawn, type Box, type Grip } from "./box";
import type { Figure } from "./figures";
import { figuresOn } from "./look";

export interface Frame { page: number; box: Box; caption: string; /** Placed from the keyboard: its button takes the focus. */ keyed?: true }
export interface CutTool {
  on: boolean;
  doc: PdfDocument;
  rotation: Rotation;
  frame: Frame | null;
  /** Where a piece was just lifted off. */
  gone: { page: number; box: Box } | null;
  /** The fingers on the pages: with two of them they are moved, not cut. */
  fingers: Map<number, { x: number; y: number }>;
  setFrame(frame: Frame | null): void;
  take(piece: Frame): void;
}

export const Scissors = ({ size = 14 }: { size?: number }) => (
  <svg class="cut-scissors" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="4" cy="4" r="2" /><circle cx="4" cy="12" r="2" /><path d="M5.6 5.2 14 12.6M5.6 10.8 14 3.4" />
  </svg>
);

const REST_MS = 120;
const pct = (n: number) => `${n * 100}%`;
export const place = (b: Box) => ({ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
const GRIPS: readonly Grip[] = ([-1, 0, 1] as const).flatMap((y) => ([-1, 0, 1] as const).flatMap((x) => (x || y ? [{ x, y }] : [])));
const said = (caption: string) => (caption.length > 90 ? `${caption.slice(0, 90)}…` : caption);

interface Drag { id: number; from: { x: number; y: number }; client: { x: number; y: number }; was: Box | null; grip: Grip | null; begun: boolean }

export function CutPage({ tool, page, label }: { tool: CutTool; page: DrawnPage; label: string }) {
  const { on, doc, rotation, frame, gone } = tool, n = page.page;
  const [figures, setFigures] = useState<Figure[]>([]);
  /** The line while it is being drawn or moved, as the page is drawn now, and the corner the pointer has. */
  const [live, setLive] = useState<{ box: Box; right: boolean; low: boolean } | null>(null);
  const sheet = useRef<HTMLDivElement>(null), cut = useRef<HTMLButtonElement>(null), drag = useRef<Drag | null>(null), dragged = useRef(false);
  const mine = frame?.page === n ? frame : null, line = live?.box ?? (mine && drawn(mine.box, rotation));

  useEffect(() => {
    if (!on) { setFigures([]); setLive(null); drag.current = null; return; }
    let stop = false;
    const t = setTimeout(() => { figuresOn(doc, n, page.el(), rotation).then((found) => { if (!stop) setFigures(found); }, () => { /* a page that cannot be read offers nothing: a line can still be drawn */ }); }, REST_MS);
    return () => { stop = true; clearTimeout(t); };
  }, [on, doc, n, rotation]);
  useEffect(() => { if (mine?.keyed) cut.current?.focus(); }, [mine]);

  const size = () => { const r = sheet.current?.getBoundingClientRect(); return { left: r?.left ?? 0, top: r?.top ?? 0, w: r?.width || 1, h: r?.height || 1 }; };
  const at = (e: PointerEvent) => { const r = size(); return { x: (e.clientX - r.left) / r.w, y: (e.clientY - r.top) / r.h }; };
  const letGo = () => { drag.current = null; setLive(null); };

  const down = (e: PointerEvent) => {
    dragged.current = false;
    if (e.button !== 0) return;
    e.stopPropagation(); // the hand tool leaves this press to the scissors
    if (e.pointerType === "touch") tool.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tool.fingers.size > 1) { letGo(); return; }
    const on = e.target as HTMLElement;
    if (on.closest(".cut-do")) return;
    const held = on.closest<HTMLElement>("[data-grip]")?.dataset.grip?.split(",").map(Number), box = mine && on.closest(".cut-frame") ? drawn(mine.box, rotation) : null;
    drag.current = { id: e.pointerId, from: at(e), client: { x: e.clientX, y: e.clientY }, was: box, grip: box && held ? { x: held[0], y: held[1] } as Grip : null, begun: false };
  };
  const shape = (d: Drag, to: { x: number; y: number }): Box => {
    const { w, h } = size(), dx = to.x - d.from.x, dy = to.y - d.from.y;
    return !d.was ? between(d.from, to) : d.grip ? pulled(d.was, d.grip, dx, dy, { w: LEAST / w, h: LEAST / h }) : moved(d.was, dx, dy);
  };
  const move = (e: PointerEvent) => {
    const finger = tool.fingers.get(e.pointerId);
    if (finger) {
      if (tool.fingers.size > 1) {
        letGo();
        sheet.current?.closest(".stage")?.scrollBy((finger.x - e.clientX) / tool.fingers.size, (finger.y - e.clientY) / tool.fingers.size);
      }
      tool.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.begun) {
      if (Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) <= DRAG_SLOP) return;
      d.begun = true;
      // Only a drag holds the pointer: held from the press, a plain press on a figure would not reach its button.
      try { sheet.current?.setPointerCapture(e.pointerId); } catch { /* the pointer has gone */ }
    }
    const to = at(e);
    setLive({ box: shape(d, to), right: to.x >= d.from.x, low: to.y >= d.from.y });
  };
  const up = (e: PointerEvent) => {
    tool.fingers.delete(e.pointerId);
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.begun) { if (mine && e.target === sheet.current) tool.setFrame(null); letGo(); return; }
    // The click a mouse sends after a drag is not a press. A finger sends none, so it is waited for no longer than this turn.
    dragged.current = true;
    setTimeout(() => { dragged.current = false; });
    // Mostly on a figure it is a piece of that figure, and keeps its caption.
    const box = undrawn(shape(d, at(e)), rotation), near = figures.find((f) => shared(f.box, box) > 0.6);
    if (meant(drawn(box, rotation), size())) tool.setFrame({ page: n, box, caption: near?.caption ?? "" });
    letGo();
  };
  const lost = (e: PointerEvent) => { tool.fingers.delete(e.pointerId); if (drag.current?.id === e.pointerId) letGo(); };

  /** The parts of the page the veil leaves clear. */
  const clear = line ? [line] : frame ? [] : figures.map((f) => drawn(f.box, rotation));
  return (
    <div class="cut-page">
      {on && (
        // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the keyboard has the buttons in it, and "Place a frame"
        <div ref={sheet} class="cut-sheet" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={lost}
          onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.preventDefault(); e.stopPropagation(); } }} onClick={(e) => e.stopPropagation()}>
          <svg class="cut-veil" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            <path fill-rule="evenodd" d={`M0 0H1V1H0Z${clear.map((b) => `M${b.x} ${b.y}h${b.w}v${b.h}h${-b.w}Z`).join("")}`} />
          </svg>
          {!line && !frame && figures.map((f) => (
            <button key={f.id} type="button" class="cut-line cut-find" data-figure={f.id} style={place(drawn(f.box, rotation))}
              aria-label={`Cut out ${f.caption ? said(f.caption) : "a figure"}, page ${label}`}
              onClick={() => tool.take({ page: n, box: f.box, caption: f.caption })}
              onKeyDown={(e) => { if (e.key.startsWith("Arrow") && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); tool.setFrame({ page: n, box: f.box, caption: f.caption, keyed: true }); } }}><Scissors /></button>
          ))}
          {line && (
            <div class="cut-line cut-frame" data-live={live ? "" : undefined} data-right={live && !live.right ? undefined : ""} data-low={live && !live.low ? undefined : ""} style={place(line)}>
              <Scissors />
              {mine && GRIPS.map((g) => <i key={`${g.x},${g.y}`} class="cut-grip" data-grip={`${g.x},${g.y}`} style={{ left: pct((g.x + 1) / 2), top: pct((g.y + 1) / 2) }} />)}
              {!live && mine && <button ref={cut} type="button" class="cut-do" data-in={(1 - line.y - line.h) * page.height < 48 ? "" : undefined} aria-label={`Cut out this part of page ${label}`}
                aria-description="The arrow keys move the frame. With Shift they change its size." onClick={() => tool.take(mine)}><Icon name="check" size={12} />Cut out</button>}
            </div>
          )}
        </div>
      )}
      {gone?.page === n && <div class="cut-line cut-gone" style={place(drawn(gone.box, rotation))} />}
    </div>
  );
}
