// Zero-reflow center-anchored GPU FLIP slide controller for sidebar toggle/collapse (Cmd+S / Cmd+\).
//
// Why this exists: animating `left` or `width` forces layout reflows 60–120 times/sec, and sliding
// a narrower stage left creates an empty right-edge gap that snaps when width commits. Instead, we
// expand/contract the content area EVENLY around its center using GPU-only `transform: translate3d`
// (±Δ/2) + `clip-path: inset(...)` paired with a single macOS CoreAnimation `CAAnimationGroup`
// (`webview.slide`):
//
//  * Collapse (wider stage, e.g. 252 → 0): commit the final wide layout ONCE on frame 0 (so the
//    right side is already 100% filled), invert to the narrow viewport box `[252..W]` centered on
//    the old center (`translate3d(+Δ/2) + clip-path: inset(0 Δ/2 0 Δ/2)`), and expand evenly to
//    `[0..W]`. Zero right-edge gap, zero left-edge push-out, zero end-of-slide snap.
//  * Expand (narrower stage, e.g. 0 → 252): hold the wide stage layout (`.sb-hold`) while sliding
//    the sidebar in (`-Δ → 0`) and contracting the stage evenly around its center (`0 → +Δ/2` +
//    `clip-path: inset(0 Δ/2 0 Δ/2)`), then commit the final narrow width ONCE when the slide lands
//    (center stays on the exact same pixel).
//
// While `.sb-sliding` is present on `.shell`, `FrameLayer.place()` stays frozen so moving
// `getBoundingClientRect()` readings never fight WAAPI or cancel the native macOS `CAAnimationGroup`.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { isDesktop, postDesktop } from "../state/occlusion";
import { sidebarToggleStyle, type SidebarMode } from "../state/store";
import { syncFrameLayerNow } from "./layer/placeNow";

export const SLIDE_DURATION_MS = 190;
export const SLIDE_EASING = "cubic-bezier(.2, .9, .2, 1)";
const RAIL_W = 68;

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

function parseTranslate(t: string): { x: number; y: number } {
  // Matches `translate(123px, 48px)` written by FrameLayer.
  const m = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)/.exec(t);
  return m ? { x: Number(m[1]) || 0, y: Number(m[2]) || 0 } : { x: 0, y: 0 };
}

/**
 * Pure helper computing the FLIP slide plan for a sidebar mode change.
 * Returns null when no GPU slide should run (same width, live drag, or reduced motion).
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
 * Compute per-host left/right clip insets (in px) so a stage translated by `+half` stays clipped
 * cleanly to `[mainLeft + delta, mainRight]` for both single-pane and multi-pane split layouts.
 */
export function centerClipForHost(
  hostX: number,
  hostW: number,
  mainLeft: number,
  mainRight: number,
  delta: number,
): { clipL: number; clipR: number } {
  const half = delta * 0.5;
  if (mainRight <= mainLeft || hostW <= 0) return { clipL: half, clipR: half };
  const clipL = Math.max(0, (mainLeft + delta) - (hostX + half));
  const clipR = Math.max(0, (hostX + hostW + half) - mainRight);
  return { clipL, clipR };
}

