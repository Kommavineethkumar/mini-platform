// Workspace helpers shared by the Code surface, search and the playground's `fs` global. Paths are workspace-relative.
import { isFolderHeld } from "./accessTaken";
import type { Cap, Workspace } from "./services";

const hostPath = (rel: string) => {
  // A script can pass an object that reads one way here and another way in the path.
  if (typeof rel !== "string") throw new Error("A path must be text");
  if (rel.split("/").includes("..")) throw new Error("Paths stay inside the workspace folder (no \"..\")");
  return rel ? `\${workspace}/${rel}` : "${workspace}";
};

// This argument filter is defense in depth, not a security boundary: Git also reads repository configuration.
// The subcommand must come first, so git's global options (`-c`, `-C`, `--git-dir`, `--exec-path`) can never be reached.
const GIT_READ_ONLY = new Set(["log", "show", "diff", "blame", "status", "ls-files", "rev-parse", "shortlog", "branch", "describe"]);

// Options of the read commands that write a file, run a helper program (diff driver, textconv, gpg, man) or read a file
// outside the repository. Git accepts any unambiguous abbreviation of a long option (`--outp=f`), so abbreviations are refused too.
const GIT_UNSAFE_LONG = ["--help", "--output", "--ext-diff", "--textconv", "--show-signature", "--no-index", "--contents", "--ignore-revs-file"];
// Real options that happen to be a prefix of an unsafe one; git resolves an exact name before it tries abbreviations.
const GIT_SAFE_EXACT = new Set(["--text", "--ignore-rev"]);

// `git branch` creates, deletes, renames and copies branches unless it is listing, so it gets an allowlist instead.
const BRANCH_LONG = new Set([
  "--list", "--all", "--remotes", "--verbose", "--show-current", "--contains", "--no-contains", "--merged", "--no-merged", "--points-at",
  "--sort", "--format", "--color", "--no-color", "--column", "--no-column", "--ignore-case", "--abbrev", "--no-abbrev", "--omit-empty",
]);
const BRANCH_SHORT = new Set([..."arvliq"]);

const deny = (what: string): never => { throw new Error(`git ${what} is not allowed here`); };

function checkBranch(options: string[], positionals: string[]): void {
  let listing = false;
  for (const o of options) {
    if (o.startsWith("--")) {
      const name = o.split("=", 1)[0];
      if (!BRANCH_LONG.has(name)) deny(`branch ${o}`);
      listing ||= name === "--list";
    } else {
      const flags = [...o.slice(1)];
      if (!flags.length || !flags.every((f) => BRANCH_SHORT.has(f))) deny(`branch ${o}`);
      listing ||= flags.includes("l");
    }
  }
  // Without --list a bare name creates a branch (`git branch -a x` does too), and a value given as a separate argument looks the same.
  if (positionals.length && !listing) deny(`branch ${positionals[0]} (add --list to match a pattern, and write option values as --opt=value)`);
}

export function checkGit(args: string[]): void {
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw new Error("git arguments must be strings");
  const cmd = args[0] ?? "";
  if (!GIT_READ_ONLY.has(cmd)) throw new Error(`git ${cmd}: Moldable only reads history (${[...GIT_READ_ONLY].join(", ")})`);
  const rest = args.slice(1);
  const end = rest.indexOf("--");
  const before = end < 0 ? rest : rest.slice(0, end);
  const isOption = (a: string) => a.startsWith("-") && a !== "-";
  const options = before.filter(isOption);
  for (const o of options) {
    const name = o.split("=", 1)[0];
    if (o.startsWith("--") && !GIT_SAFE_EXACT.has(name) && GIT_UNSAFE_LONG.some((u) => u.startsWith(name))) deny(o);
    if (o.includes("%G")) deny(`${o} (signature placeholders run gpg)`);
    if (cmd === "branch" && o.includes("%(signature")) deny(`branch ${o}`);
    if (!o.startsWith("--") && ((cmd === "blame" && o.slice(1).includes("S")) || (cmd === "ls-files" && o.slice(1).includes("X")) || (cmd === "diff" && o.slice(1).includes("O")))) deny(`${cmd} ${o}`);
  }
  // `git diff` silently becomes `--no-index` (a plain file reader) when a path points outside the working tree.
  const outside = cmd === "diff" && rest.find((a) => !isOption(a) && (a.startsWith("/") || a.split("/").includes("..")));
  if (outside) deny(`diff ${outside} (paths stay inside the workspace)`);
  if (cmd === "branch") checkBranch(options, [...before.filter((a) => !isOption(a)), ...(end < 0 ? [] : rest.slice(end + 1))]);
}

/** A Workspace over raw capability calls: `mini.cap` in the UI, `ctx.cap` in the worker. Git is unavailable until config can be isolated. */
export const workspaceOver = (cap: Cap): Workspace => ({
  available: true,
  list: async (path) => {
    const r = await cap<{ entries?: { name: string; kind: string; size?: number }[] }>("host.fs", "list", { path: hostPath(path) });
    return (r.entries ?? []).filter((e) => e.kind === "dir" || e.kind === "directory" || e.kind === "file")
      .map((e) => ({ name: e.name, kind: e.kind === "file" ? "file" : "dir", size: Number(e.size ?? 0) }));
  },
  read: async (path) => (await cap<{ content: string }>("host.fs", "read", { path: hostPath(path) })).content,
  gitAvailable: false,
  git: async (args) => {
    checkGit(args);
    // Repository config can run helpers or redirect the worktree even for otherwise read-only commands.
    // The host process API cannot isolate that config, so no Git invocation is safe here yet.
    throw new Error("Git reads are unavailable: repository configuration cannot be isolated");
  },
});

export const IGNORE_DIRS = new Set([".git", "node_modules", "target", "dist", "build", ".next", ".cache", "__pycache__", ".venv"]);

/**
 * All files below the workspace root, breadth first, skipping build and VCS folders. Bounded by `limit` (then `truncated`).
 * A folder that cannot be listed is skipped, but the folder taken back (accessTaken.ts) ends the listing with its own words.
 */
export async function listFiles(ws: Workspace, limit = 5000, maxDepth = 8): Promise<{ files: { path: string; size: number }[]; truncated: boolean }> {
  const files: { path: string; size: number }[] = [];
  const queue: [string, number][] = [["", 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift()!;
    let entries: Awaited<ReturnType<typeof ws.list>>;
    try { entries = await ws.list(dir); } catch (e) { if (isFolderHeld(e)) throw e; continue; }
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
    ...(ws.gitAvailable && {
      git: async (...args: string[]) => {
        const r = await ws.git(args);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `git exited with ${r.code}`);
        return r.stdout;
      },
    }),
    ...(listActions && { actions: listActions }),
  };
}
