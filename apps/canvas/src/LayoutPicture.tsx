// A layout as it will be on the board: its own shapes, drawn small by the board's renderer, in the page's colours (starters.ts has
// ours, teamLayouts.ts a team's). As large as its box in the page, and drawn again when that or the theme changes.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CopiedShapes } from "./boardClipboard";
import { boundsOfAll, fitViewport } from "./fit";
import { readPalette } from "./palette";
import { draw } from "./render";
import { Layout } from "./spatial";
import { useThemeTurn } from "./VersionThumb";

/** `pad`: the room round it, in pixels. A name over a frame at the top has some of it. */
export function LayoutPicture({ drawing, pad = 8, label }: { drawing: CopiedShapes; pad?: number; /** Said by a screen reader; without one the picture is an ornament of the words beside it. */ label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null), theme = useThemeTurn(), [near, setNear] = useState(false), [size, setSize] = useState("");
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const measured = () => setSize(`${box.clientWidth}x${box.clientHeight}`);
    measured();
    if (typeof IntersectionObserver !== "function") { setNear(true); return; }
    const seen = new IntersectionObserver((rows) => { if (rows.some((r) => r.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: "160px" });
    seen.observe(box);
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(measured) : null;
    sized?.observe(box);
    return () => { seen.disconnect(); sized?.disconnect(); };
  }, []);
  useEffect(() => {
    const c = ref.current, box = c?.parentElement, g = near ? c?.getContext("2d") : null, w = box?.clientWidth ?? 0, h = box?.clientHeight ?? 0;
    if (!c || !g || !w || !h) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1), layout = new Layout(drawing.doc), b = boundsOfAll(layout, drawing.doc.keys());
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    if (!b) return;
    // The names of frames stand over them, a size of their own: room for the ones at the very top.
    const named = [...drawing.top].some((id) => drawing.doc.get(id)?.kind === "frame" && (layout.bounds(id)?.y ?? 0) < b.y + 8), room = named ? { ...b, y: b.y - b.h * 0.08, h: b.h * 1.08 } : b;
    draw(g, { layout, moved: new Map(), selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false }, fitViewport(room, { width: w, height: h, pad, zoomMin: 0.005, zoomMax: 1 }), { w, h, dpr }, { ...readPalette(c), stage: "transparent" });
  }, [drawing, near, size, theme, pad]);
  return <span class="layout-picture" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" as const })}><canvas ref={ref} /></span>;
}
