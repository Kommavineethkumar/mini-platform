import type { WorkerCtx } from "@mini/sdk/worker";

/** A fake ctx with an in-memory storage.kv and a log of every other capability call: enough to test actions without the host. */
export function fakeCtx() {
  const kv = new Map<string, unknown>();
  const calls: { capability: string; op: string; args: any }[] = [];
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (capability: string, op: string, args: any) => {
      if (capability === "storage.kv") return op === "get" ? { value: kv.get(args.key) ?? null } : (kv.set(args.key, args.value), {});
      calls.push({ capability, op, args });
      return {};
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}
