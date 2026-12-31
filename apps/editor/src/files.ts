// Thin wrapper over mini.fs with workspace-relative paths.
import { type FsEntry, mini } from "@mini/sdk";
import { isSystemClutter } from "@mini/kit/src/nativePath";
import { platformKind } from "@mini/kit/src/platform";
import { FILES_KEEPS, IGNORE_DIRS, join, toHostPath } from "./paths";
import { noteSaved } from "./saved";
import { FULL, READ_ONLY_DISK } from "./saveFailure";

export const fsx = {
  list: (rel: string) => mini.fs.list(toHostPath(rel)),
  read: (rel: string) => mini.fs.read(toHostPath(rel)),
  write: async (rel: string, text: string, createDirs = false) => { await mini.fs.write(toHostPath(rel), text, createDirs ? { createDirs: true } : undefined); noteSaved(rel); },
  create: (rel: string) => mini.cap("host.fs", "create", { path: toHostPath(rel), content: "", createDirs: true }),
  /** A new file from its bytes, never over one that is there (`conflict`). */
  createBytes: (rel: string, base64: string) => mini.cap("host.fs", "create", { path: toHostPath(rel), content: base64, encoding: "base64", createDirs: true }),
  readBytes: (rel: string) => mini.fs.read(toHostPath(rel), { encoding: "base64" }),
  /** The first bytes of a file. */
  readStart: async (rel: string, length: number) => (await mini.fs.read(toHostPath(rel), { offset: 0, length, encoding: "base64" })).data,
  stat: (rel: string) => mini.fs.stat(toHostPath(rel)),
};

/** What the system leaves in folders and nobody opens: `.DS_Store`, and on Windows `desktop.ini` and the like. */
const clutter = (name: string): boolean => name === ".DS_Store" || isSystemClutter(name, platformKind());

/** Folders first, then files, case-insensitive and with numbers in number order, as Files has them; `.git`, what Files keeps for itself and the system's own files are hidden. */
export function sortEntries(entries: FsEntry[]): FsEntry[] {
  return entries.filter((e) => e.name !== ".git" && !FILES_KEEPS.includes(e.name) && !clutter(e.name)).sort((a, b) => (a.kind === "dir" ? 0 : 1) - (b.kind === "dir" ? 0 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

/** Folders read at the same time. */
const AT_ONCE = 8;

/** Walk the workspace for quick open, or only what is under `root`. Bounded: depth, file count and ignored folders. */
export async function indexFiles(isCurrent: () => boolean, limit = 8000, maxDepth = 10, root = ""): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let truncated = false;
  const queue: [string, number][] = [[root, 0]];
  while (queue.length && isCurrent()) {
    // Several folders are read at once and taken in their order, so the files are the same as one by one. The workspace's own
    // folder says when nothing can be read; any other that can't be is left out.
    const some = queue.splice(0, AT_ONCE);
    const read = await Promise.all(some.map(([dir]) => fsx.list(dir).catch((error: unknown) => { if (dir === root) throw error; return null; })));
    if (!isCurrent()) break;
    for (const [k, [dir, depth]] of some.entries()) for (const e of read[k] ?? []) {
      if (files.length >= limit) { truncated = true; return { files, truncated }; }
      if (e.kind === "dir") { if (!IGNORE_DIRS.has(e.name) && depth < maxDepth) queue.push([join(dir, e.name), depth + 1]); }
      else if (e.kind === "file" && !clutter(e.name)) files.push(join(dir, e.name));
    }
  }
  return { files: files.sort(), truncated };
}

/**
 * Walk the workspace with file sizes, for Find in Files when the Files app cannot search. Same bounds as quick open, fewer files.
 * `root`: only this folder of it, so what lies elsewhere takes none of the limit. Stops asking once `isCurrent` says the walk no longer counts (the folder taken back), with what it has, marked truncated.
 */
export async function walkFiles(limit = 4000, maxDepth = 10, isCurrent: () => boolean = () => true, root = ""): Promise<{ files: { path: string; size: number }[]; truncated: boolean }> {
  const files: { path: string; size: number }[] = [];
  let truncated = false;
  const queue: [string, number][] = [[root, 0]];
  while (queue.length) {
    if (!isCurrent()) return { files, truncated: true };
    const [dir, depth] = queue.shift()!;
    let entries: FsEntry[];
    try { entries = await fsx.list(dir); } catch { truncated = true; continue; }
    for (const e of entries) {
      if (files.length >= limit) return { files, truncated: true };
      if (e.kind === "dir" && !IGNORE_DIRS.has(e.name)) {
        if (depth < maxDepth) queue.push([join(dir, e.name), depth + 1]);
        else truncated = true;
      }
      else if (e.kind === "file" && !clutter(e.name)) files.push({ path: join(dir, e.name), size: e.size });
    }
  }
  return { files, truncated };
}

/** Only explicit temporary Host outcomes can keep a previous folder listing on-screen. */
export function isTemporaryFolderRead(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "network_error" || code === "not_ready" || code === "timeout";
}

/** The host says there is no workspace folder, as plainly as it can. */
export function isNoWorkspace(e: unknown): boolean {
  const x = e as { code?: string; message?: string; detail?: { reason?: string } };
  if (x?.detail?.reason === "no_workspace_folder") return true;
  // What the real host says today (mini-caps roots.rs): forbidden, "no folder is available for this app (the workspace has no folder, ...)".
  if (x?.code === "forbidden") return /no folder is available/i.test(x?.message ?? "");
  return (x?.code === "not_found" || x?.code === "invalid_input") && /workspace/i.test(x?.message ?? "");
}

/** The host refused to return the file as text because its bytes are not UTF-8 (mini-caps fs.rs `read`): a binary file, not a failure. */
export function isNotText(e: unknown): boolean {
  const x = e as { code?: string; message?: string };
  return x?.code === "invalid_input" && /not valid UTF-8/i.test(x?.message ?? "");
}

/** Why the computer itself said no, in plain words: a file that is read-only, a disk that is, or a full one. */
function computerSaid(message: string): string | undefined {
  if (READ_ONLY_DISK.test(message)) return "It is on a disk that can only be read.";
  if (FULL.test(message)) return "This computer's disk is full. Free some space on it and try again.";
  if (/permission denied/i.test(message)) return "This computer does not allow it. The file or its folder may be read-only.";
  return undefined;
}

export function explain(e: unknown): string {
  const x = e as { code?: string; message?: string }, said = computerSaid(x?.message ?? "");
  if (said) return said;
  switch (x?.code) {
    case "capability_not_granted": case "capability_not_declared": return "Editor is not allowed to read or write files. Allow “Open and save files in your workspace folder” for Editor in Library › Installed.";
    case "forbidden": {
      const why = x.message ?? "";
      if (!why || /outside|no folder is available/i.test(why)) return `That path is outside your workspace folder. ${why}`.trim();
      if (/only has read access/i.test(why)) return "Editor may only read your files. To save, allow “Open and save files in your workspace folder” for Editor in Library › Installed.";
      return why.charAt(0).toUpperCase() + why.slice(1); // git's own files, sign-in keys: Mini says which
    }
    case "not_found": return x.message || "That file or folder does not exist (anymore).";
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    default: return x?.message ?? String(e);
  }
}
