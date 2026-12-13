// Zero-reflow GPU FLIP slide controller for sidebar toggle/collapse (Cmd+S / Cmd+\).
//
// Why this exists: animating `left` or `width` forces layout reflows in the shell, every app
// iframe, and every native WKWebView 60–120 times per second, causing severe jitter on real web
// pages. Instead, we animate ONLY GPU `transform: translate3d(...)` on the compositor thread and
// coordinate a single native CoreAnimation `CABasicAnimation` (`webview.slide`) on macOS:
//
//  * Collapse (wider stage, e.g. 252 → 0): commit the final wide layout ONCE on frame 0 (so the
//    right side is already filled with the real page), invert with `translate3d(+Δ, 0, 0)`, and
//    slide purely on the GPU to `0`. Zero reflows during motion.
//  * Expand (narrower stage, e.g. 0 → 252): hold the wide stage layout (`.sb-hold`) while sliding
//    both the sidebar (`-Δ → 0`) and stage/webviews (`0 → +Δ`) purely on the GPU (clipped cleanly
//    at the window's right edge), then commit the final narrower width ONCE when the slide lands.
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
 * Hook mounted once in `<Frame />`: intercepts `sidebarMode` changes and drives a 100% GPU
 * compositor-only `translate3d` slide with zero layout reflows during the 190ms motion.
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
    const anims: Animation[] = [];
    const main = el.querySelector<HTMLElement>(":scope > .main");
    const topband = el.querySelector<HTMLElement>(":scope > .topband");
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
      el.classList.remove("sb-anim", "sb-hold");
      el.style.removeProperty("--sb-hold-left");
      el.style.removeProperty("--sb-hold-card-left");
      el.style.removeProperty("--sb-hold-top-left");
      activeRef.current = null;
    };

    if (kind === "collapse") {
      // 1. Final wide layout is ALREADY committed on this frame: sync FrameLayer once so hosts &
      //    native WKWebViews immediately adopt the wide width (filling the right edge!).
      syncFrameLayerNow();
      el.classList.add("sb-anim");

      // 2. Tell native macOS ChildContainers to slide +delta -> 0 via CoreAnimation on the GPU.
      if (isDesktop()) {
        postDesktop({ type: "webview.slide", fromX: delta, toX: 0, durationMs: SLIDE_DURATION_MS, hold: false });
      }

      // 3. Invert (+delta) and play to 0 purely on the GPU compositor.
      const kf = [{ transform: `translate3d(${delta}px, 0, 0)` }, { transform: "translate3d(0px, 0, 0)" }];
      const lead = safeAnim(main, kf, opts);
      safeAnim(topband, kf, opts);
      safeAnim(el, kf, { ...opts, pseudoElement: "::before" });
      for (const h of hosts) {
        const { x, y } = parseTranslate(h.style.transform);
        safeAnim(h, [
          { transform: `translate3d(${x + delta}px, ${y}px, 0)` },
          { transform: `translate3d(${x}px, ${y}px, 0)` },
        ], opts);
      }

      const timer = setTimeout(cleanup, SLIDE_DURATION_MS + 40);
      if (lead) lead.onfinish = () => { clearTimeout(timer); cleanup(); };
      activeRef.current = { cancel: () => { clearTimeout(timer); cleanup(); } };
    } else {
      // Expand: hold the wide stage layout during the 190ms GPU slide so the right side stays
      // filled and zero reflows happen mid-motion, then commit the narrower width ONCE on finish.
      const holdMain = prev.w === 0 ? "var(--card-gap)" : `${prev.w}px`;
      const holdCard = prev.w === 0 ? "calc(var(--safe-left) + var(--card-gap))" : `calc(${prev.w}px + var(--safe-left))`;
      const holdTop = `${prev.w}px`;
      el.style.setProperty("--sb-hold-left", holdMain);
      el.style.setProperty("--sb-hold-card-left", holdCard);
      el.style.setProperty("--sb-hold-top-left", holdTop);
      el.classList.add("sb-anim", "sb-hold");

      // Sync FrameLayer at the held wide width so hosts match the held stage box.
      syncFrameLayerNow();

      // Native WKWebViews slide 0 -> +delta on the GPU and hold until the final narrow bounds commit.
      if (isDesktop()) {
        postDesktop({ type: "webview.slide", fromX: 0, toX: delta, durationMs: SLIDE_DURATION_MS, hold: true });
      }

      const holdOpts: KeyframeAnimationOptions = { ...opts, fill: "forwards" };
      const stageKf = [{ transform: "translate3d(0px, 0, 0)" }, { transform: `translate3d(${delta}px, 0, 0)` }];
      const lead = safeAnim(main, stageKf, holdOpts);
      safeAnim(topband, stageKf, holdOpts);
      safeAnim(el, stageKf, { ...holdOpts, pseudoElement: "::before" });
      safeAnim(sidebar, [{ transform: `translate3d(-${delta}px, 0, 0)` }, { transform: "translate3d(0px, 0, 0)" }], opts);
      for (const h of hosts) {
        const { x, y } = parseTranslate(h.style.transform);
        safeAnim(h, [
          { transform: `translate3d(${x}px, ${y}px, 0)` },
          { transform: `translate3d(${x + delta}px, ${y}px, 0)` },
        ], holdOpts);
      }

      const commitNarrow = () => {
        if (finished) return;
        cleanup();
        // Commit the final narrower layout ONCE (1 reflow total) and update native WKWebView bounds.
        syncFrameLayerNow();
      };
      const timer = setTimeout(commitNarrow, SLIDE_DURATION_MS + 40);
      if (lead) lead.onfinish = () => { clearTimeout(timer); commitNarrow(); };
      activeRef.current = {
        cancel: () => {
          clearTimeout(timer);
          cleanup();
          syncFrameLayerNow();
        },
      };
    }
  }, [mode, enabled]);

  // Clean up on unmount.
  useLayoutEffect(() => () => { activeRef.current?.cancel(); }, []);
}
