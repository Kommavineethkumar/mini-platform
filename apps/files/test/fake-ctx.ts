import type { WorkerCtx } from "@mini/sdk/worker";

type FileRec = { content: string; kind: string; mtime: number };
const ROOT = "${workspace}";
export function fakeCtx(initial: Record<string, string> = {}, afterKvSet?: (key: string, value: unknown) => Promise<void>) {
  const store = new Map<string, unknown>();
  const files = new Map<string, FileRec>(Object.entries(initial).map(([path, content]) => [path, { content, kind: "file", mtime: 100 }]));
  const calls: { capability: string; op: string; args: any }[] = [];
  const rel = (path: string) => path === ROOT ? "" : path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path;
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {},
    log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(capability, op, args: any) {
      calls.push({ capability, op, args });
      if (capability === "storage.kv") {
        switch (op) {
          case "get": return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null } as any;
          case "set": {
            const bytes = new TextEncoder().encode(JSON.stringify(args.value)).byteLength;
            if (bytes > 1024 * 1024) throw new Error("value is larger than 1 MB");
            store.set(args.key, structuredClone(args.value));
            if (afterKvSet) await afterKvSet(args.key, args.value);
            return {} as any;
          }
          case "compareExchange": {
            const swapped = args.expected.present
              ? store.has(args.key) && JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected.value)
              : !store.has(args.key);
            if (swapped) {
              if (args.replacement.present) store.set(args.key, structuredClone(args.replacement.value));
              else store.delete(args.key);
            }
            return { swapped } as any;
          }
          case "delete": store.delete(args.key); return {} as any;
          case "list": return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() } as any;
        }
      }
      if (capability !== "host.fs") throw new Error(`undeclared capability ${capability}`);
      const path = rel(args.path ?? args.from ?? "");
      const descendants = [...files.keys()].filter((k) => k.startsWith(path ? `${path}/` : ""));
      switch (op) {
        case "stat": {
          const file = files.get(path);
          if (file) return { exists: true, kind: file.kind, size: new TextEncoder().encode(file.content).length, mtime: file.mtime } as any;
          if (descendants.length) return { exists: true, kind: "dir", size: 0, mtime: 100 } as any;
          return { exists: false } as any;
        }
        case "list": {
          if (path && !descendants.length) throw new Error("folder not found");
          const names = new Set(descendants.map((k) => k.slice(path ? path.length + 1 : 0).split("/")[0]!));
          const entries = [...names].map((name) => {
            const full = path ? `${path}/${name}` : name;
            const file = files.get(full);
            return { name, kind: file?.kind ?? "dir", size: file ? new TextEncoder().encode(file.content).length : 0, mtime: file?.mtime ?? 100 };
          });
          return { entries } as any;
        }
        case "read": { const file = files.get(path); if (!file) throw new Error("not found"); return { content: file.content, size: new TextEncoder().encode(file.content).length } as any; }
        case "write": files.set(path, { content: args.content, kind: "file", mtime: Date.now() }); return { ok: true } as any;
      }
      throw new Error(`unknown host.fs operation ${op}`);
    },
  };
  return { ctx, store, files, calls };
}
