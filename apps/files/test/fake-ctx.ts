import type { WorkerCtx } from "@mini/sdk/worker";

/** `ctx.cap` is generic in its result; the fake answers with one fixed shape per op, so it vouches for the type here. */
const reply = <T>(value: unknown): T => value as T;
/** `raw`: the bytes of a file made from base64, for one that is not text (a picture). */
type FileRec = { content: string; kind: string; mtime: number; raw?: Buffer };
const sizeOf = (file: FileRec) => file.raw?.length ?? new TextEncoder().encode(file.content).length;
const ROOT = "${workspace}";
/** `flags.caseInsensitive` makes host.fs rename treat "A.txt" and "a.txt" as the same destination, like the default macOS disk. */
export function fakeCtx(initial: Record<string, string> = {}, afterKvSet?: (key: string, value: unknown) => Promise<void>) {
  const store = new Map<string, unknown>();
  const files = new Map<string, FileRec>(Object.entries(initial).map(([path, content]) => [path, { content, kind: "file", mtime: 100 }]));
  /** Paths whose text read fails, like a PNG or other file that is not valid UTF-8 (stat and write still work). */
  const unreadable = new Set<string>();
  /** Folders made with mkdir (a folder with files in it exists without being listed here). */
  const dirs = new Set<string>();
  const b64 = { encode: (text: string) => Buffer.from(text, "utf8").toString("base64"), decode: (data: string) => Buffer.from(data, "base64").toString("utf8") };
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
      const descendants = [...files.keys(), ...dirs].filter((k) => k.startsWith(path ? `${path}/` : ""));
      switch (op) {
        case "stat": {
          const file = files.get(path);
          if (file) return reply({ exists: true, kind: file.kind, size: sizeOf(file), mtime: file.mtime });
          if (descendants.length || dirs.has(path)) return reply({ exists: true, kind: "dir", size: 0, mtime: 100 });
          return reply({ exists: false });
        }
        case "list": {
          if (path && !descendants.length && !dirs.has(path)) throw new Error("folder not found");
          const names = new Set(descendants.map((k) => k.slice(path ? path.length + 1 : 0).split("/")[0]!));
          const entries = [...names].map((name) => {
            const full = path ? `${path}/${name}` : name;
            const file = files.get(full);
            return { name, kind: file?.kind ?? "dir", size: file ? sizeOf(file) : 0, mtime: file?.mtime ?? 100 };
          });
          return reply({ entries });
        }
        case "read": {
          const file = files.get(path);
          if (!file) throw new Error("not found");
          const size = sizeOf(file);
          if (args.offset !== undefined || args.length !== undefined) {
            const part = (file.raw ?? Buffer.from(file.content, "utf8")).subarray(args.offset ?? 0, (args.offset ?? 0) + (args.length ?? size));
            return reply({ data: part.toString(args.encoding === "base64" ? "base64" : "utf8"), size });
          }
          if (args.encoding === "base64") return reply({ content: file.raw?.toString("base64") ?? b64.encode(file.content), encoding: "base64", size });
          if (unreadable.has(path)) throw new Error("file is not valid UTF-8 text; read it with encoding \"base64\"");
          return reply({ content: file.content, size });
        }
        case "write": {
          // A long file is written in pieces: base64, each after the one before.
          const raw = args.encoding === "base64" ? Buffer.concat([...(args.append ? [files.get(path)?.raw ?? Buffer.alloc(0)] : []), Buffer.from(args.content, "base64")]) : undefined;
          files.set(path, { ...(raw ? { raw } : {}), content: raw ? raw.toString("utf8") : args.content, kind: "file", mtime: Date.now() });
          return reply({ ok: true });
        }
        case "create": {
          if (files.has(path) || descendants.length || dirs.has(path)) throw new Error("something already exists at that path");
          // The host refuses base64 it cannot decode before it makes the file.
          if (args.encoding === "base64" && !/^[A-Za-z0-9+/]*={0,2}$/.test(args.content ?? "")) throw Object.assign(new Error("`content` is not valid base64"), { code: "invalid_input" });
          files.set(path, { ...(args.encoding === "base64" ? { raw: Buffer.from(args.content ?? "", "base64") } : {}), content: args.encoding === "base64" ? b64.decode(args.content ?? "") : args.content ?? "", kind: "file", mtime: Date.now() });
          return reply({ ok: true });
        }
        case "mkdir": {
          if (files.has(path)) throw Object.assign(new Error("a file with that name already exists"), { code: "conflict" });
          if (descendants.length || dirs.has(path)) return reply({ ok: true, created: false });
          dirs.add(path);
          return reply({ ok: true, created: true });
        }
        case "remove": {
          if (!path) throw new Error("a granted folder itself cannot be removed");
          if (files.delete(path)) return reply({ ok: true });
          if (!descendants.length && !dirs.has(path)) throw new Error("nothing to remove at that path");
          if (descendants.length && !args.recursive) throw new Error("the folder is not empty (pass recursive to remove it with its contents)");
          for (const key of descendants) { files.delete(key); dirs.delete(key); }
          dirs.delete(path);
          return reply({ ok: true });
        }
        case "rename": {
          const to = rel(args.to);
          const same = (k: string) => flags.caseInsensitive ? k.toLowerCase() === to.toLowerCase() || k.toLowerCase().startsWith(`${to.toLowerCase()}/`) : k === to || k.startsWith(`${to}/`);
          const taken = [...files.keys(), ...dirs].some(same);
          // As the host has it: only a file takes the place of a file, and only when that was asked for.
          const own = files.get(path);
          if (args.overwrite === true && own && files.has(to)) { files.set(to, own); files.delete(path); return reply({ ok: true }); }
          if (taken) throw Object.assign(new Error("something already exists at the destination"), { code: "conflict" });
          const toParent = to.split("/").slice(0, -1).join("/");
          if (toParent && !dirs.has(toParent) && ![...files.keys(), ...dirs].some((k) => k.startsWith(`${toParent}/`))) throw new Error("the destination folder does not exist");
          const moving = files.has(path) ? [path] : [...descendants, ...(dirs.has(path) ? [path] : [])];
          if (!moving.length) throw new Error("nothing to rename at that path");
          for (const key of moving) {
            const moved = files.get(key);
            if (moved) { files.set(to + key.slice(path.length), moved); files.delete(key); }
            else if (dirs.delete(key)) dirs.add(to + key.slice(path.length));
          }
          return reply({ ok: true });
        }
      }
      throw new Error(`unknown host.fs operation ${op}`);
    },
  };
  return { ctx, store, files, calls, unreadable, flags, dirs };
}
