// Workspace helpers shared by the Code surface, search and the playground's `fs` global. Paths are workspace-relative.
import type { Cap, Workspace } from "./services";

const hostPath = (rel: string) => {
  if (rel.split("/").includes("..")) throw new Error("Paths stay inside the workspace folder (no \"..\")");
  return rel ? `\${workspace}/${rel}` : "${workspace}";
};

// Scripts and Agent-written pages reach `git` through here, and the host only allows the command name, so the arguments are
// restricted to reading history. `git -c alias.x=!sh ...`, `--output=file` and `--ext-diff` would run programs or write files.
const GIT_READ_ONLY = new Set(["log", "show", "diff", "blame", "status", "ls-files", "rev-parse", "shortlog", "branch", "describe"]);
const GIT_UNSAFE = /^(--output|--ext-diff|--textconv|--exec-path|--git-dir|--work-tree|--upload-pack|--open-files-in-pager|-c$|-C$)/;

export function checkGit(args: string[]): void {
  if (!GIT_READ_ONLY.has(args[0] ?? "")) throw new Error(`git ${args[0] ?? ""}: Moldable only reads history (${[...GIT_READ_ONLY].join(", ")})`);
  const bad = args.slice(1).find((a) => GIT_UNSAFE.test(a));
  if (bad) throw new Error(`git ${bad} is not allowed here`);
}

/** A Workspace over raw capability calls: `mini.cap` in the UI, `ctx.cap` in the worker. Needs `host.fs` (read) and `host.process` (git). */
export const workspaceOver = (cap: Cap): Workspace => ({
  available: true,
  list: async (path) => {
    const r = await cap<{ entries?: { name: string; kind: string; size?: number }[] }>("host.fs", "list", { path: hostPath(path) });
    return (r.entries ?? []).filter((e) => e.kind === "dir" || e.kind === "directory" || e.kind === "file")
      .map((e) => ({ name: e.name, kind: e.kind === "file" ? "file" : "dir", size: Number(e.size ?? 0) }));
  },
  read: async (path) => (await cap<{ content: string }>("host.fs", "read", { path: hostPath(path) })).content,
  git: async (args) => {
    checkGit(args);
    const r = await cap<{ code: number | null; stdout: string; stderr: string }>("host.process", "run", { command: "git", args, timeoutMs: 15000 });
    return { code: r.code, stdout: r.stdout, stderr: r.stderr };
  },
});

export const IGNORE_DIRS = new Set([".git", "node_modules", "target", "dist", "build", ".next", ".cache", "__pycache__", ".venv"]);

/** All files below the workspace root, breadth first, skipping build and VCS folders. Bounded by `limit` (then `truncated`). */
export async function listFiles(ws: Workspace, limit = 5000, maxDepth = 8): Promise<{ files: { path: string; size: number }[]; truncated: boolean }> {
  const files: { path: string; size: number }[] = [];
  const queue: [string, number][] = [["", 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift()!;
    let entries;
    try { entries = await ws.list(dir); } catch { continue; }
    for (const e of entries) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.kind === "dir") { if (!IGNORE_DIRS.has(e.name) && depth < maxDepth) queue.push([path, depth + 1]); }
      else if (e.name !== ".DS_Store") {
        if (files.length >= limit) return { files, truncated: true };
        files.push({ path, size: e.size });
      }
    }
  }
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), truncated: false };
}

/** The data sources scripts can reach in the playground (never in saved tools). */
export function hostGlobals(ws: Workspace, listActions?: () => Promise<{ id: string; title: string; app?: string }[]>): Record<string, unknown> {
  return {
    fs: { list: (dir = "") => ws.list(dir), read: (path: string) => ws.read(path), files: async () => (await listFiles(ws)).files },
    git: async (...args: string[]) => {
      const r = await ws.git(args);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `git exited with ${r.code}`);
      return r.stdout;
    },
    ...(listActions && { actions: listActions }),
  };
}
