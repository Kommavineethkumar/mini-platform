// @vitest-environment happy-dom
// NU11: Windows and Linux keep the operating system's title bar, so the shell leaves room for traffic lights only on
// macOS, where the desktop draws them over the window (crates/mini-desktop/src/titlebar.rs).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { geometry } from "./voice/geometry";
import { TRAFFIC_LIGHTS_W } from "../state/island";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) { act(() => render(null, root!)); root.remove(); root = undefined; }
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Render the frame as the desktop of `platform` would load it (no `__MINI__` at all: a browser, `mini serve --dev`). */
async function shellClasses(platform?: "macos" | "windows" | "linux"): Promise<string[]> {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  if (platform) {
    vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", desktop: true, platform, windowId: "main" });
    vi.stubGlobal("ipc", { postMessage: vi.fn() });
  }
  const { Frame } = await import("./Frame"); // module constants read __MINI__ at import
  const { sidebarCollapsed, sidebarSheet, winW } = await import("../state/store");
  winW.value = 1400; sidebarCollapsed.value = true; sidebarSheet.value = false; // the rail: the band starts at the window's corner
  root = document.createElement("div");
  document.body.appendChild(root);
  act(() => render(h(Frame, {}), root!));
  return [...(root.querySelector(".shell")?.classList ?? [])];
}

describe("traffic-light room (NU11)", () => {
  // The first test pays for loading the whole frame cold, which now takes more than the default 5 s here.
  it("is reserved on macOS only", async () => {
    expect(await shellClasses("macos")).toEqual(expect.arrayContaining(["desktop", "traffic"]));
  }, 30_000);
  it("is not reserved on Windows or Linux, which keep their native title bar", async () => {
    for (const platform of ["windows", "linux"] as const) {
      const classes = await shellClasses(platform);
      expect(classes, platform).toContain("desktop");
      expect(classes, platform).not.toContain("traffic");
      vi.resetModules();
      if (root) { act(() => render(null, root!)); root.remove(); root = undefined; }
    }
  });
  it("is released in full screen, where macOS hides the buttons, and reserved again after (Classic: the shell and the sidebar header)", async () => {
    const classes = await shellClasses("macos");
    expect(classes).toContain("traffic");
    const { receiveFullScreen } = await import("../state/fullScreen"); // the module instance Frame was loaded with
    const drag = () => root!.querySelector(".sidebar .drag");
    expect(drag()?.classList.contains("traffic")).toBe(true);
    act(() => { receiveFullScreen(true); });
    expect(root!.querySelector(".shell")?.classList.contains("traffic")).toBe(false);
    expect(drag()?.classList.contains("traffic")).toBe(false);
    act(() => { receiveFullScreen(false); });
    expect(root!.querySelector(".shell")?.classList.contains("traffic")).toBe(true);
    expect(drag()?.classList.contains("traffic")).toBe(true);
  });
  it("the island band keeps clear of traffic lights outside full screen only", async () => {
    vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", desktop: true, platform: "macos", windowId: "main" });
    const { currentGeometry } = await import("./voice/IslandHost");
    const { receiveFullScreen } = await import("../state/fullScreen");
    const { sidebarCollapsed, sidebarSheet, winW } = await import("../state/store");
    winW.value = 1400; sidebarCollapsed.value = true; sidebarSheet.value = false;
    expect(currentGeometry().safeLeft).toBe(TRAFFIC_LIGHTS_W);
    receiveFullScreen(true);
    expect(currentGeometry().safeLeft).toBe(14);
    receiveFullScreen(false);
  });
  it("is not reserved outside the desktop", async () => {
    expect(await shellClasses()).not.toContain("traffic");
  });

  it("the island band keeps clear of traffic lights only when there are some", () => {
    // IslandHost passes `desktop` = macOS only; Windows and Linux start the band at the usual 14 px.
    expect(geometry({ winW: 1440, winH: 900, sbw: 68, desktop: false, sidebarFull: false }).safeLeft).toBe(14);
    expect(geometry({ winW: 1440, winH: 900, sbw: 68, desktop: true, sidebarFull: false }).safeLeft).toBe(TRAFFIC_LIGHTS_W);
    const host = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "voice", "IslandHost.tsx"), "utf8");
    expect(host).toMatch(/const desktop = .*__MINI__\?\.token && .*__MINI__\?\.platform === "macos";/);
  });

  it("every stylesheet inset the width of the traffic lights is gated on macOS", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..");
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (f.endsWith(".css")) out.push(p);
      }
      return out;
    };
    const found: string[] = [];
    for (const file of walk(src)) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/padding-left:\s*(7[6-9]|8[0-4])px/.test(m[2]!)) continue;
        const selector = m[1]!.trim();
        found.push(selector);
        expect(selector, `${file.slice(src.length + 1)}: ${selector}`).toMatch(/\.traffic\b|html\.mini-macos/);
      }
    }
    expect(found.length).toBeGreaterThanOrEqual(3); // the rail's band, the sidebar's first row, a pop-out's bar
  });
});
