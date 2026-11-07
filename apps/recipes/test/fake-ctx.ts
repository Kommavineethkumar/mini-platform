import type { WorkerCtx } from "@mini/sdk/worker";

export interface FakeOpts {
  actor?: WorkerCtx["actor"];
  actions?: { id: string; appId: string; sideEffect: string; title?: string }[];
  activity?: { at: number; appId?: string; kind: string; summary: string; result: string }[];
  invoke?: (action: string, input: any) => unknown | Promise<unknown>;
  /** `schedule` capability: absent grant, a host without the `run` op, or what `run` does (default: reports started). */
  schedule?: { missing?: boolean; noRun?: boolean; onRun?: (args: any) => unknown | Promise<unknown> };
}

/** In-memory storage.kv, actions.invoke/list, activity.read/list and notify behind a fake worker ctx. */
export function fakeCtx(o: FakeOpts = {}) {
  const store = new Map<string, unknown>();
  const invoked: { action: string; input: any }[] = [];
  const caps: { capability: string; op: string; args: any }[] = [];
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  /** The host's schedule entries, as `schedule/set` stored them. */
  const sched = new Map<string, any>();
  const ctx: WorkerCtx = {
    actor: o.actor ?? ({ kind: "app", appId: "dev.mini.recipes" } as any),
    context: { workspace: "local:ws_1" },
    settings: {},
    log: () => {},
    async invoke(action, input) {
      invoked.push({ action, input });
      if (!o.invoke) throw Object.assign(new Error(`No installed app provides ${action}`), { code: "not_found" });
      return (await o.invoke(action, input)) as any;
    },
    async cap(capability, op, args: any) {
      caps.push({ capability, op, args });
      if (capability === "storage.kv") {
        switch (op) {
          case "get": return { value: store.has(args.key) ? clone(store.get(args.key)) : null } as any;
          case "set": store.set(args.key, clone(args.value)); return {} as any;
          case "delete": store.delete(args.key); return {} as any;
          case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() } as any;
        }
      }
      if (capability === "actions.invoke" && op === "list") return { actions: o.actions ?? [] } as any;
      if (capability === "activity.read" && op === "list") return { items: (o.activity ?? []).filter((a) => a.at >= (args.since ?? 0) && a.at < (args.before ?? Infinity)) } as any;
      if (capability === "notify") return {} as any;
      if (capability === "schedule") {
        if (o.schedule?.missing) throw Object.assign(new Error("capability schedule was not declared"), { code: "capability_not_declared" });
        switch (op) {
          case "set": {
            const prev = sched.get(args.id);
            const e = { ...clone(args), appId: "dev.mini.recipes", enabled: args.enabled !== false, nextAt: args.enabled === false ? null : 1_000, runs: prev?.runs ?? 0, describe: "Every minute", consecutiveFailures: 0 };
            sched.set(args.id, e);
            return { schedule: clone(e) } as any;
          }
          case "list": return { schedules: [...sched.values()].map(clone) } as any;
          case "remove": return { removed: sched.delete(args.id) } as any;
          case "run": {
            if (o.schedule?.noRun) throw Object.assign(new Error("schedule has no operation run."), { code: "not_found" });
            if (!sched.has(args.id)) throw Object.assign(new Error(`There is no schedule ${args.id}.`), { code: "not_found" });
            if (o.schedule?.onRun) return (await o.schedule.onRun(args)) as any;
            return { started: true, schedule: clone(sched.get(args.id)) } as any;
          }
        }
      }
      throw Object.assign(new Error(`capability ${capability}.${op} was not declared`), { code: "capability_not_declared" });
    },
  };
  return { ctx, store, invoked, caps, sched };
}
