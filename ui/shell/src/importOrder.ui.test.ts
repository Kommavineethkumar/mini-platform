// @vitest-environment happy-dom
// Import-order safety (a module cycle that only breaks when one particular module is loaded first).
//
// The shell has cycles by design (state/store ⇄ frame/bridge …), and they work as long as nothing reads a cycle member while
// its module is still being evaluated. A new static import from a page or a frame component back into the frame layer
// (Settings → SurfacePage → AppFrame → micRuntime → store) broke exactly that: "Cannot access 'hooks' before initialization",
// in the release bundle and in any test that happened to load the page first. So:
//   1. the real entry (main.tsx) must load and render, and
//   2. every page, frame component and state module must load when it is the FIRST module imported in a fresh module graph.
// Fix a failure by importing lazily (`import()` inside an effect, see pages/settings/SurfacePage.tsx) or by moving the shared
// piece into a leaf module that imports nothing from state/ or frame/.
// The first is checked here; the second in importOrder.<n>.ui.test.ts, a part of the modules each (importOrder.fixture.ts).
import { describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { freshAfterEach, modules, partOf, PARTS } from "./importOrder.fixture";

freshAfterEach();

describe("module import order", () => {
  // Cold-imports the whole shell module graph (main.tsx, then the window module): ~4s alone, over 13s on a loaded machine.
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
  }, 60_000);

  it("finds the modules, and each is in one part that has its file", () => {
    expect(modules.length).toBeGreaterThan(1000);
    const parts = Array.from({ length: PARTS }, (_, i) => i + 1);
    expect(parts.flatMap(partOf).sort()).toEqual(modules);
    expect(readdirSync(__dirname).filter((f) => /^importOrder\.\d+\.ui\.test\.ts$/.test(f)).sort()).toEqual(parts.map((n) => `importOrder.${n}.ui.test.ts`));
  });
});
