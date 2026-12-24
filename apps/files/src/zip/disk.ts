// Open and make zip files (Labs): the workspace folder as a zip job sees it. Everything goes through Mini, in pieces it takes, and
// a file larger than one piece is written under a hidden name first, so no half file ever has the name a person looks for.
import { mini } from "@mini/sdk";
import { toBase64 } from "../add/addFiles";
import { api } from "../api";
import { joinPath, WORKSPACE } from "../policy";
import type { ReadRange } from "./read";

/** Read and written in one go. Mini takes 10 MB; less keeps the progress moving and Stop quick. */
export const PIECE = 4 * 1024 * 1024;
export const PART = ".mini-part-";

export interface Listed { name: string; path: string; kind: string; size: number; mtime: number | null; blocked: boolean }
export interface Disk {
  /** Up to `length` bytes, and how large the file is now. */
  read(path: string, offset: number, length: number): Promise<{ bytes: Uint8Array; size: number }>;
  /** Refuses with `taken` when something has that name. */
  create(path: string, bytes: Uint8Array): Promise<void>;
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** Refuses with `taken` when something has that name. */
  rename(from: string, to: string): Promise<void>;
  /** Answers false when it was there already. */
  mkdir(path: string): Promise<boolean>;
  /** A file, or a folder with nothing in it. */
  remove(path: string): Promise<void>;
  names(folder: string): Promise<string[]>;
  /** Nothing when it is not there. */
  stat(path: string): Promise<{ size: number; mtime: number | null; dir: boolean } | undefined>;
  list(folder: string): Promise<Listed[]>;
  /** Remembers the hidden file that is being written, so one left by a crash can be cleared later; nothing forgets it. */
  part(path: string, there: boolean): Promise<void>;
}
/** Something has the name: nothing was written. */
export const taken = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "conflict" || /already exists/i.test((e as { message?: string } | null)?.message ?? "");
/** What stops a whole job, not only one file. The message is for the person. */
export class JobStopped extends Error {}

