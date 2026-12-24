// `Disk` (disk.ts) as Mini's host gives it. Every call first looks that the person is still in the workspace the file belongs to:
// the host resolves a path in the workspace of the moment, so the same path could be another file there.
import { mini } from "@mini/sdk";
import type { Disk, Entry, Stat } from "./disk";
import { hostPath } from "./policy";

const kindOf = (k: unknown): Stat["kind"] => (k === "file" || k === "dir" || k === "symlink" ? k : "other");

export function toBase64(bytes: Uint8Array): string {
  const quick = (bytes as { toBase64?: () => string }).toBase64;
  if (typeof quick === "function") return quick.call(bytes);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
}
export function fromBase64(text: string): Uint8Array {
  const quick = (Uint8Array as { fromBase64?: (t: string) => Uint8Array }).fromBase64;
  if (typeof quick === "function") return quick.call(Uint8Array, text);
  const bin = atob(text), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hostDisk(workspace: string | undefined): Disk {
  const call = async <T>(op: string, args: Record<string, unknown>): Promise<T> => {
    if (mini.context?.workspace !== workspace) throw Object.assign(new Error("The workspace changed."), { code: "workspace_changed" });
    return mini.cap<T>("host.fs", op, args);
  };
  return {
    async stat(path) {
      try {
        const st = await call<Partial<Stat>>("stat", { path: hostPath(path) });
        return { exists: st.exists !== false, kind: kindOf(st.kind), size: Number(st.size ?? 0), mtime: Number(st.mtime ?? 0), readonly: st.readonly === true };
      } catch (e) {
        if ((e as { code?: unknown } | null)?.code !== "not_found") throw e;
        return { exists: false, kind: "other", size: 0, mtime: 0, readonly: false };
      }
    },
    async read(path, offset, length) {
      const r = await call<{ data?: string; content?: string; size: number }>("read", { path: hostPath(path), encoding: "base64", offset, length });
      return { bytes: fromBase64(r.data ?? r.content ?? ""), size: Number(r.size) };
    },
    async list(folder) {
      const r = await call<{ entries?: Partial<Entry>[] }>("list", { path: hostPath(folder) });
      return (r.entries ?? []).map((e) => ({ name: String(e.name ?? ""), kind: kindOf(e.kind), size: Number(e.size ?? 0), mtime: Number(e.mtime ?? 0) }));
    },
    async create(path, bytes) { await call("create", { path: hostPath(path), content: toBase64(bytes), encoding: "base64" }); },
    async append(path, bytes) { await call("write", { path: hostPath(path), content: toBase64(bytes), encoding: "base64", append: true }); },
    async rename(from, to, overwrite) { await call("rename", { from: hostPath(from), to: hostPath(to), ...(overwrite ? { overwrite: true } : {}) }); },
    async remove(path) { await call("remove", { path: hostPath(path) }); },
  };
}
