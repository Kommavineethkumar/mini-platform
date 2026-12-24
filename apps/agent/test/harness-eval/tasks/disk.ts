/** Files in memory, answering `host.fs` with the shapes and refusals of crates/mini-caps/src/fs.rs. Watching is left out. */
import { refuse } from "./refuse";

type Args = Record<string, unknown>;
const ROOT = "${workspace}";
const text = (v: unknown) => (typeof v === "string" ? v : "");
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const missing = (what: string) => refuse("not_found", what);

export class MemoryDisk {
  /** `files` holds text. One that came as base64 is kept as its bytes, one character each. */
  constructor(private files: Map<string, string>, private folders: Set<string>, private now: () => number) {}
  private times = new Map<string, number>();

  private path(v: unknown): string {
    if (typeof v !== "string") return refuse("invalid_input", "`path` must be a string");
    const parts = v.replace(ROOT, "").split("/").filter((p) => p && p !== ".");
    return parts.includes("..") || /^(\/|~|[a-z]:)/i.test(v) ? refuse("forbidden", "that path is outside the folders this app may use") : parts.join("/");
  }
  private inside = (path: string) => [...this.files.keys(), ...this.folders].filter((p) => !path || p.startsWith(`${path}/`));
  private isFolder = (path: string) => !path || this.folders.has(path) || this.inside(path).length > 0;
  private size = (path: string) => Buffer.byteLength(this.files.get(path) ?? "");
  private entry = (path: string) => ({ name: path.split("/").pop(), kind: this.files.has(path) ? "file" : "dir", size: this.size(path), mtime: this.times.get(path) ?? Date.UTC(2026, 2, 1, 9) });
  private put(path: string, content: string) { this.files.set(path, content); this.times.set(path, this.now()); }

  call(op: string, a: Args): unknown {
    const path = this.path(op === "rename" ? a.from ?? a.path : a.path);
    const file = this.files.get(path);
    switch (op) {
      case "stat":
        return file !== undefined || this.isFolder(path) ? { exists: true, ...this.entry(path), readonly: false } : { exists: false };
      case "list": {
        if (file !== undefined) return refuse("invalid_input", "that path is not a folder");
        if (!this.isFolder(path)) return missing("folder not found");
        const at = path ? `${path}/` : "";
        const names = [...new Set(this.inside(path).map((p) => p.slice(at.length).split("/")[0]))];
        const entries = names.map((n) => this.entry(at + n));
        return { entries: entries.sort((x, y) => Number(x.kind === "file") - Number(y.kind === "file") || (text(x.name).toLowerCase() < text(y.name).toLowerCase() ? -1 : 1)) };
      }
      case "read": {
        if (file === undefined) return this.isFolder(path) ? refuse("invalid_input", "that path is not a file") : missing("file not found");
        const bytes = Buffer.from(file), size = bytes.length, encoding = a.encoding === "base64" ? "base64" : "utf8";
        if (a.offset === undefined && a.length === undefined) return { content: bytes.toString(encoding), encoding, size };
        const offset = Number(a.offset ?? 0), part = bytes.subarray(offset, offset + Number(a.length ?? size)), data = part.toString(encoding);
        return { size, offset, length: part.length, eof: offset + part.length >= size, content: data, data, encoding };
      }
      case "write":
      case "create": {
        if (this.isFolder(path)) return refuse("invalid_input", "that path is not a file");
        if (op === "create" && file !== undefined) return refuse("conflict", "something already exists at that path");
        const parent = parentOf(path), content = a.encoding === "base64" ? Buffer.from(text(a.content), "base64").toString() : text(a.content);
        if (!this.isFolder(parent)) { if (a.createDirs !== true) return missing("the folder does not exist (pass createDirs to create it)"); this.folders.add(parent); }
        this.put(path, a.append === true ? (file ?? "") + content : content);
        return { ok: true, size: Buffer.byteLength(content) };
      }
      case "mkdir":
        if (file !== undefined) return refuse("conflict", "a file with that name already exists");
        if (this.isFolder(path)) return { ok: true, created: false };
        this.folders.add(path);
        return { ok: true, created: true };
      case "rename": {
        const to = this.path(a.to);
        if (file === undefined && !this.isFolder(path)) return missing("nothing to rename at that path");
        if (path === to) return { ok: true };
        if (this.files.has(to) || this.isFolder(to)) { if (a.overwrite !== true || file === undefined || !this.files.has(to)) return refuse("conflict", "something already exists at the destination (pass overwrite to replace a file)", { reason: "destination_exists" }); }
        else if (!this.isFolder(parentOf(to))) return missing("the destination folder does not exist");
        for (const p of file !== undefined ? [path] : [path, ...this.inside(path)]) {
          const next = to + p.slice(path.length), was = this.files.get(p);
          if (was !== undefined) { this.files.delete(p); this.files.set(next, was); this.times.set(next, this.times.get(p) ?? this.now()); }
          else if (this.folders.delete(p) || p === path) this.folders.add(next);
        }
        return { ok: true };
      }
      case "remove": {
        if (!path) return refuse("forbidden", "a granted folder itself cannot be removed");
        if (file === undefined && !this.isFolder(path)) return missing("nothing to remove at that path");
        if (this.inside(path).length && a.recursive !== true) return refuse("invalid_input", "the folder is not empty (pass recursive to remove it with its contents)");
        for (const p of [path, ...this.inside(path)]) { this.files.delete(p); this.folders.delete(p); }
        return { ok: true };
      }
      case "watch": return { watchId: "watch_1" };
      case "unwatch": return { ok: true, stopped: true };
      default: return refuse("not_found", `Unknown capability op host.fs/${op}.`);
    }
  }
}
