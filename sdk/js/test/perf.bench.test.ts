import { describe, expect, it } from "vitest";
import { makeGlass } from "../src/glass";
import { RelayRpc } from "../src/relayRpc";

describe("sdk perf regression guard", () => {
  it("benchmarks RelayRpc response round-trip (JSON parse -> stringify -> Response -> parse)", async () => {
    // Fake WebSocket that immediately echoes a 60KB JSON payload
    const bigPayload = {
      items: Array.from({ length: 400 }, (_, i) => ({
        id: `item_${i}`,
        title: `Entry ${i} with some descriptive text`,
        url: `https://example.com/item/${i}`,
        meta: { a: i, b: i * 2, tags: ["alpha", "beta", "gamma"] },
      })),
    };
    let activeWs: FakeWs | null = null;
    class FakeWs {
      readyState = 1;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_url: string) {
        activeWs = this;
        queueMicrotask(() => {
          this.onmessage?.({ data: JSON.stringify({ type: "hello", protocol: 1, maxInFlight: 16, maxBody: 1_048_576 }) });
        });
      }
      send(wire: string) {
        const req = JSON.parse(wire) as { id: string };
        const resp = JSON.stringify({ id: req.id, status: 200, body: bigPayload });
        queueMicrotask(() => this.onmessage?.({ data: resp }));
      }
      close() { this.readyState = 3; }
    }

    const origWs = globalThis.WebSocket;
    const origWin = globalThis.window;
    const origDoc = globalThis.document;
    (globalThis as unknown as Record<string, unknown>).WebSocket = FakeWs;
    if (typeof window === "undefined") (globalThis as unknown as Record<string, unknown>).window = {};
    if (typeof document === "undefined") (globalThis as unknown as Record<string, unknown>).document = {};

    try {
      const rpc = new RelayRpc("https://relay.example.com", "tok_test_123");
      // First call initiates connection and falls back to http
      await rpc.request("GET", "/api/v1/items", undefined, undefined, async () => new Response("{}"));
      await new Promise((r) => setTimeout(r, 10));

      const calls = 150;
      const t0 = performance.now();
      for (let i = 0; i < calls; i++) {
        const res = await rpc.request("GET", "/api/v1/items", undefined, undefined, async () => {
          throw new Error("should use relay");
        });
        const text = await res.text();
        JSON.parse(text);
      }
      const legacyMs = performance.now() - t0;

      const t1 = performance.now();
      for (let i = 0; i < calls; i++) {
        await rpc.requestJson("GET", "/api/v1/items", undefined, undefined, async () => {
          throw new Error("should use relay");
        });
      }
      const fastMs = performance.now() - t1;
      rpc.dispose();
      void activeWs;

      console.log(JSON.stringify({
        bench: "sdk.relayRpc_150x60kb",
        calls,
        legacyMs: +legacyMs.toFixed(2),
        fastMs: +fastMs.toFixed(2),
        speedup: +(legacyMs / fastMs).toFixed(2),
        msPerCall: +(fastMs / calls).toFixed(3),
      }));
    } finally {
      (globalThis as unknown as Record<string, unknown>).WebSocket = origWs;
      if (origWin === undefined) delete (globalThis as unknown as Record<string, unknown>).window;
      if (origDoc === undefined) delete (globalThis as unknown as Record<string, unknown>).document;
    }
  });

  it("benchmarks sdk/glass.ts MutationObserver storm on unrelated DOM mutations", () => {
    // Minimal synthetic DOM to count querySelectorAll + getComputedStyle calls during unrelated mutations
    let qsaCalls = 0;
    let gcsCalls = 0;
    const hooks: { rafCb: (() => void) | null; moCb: ((records: unknown[]) => void) | null } = {
      rafCb: null,
      moCb: null,
    };

    const glassEls = Array.from({ length: 6 }, (_, i) => ({
      dataset: { glass: "regular", glassId: `g${i}` },
      getBoundingClientRect: () => ({ left: 10, top: i * 50, right: 210, bottom: i * 50 + 40, width: 200, height: 40 }),
      hasAttribute: (k: string) => k === "data-glass",
      querySelector: () => null,
    }));

    const fakeWin = {
      innerWidth: 1200,
      innerHeight: 800,
      getComputedStyle: () => { gcsCalls++; return { visibility: "visible", borderTopLeftRadius: "12px" }; },
      requestAnimationFrame: (cb: () => void) => { hooks.rafCb = cb; return 1; },
      cancelAnimationFrame: () => { hooks.rafCb = null; },
      addEventListener: () => {},
      removeEventListener: () => {},
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
      MutationObserver: class {
        constructor(cb: (records: unknown[]) => void) { if (!hooks.moCb) hooks.moCb = cb; }
        observe() {}
        disconnect() {}
      },
    };
    const fakeDoc = {
      defaultView: fakeWin,
      documentElement: { dataset: { material: "liquid" } },
      querySelectorAll: () => { qsaCalls++; return glassEls; },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const glass = makeGlass({
      post: () => {},
      getDocument: () => fakeDoc as unknown as Document,
    });
    const flushRaf = () => {
      const cb = hooks.rafCb;
      hooks.rafCb = null;
      cb?.();
    };
    const stop = glass.track();
    // Flush initial measurement
    flushRaf();
    qsaCalls = 0;
    gcsCalls = 0;

    // Simulate 300 streaming token mutations on a plain text span (NOT glass)
    const plainNode = { nodeType: 1, hasAttribute: () => false, querySelector: () => null };
    const t0 = performance.now();
    for (let i = 0; i < 300; i++) {
      hooks.moCb?.([{ type: "childList", target: plainNode, addedNodes: [plainNode], removedNodes: [] }]);
      flushRaf();
    }
    const elapsedMs = performance.now() - t0;
    stop();

    console.log(JSON.stringify({
      bench: "sdk.glass_unrelated_mutations_300",
      mutations: 300,
      qsaCalls,
      gcsCalls,
      totalMs: +elapsedMs.toFixed(2),
    }));
    expect(qsaCalls).toBe(0);
    expect(gcsCalls).toBe(0);
  });
});
