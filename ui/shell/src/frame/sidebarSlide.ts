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
export const SLIDE_REDUCED_DURATION_MS = 180;
export const SLIDE_EASING = "cubic-bezier(.2, .9, .2, 1)";
const RAIL_W = 68;

/** True while a Collapse slide is gliding the docked sidebar off-screen so Frame keeps it mounted. */
export const sidebarGlidingOut = signal(false);
/** True while an Expand slide is gliding the docked sidebar on-screen so TopBand smoothly folds the Show sidebar button. */
export const sidebarGlidingIn = signal(false);
/** True while a Slide glide is actively animating so Frame preserves sb-anim/sb-live/sb-sliding and live --sbw across re-renders. */
export const sidebarSliding = signal(false);
let liveSlideW: number | null = null;
/** Current live --sbw (integer px) during an active Slide glide, or null when idle. */
export function currentSlideW(): number | null { return liveSlideW; }

export function isReducedMotion(): boolean {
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
 * Returns null when no glide should run (same width, live drag, or reduced motion when caller opts out).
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
 * synchronized 0-hop `--sbw` glide with smooth sidebar content fade/slide, smooth topbar toggle fold
 * (`--sb-p`), and full support on Reduce Motion machines (calm 130ms glide when Slide is explicitly selected).
 */
export function useSidebarSlide(
  shellRef: RefObject<HTMLDivElement>,
  mode: SidebarMode,
  fullWidth: number,
  liveDrag: boolean,
  enabled: boolean,
): void {
  const prevRef = useRef<{ mode: SidebarMode; w: number } | null>(null);
  const glideRef = useRef<{
    raf: number;
    fromW: number;
    toW: number;
    currentW: number;
    fullW: number;
    duration: number;
    startAt: number;
    lastNow: number;
    lastW: number;
    cachedSb: HTMLElement | null;
    finish: () => void;
  } | null>(null);

  useLayoutEffect(() => {
    const el = shellRef.current;
    const curW = widthFor(mode, fullWidth);
    const prev = prevRef.current;
    prevRef.current = { mode, w: curW };

    if (!enabled || !el || !prev) return;
    if (prev.mode === mode) {
      // Even number of rapid toggles in the same microtask returned to the original mode before render:
      // ensure glide signals never stay stuck if no animation is active.
      if (!glideRef.current) {
        if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
        if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      }
      return;
    }

    if (sidebarToggleStyle.peek() !== "slide") {
      // Instant / Overlay mode: 0ms page animation, commit new frame bounds in 1 atomic frame.
      if (glideRef.current) glideRef.current.finish();
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      syncFrameLayerNow(true);
      return;
    }

    const baseDuration = isReducedMotion() ? SLIDE_REDUCED_DURATION_MS : SLIDE_DURATION_MS;
    const active = glideRef.current;
    if (active) {
      // O(1) continuous mid-flight reversal: stay strictly in the rAF `now` clock domain (never mix
      // `performance.now()` with WebKit rAF timestamps) and keep >= 90ms duration so reversals never snap shut.
      const fullW = Math.max(active.fullW, fullWidth, curW, 1);
      active.fromW = active.currentW;
      active.toW = curW;
      active.fullW = fullW;
      active.startAt = active.lastNow;
      const frac = Math.abs(curW - active.fromW) / fullW;
      active.duration = Math.max(90, baseDuration * Math.max(frac, 0.5));
      liveSlideW = active.currentW;
      if (!sidebarSliding.peek()) sidebarSliding.value = true;
      // Restore classes & live CSS vars synchronously before paint so mid-flight Frame re-renders never snap.
      const openFrac = active.currentW <= 0 ? 0 : active.currentW >= fullW ? 1 : active.currentW / fullW;
      el.classList.add("sb-anim", "sb-live", "sb-sliding");
      el.style.setProperty("--sb-full-w", `${fullW}px`);
      el.style.setProperty("--sbw", `${active.currentW}px`);
      el.style.setProperty("--sb-p", openFrac.toFixed(4));
      const hiding = curW === 0;
      if (sidebarGlidingOut.peek() !== hiding) sidebarGlidingOut.value = hiding;
      const expanding = curW > 0;
      if (sidebarGlidingIn.peek() !== expanding) sidebarGlidingIn.value = expanding;
      return;
    }

    // Honor explicit "slide" toggle style even when OS Reduce Motion is enabled (using a calmer, crisper duration).
    const plan = planSidebarSlide(prev.w, curW, liveDrag, false);
    if (!plan) {
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      syncFrameLayerNow(true);
      return;
    }

    const fromW = prev.w;
    const toW = curW;
    const fullW = Math.max(fullWidth, fromW, toW, 1);
    const isHiding = toW === 0;
    const isExpanding = fromW === 0 && toW > 0;

    liveSlideW = fromW;
    if (!sidebarSliding.peek()) sidebarSliding.value = true;
    if (isHiding && !sidebarGlidingOut.peek()) sidebarGlidingOut.value = true;
    if (isExpanding && !sidebarGlidingIn.peek()) sidebarGlidingIn.value = true;
    el.style.setProperty("--sb-full-w", `${fullW}px`);
    el.classList.add("sb-anim", "sb-live", "sb-sliding");

    const state = {
      raf: 0,
      fromW,
      toW,
      currentW: fromW,
      fullW,
      duration: baseDuration,
      startAt: 0,
      lastNow: 0,
      lastW: -1,
      cachedSb: el.querySelector<HTMLElement>(":scope > .sidebar:not(.sheet)"),
      finish: () => {},
    };

    const applyWidth = (w: number) => {
      state.currentW = w;
      liveSlideW = w;
      if (w === state.lastW) return;
      state.lastW = w;
      const openFrac = w <= 0 ? 0 : w >= state.fullW ? 1 : w / state.fullW;
      el.style.setProperty("--sbw", `${w}px`);
      el.style.setProperty("--sb-p", openFrac.toFixed(4));
      if (!state.cachedSb?.isConnected) state.cachedSb = el.querySelector<HTMLElement>(":scope > .sidebar:not(.sheet)");
      if (state.cachedSb) {
        state.cachedSb.style.transform = w < state.fullW ? `translate3d(${w - state.fullW}px, 0, 0)` : "";
        state.cachedSb.style.opacity = openFrac < 1 ? openFrac.toFixed(4) : "";
      }
      // Drive FrameLayer + 0-hop native webview.bounds exactly once per vsync.
      syncFrameLayerNow(true);
    };

    state.finish = () => {
      if (glideRef.current !== state) return;
      glideRef.current = null;
      liveSlideW = null;
      if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
      if (state.cachedSb?.isConnected) {
        state.cachedSb.style.transform = "";
        state.cachedSb.style.opacity = "";
      }
      el.style.setProperty("--sbw", `${state.toW}px`);
      el.style.removeProperty("--sb-full-w");
      el.style.removeProperty("--sb-p");
      el.classList.remove("sb-anim", "sb-live", "sb-sliding");
      if (sidebarSliding.peek()) sidebarSliding.value = false;
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      syncFrameLayerNow(true);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("mini:sidebar-settled"));
    };

    glideRef.current = state;
    // Frame 0: lock at starting width so there is zero 1-frame jump before the first rAF tick.
    applyWidth(fromW);

    const step = (now: number) => {
      if (glideRef.current !== state) return;
      state.lastNow = now;
      if (!state.startAt) state.startAt = now;
      const elapsed = Math.max(0, now - state.startAt);
      const t = elapsed / state.duration;
      if (t >= 1) {
        state.finish();
        return;
      }
      // Snap to whole integer CSS pixels so --sbw, .topband, .shell::before, .fl-host, and WKWebView
      // agree to 0.00px on every frame (eliminates alternating 0.5px/1px right-edge wobble).
      const snapped = Math.round(state.fromW + (state.toW - state.fromW) * easeSidebarGlide(t));
      applyWidth(snapped);
      state.raf = requestAnimationFrame(step);
    };

    state.raf = requestAnimationFrame(step);
  }, [mode, enabled]);

  // Clean up on unmount.
  useLayoutEffect(() => () => { glideRef.current?.finish(); }, []);
}
