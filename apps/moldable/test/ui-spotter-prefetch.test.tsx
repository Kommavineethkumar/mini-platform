// @vitest-environment happy-dom
// Spotter's chunk is fetched once the app is idle after its first paint, so the first Cmd/Ctrl+K draws it in the same render;
// a press before that waits on the very same request. Each test loads App in a fresh module graph, so "fetched" is real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { fakeServices, key, mount, settle } from "./ui-helpers";

// `spotter`: the chunk was asked for; `ready`: it has arrived (in a browser, a prefetch finishes long before a person presses).
const loads = { spotter: 0, ready: 0 };

type Idle = () => void;
let idle: Idle[] = [];
let current: ReturnType<typeof mount> | undefined;

async function open() {
  vi.resetModules();
  // Registered per test: a fresh module graph asks for the chunk again, and the count sees it.
  vi.doMock("../src/ui/Spotter", async (orig) => { loads.spotter++; const m = await orig(); loads.ready++; return m; });
  const { App } = await import("../src/ui/App");
  const f = fakeServices();
  current = mount(<App services={f.services} />);
  await settle();
  return current;
}
const editor = () => { const el = current?.q("textarea"); if (!el) throw new Error("no editor"); return el; };
const dialog = () => current?.q('[role="dialog"]') ?? null;
const runIdle = async () => { await act(async () => { for (const cb of idle.splice(0)) cb(); }); await vi.waitFor(() => { expect(loads.ready).toBe(1); }); await settle(); };

beforeEach(() => {
  loads.spotter = 0;
  loads.ready = 0;
  idle = [];
  vi.stubGlobal("requestIdleCallback", (cb: Idle) => idle.push(cb));
  vi.stubGlobal("cancelIdleCallback", () => {});
});
afterEach(() => { current?.unmount(); current = undefined; vi.unstubAllGlobals(); });

describe("Spotter prefetch", () => {
  it("asks for the chunk when idle, not during the first render, and the first Mod+K then draws it at once", async () => {
    await open();
    expect(loads.spotter).toBe(0); // the first paint does not pay for it
    expect(idle).toHaveLength(1);
    await runIdle();
    expect(loads.spotter).toBe(1); // fetched before any Mod+K
    const t0 = performance.now();
    key(editor(), "k", { metaKey: true });
    expect(dialog()).not.toBeNull(); // same render as the press: no wait on the network
    console.info(`[measure] warm Mod+K to dialog: ${(performance.now() - t0).toFixed(1)} ms`);
    expect(loads.spotter).toBe(1);
  });

  it("a press before the prefetch runs still opens it, and the prefetch then reuses that request", async () => {
    await open();
    const t0 = performance.now();
    key(editor(), "k", { metaKey: true });
    await vi.waitFor(() => { expect(dialog()).not.toBeNull(); });
    console.info(`[measure] cold Mod+K to dialog: ${(performance.now() - t0).toFixed(1)} ms`);
    await runIdle();
    expect(loads.spotter).toBe(1);
  });

  it("falls back to a short timeout where there is no requestIdleCallback", async () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    await open();
    expect(loads.spotter).toBe(0);
    await vi.waitFor(() => { expect(loads.ready).toBe(1); }, { timeout: 2000 });
    await settle();
    key(editor(), "k", { metaKey: true });
    expect(dialog()).not.toBeNull();
  });
});
