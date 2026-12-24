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
import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(__dirname);
// A browser fixture is an entry for its own page (it renders into that page's markup), never a module the shell imports.
const skip = (f: string) => /\.(test|ui\.test|fixture)\.tsx?$/.test(f) || f.endsWith(".d.ts") || f.endsWith(".css");
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(n) && !skip(n)) out.push(p);
  }
  return out;
}
const modules = walk(SRC).map((p) => relative(SRC, p)).filter((f) => f !== "main.tsx" && f !== "vite-env.d.ts").sort();

afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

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

  it("finds the modules", () => { expect(modules.length).toBeGreaterThan(100); });

  // One test per module would be slow to report; collect every failure so a fix sees them all. In quarters, because the shell has
  // some 1,500 modules now and each loads a fresh graph: all of them in one test outlast its limit on a slower computer.
  it.each([1, 2, 3, 4])("every module loads when it is the first import of a fresh module graph, part %i of 4", async (part) => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    const failed: string[] = [];
    for (const f of modules.filter((_, i) => i % 4 === part - 1)) {
      vi.resetModules();
      try { await import(/* @vite-ignore */ `./${f.replace(/\.tsx?$/, "")}`); }
      catch (e) { failed.push(`${f}: ${(e as Error).message.split("\n")[0]}`); }
    }
    expect(failed).toEqual([]);
  }, 300_000);
});
