// Git for a workspace folder that is not in git itself and holds projects that are: every project's changes together, each file named
// from the workspace folder, so that the marks, the Changed view, a file against its last commit and its history need not know.
// Where the workspace folder is a repository, every call goes to the host as it always did.
import { gitFolders, holderOf } from "@mini/kit/src/gitFolders";
import { patchUnder } from "@mini/kit/src/gitPatchUnder";
import { mini } from "@mini/sdk";
import type { GitCommit, GitStatus } from "@mini/types";
import { WORKSPACE } from "../policy";
import { noRepository, specOf } from "./model";

/** Projects asked for their changes at most, this many at once. */
const MOST = 40, AT_ONCE = 4;
/** Looking for the projects reads many folders: what was found holds for a while. */
const HOLDS_MS = 30_000;
const SKIP = new Set(["node_modules", "target", "dist", "build", "__pycache__"]);

export interface Looked { /** Every last commit; empty when there is none. */ head: string; files: GitStatus["files"]; /** The projects' folders; none when the workspace folder is the repository. */ projects: readonly string[] }

let found: { workspace: string | undefined; at: number; dirs: string[] } | null = null;
const under = (dir: string, path: string): string => (dir ? `${dir}/${path}` : path);

async function projects(): Promise<string[]> {
  const workspace = mini.context?.workspace;
  if (found && found.workspace === workspace && Date.now() - found.at < HOLDS_MS) return found.dirs;
  const dirs = await gitFolders(async (dir) => mini.fs.list(dir ? `${WORKSPACE}/${dir}` : WORKSPACE), (name) => SKIP.has(name));
  found = { workspace, at: Date.now(), dirs: dirs.slice(0, MOST) };
  return found.dirs;
}

export async function lookAll(): Promise<Looked> {
  let none: unknown;
  try { const s = await mini.git.status(); found = null; return { head: s.head ?? "", files: s.files, projects: [] }; } catch (e) { if (!noRepository(e)) throw e; none = e; }
  const dirs = await projects(), out: { dir: string; s: GitStatus }[] = [];
  for (let i = 0; i < dirs.length; i += AT_ONCE) {
    out.push(...(await Promise.all(dirs.slice(i, i + AT_ONCE).map(async (dir) => mini.git.status({ repo: `${WORKSPACE}/${dir}` }).then((s) => [{ dir, s }], () => [])))).flat());
  }
  if (!out.length) { found = null; throw none; }
  const known = out.filter((x) => x.s.head);
  return {
    head: known.map((x) => `${x.dir}:${x.s.head}`).join(" "), projects: known.map((x) => x.dir),
    files: known.flatMap(({ dir, s }) => s.files.map((f) => ({ ...f, path: under(dir, f.path), ...(f.origPath ? { origPath: under(dir, f.origPath) } : {}) }))),
  };
}

/** The projects these files are in, each with its files as it names them. "" is the workspace folder's own repository. */
function byProject(paths: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const path of paths) { const dir = holderOf(path, found?.dirs ?? []) ?? ""; out.set(dir, [...(out.get(dir) ?? []), specOf(dir ? path.slice(dir.length + 1) : path)]); }
  return out;
}
const at = (dir: string) => (dir ? { repo: `${WORKSPACE}/${dir}` } : {});

/** What changed in these files since `base`, as one patch. */
export async function patchSince(base: string, paths: readonly string[]): Promise<{ patch: string; truncated: boolean }> {
  const all = await Promise.all([...byProject(paths)].map(async ([dir, own]) => {
    const d = await mini.git.diff({ ...at(dir), base, includeUntracked: true, paths: own });
    return { patch: patchUnder(d.patch ?? "", dir), truncated: d.truncated };
  }));
  return { patch: all.map((d) => d.patch).filter(Boolean).join("\n"), truncated: all.some((d) => d.truncated) };
}
export async function commitsOf(path: string, limit: number): Promise<GitCommit[]> {
  const [own] = byProject([path]);
  return own ? mini.git.log({ ...at(own[0]), paths: own[1], limit }) : [];
}
