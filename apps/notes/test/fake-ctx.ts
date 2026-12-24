import type { WorkerCtx } from "@mini/sdk/worker";

/** An in-memory `storage.kv` behind a fake worker ctx: what the host's capability does, minus the process boundary. */
export function fakeCtx(settings: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>();
  const calls: { capability: string; op: string; args: any }[] = [];
  const logs: unknown[][] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings,
    log: (...a) => { logs.push(a); },
    invoke: async () => { throw new Error("not used"); },
    async cap(capability, op, args: any) {
      if (capability === "storage.docs") throw new Error("Unknown capability storage.docs.");
      calls.push({ capability, op, args });
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if ((op.endsWith("Guarded") || args.expectedWorkspace !== undefined) && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null } as any;
        case "set": store.set(args.key, structuredClone(args.value)); return {} as any;
        case "delete": store.delete(args.key); return {} as any;
        case "compareExchange": {
          const same = args.expected.present ? store.has(args.key) && JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected.value) : !store.has(args.key);
          if (same) store.set(args.key, structuredClone(args.replacement.value));
          return { swapped: same } as any;
        }
        case "compareExchangeMany": {
          const checks = Object.entries(args.checks) as [string, { present: boolean; value?: unknown }][];
          const matches = checks.every(([key, check]) => store.has(key) === check.present &&
            (!check.present || JSON.stringify(store.get(key)) === JSON.stringify(check.value)));
          if (matches) {
            for (const key of args.deleteKeys ?? []) store.delete(key);
            for (const [key, value] of Object.entries(args.entries ?? {})) store.set(key, structuredClone(value));
          }
          return { swapped: matches } as any;
        }
        case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() } as any;
      }
      throw new Error(`unknown op ${op}`);
    },
  };
  return { ctx, store, calls, logs };
}
