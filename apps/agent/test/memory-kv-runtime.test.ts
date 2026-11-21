// Mini's worker runtime (QuickJS) has no `structuredClone`; a bot's dry run keeps its working memory in a MemoryKv
// there, so MemoryKv must work without it (it used to throw, and every headless dry run on a real host failed).
import { afterEach, describe, expect, it, vi } from "vitest";

describe("MemoryKv without structuredClone", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("stores and returns independent copies", async () => {
    vi.stubGlobal("structuredClone", undefined);
    vi.resetModules();
    const { MemoryKv } = await import("../src/core/store");
    const kv = new MemoryKv({ sortKeys: true });
    const value = { b: [1, { c: "x" }], a: true };
    await kv.set("k", value);
    value.b.push(2);
    const got = await kv.get<typeof value>("k");
    expect(got).toEqual({ a: true, b: [1, { c: "x" }] });
    expect(Object.keys(got!)).toEqual(["a", "b"]);
    got!.b.length = 0;
    expect(await kv.get("k")).toEqual({ a: true, b: [1, { c: "x" }] });
    expect(await kv.compareExchange("k", { a: true, b: [1, { c: "x" }] }, { n: 1 })).toBe(true);
    expect(await kv.get("k")).toEqual({ n: 1 });
  });
});
