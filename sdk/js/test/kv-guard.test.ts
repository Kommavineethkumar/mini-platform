import { expect, it } from "vitest";
import { makeKv } from "../src/caps";

it("fails closed on an old host rather than sending an unguarded write", async () => {
  const calls: string[] = [];
  const kv = makeKv({ cap: async (_cap: string, op: string) => {
    calls.push(op);
    if (op.endsWith("Guarded")) throw Error("unknown operation");
    return {};
  } } as any);
  await expect(kv.set("key", "value", "workspace-a")).rejects.toThrow("unknown operation");
  expect(calls).toEqual(["setGuarded"]);
  await kv.set("key", "value");
  expect(calls).toEqual(["setGuarded", "set"]);
});
