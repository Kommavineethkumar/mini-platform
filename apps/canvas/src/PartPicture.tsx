// A part as a small picture, painted the way the board paints itself (boardPicture.ts), in the theme on screen now.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { paintBoard } from "./boardPicture";
import { isBox, type Doc, type Shape, type ShapeId } from "./model";
import type { PartDrawing } from "./parts";
import type { Palette } from "./render";
import { Layout } from "./spatial";

export function PartPicture({ drawing, w, h, palette }: { drawing: PartDrawing; w: number; h: number; palette: () => Palette | null }) {
  const box = useRef<HTMLSpanElement>(null), pal = palette();
  // The picture's own name is under it, so the frame's is left off.
  const layout = useMemo(() => new Layout(new Map<ShapeId, Shape>(drawing.shapes.map(([id, s]) => [id, id === drawing.top && isBox(s) ? { ...s, text: " " } : s])) as Doc), [drawing]);
  const theme = pal ? `${pal.ground} ${pal.ink} ${pal.accent} ${pal.dark}` : "";
  useEffect(() => {
    const el = box.current, top = layout.bounds(drawing.top);
    if (!el || !pal || !top) return;
    const pad = 10, zoom = Math.min((w - 2 * pad) / Math.max(1, top.w), (h - 2 * pad) / Math.max(1, top.h), 1);
    const vp = { zoom, x: top.x + top.w / 2 - w / 2 / zoom, y: top.y + top.h / 2 - h / 2 / zoom };
    let made: HTMLCanvasElement | undefined;
    try { made = paintBoard(layout, pal, { vp, w, h, dpr: Math.max(2, globalThis.devicePixelRatio || 1) }, "none")?.canvas; } catch { /* no picture: the name says it */ }
    if (made) { made.style.width = `${w}px`; made.style.height = `${h}px`; el.replaceChildren(made); }
  }, [layout, theme, w, h]);
  return <span ref={box} class="part-picture" aria-hidden="true" />;
}

/** The mark of a part: a diamond, whole for the original and in outline for a copy, as on the board. */
export const PartGlyph = ({ copy }: { copy?: boolean }) => (
  <svg class="part-glyph" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
    <path d="M6 1.2 10.8 6 6 10.8 1.2 6Z" fill={copy ? "none" : "currentColor"} stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
  </svg>
);
