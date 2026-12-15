// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { toggleSidebar } from "./TopBand";
import { easeSidebarGlide, planSidebarSlide, sidebarGlidingOut, SLIDE_DURATION_MS } from "./sidebarSlide";
import { hideSidebarOnCollapse, sidebarCollapsed, sidebarHidden, sidebarMode, sidebarSheet, sidebarToggleStyle, sidebarWidth, winW } from "../state/store";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => h("div", { class: "frame-layer" }), syncFrameLayerNow: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };


describe("planSidebarSlide", () => {
  it("computes collapse/expand deltas and skips live drag or reduced motion", () => {
    expect(planSidebarSlide(252, 0, false, false)).toEqual({ kind: "collapse", delta: 252 });
    expect(planSidebarSlide(0, 252, false, false)).toEqual({ kind: "expand", delta: 252 });
    expect(planSidebarSlide(252, 68, false, false)).toEqual({ kind: "collapse", delta: 184 });
    expect(planSidebarSlide(252, 252, false, false)).toBeNull();
    expect(planSidebarSlide(252, 0, true, false)).toBeNull();
    expect(planSidebarSlide(252, 0, false, true)).toBeNull();
  });

  it("eases smoothly from 0 to 1 with symmetric smoothstep", () => {
    expect(easeSidebarGlide(0)).toBe(0);
    expect(easeSidebarGlide(0.25)).toBeCloseTo(0.15625, 5);
    expect(easeSidebarGlide(0.5)).toBeCloseTo(0.5, 5);
    expect(easeSidebarGlide(0.75)).toBeCloseTo(0.84375, 5);
    expect(easeSidebarGlide(1)).toBe(1);
    for (const hz of [60, 90, 120, 144]) {
      const dt = 1000 / hz / SLIDE_DURATION_MS;
      for (let t = 0; t < 1; t += dt) {
        const step = easeSidebarGlide(t + dt) - easeSidebarGlide(t);
        expect(step).toBeGreaterThanOrEqual(0);
        expect(step).toBeLessThanOrEqual(1.5 * dt);
      }
    }
  });
});

