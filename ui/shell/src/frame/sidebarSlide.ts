// The sidebar and pane share one visible width per animation frame. A sidebar
// of width W translated by w - W has its right edge at w. Place the app frames
// after writing that same w to the shell, even when a glide reverses.
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { sidebarToggleStyle, sidebarWidth, type SidebarMode } from "../state/store";
import { syncFrameLayerNow } from "./layer/placeNow";

export const SLIDE_DURATION_MS = 180;
export const SLIDE_REDUCED_DURATION_MS = 180;
/** The rail's width in px. Must match --rail-w in styles.css (the CSS reads the variable; layout maths needs the number). */
export const RAIL_W = 68;

/** True while a Collapse slide is gliding the docked sidebar off-screen so Frame keeps it mounted. */
export const sidebarGlidingOut = signal(false);
/** True while an Expand slide is gliding the docked sidebar on-screen so TopBand smoothly folds the Show sidebar button. */
export const sidebarGlidingIn = signal(false);
/** True while a Slide glide is actively animating so Frame preserves sb-anim/sb-live/sb-sliding and live --sbw across re-renders. */
export const sidebarSliding = signal(false);
let liveSlideW: number | null = null;
/** User Timing for a slide (baseline R1). Never throws, so timing can never break a slide. Only the latest
 * `mini:slide` measure stays in the buffer; read it after a slide, or collect every one with a `PerformanceObserver`. */
function perfSlideStart() {
  try { performance.clearMarks("mini:slide-start"); performance.mark("mini:slide-start"); } catch { /* timing is optional */ }
}
function perfSlideEnd() {
  try {
    performance.mark("mini:slide-end");
    performance.clearMeasures("mini:slide");
    performance.measure("mini:slide", "mini:slide-start", "mini:slide-end");
    performance.clearMarks("mini:slide-start");
    performance.clearMarks("mini:slide-end");
  } catch { /* the start mark is missing: nothing to report */ }
}

/** Current live --sbw (integer px) during an active Slide glide, or null when idle. */
export function currentSlideW(): number | null { return liveSlideW; }

// The Island app lives in a fixed iframe outside the band. Move it on the same
// layout pass as the page, before the browser can paint either at the old edge.
let placeIsland: (() => void) | null = null;
export function onSidebarPlacement(place: () => void): () => void {
  placeIsland = place;
  return () => { if (placeIsland === place) placeIsland = null; };
}
function syncSidebarLayout() {
  placeIsland?.();
  syncFrameLayerNow(true);
}

function bandProgress(w: number, full: number, inset: number) {
  return Math.max(0, Math.min(1, (w - inset) / Math.max(1, full - inset))).toFixed(4);
}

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

