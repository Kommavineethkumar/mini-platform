import type { AgentPlatform } from "./types";

/** Resolve all file arguments and command cwd at the child platform boundary. */
export function resolveChildInput(action: string, input: unknown, root: string, workspace = root.slice(0, root.lastIndexOf("/")) || "/"): unknown {
  const out: Record<string, unknown> = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  const relative = /^(editor|files)\./.test(action);
  if (relative && !(workspace === "/" || root === workspace || root.startsWith(`${workspace}/`))) {
    throw new Error("Child worktree is outside the workspace folder; editor/files actions cannot reach it. Use process commands in the child worktree.");
  }
  const path = (value: string) => {
    if (value.includes("\0") || value.includes("\\") || value.split("/").includes("..")) throw new Error("Child path is outside its worktree.");
    const prefix = root.slice(workspace.length).replace(/^\//, "");
    const full = value.startsWith("/") ? value : relative && (value === prefix || value.startsWith(`${prefix}/`)) ? `${workspace}/${value}` : `${root}/${value}`;
    const parts: string[] = [];
    for (const part of full.split("/")) { if (part === "..") parts.pop(); else if (part && part !== ".") parts.push(part); }
    const normalized = `/${parts.join("/")}`;
    if (normalized !== root && !normalized.startsWith(`${root}/`)) throw new Error("Child path is outside its worktree.");
    return relative ? normalized.slice(workspace === "/" ? 1 : workspace.length + 1) : normalized;
  };
  for (const key of ["path", "cwd", "directory", "source", "destination", "from", "to"]) if (typeof out[key] === "string") out[key] = path(out[key]);
  if (Array.isArray(out.paths)) out.paths = out.paths.map((p) => typeof p === "string" ? path(p) : p);
  if (relative && out.path === undefined) out.path = path(".");
  if (/command|shell|terminal|process/.test(action)) out.cwd = path(typeof out.cwd === "string" ? out.cwd : ".");
  return out;
}

let serial = 0;
export async function isolatedChildPlatform(p: AgentPlatform, spec: { isolation?: "shared" | "worktree"; base?: string }) {
  if (spec.isolation !== "worktree") return { platform: p, worktree: undefined, finish: async () => "" };
  if (!p.createWorktree) throw new Error("Worktree delegation unavailable here.");
  const wt = await p.createWorktree({ branch: `mini/child-${Date.now().toString(36)}-${++serial}`, ...(spec.base ? { base: spec.base } : {}) });
  if (!wt.path || !wt.path.startsWith("/")) throw new Error("Child worktree is missing; delegation stopped.");
  const cwd = async (value = ".") => {
    const resolved = resolveChildInput("process", { cwd: value }, wt.path, wt.repo);
    if (!resolved || typeof resolved !== "object" || !("cwd" in resolved) || typeof resolved.cwd !== "string") throw new Error("Invalid cwd");
    await check(resolved.cwd);
    return resolved.cwd;
  };
  const check = async (path: string) => {
    if (!p.statPath) return;
    const boundary = wt.path.startsWith(`${wt.repo}/`) ? wt.repo : wt.path;
    const parts = path.slice(boundary.length).split("/").filter(Boolean);
    let current = boundary;
    if ((await p.statPath(current)).kind === "symlink") throw new Error("Child path follows a symlink outside its worktree boundary.");
    for (const part of parts) {
      current += `/${part}`;
      if ((await p.statPath(current)).kind === "symlink") throw new Error("Child path follows a symlink outside its worktree boundary.");
    }
  };
  const ownedTasks = new Set<string>();
  const requireTask = (id: string) => { if (!ownedTasks.has(id)) throw new Error("Unknown background task for this child."); };
  const overrides: Partial<AgentPlatform> = {
    invoke: async (action: string, input: unknown, ...args: Parameters<AgentPlatform["invoke"]> extends [string, unknown, ...infer R] ? R : never) => {
      if (action === "terminal.input.v1") throw new Error("Writing to shared terminal sessions is unavailable in an isolated child.");
      if (action === "files.checkpoint.restore.v1") throw new Error("Checkpoint restore by id is unavailable in an isolated child.");
      if (/^(editor|files)\./.test(action) && !wt.workspaceFolder) {
        throw new Error("Workspace folder is unknown; cannot verify that it equals the repository. Editor/files actions are unavailable in this child. Update the host to expose workspaceFolder or use process commands.");
      }
      const resolved = resolveChildInput(action, input, wt.path, wt.workspaceFolder ?? wt.repo);
      if (resolved && typeof resolved === "object") for (const [key, value] of Object.entries(resolved)) {
        if (["path", "cwd", "directory", "source", "destination", "from", "to", "paths"].includes(key)) {
          for (const path of Array.isArray(value) ? value : [value]) if (typeof path === "string") await check(path.startsWith("/") ? path : `${wt.workspaceFolder === "/" ? "" : wt.workspaceFolder}/${path}`);
        }
      }
      return p.invoke(action, resolved, ...args);
    },
    bgStart: p.bgStart ? async (input, scope) => { const result = await p.bgStart!({ ...input, cwd: await cwd(input.cwd) }, scope); ownedTasks.add(result.taskId); return result; } : undefined,
    bgStatus: p.bgStatus ? async (id) => { requireTask(id); return p.bgStatus!(id); } : undefined,
    bgRead: p.bgRead ? async (id, cursor) => { requireTask(id); return p.bgRead!(id, cursor); } : undefined,
    bgKill: p.bgKill ? async (id) => { requireTask(id); return p.bgKill!(id); } : undefined,
    runHookCommand: p.runHookCommand ? async (input, scope) => p.runHookCommand!({ ...input, cwd: await cwd(input.cwd) }, scope) : undefined,
    createWorktree: async () => { throw new Error("Nested worktree creation is unavailable in an isolated child."); },
    finishChildWorktree: async () => { throw new Error("Child worktree cleanup is owned by its parent."); },
    statPath: p.statPath ? async (path) => p.statPath!(await cwd(path)) : undefined,
    ...(p.newId ? { newId: p.newId.bind(p) } : {}),
    ...(p.now ? { now: p.now.bind(p) } : {}),
  };
  const platform: AgentPlatform = Object.assign(Object.create(p), overrides);
  return { platform, worktree: { path: wt.path, branch: wt.branch, base: spec.base }, finish: async () => {
    const kept = await p.finishChildWorktree?.(wt) ?? true;
    return kept ? `\nWorktree retained: ${wt.branch} at ${wt.path}` : "";
  } };
}