/**
 * Hook mounted once in `<Frame />`: intercepts `sidebarMode` changes and drives a 100% GPU
 * compositor-only center-anchored slide with zero layout reflows during the 190ms motion.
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
    if (typeof el.animate !== "function") return;

    // Cancel any in-flight slide cleanly before starting a new one (handles rapid Cmd+S double-taps).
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
    if (!plan) return;

    const { kind, delta } = plan;
    const half = delta * 0.5;
    const anims: Animation[] = [];
    const main = el.querySelector<HTMLElement>(":scope > .main");
    const sidebar = el.querySelector<HTMLElement>(":scope > .sidebar:not(.sheet)");
    const hosts = [...el.querySelectorAll<HTMLElement>(":scope > .frame-layer > .fl-host:not([data-hidden])")];
    const opts: KeyframeAnimationOptions = { duration: SLIDE_DURATION_MS, easing: SLIDE_EASING };

    const safeAnim = (target: Element | null, keyframes: Keyframe[], o: KeyframeAnimationOptions) => {
      if (!target || typeof target.animate !== "function") return null;
      try {
        const a = target.animate(keyframes, o);
        a.finished?.catch(() => {});
        anims.push(a);
        return a;
      } catch {
        return null;
      }
    };

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      for (const a of anims) { try { a.cancel(); } catch { /* empty */ } }
      el.classList.remove("sb-anim", "sb-sliding", "sb-hold");
      el.style.removeProperty("--sb-hold-left");
      el.style.removeProperty("--sb-hold-card-left");
      el.style.removeProperty("--sb-hold-top-left");
      activeRef.current = null;
    };

    if (kind === "expand") {
      // Hold wide stage geometry during the 190ms GPU contraction, then commit final narrow width once.
      const holdMain = prev.w === 0 ? "var(--card-gap)" : `${prev.w}px`;
      const holdCard = prev.w === 0 ? "calc(var(--safe-left) + var(--card-gap))" : `calc(${prev.w}px + var(--safe-left))`;
      el.style.setProperty("--sb-hold-left", holdMain);
      el.style.setProperty("--sb-hold-card-left", holdCard);
      el.style.setProperty("--sb-hold-top-left", `${curW}px`);
      el.classList.add("sb-hold");
    }

    // Place frames ONCE at the wide geometry (final for collapse, held for expand) BEFORE freezing FrameLayer.
    syncFrameLayerNow();

    const shellRect = el.getBoundingClientRect();
    const mainRect = main?.getBoundingClientRect();
    const mainLeft = mainRect ? mainRect.left - shellRect.left : 0;
    const mainRight = mainRect ? mainRect.right - shellRect.left : 0;

    // Freeze FrameLayer.place() for the duration of the GPU animation so WAAPI and CoreAnimation run uncontested.
    el.classList.add("sb-anim", "sb-sliding");

    const narrowStage = { transform: `translate3d(${half}px, 0, 0)`, clipPath: `inset(0px ${half}px 0px ${half}px)` };
    const wideStage = { transform: "translate3d(0px, 0, 0)", clipPath: "inset(0px 0px 0px 0px)" };
    const narrowCard = { transform: `translate3d(${half}px, 0, 0)`, clipPath: `inset(0px ${half}px 0px ${half}px round var(--stage-r))` };
    const wideCard = { transform: "translate3d(0px, 0, 0)", clipPath: "inset(0px 0px 0px 0px round var(--stage-r))" };

    if (kind === "collapse") {
      if (isDesktop()) {
        postDesktop({ type: "webview.slide", fromX: delta, toX: 0, durationMs: SLIDE_DURATION_MS, hold: false });
      }
      const lead = safeAnim(main, [narrowStage, wideStage], opts);
      safeAnim(el, [narrowCard, wideCard], { ...opts, pseudoElement: "::before" });
      for (const h of hosts) {
        const { x, y } = parseTranslate(h.style.transform);
        const w = Number.parseFloat(h.style.width) || 0;
        const { clipL, clipR } = centerClipForHost(x, w, mainLeft, mainRight, delta);
        safeAnim(h, [
          { transform: `translate3d(${x + half}px, ${y}px, 0)`, clipPath: `inset(0px ${clipR}px 0px ${clipL}px)` },
          { transform: `translate3d(${x}px, ${y}px, 0)`, clipPath: "inset(0px 0px 0px 0px)" },
        ], opts);
      }
      const done = () => {
        if (finished) return;
        cleanup();
        syncFrameLayerNow();
      };
      const timer = setTimeout(done, SLIDE_DURATION_MS + 40);
      if (lead) lead.onfinish = () => { clearTimeout(timer); done(); };
      activeRef.current = { cancel: () => { clearTimeout(timer); done(); } };
    } else {
      if (isDesktop()) {
        postDesktop({ type: "webview.slide", fromX: 0, toX: delta, durationMs: SLIDE_DURATION_MS, hold: true });
      }
      const holdOpts: KeyframeAnimationOptions = { ...opts, fill: "forwards" };
      const lead = safeAnim(main, [wideStage, narrowStage], holdOpts);
      safeAnim(el, [wideCard, narrowCard], { ...holdOpts, pseudoElement: "::before" });
      safeAnim(sidebar, [{ transform: `translate3d(-${delta}px, 0, 0)` }, { transform: "translate3d(0px, 0, 0)" }], opts);
      for (const h of hosts) {
        const { x, y } = parseTranslate(h.style.transform);
        const w = Number.parseFloat(h.style.width) || 0;
        const { clipL, clipR } = centerClipForHost(x, w, mainLeft, mainRight, delta);
        safeAnim(h, [
          { transform: `translate3d(${x}px, ${y}px, 0)`, clipPath: "inset(0px 0px 0px 0px)" },
          { transform: `translate3d(${x + half}px, ${y}px, 0)`, clipPath: `inset(0px ${clipR}px 0px ${clipL}px)` },
        ], holdOpts);
      }
      const commitFinal = () => {
        if (finished) return;
        cleanup();
        // Commit the final narrow layout width ONCE (center stays on the exact same pixel).
        syncFrameLayerNow();
      };
      const timer = setTimeout(commitFinal, SLIDE_DURATION_MS + 40);
      if (lead) lead.onfinish = () => { clearTimeout(timer); commitFinal(); };
      activeRef.current = { cancel: () => { clearTimeout(timer); commitFinal(); } };
    }
  }, [mode, enabled]);

  // Clean up on unmount.
  useLayoutEffect(() => () => { activeRef.current?.cancel(); }, []);
}