const at = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
export const fromBase64 = (data: string): Uint8Array => { const bin = atob(data), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const base64 = (bytes: Uint8Array) => toBase64(bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer as ArrayBuffer);

const PARTS_KEY = "files:zip-parts";
type PartRow = { path: string; at: number };
/** A part not touched for this long belongs to a window that is gone. */
const DEAD_MS = 3 * 60_000, TOUCH_MS = 45_000;
const partRows = async (workspace: string | undefined): Promise<PartRow[]> => {
  const saved = await mini.kv.get<unknown>(PARTS_KEY, workspace);
  return Array.isArray(saved) ? saved.filter((r): r is PartRow => typeof r?.path === "string" && typeof r.at === "number" && (r.path.split("/").at(-1) ?? "").startsWith(PART)) : [];
};
const saveParts = (rows: PartRow[], workspace: string | undefined) => mini.kv.set(PARTS_KEY, rows, workspace);

/** The active workspace's folder. `go` is asked before each write, so nothing lands in a workspace the person moved to. */
export function workspaceDisk(workspace: string | undefined): Disk {
  const here = () => { if (workspace !== mini.context?.workspace) throw new JobStopped("The workspace changed, so this stopped."); };
  const cap = async <T,>(op: string, args: Record<string, unknown>): Promise<T> => { here(); return mini.cap<T>("host.fs", op, args); };
  let touched = 0;
  const touch = async (path: string, there: boolean) => {
    touched = Date.now();
    // A convenience for after a crash: the job does not need it.
    try { const rows = (await partRows(workspace)).filter((r) => r.path !== path); await saveParts(there ? [...rows, { path, at: touched }] : rows, workspace); } catch { /* storage may be off */ }
  };
  return {
    async read(path, offset, length) {
      here();
      const got = await mini.fs.read(at(path), { encoding: "base64", offset, length });
      return { bytes: fromBase64(got.data), size: got.size };
    },
    create: async (path, bytes) => { await cap("create", { path: at(path), content: base64(bytes), encoding: "base64" }); },
    async append(path, bytes) {
      await cap("write", { path: at(path), content: base64(bytes), encoding: "base64", append: true });
      if (Date.now() - touched > TOUCH_MS) await touch(path, true);
    },
    rename: async (from, to) => { await cap("rename", { path: at(from), to: at(to) }); },
    mkdir: async (path) => (await cap<{ created?: boolean }>("mkdir", { path: at(path), recursive: true })).created === true,
    remove: async (path) => { await cap("remove", { path: at(path) }); },
    async names(folder) { here(); return (await mini.fs.list(at(folder))).map((e) => e.name); },
    async stat(path) { const s = await cap<{ exists?: boolean; size?: number; mtime?: number | null; kind?: string }>("stat", { path: at(path) }); return s.exists ? { size: s.size ?? 0, mtime: s.mtime ?? null, dir: s.kind === "dir" } : undefined; },
    async list(folder) { here(); return (await api.list(folder, true, true)).entries.map((e) => ({ name: e.name, path: e.path, kind: e.kind, size: e.size, mtime: e.mtime, blocked: e.blocked })); },
    part: touch,
  };
}

/** Clears what a window that closed in the middle of a job left behind. Only ever files with the hidden name this makes. */
export async function clearParts(workspace: string | undefined): Promise<void> {
  try {
    const rows = await partRows(workspace), dead = rows.filter((r) => Date.now() - r.at > DEAD_MS);
    if (!dead.length) return;
    const disk = workspaceDisk(workspace);
    for (const { path } of dead) await disk.remove(path).catch(() => {});
    await saveParts((await partRows(workspace)).filter((r) => !dead.some((d) => d.path === r.path)), workspace);
  } catch { /* It is tried again the next time. */ }
}

export const partIn = (folder: string): string => joinPath(folder, `${PART}${crypto.randomUUID()}`);

/** A hidden file being written, piece by piece. `finish` gives it its name; `drop` takes it away. */
export class PartFile {
  readonly path: string;
  at = 0;
  private held: Uint8Array[] = [];
  private holding = 0;
  private begun = false;
  private gone = false;
  constructor(private disk: Disk, folder: string) { this.path = partIn(folder); }
  async push(bytes: Uint8Array): Promise<void> {
    this.at += bytes.length;
    for (let from = 0; from < bytes.length;) {
      const take = Math.min(PIECE - this.holding, bytes.length - from);
      this.held.push(bytes.slice(from, from + take)); this.holding += take; from += take;
      if (this.holding >= PIECE) await this.flush();
    }
  }
  private async flush(): Promise<void> {
    const all = new Uint8Array(this.holding);
    let to = 0;
    for (const one of this.held) { all.set(one, to); to += one.length; }
    this.held = []; this.holding = 0;
    if (this.begun) { await this.disk.append(this.path, all); return; }
    await this.disk.part(this.path, true);
    this.begun = true;
    await this.disk.create(this.path, all);
  }
  /** `name` answers the place to try, again and again while the last one was taken. */
  async finish(name: (turn: number) => Promise<string>): Promise<string> {
    if (this.holding || !this.begun) await this.flush();
    if ((await this.disk.stat(this.path))?.size !== this.at) throw new JobStopped("Files could not confirm what was written, so it was taken away again.");
    for (let turn = 0; ; turn++) {
      const to = await name(turn);
      try { await this.disk.rename(this.path, to); this.gone = true; await this.disk.part(this.path, false); return to; }
      catch (e) { if (!taken(e) || turn >= 5) throw e; }
    }
  }
  async drop(): Promise<void> {
    if (!this.begun || this.gone) return;
    this.gone = true;
    // It stays remembered when it can't be taken away now.
    try { await this.disk.remove(this.path); await this.disk.part(this.path, false); } catch { /* clearParts tries again */ }
  }
}

/** Any stretch of the file, in pieces Mini takes. Small reads share one larger piece, so many small files are quick. */
export function rangeOf(disk: Pick<Disk, "read">, path: string, size: number, changed: () => Error): ReadRange {
  const AHEAD = 1024 * 1024;
  let kept: { from: number; bytes: Uint8Array } | undefined;
  const one = async (offset: number, length: number) => {
    const got = await disk.read(path, offset, length);
    if (got.size !== size) throw changed();
    return got.bytes;
  };
  return async (offset, length) => {
    const most = Math.max(0, Math.min(length, size - offset));
    if (!most) return new Uint8Array();
    if (kept && offset >= kept.from && offset + most <= kept.from + kept.bytes.length) return kept.bytes.slice(offset - kept.from, offset - kept.from + most);
    if (most <= AHEAD) {
      kept = { from: offset, bytes: await one(offset, Math.min(AHEAD, size - offset)) };
      return kept.bytes.slice(0, most);
    }
    const out = new Uint8Array(most);
    let at = 0;
    while (at < most) {
      const bytes = await one(offset + at, Math.min(PIECE, most - at));
      if (!bytes.length) return out.slice(0, at);
      out.set(bytes, at); at += bytes.length;
    }
    return out;
  };
}
