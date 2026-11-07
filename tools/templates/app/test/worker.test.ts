import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

/** A fake ctx with an in-memory storage.kv: enough to test actions without the host. */
function fakeCtx() {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (_c: string, op: string, a: any) => (op === "get" ? { value: kv.get(a.key) ?? null } : (kv.set(a.key, a.value), {})),
  } as unknown as WorkerCtx;
  return ctx;
}

describe("__NS__.greet.v1", () => {
  it("greets and counts", async () => {
    const ctx = fakeCtx();
    expect(await worker["__NS__.greet.v1"]({ name: "Ada" }, ctx)).toEqual({ message: "Hello, Ada!", count: 1 });
    expect((await worker["__NS__.greet.v1"]({ name: "Bob" }, ctx)).count).toBe(2);
  });
  it("rejects an empty name", async () => {
    await expect(worker["__NS__.greet.v1"]({ name: "  " }, fakeCtx())).rejects.toThrow(/required/);
  });
});
