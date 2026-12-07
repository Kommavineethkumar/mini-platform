import { describe, expect, it, vi } from "vitest";
import { batchKvReader } from "../src/platform/common";

describe("batch reads shared by Agent platforms", () => {
  it("probes a legacy host once and keeps ordering and missing values", async () => {
    const batch = vi.fn().mockRejectedValue(new Error("storage.kv has no operation getMany."));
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

  it("ignores inherited values", async () => {
    const read = batchKvReader(async () => ({ values: {} }), async (key) => key);
    await expect(read(["toString", "missing"])).resolves.toEqual([undefined, undefined]);
  });
});
