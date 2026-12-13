// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { toggleSidebar } from "./TopBand";
import { centerClipForHost, planSidebarSlide, SLIDE_DURATION_MS } from "./sidebarSlide";
import { hideSidebarOnCollapse, sidebarCollapsed, sidebarHidden, sidebarMode, sidebarSheet, sidebarToggleStyle, sidebarWidth, winW } from "../state/store";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => h("div", { class: "frame-layer" }), syncFrameLayerNow: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

describe("planSidebarSlide", () => {
  it("computes collapse/expand deltas and skips live drag or reduced motion", () => {
    expect(planSidebarSlide(252, 0, false, false)).toEqual({ kind: "collapse", delta: 252 });
    expect(planSidebarSlide(0, 252, false, false)).toEqual({ kind: "expand", delta: 252 });
    expect(planSidebarSlide(252, 68, false, false)).toEqual({ kind: "collapse", delta: 184 });
    expect(planSidebarSlide(252, 252, false, false)).toBeNull();
    expect(planSidebarSlide(252, 0, true, false)).toBeNull();
    expect(planSidebarSlide(252, 0, false, true)).toBeNull();
  });

  it("computes exact center-anchored clip insets for 1-pane and 2-pane split layouts", () => {
    // 1-pane spanning [0..1400], delta=252 -> half=126 clipped symmetrically on both sides.
    expect(centerClipForHost(0, 1400, 0, 1400, 252)).toEqual({ clipL: 126, clipR: 126 });
    // 2-pane split [0..700] and [700..1400]: left pane clips 126 on left, right pane clips 126 on right.
    expect(centerClipForHost(0, 700, 0, 1400, 252)).toEqual({ clipL: 126, clipR: 0 });
    expect(centerClipForHost(700, 700, 0, 1400, 252)).toEqual({ clipL: 0, clipR: 126 });
  });
});

describe("useSidebarSlide GPU FLIP choreography", () => {
  let root: HTMLElement;
  let ipcMessages: Record<string, unknown>[];
  let animCalls: { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; anim: { cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null } }[];

  beforeEach(() => {
    ipcMessages = [];
    animCalls = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
    (window as unknown as Record<string, unknown>).ipc = { postMessage: (s: string) => { ipcMessages.push(JSON.parse(s)); } };
    document.documentElement.setAttribute("data-motion", "full");
    Element.prototype.animate = vi.fn(function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      const anim = { cancel: vi.fn(), onfinish: null as (() => void) | null };
      animCalls.push({ el: this, keyframes: (keyframes as Keyframe[]) ?? [], options: (options as KeyframeAnimationOptions) ?? {}, anim });
      return anim as unknown as Animation;
    });
    winW.value = 1440;
    sidebarWidth.value = 252;
    hideSidebarOnCollapse.value = true;
    sidebarToggleStyle.value = "slide";
    sidebarCollapsed.value = false;
    sidebarHidden.value = false;
    sidebarSheet.value = false;
    root = document.createElement("div");
    document.body.appendChild(root);
    act(() => render(h(Frame, {}), root));
    ipcMessages.length = 0;
    animCalls.length = 0;
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    sidebarToggleStyle.value = "instant";
    sidebarSheet.value = false;
    document.documentElement.removeAttribute("data-motion");
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
    delete (window as unknown as Record<string, unknown>).ipc;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("instant mode snaps in 1 frame with zero stage animations and zero webview.slide IPC", () => {
    sidebarToggleStyle.value = "instant";
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(animCalls.length).toBe(0);
    expect(ipcMessages.filter((m) => m.type === "webview.slide")).toEqual([]);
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
    expect(root.querySelector(".sb-scrim.sb-scrim-clear")).not.toBeNull();
    // Third press closes the floating sheet
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    expect(sidebarSheet.value).toBe(false);
  });

  it("collapse (252 -> 0) commits wide layout once, freezes FrameLayer (.sb-sliding), and expands evenly around center", () => {
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("hidden");
    const shell = root.querySelector<HTMLElement>(".shell")!;
    expect(shell.classList.contains("sb-anim")).toBe(true);
    expect(shell.classList.contains("sb-sliding")).toBe(true);
    expect(shell.classList.contains("sb-hold")).toBe(false);

    const slides = ipcMessages.filter((m) => m.type === "webview.slide");
    expect(slides).toEqual([{ type: "webview.slide", fromX: 252, toX: 0, durationMs: SLIDE_DURATION_MS, hold: false }]);

    const mainAnim = animCalls.find((c) => c.el.classList.contains("main"));
    expect(mainAnim).toBeTruthy();
    expect(mainAnim!.keyframes).toEqual([
      { transform: "translate3d(126px, 0, 0)", clipPath: "inset(0px 126px 0px 126px)" },
      { transform: "translate3d(0px, 0, 0)", clipPath: "inset(0px 0px 0px 0px)" },
    ]);
    // Topband itself is not translated so middle island and right-hand controls stay anchored.
    expect(animCalls.find((c) => c.el.classList.contains("topband"))).toBeUndefined();

    // Finishing the animation clears .sb-anim and .sb-sliding cleanly.
    mainAnim!.anim.onfinish?.();
    expect(shell.classList.contains("sb-anim")).toBe(false);
    expect(shell.classList.contains("sb-sliding")).toBe(false);
  });

  it("expand (0 -> 252) holds wide stage (.sb-hold + .sb-sliding), contracts evenly around center, and commits narrow width once on finish", () => {
    // First collapse to hidden and finish
    act(() => toggleSidebar());
    animCalls.find((c) => c.el.classList.contains("main"))?.anim.onfinish?.();
    ipcMessages.length = 0;
    animCalls.length = 0;

    // Now expand back to full
    act(() => toggleSidebar());
    expect(sidebarMode.value).toBe("full");
    const shell = root.querySelector<HTMLElement>(".shell")!;
    expect(shell.classList.contains("sb-anim")).toBe(true);
    expect(shell.classList.contains("sb-sliding")).toBe(true);
    expect(shell.classList.contains("sb-hold")).toBe(true);

    const slides = ipcMessages.filter((m) => m.type === "webview.slide");
    expect(slides).toEqual([{ type: "webview.slide", fromX: 0, toX: 252, durationMs: SLIDE_DURATION_MS, hold: true }]);

    const mainAnim = animCalls.find((c) => c.el.classList.contains("main"));
    const sbAnim = animCalls.find((c) => c.el.classList.contains("sidebar"));
    expect(mainAnim!.keyframes).toEqual([
      { transform: "translate3d(0px, 0, 0)", clipPath: "inset(0px 0px 0px 0px)" },
      { transform: "translate3d(126px, 0, 0)", clipPath: "inset(0px 126px 0px 126px)" },
    ]);
    expect(sbAnim!.keyframes).toEqual([{ transform: "translate3d(-252px, 0, 0)" }, { transform: "translate3d(0px, 0, 0)" }]);

    // On finish, .sb-hold and .sb-sliding are released so narrow layout commits ONCE.
    mainAnim!.anim.onfinish?.();
    expect(shell.classList.contains("sb-hold")).toBe(false);
    expect(shell.classList.contains("sb-sliding")).toBe(false);
    expect(shell.classList.contains("sb-anim")).toBe(false);
  });
});
