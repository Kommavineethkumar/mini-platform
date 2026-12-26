// A `Disk` (disk.ts) over any way to call the host's `host.fs`: the view's, which first looks that the person is still in the same
// workspace (hostDisk.ts), and the worker's (worker.ts). A worker has no `atob` and no `btoa`, so each brings its own base64.
import type { Disk, Entry, Stat } from "./disk";
import { hostPath } from "./policy";

export type Call = <T>(op: string, args: Record<string, unknown>) => Promise<T>;
export interface Base64 { to(bytes: Uint8Array): string; from(text: string): Uint8Array }

const kindOf = (k: unknown): Stat["kind"] => (k === "file" || k === "dir" || k === "symlink" ? k : "other");

export function diskOver(call: Call, b64: Base64): Disk {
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
      return { bytes: b64.from(r.data ?? r.content ?? ""), size: Number(r.size) };
    },
    async list(folder) {
      const r = await call<{ entries?: Partial<Entry>[] }>("list", { path: hostPath(folder) });
      return (r.entries ?? []).map((e) => ({ name: String(e.name ?? ""), kind: kindOf(e.kind), size: Number(e.size ?? 0), mtime: Number(e.mtime ?? 0) }));
    },
    async create(path, bytes) { await call("create", { path: hostPath(path), content: b64.to(bytes), encoding: "base64" }); },
    async append(path, bytes) { await call("write", { path: hostPath(path), content: b64.to(bytes), encoding: "base64", append: true }); },
    async rename(from, to, overwrite, was) { await call("rename", { from: hostPath(from), to: hostPath(to), ...(overwrite ? { overwrite: true } : {}), ...(was ? { was } : {}) }); },
    async remove(path) { await call("remove", { path: hostPath(path) }); },
  };
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUES = new Uint8Array(128);
for (let i = 0; i < 64; i++) VALUES[ALPHABET.charCodeAt(i)] = i;
/** Base64 in plain JavaScript, for a worker. */
export const plainBase64: Base64 = {
  to(b) {
    const out: string[] = [];
    for (let i = 0; i < b.length; i += 3) {
      const v = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
      out.push(ALPHABET[v >> 18] + ALPHABET[(v >> 12) & 63] + (i + 1 < b.length ? ALPHABET[(v >> 6) & 63] : "=") + (i + 2 < b.length ? ALPHABET[v & 63] : "="));
    }
    return out.join("");
  },
  from(s) {
    const end = s.replace(/=+$/, "").length, out = new Uint8Array(Math.floor((end * 3) / 4)), at = (i: number): number => (i < end ? VALUES[s.charCodeAt(i)] ?? 0 : 0);
    for (let i = 0, o = 0; o < out.length; i += 4) {
      const v = (at(i) << 18) | (at(i + 1) << 12) | (at(i + 2) << 6) | at(i + 3);
      out[o++] = v >> 16;
      if (o < out.length) out[o++] = (v >> 8) & 255;
      if (o < out.length) out[o++] = v & 255;
    }
    return out;
  },
};
