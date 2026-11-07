import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

/** A fake ctx that records capability calls and answers storage.kv from memory. */
function fakeCtx() {
  const kv = new Map<string, unknown>();
  const calls: { capability: string; op: string; args: any }[] = [];
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (capability: string, op: string, args: any) => {
      calls.push({ capability, op, args });
      if (capability === "storage.kv") return op === "get" ? { value: kv.get(args.key) ?? null } : (kv.set(args.key, args.value), {});
      return {};
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}

describe("captour.kv.v1", () => {
  it("counts up", async () => {
    const { ctx } = fakeCtx();
    expect(await worker["captour.kv.v1"]({}, ctx)).toEqual({ count: 1 });
    expect(await worker["captour.kv.v1"]({}, ctx)).toEqual({ count: 2 });
  });
});

describe("captour.process.v1", () => {
  it("only asks for the command the manifest allows", async () => {
    const { ctx, calls } = fakeCtx();
    ctx.cap = (async (c: string, op: string, a: any) => { calls.push({ capability: c, op, args: a }); return { code: 0, stdout: "hi\n", timedOut: false }; }) as any;
    expect(await worker["captour.process.v1"]({ word: "hi" }, ctx)).toEqual({ stdout: "hi", code: 0 });
    expect(calls[0]!.args.command).toBe("echo");
  });
});
