// Lasso region capture (docs/superpowers/specs/2026-11-26-lasso-design.md, part 5): a full-window layer to drag an area on. Native pages
// draw above the shell's DOM, so it holds the occlusion like the panel does (pages become pictures while it is up). state/lassoCapture.ts
// does the work; a release hands the rectangle there, Escape or a click without a drag leaves with nothing taken.
import { useEffect, useRef, useState } from "preact/hooks";
import { Portal, useOverlayHold } from "@mini/kit";
import { announce } from "../state/announce";
import { bigEnough, cancelLassoCapture, clampRect, finishLassoCapture, lassoCapturing, normalizeRect, type Point } from "../state/lassoCapture";
import "./lassoCapture.css";

const HINT = "Drag to select an area · Esc to cancel";

export function LassoCapture() {
  return lassoCapturing.value ? <Portal><CaptureLayer /></Portal> : null;
}

function CaptureLayer() {
  useOverlayHold("lasso-capture"); // native pages are swapped for pictures while this is up, so the layer sits above them
  const [from, setFrom] = useState<Point | null>(null);
  const [to, setTo] = useState<Point | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const vp = () => ({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    announce("Select an area. Drag with the mouse, or press Escape to cancel.");
    root.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelLassoCapture(); } };
    const onBlur = () => cancelLassoCapture(); // the window lost focus (the person switched away): do not leave a dimmed screen behind
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("blur", onBlur); };
  }, []);

  const rect = from && to ? clampRect(normalizeRect(from, to), vp()) : null;
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setFrom({ x: e.clientX, y: e.clientY });
    setTo({ x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent) => { if (from) setTo({ x: e.clientX, y: e.clientY }); };
  const up = (e: PointerEvent) => {
    if (!from) return;
    const r = clampRect(normalizeRect(from, { x: e.clientX, y: e.clientY }), vp());
    setFrom(null);
    setTo(null);
    if (bigEnough(r)) finishLassoCapture(r); else cancelLassoCapture(); // a click, or too small to be meant
  };

  return (
    <div ref={root} class={`lc${rect ? " dragging" : ""}`} role="application" aria-label="Select an area to capture" tabIndex={-1} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { setFrom(null); setTo(null); }} onContextMenu={(e) => { e.preventDefault(); cancelLassoCapture(); }}>
      {rect && <div class="lc-box" style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}><span class="lc-size">{Math.round(rect.w)} × {Math.round(rect.h)}</span></div>}
      <div class="lc-hint" role="status">{HINT}</div>
    </div>
  );
}