/** Smoothstep has zero endpoint speeds and peak slope 1.5, half the old piecewise cubic peak. */
export function easeSidebarGlide(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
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
 * synchronized 0-hop `--sbw` glide with smooth sidebar translation, smooth topbar toggle fold
 * (`--sb-p`), and full support on Reduce Motion machines (180ms glide when Slide is explicitly selected).
 */
export function useSidebarSlide(
  shellRef: RefObject<HTMLDivElement>,
  mode: SidebarMode,
  fullWidth: number,
  liveDrag: boolean,
  enabled: boolean,
): void {
  const prevRef = useRef<SidebarMode | null>(null);
  const glideRef = useRef<{
    raf: number;
    fromW: number;
    toW: number;
    currentW: number;
    fullW: number;
    inset: number;
    duration: number;
    startAt: number;
    lastNow: number;
    lastW: number;
    finish: () => void;
  } | null>(null);

  useLayoutEffect(() => {
    const el = shellRef.current;
    const curW = widthFor(mode, fullWidth);
    const prev = prevRef.current;
    prevRef.current = mode;

    if (!el || !prev) return;
    if (!enabled || liveDrag || sidebarToggleStyle.peek() !== "slide") {
      if (glideRef.current) glideRef.current.finish();
      else if (prev !== mode) syncSidebarLayout();
      sidebarGlidingOut.value = false;
      sidebarGlidingIn.value = false;
      return;
    }
    if (prev === mode && (!glideRef.current || glideRef.current.toW === curW)) {
      // Even number of rapid toggles in the same microtask returned to the original mode before render:
      // ensure glide signals never stay stuck if no animation is active.
      if (!glideRef.current) {
        if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
        if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      }
      return;
    }

    const baseDuration = isReducedMotion() ? SLIDE_REDUCED_DURATION_MS : SLIDE_DURATION_MS;
    const active = glideRef.current;
    if (active) {
      // O(1) continuous mid-flight reversal: stay strictly in the rAF `now` clock domain (never mix
      // `performance.now()` with WebKit rAF timestamps) and keep >= 90ms duration so reversals never snap shut.
      const fullW = Math.max(active.currentW, fullWidth, curW, 1);
      active.fromW = active.currentW;
      active.toW = curW;
      active.fullW = fullW;
      active.startAt = active.lastNow;
      const frac = Math.abs(curW - active.fromW) / fullW;
      active.duration = Math.max(90, baseDuration * Math.max(frac, 0.5));
      liveSlideW = active.currentW;
      if (!sidebarSliding.peek()) sidebarSliding.value = true;
      // Restore classes & live CSS vars synchronously before paint so mid-flight Frame re-renders never snap.
      el.classList.add("sb-anim", "sb-live", "sb-sliding");
      el.style.setProperty("--sb-full-w", `${fullW}px`);
      el.style.setProperty("--sbw", `${active.currentW}px`);
      el.style.setProperty("--sb-p", bandProgress(active.currentW, fullW, active.inset));
      const hiding = curW === 0;
      if (sidebarGlidingOut.peek() !== hiding) sidebarGlidingOut.value = hiding;
      const expanding = curW > 0;
      if (sidebarGlidingIn.peek() !== expanding) sidebarGlidingIn.value = expanding;
      return;
    }

    // Honor explicit "slide" toggle style even when OS Reduce Motion is enabled (using a calmer, crisper duration).
    // Grip changes update the width signal without re-rendering Frame.
    const fromW = widthFor(prev, fullWidth);
    const plan = planSidebarSlide(fromW, curW, liveDrag, false);
    if (!plan) {
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      syncSidebarLayout();
      return;
    }

    const toW = curW;
    const fullW = Math.max(fullWidth, fromW, toW, 1);
    const isHiding = toW === 0;
    const isExpanding = mode === "full";

    liveSlideW = fromW;
    // R1: how long a slide takes. Read in the Performance panel; costs nothing to ignore.
    perfSlideStart();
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
      inset: fromW && toW ? RAIL_W : parseFloat(getComputedStyle(el).getPropertyValue("--card-gap")) || 0,
      duration: baseDuration,
      startAt: 0,
      lastNow: 0,
      lastW: -1,
      finish: () => {},
    };

    const applyWidth = (w: number) => {
      state.currentW = w;
      liveSlideW = w;
      if (w === state.lastW) return;
      state.lastW = w;
      el.style.setProperty("--sbw", `${w}px`);
      el.style.setProperty("--sb-p", bandProgress(w, state.fullW, state.inset));
      // Drive FrameLayer + 0-hop native webview.bounds exactly once per vsync.
      syncSidebarLayout();
    };

    state.finish = () => {
      if (glideRef.current !== state) return;
      glideRef.current = null;
      liveSlideW = null;
      perfSlideEnd();
      if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
      // A keyboard step, drag or mode change may have superseded the initial target.
      const finalW = widthFor(prevRef.current ?? mode, sidebarWidth.peek());
      el.style.setProperty("--sbw", `${finalW}px`);
      el.style.removeProperty("--sb-full-w");
      el.style.removeProperty("--sb-p");
      el.classList.remove("sb-anim", "sb-live", "sb-sliding");
      if (sidebarSliding.peek()) sidebarSliding.value = false;
      if (sidebarGlidingOut.peek()) sidebarGlidingOut.value = false;
      if (sidebarGlidingIn.peek()) sidebarGlidingIn.value = false;
      syncSidebarLayout();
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
  }, [mode, enabled, liveDrag, fullWidth]);

  // Clean up on unmount.
  useLayoutEffect(() => () => { glideRef.current?.finish(); }, []);
}
