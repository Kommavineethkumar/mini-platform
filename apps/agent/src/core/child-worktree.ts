import type { AgentPlatform } from "./types";

/** Resolve all file arguments and command cwd at the child platform boundary. */
export function resolveChildInput(action: string, input: unknown, root: string): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const out: Record<string, unknown> = { ...input };
  const path = (value: string) => {
    const full = value.startsWith("/") ? value : `${root}/${value}`;
    const parts: string[] = [];
    for (const part of full.split("/")) { if (part === "..") parts.pop(); else if (part && part !== ".") parts.push(part); }
    const normalized = `/${parts.join("/")}`;
    if (normalized !== root && !normalized.startsWith(`${root}/`)) throw new Error("Child path is outside its worktree.");
    return normalized;
  };
  for (const key of ["path", "cwd", "directory", "source", "destination", "from", "to"]) if (typeof out[key] === "string") out[key] = path(out[key]);
  if (Array.isArray(out.paths)) out.paths = out.paths.map((p) => typeof p === "string" ? path(p) : p);
  if (/command|shell|terminal|process/.test(action)) out.cwd = path(typeof out.cwd === "string" ? out.cwd : ".");
  return out;
}

let serial = 0;
export async function isolatedChildPlatform(p: AgentPlatform, spec: { isolation?: "shared" | "worktree"; base?: string }) {
  if (spec.isolation !== "worktree") return { platform: p, worktree: undefined, finish: async () => "" };
  if (!p.createWorktree) throw new Error("Worktree delegation unavailable here.");
  const wt = await p.createWorktree({ branch: `mini/child-${Date.now().toString(36)}-${++serial}`, ...(spec.base ? { base: spec.base } : {}) });
  if (!wt.path || !wt.path.startsWith("/")) throw new Error("Child worktree is missing; delegation stopped.");
  const platform: AgentPlatform = Object.assign(Object.create(p), {
    invoke: (action: string, input: unknown, ...args: Parameters<AgentPlatform["invoke"]> extends [string, unknown, ...infer R] ? R : never) => p.invoke(action, resolveChildInput(action, input, wt.path), ...args),
    ...(p.newId ? { newId: p.newId.bind(p) } : {}),
    ...(p.now ? { now: p.now.bind(p) } : {}),
  });
  return { platform, worktree: { path: wt.path, branch: wt.branch, base: spec.base }, finish: async () => {
    const kept = await p.finishChildWorktree?.(wt) ?? true;
    return kept ? `\nWorktree retained: ${wt.branch} at ${wt.path}` : "";
  } };
}