describe("useSidebarSlide synchronized 0-hop live glide", () => {
  let root: HTMLElement;
  let rafQueue: { id: number; cb: FrameRequestCallback }[];
  let nextRafId: number;

  const flushRaf = (now: number) => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const item of batch) item.cb(now);
  };

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });
    document.documentElement.setAttribute("data-motion", "full");
    winW.value = 1440;
    sidebarWidth.value = 252;
    hideSidebarOnCollapse.value = true;
    sidebarToggleStyle.value = "slide";
    sidebarCollapsed.value = false;
    sidebarHidden.value = false;
    sidebarSheet.value = false;
    sidebarGlidingOut.value = false;
    root = document.createElement("div");
    document.body.appendChild(root);
    act(() => render(h(Frame, {}), root));
    rafQueue.length = 0;
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    sidebarToggleStyle.value = "instant";
    sidebarSheet.value = false;
    sidebarGlidingOut.value = false;
    document.documentElement.removeAttribute("data-motion");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("instant mode snaps in 1 frame with zero rAF glide frames", () => {
    sidebarToggleStyle.value = "instant";
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(sidebarGlidingOut.value).toBe(false);
    expect(must(root.querySelector(".shell")).classList.contains("sb-anim")).toBe(false);
  });

  it("overlay mode keeps the page hidden/full-width and toggles the floating glass sheet without resizing", () => {
    sidebarToggleStyle.value = "overlay";
    // First press hides docked sidebar to enter full-width page
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(sidebarSheet.value).toBe(false);
    // Second press floats the sheet over the full-width page with a transparent click-outside scrim (no topbar wash)
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(sidebarSheet.value).toBe(true);
    expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
    expect(root.querySelector(".sb-scrim.sb-scrim-clear.open")).not.toBeNull();
    // Third press closes the floating sheet (same pre-mounted scrim stays in DOM, .open removed)
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(sidebarSheet.value).toBe(false);
    expect(root.querySelector(".sb-scrim.sb-scrim-clear.open")).toBeNull();
  });

  it("collapse (252 -> 0) keeps the SAME sidebar DOM node sliding smoothly and unfolds .tb-sb-slot via --sb-p", () => {
    const sbBefore = must(root.querySelector<HTMLElement>(".sidebar:not(.sheet)"));
    expect(sbBefore).not.toBeNull();

    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    expect(shell.classList.contains("sb-anim")).toBe(true);
    expect(shell.classList.contains("sb-live")).toBe(true);
    expect(sidebarGlidingOut.value).toBe(true);
    expect(shell.style.getPropertyValue("--sbw")).toBe("252px");
    expect(shell.style.getPropertyValue("--sb-p")).toBe("1.0000");
    // Exact same Sidebar DOM node (zero unmount/remount flash on Frame 0).
    const sbDuring = must(root.querySelector<HTMLElement>(".sidebar:not(.sheet)"));
    expect(sbDuring).toBe(sbBefore);
    // Show sidebar button is wrapped in .tb-sb-slot (starts at --sb-p = 1 -> 0px width, 0 opacity).
    expect(root.querySelector(".topband .tb-sb-slot")).not.toBeNull();

    // Mid-glide (t = 90ms / 180ms = 0.5 -> ease = 0.5 -> w = 126px, progress = 0.5)
    act(() => flushRaf(1000));
    act(() => flushRaf(1000 + SLIDE_DURATION_MS / 2));
    const midW = Number.parseInt(shell.style.getPropertyValue("--sbw"), 10);
    expect(midW).toBeGreaterThan(0);
    expect(midW).toBeLessThan(252);
    expect(Number.parseFloat(shell.style.getPropertyValue("--sb-p"))).toBeCloseTo(0.5, 1);
    expect(shell.style.getPropertyValue("--sb-full-w")).toBe("252px");

    // Finish (t >= 180ms)
    act(() => flushRaf(1000 + SLIDE_DURATION_MS + 10));
    expect(shell.style.getPropertyValue("--sbw")).toBe("0px");
    expect(shell.style.getPropertyValue("--sb-p")).toBe("");
    expect(shell.classList.contains("sb-anim")).toBe(false);
    expect(shell.classList.contains("sb-live")).toBe(false);
    expect(sidebarGlidingOut.value).toBe(false);
    expect(root.querySelector(".sidebar:not(.sheet)")).toBeNull();
  });

  it("expand (0 -> 252) glides --sbw, slides sidebar in, and folds .tb-sb-slot cleanly without popping", () => {
    // First collapse and finish
    act(() => toggleSidebar());
    act(() => flushRaf(1000));
    act(() => flushRaf(1000 + SLIDE_DURATION_MS + 10));
    expect(sidebarMode.value).toBe("hidden");

    // Now expand back to full
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("full");
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    expect(shell.classList.contains("sb-anim")).toBe(true);
    expect(shell.classList.contains("sb-live")).toBe(true);
    expect(shell.style.getPropertyValue("--sbw")).toBe("0px");
    // .tb-sb-slot stays mounted during expand so it folds away smoothly instead of popping off on Frame 0.
    expect(root.querySelector(".topband .tb-sb-slot")).not.toBeNull();

    // Mid-glide
    act(() => flushRaf(2000));
    act(() => flushRaf(2000 + SLIDE_DURATION_MS / 2));
    const midW = Number.parseInt(shell.style.getPropertyValue("--sbw"), 10);
    expect(midW).toBeGreaterThan(0);
    expect(midW).toBeLessThan(252);

    // Finish
    act(() => flushRaf(2000 + SLIDE_DURATION_MS + 10));
    expect(shell.style.getPropertyValue("--sbw")).toBe("252px");
    expect(shell.classList.contains("sb-anim")).toBe(false);
    expect(shell.classList.contains("sb-live")).toBe(false);
    expect(root.querySelector(".topband .tb-sb-slot")).toBeNull();
  });

  it("keeps the pane at the visible edge when the saved width changes during expansion", () => {
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    act(() => toggleSidebar());
    act(() => flushRaf(100));
    act(() => flushRaf(400));
    act(() => toggleSidebar());
    act(() => flushRaf(500));
    act(() => { sidebarWidth.value = 310; });
    expect(shell.style.getPropertyValue("--sbw")).toBe("0px");
    act(() => flushRaf(501)); // Same rounded width. No DOM repair from the animation.
    expect(shell.style.getPropertyValue("--sbw")).toBe("0px");
    act(() => flushRaf(800));
    expect(shell.style.getPropertyValue("--sbw")).toBe("310px");
    act(() => toggleSidebar());
    expect(shell.style.getPropertyValue("--sbw")).toBe("310px");
  });

  it("works on machines with Reduce Motion enabled (smooth 180ms glide when Slide is explicitly selected)", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => toggleSidebar());
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    expect(shell.classList.contains("sb-anim")).toBe(true);
    act(() => flushRaf(3000));
    act(() => flushRaf(3000 + 90));
    const midW = Number.parseInt(shell.style.getPropertyValue("--sbw"), 10);
    expect(midW).toBeGreaterThan(0);
    expect(midW).toBeLessThan(252);
    act(() => flushRaf(3000 + SLIDE_DURATION_MS + 10));
    expect(shell.style.getPropertyValue("--sbw")).toBe("0px");
    expect(shell.classList.contains("sb-anim")).toBe(false);
  });

  it("handles 1,000 rapid Cmd+S toggles smoothly with continuous O(1) reversal and only 1 active rAF", () => {
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    // Start collapsing and advance halfway to 126px
    act(() => toggleSidebar());
    act(() => flushRaf(4000));
    act(() => flushRaf(4000 + SLIDE_DURATION_MS / 2));
    const midBefore = Number.parseFloat(shell.style.getPropertyValue("--sbw"));
    expect(midBefore).toBeGreaterThan(50);
    expect(midBefore).toBeLessThan(200);

    // Spam 1,000 rapid toggles synchronously (even count -> back to hidden target, odd -> full)
    const t0 = performance.now();
    act(() => {
      for (let i = 0; i < 1001; i++) toggleSidebar();
    });
    const elapsedMs = performance.now() - t0;
    console.log(`[BENCH] 1,001 rapid Cmd+S toggles (Slide O(1) reversible): ${elapsedMs.toFixed(2)} ms (${((elapsedMs * 1000) / 1001).toFixed(1)} µs/toggle)`);

    // Must remain O(1) coalesced (1 glide rAF + at most 1 coalesced IslandHost dock rAF, NEVER 1,002)
    // and NEVER snap --sbw back to 0 or 252 mid-flight.
    expect(rafQueue.length).toBeLessThanOrEqual(2);
    expect(Number.parseFloat(shell.style.getPropertyValue("--sbw"))).toBeCloseTo(midBefore, 1);

    // Finishes smoothly to the final target (full = 252px) on the same synthetic rAF clock
    act(() => flushRaf(4000 + SLIDE_DURATION_MS * 2 + 50));
    expect(shell.style.getPropertyValue("--sbw")).toBe("252px");
    expect(shell.classList.contains("sb-anim")).toBe(false);
  });

  it("never cancels out or leaves stuck state across 100 rapid mid-flight reversals and even bursts", () => {
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    // Even burst before any render (2 toggles -> stays full, no stuck signals)
    act(() => { toggleSidebar(); toggleSidebar(); });
    expect(sidebarMode.value).toBe("full");
    expect(sidebarGlidingOut.value).toBe(false);
    expect(shell.classList.contains("sb-anim")).toBe(false);

    // 100 alternating mid-flight reversals spaced every 20ms
    let clock = performance.now();
    for (let i = 0; i < 100; i++) {
      act(() => toggleSidebar());
      clock += 20;
      act(() => flushRaf(clock));
      expect(rafQueue.length).toBeLessThanOrEqual(2);
    }
    // 100 toggles from full -> final mode is full (252px), glides smoothly to completion
    clock += SLIDE_DURATION_MS + 50;
    act(() => flushRaf(clock));
    expect(sidebarMode.value).toBe("full");
    expect(shell.style.getPropertyValue("--sbw")).toBe("252px");
    expect(shell.classList.contains("sb-anim")).toBe(false);
    expect(sidebarGlidingOut.value).toBe(false);
  });

  it("preserves sb-anim, sb-live, sb-sliding, and live --sbw across mid-flight Frame re-renders", () => {
    const shell = must(root.querySelector<HTMLElement>(".shell"));
    act(() => toggleSidebar());
    act(() => flushRaf(5000));
    act(() => flushRaf(5000 + SLIDE_DURATION_MS / 2));
    const midW = shell.style.getPropertyValue("--sbw");
    expect(Number.parseInt(midW, 10)).toBeGreaterThan(0);
    expect(Number.parseInt(midW, 10)).toBeLessThan(252);

    // Mid-flight reversal forces <Frame /> to re-render with mode="full"; classes and --sbw must stay intact.
    act(() => toggleSidebar());
    expect(shell.classList.contains("sb-anim")).toBe(true);
    expect(shell.classList.contains("sb-live")).toBe(true);
    expect(shell.classList.contains("sb-sliding")).toBe(true);
    expect(shell.style.getPropertyValue("--sbw")).toBe(midW);

    act(() => flushRaf(5000 + SLIDE_DURATION_MS * 2 + 50));
    expect(shell.classList.contains("sb-anim")).toBe(false);
    expect(shell.classList.contains("sb-live")).toBe(false);
    expect(shell.classList.contains("sb-sliding")).toBe(false);
    expect(shell.style.getPropertyValue("--sbw")).toBe("252px");
  });
});
