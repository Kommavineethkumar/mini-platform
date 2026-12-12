import { describe, expect, it } from "vitest";
import { type CapCaller, makeKv } from "../src/caps";

describe("SDK app boot & KV performance benchmark and regression guard", () => {
  it("coalesces 20 concurrent boot kv.get calls into 1 getMany RPC and serves cached repeats in 0 RPCs", async () => {
    const store: Record<string, unknown> = {};
    for (let i = 0; i < 20; i++) store[`k${i}`] = { index: i, title: `Item ${i}`, body: "x".repeat(64) };

    let rpcs = 0;
    let getManyCalls = 0;
    const caller = {
      async cap(capability: string, op: string, args: { key: string; keys: string[]; value: unknown }) {
        rpcs++;
        await new Promise((r) => setTimeout(r, 1));
        if (capability === "storage.kv" && op === "get") {
          return { value: store[args.key] };
        }
        if (capability === "storage.kv" && op === "getMany") {
          getManyCalls++;
          const values: Record<string, unknown> = {};
          for (const k of args.keys) {
            if (k in store) values[k] = store[k];
          }
          return { values };
        }
        if (capability === "storage.kv" && op === "set") {
          store[args.key] = args.value;
          return {};
        }
        return {};
      },
      capStream: async function* () {},
      request: async () => ({}),
      fetch: async () => new Response(),
    };

    const kv = makeKv(caller as CapCaller);

    const t0 = performance.now();
    const bootResults = await Promise.all(
      Array.from({ length: 20 }, (_, i) => kv.get<{ index: number }>(`k${i}`)),
    );
    const bootMs = performance.now() - t0;
    const bootRpcs = rpcs;

    const t1 = performance.now();
    const repeatResults = await Promise.all(
      Array.from({ length: 20 }, (_, i) => kv.get<{ index: number }>(`k${i}`)),
    );
    const repeatMs = performance.now() - t1;
    const repeatRpcs = rpcs - bootRpcs;

    expect(bootResults[0]?.index).toBe(0);
    expect(repeatResults[19]?.index).toBe(19);
    // Permanent regression guards:
    expect(bootRpcs).toBe(1);
    expect(getManyCalls).toBe(1);
    expect(repeatRpcs).toBe(0);

    // Local writes must immediately update cached reads:
    await kv.set("k0", { index: 999 });
    expect((await kv.get<{ index: number }>("k0"))?.index).toBe(999);

    console.log(
      `[BENCH sdk.kv] boot20=${bootMs.toFixed(2)}ms (rpcs=${bootRpcs}, getMany=${getManyCalls}) repeat20=${repeatMs.toFixed(3)}ms (rpcs=${repeatRpcs})`,
    );
  });
});
