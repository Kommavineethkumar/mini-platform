// A small picture of the board at one version, drawn when its row comes into view and again when the theme changes.
import { useEffect, useRef, useState } from "preact/hooks";
import { boundsOfAll, fitViewport } from "./fit";
import type { Doc } from "./model";
import { readPalette } from "./palette";
import { draw } from "./render";
import { Layout } from "./spatial";

export const THUMB = { w: 76, h: 52 } as const;

/** Goes up whenever the page's theme does. */
export function useThemeTurn(): number {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver !== "function") return;
    const seen = new MutationObserver(() => setTurn((n) => n + 1));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-look"] });
    return () => seen.disconnect();
  }, []);
  return turn;
}

/** `read`: the board of the version; asked for only once its row is in sight, since folding a long history costs something. */
export function VersionThumb({ read, stamp, theme }: { read: () => Doc | null; stamp: string; theme: number }) {
  const ref = useRef<HTMLCanvasElement>(null), latest = useRef(read);
  latest.current = read;
  const [near, setNear] = useState(false);
  useEffect(() => {
    const c = ref.current;
    if (!c || typeof IntersectionObserver !== "function") return;
    const seen = new IntersectionObserver((rows) => { if (rows.some((r) => r.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: "120px" });
    seen.observe(c);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current, doc = near ? latest.current() : null, g = c?.getContext("2d");
    if (!c || !g || !doc) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1), layout = new Layout(doc), b = boundsOfAll(layout, doc.keys());
    c.width = Math.round(THUMB.w * dpr); c.height = Math.round(THUMB.h * dpr);
    if (!b) return;
    const vp = fitViewport(b, { width: THUMB.w, height: THUMB.h, pad: 5, zoomMin: 0.005, zoomMax: 0.5 });
    draw(g, { layout, moved: new Map(), selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false }, vp, { w: THUMB.w, h: THUMB.h, dpr }, { ...readPalette(c), stage: "transparent" });
  }, [near, stamp, theme]);
  return <span aria-hidden="true" class="hv-thumb" style={{ width: THUMB.w, height: THUMB.h }}><canvas ref={ref} /></span>;
}
