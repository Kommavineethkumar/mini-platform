import type { WorkerCtx } from "@mini/sdk/worker";

/** `ctx.cap` is generic in its result; the fake answers with one fixed shape per op, so it vouches for the type here. */
const reply = <T>(value: unknown): T => value as T;
type FileRec = { content: string; kind: string; mtime: number };
const ROOT = "${workspace}";
/** `flags.caseInsensitive` makes host.fs rename treat "A.txt" and "a.txt" as the same destination, like the default macOS disk. */
export function fakeCtx(initial: Record<string, string> = {}, afterKvSet?: (key: string, value: unknown) => Promise<void>) {
  const store = new Map<string, unknown>();
  const files = new Map<string, FileRec>(Object.entries(initial).map(([path, content]) => [path, { content, kind: "file", mtime: 100 }]));
  /** Paths whose text read fails, like a PNG or other file that is not valid UTF-8 (stat and write still work). */
  const unreadable = new Set<string>();
  const flags = { caseInsensitive: false };
  const calls: { capability: string; op: string; args: any }[] = [];
  const rel = (path: string) => path === ROOT ? "" : path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path;
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {},
    log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(capability, op, args: any) {
      calls.push({ capability, op, args });
      if (capability === "storage.kv") {
        switch (op) {
          case "get": return reply({ value: store.has(args.key) ? structuredClone(store.get(args.key)) : null });
          case "set": {
            const bytes = new TextEncoder().encode(JSON.stringify(args.value)).byteLength;
            if (bytes > 1024 * 1024) throw new Error("value is larger than 1 MB");
            store.set(args.key, structuredClone(args.value));
            if (afterKvSet) await afterKvSet(args.key, args.value);
            return reply({});
          }
          case "compareExchange": {
            const swapped = args.expected.present
              ? store.has(args.key) && JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected.value)
              : !store.has(args.key);
            if (swapped) {
              if (args.replacement.present) store.set(args.key, structuredClone(args.replacement.value));
              else store.delete(args.key);
            }
            return reply({ swapped });
          }
          case "delete": store.delete(args.key); return reply({});
          case "list": return reply({ keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() });
        }
      }
      if (capability !== "host.fs") throw new Error(`undeclared capability ${capability}`);
      const path = rel(args.path ?? args.from ?? "");
      const descendants = [...files.keys()].filter((k) => k.startsWith(path ? `${path}/` : ""));
      switch (op) {
        case "stat": {
          const file = files.get(path);
          if (file) return reply({ exists: true, kind: file.kind, size: new TextEncoder().encode(file.content).length, mtime: file.mtime });
          if (descendants.length) return reply({ exists: true, kind: "dir", size: 0, mtime: 100 });
          return reply({ exists: false });
        }
        case "list": {
          if (path && !descendants.length) throw new Error("folder not found");
          const names = new Set(descendants.map((k) => k.slice(path ? path.length + 1 : 0).split("/")[0]!));
          const entries = [...names].map((name) => {
            const full = path ? `${path}/${name}` : name;
            const file = files.get(full);
            return { name, kind: file?.kind ?? "dir", size: file ? new TextEncoder().encode(file.content).length : 0, mtime: file?.mtime ?? 100 };
          });
          return reply({ entries });
        }
        case "read": { const file = files.get(path); if (!file) throw new Error("not found"); if (unreadable.has(path)) throw new Error("file is not valid UTF-8 text; read it with encoding \"base64\""); return reply({ content: file.content, size: new TextEncoder().encode(file.content).length }); }
        case "write": files.set(path, { content: args.content, kind: "file", mtime: Date.now() }); return reply({ ok: true });
        case "create": {
          if (files.has(path) || descendants.length) throw new Error("something already exists at that path");
          files.set(path, { content: args.content ?? "", kind: "file", mtime: Date.now() });
          return reply({ ok: true });
        }
        case "rename": {
          const to = rel(args.to);
          const same = (k: string) => flags.caseInsensitive ? k.toLowerCase() === to.toLowerCase() || k.toLowerCase().startsWith(`${to.toLowerCase()}/`) : k === to || k.startsWith(`${to}/`);
          const taken = [...files.keys()].some(same);
          if (taken) throw new Error("something already exists at the destination");
          const moving = files.has(path) ? [path] : descendants;
          if (!moving.length) throw new Error("nothing to rename at that path");
          for (const key of moving) { const moved = files.get(key); if (moved) files.set(to + key.slice(path.length), moved); files.delete(key); }
          return reply({ ok: true });
        }
      }
      throw new Error(`unknown host.fs operation ${op}`);
    },
  };
  return { ctx, store, files, calls, unreadable, flags };
}
