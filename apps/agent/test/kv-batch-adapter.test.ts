import { describe, expect, it, vi } from "vitest";
import { batchKvReader } from "../src/platform/common";

describe("batch reads shared by Agent platforms", () => {
  it.each([
    new Error("storage.kv has no operation getMany."),
    Object.assign(new Error("storage.kv has no operation `getMany`"), { code: "invalid_input" }),
    new Error("Unknown capability op storage.kv/getMany"),
  ])("probes a legacy host once and keeps ordering and missing values (%#)", async (error) => {
    const batch = vi.fn().mockRejectedValue(error);
    const get = vi.fn(async (key: string) => key === "missing" ? undefined : key.toUpperCase());
    const read = batchKvReader(batch, get);
    await expect(read(["a", "missing", "b"])).resolves.toEqual(["A", undefined, "B"]);
    await expect(read(["c", "a"])).resolves.toEqual(["C", "A"]);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(get.mock.calls.flat()).toEqual(["a", "missing", "b", "c", "a"]);
  });

  it("retries batching after temporary failures without re-reading successful chunks", async () => {
    const batch = vi.fn<(keys: readonly string[]) => Promise<{ values: unknown }>>()
      .mockImplementation(async (keys) => ({ values: Object.fromEntries(keys.map((key) => [key, key])) }))
      .mockImplementationOnce(async (keys) => ({ values: keys }))
      .mockRejectedValueOnce(new Error("temporarily offline"));
    const get = vi.fn(async (key: string) => key);
    const read = batchKvReader(batch, get);
    const keys = Array.from({ length: 501 }, (_, i) => `key-${i}`);
    await expect(read(keys)).resolves.toEqual(keys);
    expect(batch.mock.calls.map(([chunk]) => chunk.length)).toEqual([500, 1]);
    expect(get.mock.calls.flat()).toEqual(["key-500"]);
    await expect(read(["key-900"])).resolves.toEqual(["key-900"]);
    expect(batch).toHaveBeenCalledTimes(3);
  });

  it("re-reads malformed positional replies without shifting values or losing duplicate keys", async () => {
    const get = vi.fn(async (key: string) => key);
    for (const values of [["second"], ["first", "second", "first", "extra"], new Array(3)]) {
      const read = batchKvReader(async () => ({ values }), get);
      await expect(read(["first", "second", "first"])).resolves.toEqual(["first", "second", "first"]);
    }
    expect(get).toHaveBeenCalledTimes(9);
  });

  it("keeps ordered nulls and missing map keys without falling back on a valid reply", async () => {
    const get = vi.fn();
    const batch = vi.fn().mockResolvedValueOnce({ values: [false, null, 0] }).mockResolvedValueOnce({ values: { a: false, c: 0 } });
    const read = batchKvReader(batch, get);
    for (let i = 0; i < 2; i++) await expect(read(["a", "b", "c"])).resolves.toEqual([false, undefined, 0]);
    expect(get).not.toHaveBeenCalled();
  });

  it("bounds fallback reads on a transport outage, stops on error and retries the next batch", async () => {
    const keys = Array.from({ length: 500 }, (_, i) => `key-${i}`);
    const batch = vi.fn().mockRejectedValueOnce(new Error("connection reset")).mockResolvedValueOnce({ values: keys });
    const get = vi.fn().mockRejectedValue(new Error("still offline"));
    const read = batchKvReader(batch, get);
    await expect(read(keys)).rejects.toThrow("still offline");
    expect(get).toHaveBeenCalledTimes(8);
    await expect(read(keys)).resolves.toEqual(keys);
    expect(batch).toHaveBeenCalledTimes(2);
  });

  it.each(["forbidden", "unauthenticated", "capability_not_granted", "invalid_input"])("propagates %s without retrying every key", async (code) => {
    const error = Object.assign(new Error("refused"), { code });
    const get = vi.fn();
    const read = batchKvReader(vi.fn().mockRejectedValue(error), get);
    await expect(read(["bot", "chat"])).rejects.toBe(error);
    expect(get).not.toHaveBeenCalled();
  });

  it("never treats a permission refusal as evidence of a legacy host", async () => {
    const error = Object.assign(new Error("storage.kv has no operation `getMany`"), { code: "forbidden" });
    const get = vi.fn();
    const read = batchKvReader(vi.fn().mockRejectedValue(error), get);
    await expect(read(["bot"])).rejects.toBe(error);
    expect(get).not.toHaveBeenCalled();
  });

  it("ignores inherited values", async () => {
    const read = batchKvReader(async () => ({ values: {} }), async (key) => key);
    await expect(read(["toString", "missing"])).resolves.toEqual([undefined, undefined]);
  });
});
