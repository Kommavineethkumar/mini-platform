// @vitest-environment happy-dom
// The continuous sidebar (docs/design/continuous-sidebar-and-modular-surfaces.md § 2, § 5): one 48 px band, the seam and
// selection tokens, the selected row joining the first column (`data-focus-col`), traffic-light room only under
// `.traffic`, and the reduced-motion and forced-colors rules. The style sheets are read as text: happy-dom lays nothing out.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { focusedId, layout, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import type { ShellLayout } from "../state/layout";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

const src = join(dirname(fileURLToPath(import.meta.url)), "..");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const styles = strip(readFileSync(join(src, "styles.css"), "utf8"));
const sidebar = strip(readFileSync(join(src, "sidebar.css"), "utf8"));
const all = `${styles}\n${sidebar}`;

/** The bodies of every `@media (<query>)` block of `css`. */
function media(css: string, query: string): string {
  const out: string[] = [];
  const head = `@media (${query})`;
  for (let at = css.indexOf(head); at !== -1; at = css.indexOf(head, at + 1)) {
    const open = css.indexOf("{", at);
    let depth = 1, i = open + 1;
    for (; i < css.length && depth > 0; i++) { if (css[i] === "{") depth++; else if (css[i] === "}") depth--; }
    out.push(css.slice(open + 1, i - 1));
  }
  return out.join("\n");
}
/** The declarations of the first rule whose selector list contains `selector`. */
function rule(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at === -1) return "";
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
}

