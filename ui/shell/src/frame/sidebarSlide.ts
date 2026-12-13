// Synchronized 0-hop live glide controller for sidebar toggle/collapse (Cmd+S / Cmd+\).
//
// Why this exists:
//  * Animating CSS `left`/`width` with a separate `CABasicAnimation` or `clip-path` causes flicker on
//    out-of-process `WKWebView`s (blank left edge while WebContent paints a new width, or right-edge
//    content clipped out of view then snapping back when the animation ends).
//  * Instead, we interpolate `--sbw` smoothly over 160ms in a single `requestAnimationFrame` loop,
//    gliding the sidebar rigidly via `translate3d(w - fullW, 0, 0)` while calling `syncFrameLayerNow()`
//    each frame. With 0-hop `predictPageBounds()` (35ns) -> direct `webview.bounds` IPC -> macOS
//    `CATransaction::setDisableActions(true)`, the sidebar, shell chrome, iframes, and native WKWebViews
//    move in 1:1 pixel lockstep with zero blank left edge, zero right-edge overflow, and zero end flicker.
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { sidebarToggleStyle, type SidebarMode } from "../state/store";
import { syncFrameLayerNow } from "./layer/placeNow";

export const SLIDE_DURATION_MS = 180;
export const SLIDE_EASING = "cubic-bezier(.2, .9, .2, 1)";
const RAIL_W = 68;

/** True while a Collapse slide is gliding the docked sidebar off-screen so Frame keeps it mounted. */
export const sidebarGlidingOut = signal(false);

function reducedMotion(): boolean {
  if (typeof document === "undefined") return true;
  const pref = document.documentElement.getAttribute("data-motion");
  if (pref === "reduced") return true;
  if (pref === "full") return false;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function widthFor(mode: SidebarMode, fullW: number): number {
  return mode === "full" ? fullW : mode === "rail" ? RAIL_W : 0;
}

/** Smooth S-curve (easeInOutCubic): gentle acceleration on frame 1 (no 68px frame-1 jerk) and soft landing. */
export function easeSidebarGlide(t: number): number {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Pure helper computing the slide plan for a sidebar mode change.
 * Returns null when no glide should run (same width, live drag, or reduced motion).
 */
export function planSidebarSlide(fromW: number, toW: number, liveDrag: boolean, reduced: boolean): {
  kind: "collapse" | "expand";
  delta: number;
} | null {
  if (liveDrag || reduced) return null;
  const diff = toW - fromW;
  if (Math.abs(diff) < 2) return null;
  return diff < 0 ? { kind: "collapse", delta: -diff } : { kind: "expand", delta: diff };
}

/**
 * Hook mounted once in `<Frame />`: intercepts `sidebarMode` changes in `"slide"` mode and drives a
 * 180ms synchronized 0-hop `--sbw` glide with zero blank edges, zero topband jump, and zero duplicate rAF wobble.
 */
export function useSidebarSlide(
  shellRef: RefObject<HTMLDivElement>,
  mode: SidebarMode,
  fullWidth: number,
  liveDrag: boolean,
  enabled: boolean,
): void {
  const prevRef = useRef<{ mode: SidebarMode; w: number } | null>(null);
  const activeRef = useRef<{ cancel: () => void } | null>(null);

  useLayoutEffect(() => {
    const el = shellRef.current;
    const curW = widthFor(mode, fullWidth);
    const prev = prevRef.current;
    prevRef.current = { mode, w: curW };

    if (!enabled || !el || !prev || prev.mode === mode) return;

    // Cancel any in-flight glide cleanly before starting a new one (handles rapid Cmd+S double-taps).
    if (activeRef.current) {
      activeRef.current.cancel();
      activeRef.current = null;
    }

    if (sidebarToggleStyle.peek() !== "slide") {
      // Instant / Overlay mode: 0ms page animation, commit new frame bounds in 1 atomic frame.
      syncFrameLayerNow();
      return;
    }

    const plan = planSidebarSlide(prev.w, curW, liveDrag, reducedMotion());
    if (!plan) {
      syncFrameLayerNow();
      return;
    }

    const fromW = prev.w;
    const toW = curW;
    const fullW = Math.max(fullWidth, fromW, toW);
    const isHiding = toW === 0;
    const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    let raf = 0;
    let finished = false;
    let startAt = 0;
    let lastW = -1;

    if (isHiding) sidebarGlidingOut.value = true;
    el.style.setProperty("--sb-full-w", `${fullW}px`);
    el.classList.add("sb-anim", "sb-live", "sb-sliding");
    let cachedSb = el.querySelector<HTMLElement>(":scope > .sidebar:not(.sheet)");

    const applyWidth = (w: number) => {
      if (w === lastW) return;
      lastW = w;
      el.style.setProperty("--sbw", `${w}px`);
      if (!cachedSb?.isConnected) cachedSb = el.querySelector<HTMLElement>(":scope > .sidebar:not(.sheet)");
      if (cachedSb) {
        cachedSb.style.transform = w < fullW ? `translate3d(${w - fullW}px, 0, 0)` : "";
      }
      // Drive FrameLayer + 0-hop native webview.bounds exactly once per vsync.
      syncFrameLayerNow(true);
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (cachedSb?.isConnected) cachedSb.style.transform = "";
      el.style.setProperty("--sbw", `${toW}px`);
      el.style.removeProperty("--sb-full-w");
      el.classList.remove("sb-anim", "sb-live", "sb-sliding");
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      activeRef.current = null;
      syncFrameLayerNow(true);
    };

    // Frame 0: lock at starting width so there is zero 1-frame jump before the first rAF tick.
    applyWidth(fromW);

    const step = (now: number) => {
      if (finished) return;
      if (!startAt) startAt = now;
      const t = (now - startAt) / SLIDE_DURATION_MS;
      if (t >= 1) {
        finish();
        return;
      }
      const raw = fromW + (toW - fromW) * easeSidebarGlide(t);
      const snapped = Math.round(raw * dpr) / dpr;
      applyWidth(snapped);
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    activeRef.current = { cancel: finish };
  }, [mode, enabled]);

  // Clean up on unmount.
  useLayoutEffect(() => () => { activeRef.current?.cancel(); }, []);
}
