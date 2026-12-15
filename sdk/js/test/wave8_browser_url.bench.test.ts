// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { installSelection } from "../src/selection";
import { makeKv } from "../src/caps";
import type { Bridge } from "../src/bridge";
import { createMini } from "../src/mini";
import { RelayRpc } from "../src/relayRpc";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
}

function makeMockBridge() {
  const posted: Array<{ type: string; payload: unknown }> = [];
  const handlers = new Map<string, Set<(msg: Record<string, unknown>) => void>>();
  const bridge = {
    post(type: string, payload?: unknown) {
      posted.push({ type, payload });
    },
    on(type: string, fn: (msg: Record<string, unknown>) => void) {
      let s = handlers.get(type);
      if (!s) { s = new Set(); handlers.set(type, s); }
      const set = s;
      set.add(fn);
      return () => { set.delete(fn); };
    },
    emit(type: string, msg: Record<string, unknown>) {
      const s = handlers.get(type);
      if (s) for (const fn of s) fn({ type, ...msg });
    },
    request: vi.fn(),
    ready: () => Promise.resolve(),
    dispose: () => {},
  };
  return { bridge: bridge as unknown as Bridge, posted, emit: bridge.emit };
}

describe("Wave 8 external-browser URL rendering & SDK hot-path benchmarks", () => {
  it("benchmarks selection.ts collapsed typing/scroll burst, makeKv cache/dedup, and RelayRpc hot path", async () => {
    // 1. selection.ts: 1,000 keyup + 500 scroll events with NO text selected
    const { bridge, posted } = makeMockBridge();
    const input = document.createElement("input");
    input.value = "typing fast in external browser";
    document.body.appendChild(input);
    input.focus();
    input.setSelectionRange(5, 5); // collapsed caret
    let rectReads = 0;
    const origRect = input.getBoundingClientRect.bind(input);
    input.getBoundingClientRect = () => { rectReads++; return origRect(); };
    let stringifyCalls = 0;
    const origStringify = JSON.stringify;
    const stringifySpy = vi.spyOn(JSON, "stringify").mockImplementation(((...args: Parameters<typeof JSON.stringify>) => {
      stringifyCalls++;
      return origStringify(...args);
    }) as typeof JSON.stringify);

    const uninstall = installSelection(bridge, document);
    const tSel0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      document.dispatchEvent(new Event("keyup"));
    }
    for (let i = 0; i < 500; i++) {
      document.dispatchEvent(new Event("scroll"));
    }
    const selMs = performance.now() - tSel0;
    const selStringify = stringifyCalls;
    uninstall();
    input.remove();
    stringifySpy.mockRestore();

    // 2. makeKv: getMany on warm keys + sibling single-key invalidate
    let capCalls = 0;
    const kv = makeKv({
      cap: async (_cap: string, op: string, params: Record<string, unknown>) => {
        capCalls++;
        if (op === "get") return { value: `v_${params.key}` };
        if (op === "getMany") {
          const keys = (params.keys as string[]) ?? [];
          const values: Record<string, unknown> = {};
          for (const k of keys) values[k] = `v_${k}`;
          return { values };
        }
        if (op === "set") return { ok: true };
        return {};
      },
    } as unknown as Parameters<typeof makeKv>[0]);
    // Warm 4 unguarded keys via single batched tick
    await Promise.all([kv.get("a"), kv.get("b"), kv.get("c"), kv.get("d")]);
    const callsAfterWarm = capCalls;
    // Call getMany on already-warm unguarded keys (should hit local cache with 0 RPCs)
    const manyRes = await must(kv.getMany, "kv.getMany")(["a", "b", "c", "d"]);
    const getManyExtraCalls = capCalls - callsAfterWarm;
    expect(manyRes.a).toBe("v_a");

    // 3. applyInitBundle: paintLook removeProperty churn + spurious visibility(true) double-load + mini.ui proxy cost
    const { fakeRoot, makeFetch, makeShell, tick } = await import("./harness");
    let removePropCalls = 0;
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    const root = {
      ...fakeRoot(),
      style: {
        setProperty: (k: string, v: string) => { props.set(k, v); },
        getPropertyValue: (k: string) => props.get(k) ?? "",
        removeProperty: (k: string) => { removePropCalls++; return props.delete(k); },
      },
      hasAttribute: (k: string) => attrs.has(k),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => { attrs.set(k, v); },
      removeAttribute: (k: string) => { attrs.delete(k); },
    };
    const shell = makeShell({
      init: {
        visible: true,
        sidebarVisible: true,
        contrast: "default",
        packTokens: {},
        packLook: null,
      },
    });
    let visCallbacks = 0;
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root, document });
    const offVis = mini.on("visibility", () => { visCallbacks++; });
    await mini.ready();
    await tick(20);
    const initRemoveProps = removePropCalls;
    const initVisEvents = visCallbacks;
    offVis();

    // 4. mini.ui proxy access cost (2,000 property accesses)
    const tUi0 = performance.now();
    let uiFnCount = 0;
    for (let i = 0; i < 2000; i++) {
      if (typeof mini.ui.setTitle === "function") uiFnCount++;
    }
    const uiAccessMs = performance.now() - tUi0;
    expect(uiFnCount).toBe(2000);

    // 5. RelayRpc local/disabled fast-path throughput (1,000 requests)
    const relay = new RelayRpc("http://127.0.0.1:4199", "tok_local");
    const mockRes = new Response('{"ok":true}', { status: 200 });
    const http = () => Promise.resolve(mockRes);
    const tRpc0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      await relay.requestJson("GET", "/api/v1/status", undefined, undefined, http);
    }
    const rpcUs = ((performance.now() - tRpc0) * 1000) / 1000;
    relay.dispose();

    console.log(
      `[WAVE8 GUARD sdk] sel1500=${selMs.toFixed(2)}ms (stringify=${selStringify}, rectReads=${rectReads}, posted=${posted.length}) | kvGetManyExtraCalls=${getManyExtraCalls} | initRemoveProps=${initRemoveProps} initVisEvents=${initVisEvents} | uiProxy2000=${uiAccessMs.toFixed(2)}ms | localRpcAvg=${rpcUs.toFixed(2)}us`
    );
    expect(selStringify).toBe(0);
    expect(rectReads).toBe(0);
    expect(getManyExtraCalls).toBe(0);
    expect(initRemoveProps).toBe(0);
    expect(initVisEvents).toBe(0);
    expect(uiAccessMs).toBeLessThan(15);
  });
});