describe("tokens", () => {
  it("declares one 48 px band and the continuity tokens", () => {
    expect(styles).toMatch(/--band-h:\s*48px/);
    expect(styles).toMatch(/--seam-fade:\s*24px/);
    expect(styles).toMatch(/--canvas-recess:\s*inset 1px 0 0 var\(--hair\)/);
    expect(styles).toMatch(/--sb-sel-ground:\s*var\(--ground\)/);
    expect(styles).toMatch(/--detent-tick:\s*var\(--sys-accent\)/);
  });
  it("uses the band height instead of repeating it", () => {
    expect(all.match(/var\(--band-h/g)?.length ?? 0).toBeGreaterThan(2);
    expect(all).toContain("var(--seam-fade");
    expect(all).toContain("var(--canvas-recess");
    expect(all).toContain("var(--detent-tick");
  });
});

describe("sidebar selection pills", () => {
  it("uses translucent glass selection pills on rows and pins without pitch-black ground fills", () => {
    const rowSel = rule(sidebar, ".sb-item.sel");
    expect(rowSel).toContain("background: var(--c-row-sel-c, var(--sb-sel))");
    expect(rowSel).toContain("box-shadow: var(--sb-selshadow)");
    const pinSel = rule(sidebar, '.app-btn.sb-pin[aria-pressed="true"]');
    expect(pinSel).toContain("background: var(--sb-sel)");
    expect(pinSel).toContain("box-shadow: var(--sb-selshadow)");
    expect(sidebar).not.toContain("--sb-sel-ground");
    expect(sidebar).not.toMatch(/data-focus-col="first"/);
  });
});

describe("traffic-light room", () => {
  it("is only ever reserved under .traffic", () => {
    expect(rule(styles, ".shell.traffic.rail .topband, .shell.traffic.nosb .topband")).toContain("padding-left: 80px");
    expect(rule(sidebar, ".sidebar .drag.traffic")).toContain("padding-left: 80px");
    for (const css of [styles, sidebar]) {
      for (const m of css.matchAll(/([^{}]+)\{[^{}]*padding-left:\s*80px[^{}]*\}/g)) expect(m[1], m[0]).toContain(".traffic");
    }
    // The skin's drag strip is tall enough to clear the lights only where they are drawn.
    expect(rule(styles, ".shell.traffic .skin-edge")).toContain("28px");
    expect(rule(styles, ".skin-edge {")).toContain("6px");
  });
});

describe("reduced motion", () => {
  it("stops the layout transitions for the setting and for the system preference", () => {
    expect(all).toMatch(/:root\[data-motion="reduced"\] \.shell\[data-stage\] \.topband[^{]*\{\s*transition:\s*none/);
    expect(rule(styles, ':root[data-motion="reduced"] .shell[data-stage="launcher-strip"] .topband')).toContain("transform: none");
    const reduced = `${media(styles, "prefers-reduced-motion: reduce")}\n${media(sidebar, "prefers-reduced-motion: reduce")}`;
    expect(reduced).toMatch(/\.shell \.sidebar,[^{]*\.shell \.topband,[^{]*\.shell \.main\s*\{\s*transition:\s*none/);
    expect(reduced).toMatch(/\.shell\[data-stage\] \.topband,[^{]*\.skin-exit\s*\{\s*transition:\s*none/);
    expect(reduced).toMatch(/\.sb-grip::before,[^{]*\.sb-grip::after\s*\{\s*transition:\s*none;\s*transform:\s*none/);
  });
  it("lets `data-motion=\"full\"` overrule the system preference in every such rule", () => {
    for (const css of [styles, sidebar]) {
      const body = media(css, "prefers-reduced-motion: reduce");
      expect(body.length).toBeGreaterThan(0);
      for (const m of body.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
        for (const sel of m[1].split(",")) expect(sel.trim(), sel).toMatch(/^:root:not\(\[data-motion="full"\]\)/);
      }
    }
  });
});

describe("forced colors", () => {
  it("swaps the tokens for system colors and outlines what a shadow used to separate", () => {
    const fc = media(styles, "forced-colors: active");
    expect(fc).toMatch(/--canvas-recess:\s*inset 1px 0 0 CanvasText/);
    expect(fc).toMatch(/--sb-sel-ground:\s*Canvas\b/);
    expect(fc).toMatch(/--detent-tick:\s*Highlight/);
    expect(fc).toMatch(/\.skin-exit\s*\{\s*outline:\s*1px solid CanvasText/);
    expect(media(sidebar, "forced-colors: active")).toMatch(/\.sb-grip\[data-detent\]::before\s*\{\s*background:\s*Highlight/);
  });
});

describe("data-focus-col on the shell", () => {
  let root: HTMLElement;
  const item = (id: string) => ({ id, appId: "dev.mini.notes", viewId: "main", slot: "pane" });
  const shell = () => root.querySelector<HTMLElement>(".shell")!;
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false;
    layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(Frame, {}), root));
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null; vi.unstubAllGlobals(); });

  it("is none with no panes, first for the first column and other for any column after it", () => {
    expect(shell().dataset.focusCol).toBe("none");
    act(() => { layout.value = { mode: 2, items: [item("a"), item("b")] } as ShellLayout; focusedId.value = "a"; });
    expect(shell().dataset.focusCol).toBe("first");
    act(() => { focusedId.value = "b"; });
    expect(shell().dataset.focusCol).toBe("other");
    act(() => { focusedId.value = "a"; });
    expect(shell().dataset.focusCol).toBe("first");
  });
  it("reserves no traffic-light room in a browser, and names its stage", () => {
    expect(shell().classList.contains("traffic")).toBe(false);
    expect(shell().classList.contains("desktop")).toBe(false);
    expect(shell().dataset.stage).toBe("full-shell");
    expect(shell().hasAttribute("data-skin")).toBe(false);
  });
});

describe("frame layer disposal", () => {
  it("ignores queued host sync and placement after unmount, including after a remount", async () => {
    const { FrameLayer } = await vi.importActual<typeof import("./layer/FrameLayer")>("./layer/FrameLayer");
    const microtasks: VoidFunction[] = [];
    const frames: FrameRequestCallback[] = [];
    const resizeCallbacks: VoidFunction[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    vi.stubGlobal("queueMicrotask", (f: VoidFunction) => microtasks.push(f));
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: VoidFunction) { resizeCallbacks.push(callback); }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const schedule = vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => { frames.push(f); return frames.length; });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const root = document.createElement("div");
    document.body.appendChild(root);
    try {
      layout.value = { mode: 1, items: [{ id: "lifecycle", appId: "missing", viewId: "main", slot: "pane" }] };
      act(() => render(h(FrameLayer, {}), root));
      const oldLayer = root.querySelector<HTMLElement>(".frame-layer")!;
      expect(oldLayer.querySelectorAll(".fl-host")).toHaveLength(1);
      const oldMicrotasks = microtasks.splice(0);
      const oldFrames = frames.splice(0);
      expect(oldMicrotasks.length).toBeGreaterThan(0);
      expect(oldFrames.length).toBeGreaterThan(0);
      act(() => render(null, root));
      expect(cancel).toHaveBeenCalled();
      expect(oldLayer.children).toHaveLength(0);
      act(() => render(h(FrameLayer, {}), root));
      const newLayer = root.querySelector<HTMLElement>(".frame-layer")!;
      const measure = vi.spyOn(oldLayer, "getBoundingClientRect");
      schedule.mockClear();
      act(() => { oldMicrotasks.forEach((f) => f()); oldFrames.forEach((f) => f(16)); });
      expect(oldLayer.children).toHaveLength(0);
      expect(measure).not.toHaveBeenCalled();
      expect(schedule).not.toHaveBeenCalled();
      expect(newLayer.querySelectorAll(".fl-host")).toHaveLength(1);
      act(() => microtasks.splice(0).forEach((f) => f()));
      expect(newLayer.querySelectorAll(".fl-host")).toHaveLength(1);
      // Leave the new layer idle before delivering the old observer's already queued notification.
      vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
      act(() => frames.splice(0).forEach((f) => f(16)));
      schedule.mockClear();
      act(() => resizeCallbacks[0]!());
      expect(schedule).not.toHaveBeenCalled();
    } finally {
      act(() => render(null, root)); root.remove();
      layout.value = { mode: 1, items: [] };
      vi.restoreAllMocks(); vi.unstubAllGlobals();
    }
  });
});
