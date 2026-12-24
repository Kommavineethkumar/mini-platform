// Theme backdrop (Labs, `labs.backdrop`): the canvas that draws a pack's moving background (state/backdropSim.ts). It fills
// its parent, sits behind everything in it and takes no pointer or focus. It draws nothing at all when the canvas cannot be
// had (tests, a host with no 2D canvas); stops while the window or the page is hidden; and draws one still frame, with no
// loop, when motion is reduced (Settings › Accessibility, or the system's own setting).
//
// When the theme changes (another pack, one of the person's own, light or dark) the backdrop does not cut: its colours move
// to the new theme's over MORPH_MS and a ripple runs out from where the person last pressed, so the new look arrives as a
// wave through the room. With motion reduced it changes at once.
import { frameHidden, onDisplayScale, onFrameHidden, onMotion, reducedMotion } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { blendBackdrop, particleCount, sameBackdrop, type ResolvedBackdrop } from "../state/backdrop";
import { BackdropLoop, drawFrame, scatter, seedField, stepField, type Ctx2D, type Field, type Rect } from "../state/backdropSim";

/** Pixel ratio the canvas draws at, at most: grain finer than this is not seen. */
const MAX_DPR = 2;
/** How often the card rectangles are measured again, so a frame does not force a layout. */
const MEASURE_MS = 250;
/** How long a theme change takes to move through the backdrop. */
export const MORPH_MS = 900;
const GRAIN = 96;

function grainTile(): HTMLCanvasElement | null {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = GRAIN;
    const g = c.getContext("2d");
    if (!g) return null;
    const img = g.createImageData(GRAIN, GRAIN);
    for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0);
    return c;
  } catch { return null; }
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

interface Live { respec: (next: ResolvedBackdrop) => void }

export function ThemeBackdrop({ spec, avoid, label }: {
  spec: ResolvedBackdrop;
  /** A selector, inside the backdrop's parent, for the things particles part around (the onboarding card). */
  avoid?: string;
  /** For the tests and the inspector only; the backdrop is hidden from assistive tech. */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const first = useRef(spec);
  const live = useRef<Live | null>(null);
  useEffect(() => { live.current?.respec(spec); }, [spec]);

  useEffect(() => {
    const canvas = ref.current;
    let got: CanvasRenderingContext2D | null = null;
    try { got = canvas?.getContext("2d") ?? null; } catch { got = null; }
    if (!canvas || !got) return;
    const ctx = got;
    const parent = box.current?.parentElement ?? null;
    let w = 0, h = 0, dpr = 1;
    let field: Field = seedField(0, 0, 0);
    let rects: Rect[] = [];
    let measured = -Infinity;
    let pointer: { x: number; y: number } | null = null;
    let pressed: { x: number; y: number } | null = null;
    // What is drawn: `to`, reached from `from` over MORPH_MS from `since`.
    let from = first.current, to = first.current, since = -Infinity;
    const shown = () => blendBackdrop(from, to, (now() - since) / MORPH_MS);
    const tile = grainTile();
    const resize = () => {
      const b = canvas.getBoundingClientRect();
      w = Math.max(0, Math.round(b.width)); h = Math.max(0, Math.round(b.height));
      dpr = Math.min(MAX_DPR, typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      const n = particleCount(to, w, h);
      if (Math.abs(n - field.n) > Math.max(24, field.n * 0.2) || n === 0) field = seedField(n, w, h);
      measured = -Infinity;
    };
    const measure = (t: number) => {
      if (!avoid || !parent || t - measured < MEASURE_MS) return;
      measured = t;
      const o = canvas.getBoundingClientRect();
      rects = [...parent.querySelectorAll<HTMLElement>(avoid)].map((el) => { const b = el.getBoundingClientRect(); return { x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height }; });
    };
    const frame = (t: number, dt: number) => {
      const s = shown();
      measure(now());
      if (dt > 0) stepField(field, { dt, t, w, h, flow: s.flow, speed: s.speed, stars: s.particles === "stars", pointer: s.react === "pointer" ? pointer : null, avoid: s.react === "pointer" ? rects : [] });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFrame(ctx as unknown as Ctx2D, field, s, w, h, t, tile ? { tile, size: GRAIN } : undefined);
    };
    const loop = new BackdropLoop({
      raf: (cb) => requestAnimationFrame(cb),
      caf: (id) => cancelAnimationFrame(id),
      hidden: () => document.visibilityState === "hidden" || frameHidden(),
      reduced: () => reducedMotion() || to.speed === 0,
    }, frame);
    live.current = {
      respec: (next) => {
        if (sameBackdrop(next, to)) return;
        const still = reducedMotion();
        from = still ? next : shown();
        to = next;
        since = still ? -Infinity : now();
        if (!still && field.n) { const o = pressed ?? { x: w / 2, y: h / 2 }; scatter(field, o.x, o.y); }
        resize();
        loop.redraw();
        loop.wake();
      },
    };
    resize();
    loop.wake();

    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { resize(); loop.redraw(); });
    ro?.observe(canvas);
    const offScale = onDisplayScale(() => { resize(); loop.redraw(); });
    const at = (e: PointerEvent) => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const onMove = (e: PointerEvent) => { pointer = at(e); };
    const onDown = (e: PointerEvent) => { pressed = at(e); };
    // The pointer is gone when it leaves the window (a `pointerout` that goes to no element: `pointerleave` does not bubble to
    // the document), when a touch lifts or is cancelled, or when the window loses focus: particles then stop parting round it.
    const onLeave = () => { pointer = null; };
    const onOut = (e: PointerEvent) => { if (!e.relatedTarget) pointer = null; };
    const onUp = (e: PointerEvent) => { if (e.pointerType === "touch") pointer = null; };
    const wake = () => loop.wake();
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    window.addEventListener("pointerout", onOut, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onLeave, { passive: true });
    window.addEventListener("blur", onLeave);
    document.addEventListener("visibilitychange", wake);
    const offMotion = onMotion(wake);
    const offHidden = onFrameHidden(wake);
    return () => {
      loop.stop();
      live.current = null;
      ro?.disconnect();
      offScale();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("pointerout", onOut);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onLeave);
      window.removeEventListener("blur", onLeave);
      document.removeEventListener("visibilitychange", wake);
      offMotion(); offHidden();
    };
  }, [avoid]);

  return (
    <div ref={box} class="theme-backdrop" aria-hidden="true" data-backdrop={label ?? spec.particles} data-backdrop-theme={`${spec.particles} ${spec.dark ? "dark" : "light"} ${spec.ground}`}
      style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 0, overflow: "hidden" }}>{/* style-ok: the backdrop sits under its parent's content */}
      <canvas ref={ref} style={{ display: "block", width: "100%", height: "100%" }} />
    </div>
  );
}
