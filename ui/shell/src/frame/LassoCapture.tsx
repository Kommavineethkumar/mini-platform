// Lasso region capture (docs/superpowers/specs/2026-11-26-lasso-design.md, part 5): a full-window layer to choose an area on. Native pages
// draw above the shell's DOM, so it holds the occlusion like the panel does (pages become pictures while it is up). state/lassoCapture.ts
// does the work; a release hands the rectangle there, Escape or a click without a drag leaves with nothing taken.
// By keyboard: an arrow key puts a box on the app in front, arrows move it, Shift with arrows sizes it, and only Enter takes the picture.
import { useEffect, useRef, useState } from "preact/hooks";
import { Portal, useOverlayHold } from "@mini/kit";
import { announce } from "../state/announce";
import type { Box } from "../state/lasso";
import { bigEnough, cancelLassoCapture, captureDeps, clampRect, finishLassoCapture, frameUnder, lassoCapturing, normalizeRect, nudgeBox, startBox, type Point } from "../state/lassoCapture";
import { focusedId } from "../state/store";
import { focusOrigin, returnFocus } from "./focusReturn";
import "./lassoCapture.css";

const HINT = "Drag to select an area, or press an arrow key · Esc to cancel";
const KEYS_HINT = "Arrows move · Shift and arrows resize · Enter to capture · Esc to cancel";
/** What the layer says shares one key, so a place still waiting to be read out is dropped once the area is taken or cancelled. */
const SAY = "lasso-capture", SAY_MS = 500;

export function LassoCapture() {
  return lassoCapturing.value ? <Portal><CaptureLayer /></Portal> : null;
}

const vp = () => ({ w: window.innerWidth, h: window.innerHeight });
/** The app a picture of `r` would be of, as it is chosen now. */
function appUnder(r: Box): string | undefined {
  const frames = captureDeps.frames(), hit = frameUnder(r, frames);
  return frames.find((f) => f.id === hit?.id)?.appName;
}

function CaptureLayer() {
  useOverlayHold("lasso-capture"); // native pages are swapped for pictures while this is up, so the layer sits above them
  const [from, setFrom] = useState<Point | null>(null);
  const [to, setTo] = useState<Point | null>(null);
  const [keyBox, setKeyBox] = useState<Box | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<Box | null>(null); // the keyboard's box, for the key handler
  const put = (r: Box | null) => { box.current = r; setKeyBox(r); };

  useEffect(() => {
    announce("Select an area. Press an arrow key to choose with the keyboard, or drag with the mouse. Escape cancels.", { key: SAY });
    const origin = focusOrigin();
    root.current?.focus({ preventScroll: true });
    const cancel = () => { announce("Cancelled. Nothing was captured.", { key: SAY }); cancelLassoCapture(); };
    const onKey = (e: KeyboardEvent) => {
      const take = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === "Escape") { take(); cancel(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Tab") { take(); return; } // the shell behind the layer is not reachable while it is up
      const r = box.current;
      const next = r ? nudgeBox(r, e.key, e.shiftKey, vp()) : null;
      if (!next && e.key !== "Enter" && !e.key.startsWith("Arrow")) return;
      take();
      if (e.key === "Enter" && e.repeat) return; // still held down from the palette row that opened this
      if (r && e.key === "Enter") { announce("Taking a picture of that area.", { key: SAY }); finishLassoCapture(clampRect(r, vp()), true); return; }
      const frames = captureDeps.frames();
      const b = next ?? startBox((frames.find((f) => f.id === focusedId.peek()) ?? frames[0])?.box ?? { x: 0, y: 0, ...vp() }, vp());
      put(b);
      announce(`${appUnder(b) ?? "No app here"}. ${Math.round(b.w)} by ${Math.round(b.h)}, ${Math.round(b.x)} from the left, ${Math.round(b.y)} from the top.`, { key: SAY, coalesceMs: SAY_MS });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", cancel); // the window lost focus (the person switched away): do not leave a dimmed screen behind
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
      if (root.current?.contains(document.activeElement)) returnFocus(origin);
    };
  }, []);

  const rect = from && to ? clampRect(normalizeRect(from, to), vp()) : keyBox && clampRect(keyBox, vp());
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    put(null);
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
  // The size is under the box, or inside it where the window ends.
  const size = rect && `lc-size${rect.y + rect.h > vp().h - 32 ? " up" : ""}${rect.x > vp().w - 200 ? " end" : ""}`;

  return (
    <div ref={root} class={`lc${rect ? " dragging" : ""}`} role="application" aria-label="Select an area to capture" aria-describedby="lc-hint" tabIndex={-1} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { setFrom(null); setTo(null); }} onContextMenu={(e) => { e.preventDefault(); cancelLassoCapture(); }}>
      {rect && <div class="lc-box" style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}><span class={size ?? ""}>{Math.round(rect.w)} × {Math.round(rect.h)}{keyBox ? ` · ${appUnder(rect) ?? "No app here"}` : ""}</span></div>}
      <div id="lc-hint" class="lc-hint" role="status">{keyBox ? KEYS_HINT : HINT}</div>
    </div>
  );
}
