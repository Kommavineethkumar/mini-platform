import type { WorkerCtx } from "@mini/sdk/worker";

export function fakeCtx() {
  const store = new Map<string, unknown>();
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {},
    invoke: async () => { throw new Error("not used"); },
    async cap(capability, op, args: any) {
      if (capability !== "storage.kv") throw new Error(`undeclared capability ${capability}`);
      switch (op) {
        case "get": return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null } as any;
        case "set": store.set(args.key, structuredClone(args.value)); return {} as any;
        case "delete": store.delete(args.key); return {} as any;
        case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() } as any;
      }
      throw new Error(`unknown op ${op}`);
    },
  };
  return { ctx, store };
}
