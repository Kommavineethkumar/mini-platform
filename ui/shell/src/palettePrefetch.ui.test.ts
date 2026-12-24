// @vitest-environment happy-dom
// The palette's chunk (W7 item 10): the entry (main.tsx) leaves it for after the first screen (state/firstScreen.ts), so the
// first Mod+K does not wait on it; a press before then waits on the very same module. Each test boots the real entry in a
// fresh module graph with the palette module counted. Mod+K latency, cold and warm: frame/paletteModK.ui.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";

type Idle = () => void;
const loads = { asked: 0 };
/** The palette module, counted once per module graph however many importers race for it. */
const countedPalette = () => {
  let once: Promise<unknown> | null = null;
  return (orig: () => Promise<unknown>) => {
    if (!once) { loads.asked++; once = orig(); }
    return once;
  };
};
let idle: Idle[] = [];
/** What the entry leaves for after the first screen. */
let later: (() => unknown)[] = [];

async function boot(): Promise<void> {
  vi.resetModules();
  { const count = countedPalette(); vi.doMock("./frame/Palette", (orig) => count(orig) as Promise<typeof import("./frame/Palette")>); }
  vi.doMock("./state/firstScreen", () => ({ afterFirstScreen: (job: () => unknown) => { later.push(job); } }));
  const root = document.createElement("div"); root.id = "root"; document.body.appendChild(root);
  await act(async () => { await import("./main"); });
  // The entry's own code (the frame, the command list) is on its way: let it land, so no import outlives the test.
  const { loadWindowModule } = await import("./windowModule");
  await act(async () => { await loadWindowModule(); });
  await import("./frame/commands");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const runIdle = async () => { await act(async () => { for (const cb of idle.splice(0)) cb(); }); };

beforeEach(() => {
  loads.asked = 0;
  idle = [];
  later = [];
  vi.stubGlobal("requestIdleCallback", (cb: Idle) => idle.push(cb));
  vi.stubGlobal("cancelIdleCallback", () => {});
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "t", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.doUnmock("./frame/Palette");
  vi.doUnmock("./state/firstScreen");
});

describe("Palette prefetch", () => {
  it("the entry asks for it once the first screen is up, before any Mod+K, and only once", async () => {
    await boot();
    await runIdle();
    expect(loads.asked).toBe(0); // the first screen does not pay for it, however quiet the window is while it waits
    await act(async () => { for (const job of later.splice(0)) await job(); });
    expect(loads.asked).toBe(1);
    await import("./frame/Palette");
    expect(loads.asked).toBe(1);
  }, 60_000); // Boots the shell entry from a cold module graph, like importOrder.ui.test.ts: several seconds on a slow machine.
});
