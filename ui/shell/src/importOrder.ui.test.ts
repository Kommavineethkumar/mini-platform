// @vitest-environment happy-dom
// Import-order safety (a module cycle that only breaks when one particular module is loaded first).
//
// The shell has cycles by design (state/store ⇄ frame/bridge …), and they work as long as nothing reads a cycle member while
// its module is still being evaluated. A new static import from a page or a frame component back into the frame layer
// (Settings → SurfacePage → AppFrame → micRuntime → store) broke exactly that: "Cannot access 'hooks' before initialization",
// in the release bundle and in any test that happened to load the page first. So:
//   1. the real entry (main.tsx) must load and render, and
//   2. every page, frame component and state module must load when it is the FIRST module imported in a fresh module graph.
//      That is one module graph for each of the shell's modules, so it is shared out over importOrder.part1 to part4
//      (see importOrderParts.ts), each in a worker of its own.
// Fix a failure by importing lazily (`import()` inside an effect, see pages/settings/SurfacePage.tsx) or by moving the shared
// piece into a leaf module that imports nothing from state/ or frame/.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { PARTS, modules, partOf } from "./importOrderParts";

afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

describe("module import order", () => {
  // Cold-imports the whole shell module graph (main.tsx, then the window module): ~4s alone, half a minute
  // on a machine that is busy with other work.
  it("the shell entry loads and renders", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "t", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
    const root = document.createElement("div"); root.id = "root"; document.body.appendChild(root);
    await expect(import("./main")).resolves.toBeDefined();
    // The entry starts the window's own code (the frame, the command list) without waiting for it: the entry has only
    // loaded once those have too, and a module graph reset while they are still arriving would strand the next import.
    const { loadWindowModule, windowModule } = await import("./windowModule");
    await expect(loadWindowModule()).resolves.toBeDefined();
    await expect(import("./frame/commands")).resolves.toBeDefined();
    expect(windowModule.value).not.toBeNull();
    // What the window loads for itself once it is up (a card, a panel) is waited for too, for the same reason.
    await vi.dynamicImportSettled();
  }, 120_000);

  it("finds the modules", () => { expect(modules.length).toBeGreaterThan(100); });

  it("has every module in one of the parts, and a test file for each part", () => {
    const parts = Array.from({ length: PARTS }, (_, i) => i + 1);
    expect(parts.flatMap(partOf).sort()).toEqual(modules);
    const files = readdirSync(__dirname).filter((f) => /^importOrder\.part\d+\.ui\.test\.ts$/.test(f)).sort();
    expect(files).toEqual(parts.map((n) => `importOrder.part${n}.ui.test.ts`));
  });
});
