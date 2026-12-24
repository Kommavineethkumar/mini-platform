// Labs: Your project's commands. Finds the project a shell's folder belongs to and what it can run, with the two readers it is
// handed. It reads names of files and the few files that say what can be run, never more, and only inside the folders Terminal
// was allowed to look into; past them it says so. No DOM and no SDK.
import { foldersUp, PROJECT_FILE_MAX } from "@mini/kit/src/projectScripts";
import { type FolderStat, insideWorkspace, WORKSPACE } from "@mini/kit/src/workspacePath";
import { findProjectCommands, isProject, type ProjectCommand } from "../projectCommands";

/** The three calls of Mini's this needs (`mini.fs`), with absolute paths. */
export interface Files { stat: FolderStat; list(path: string): Promise<readonly { name: string; kind?: string; size?: number }[]>; read(path: string): Promise<string> }

/** Why nothing can be listed: no permission, the workspace has no folder, the shell's folder is gone, or anything else. */
export type Closed = "access" | "folder" | "gone" | "unread";
export interface Project {
  /** The workspace folder, which is all Terminal may read; every path below is inside it. Absolute, without a slash at its end; `${workspace}` itself while its place is not known. */
  top: string;
  /** The shell is somewhere else: then what the workspace folder offers is listed, and runs there, in a tab of its own. */
  outside: boolean;
  /** The shell's folder, "" for the top itself. */
  here: string;
  /** What the project is remembered by: its own folder, absolute. */
  root: string;
  name: string;
  /** Some folder from the shell's own up to the top has a file that says what can be run. */
  has: boolean;
}
export type Look = { ok: true; project: Project } | { ok: false; why: Closed };

const MAX_UP = 12;
export const slashes = (p: string): string => { const s = p.replace(/\\/g, "/"); return /^(?:\/|[A-Za-z]:\/)$/.test(s) ? s : s.replace(/\/+$/, ""); };
export const joined = (a: string, b: string): string => (b ? `${a.endsWith("/") ? a : `${a}/`}${b}` : a);
/** `path` inside `top`, which holds it. */
export const inTop = (path: string, top: string): string => (path === top ? "" : path.slice(top.endsWith("/") ? top.length : top.length + 1));
export const lastName = (p: string): string => slashes(p).split("/").pop() || p;

/** Which of Mini's refusals this is. */
export function closedBy(e: unknown): Closed {
  const code = (e as { code?: unknown } | null)?.code, reason = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason;
  if (code === "capability_not_granted" || code === "capability_not_declared") return "access";
  if (reason === "no_workspace_folder" || /no folder/i.test(String((e as { message?: unknown } | null)?.message ?? ""))) return "folder";
  if (code === "forbidden" || code === "denied") return "access";
  return code === "not_found" ? "gone" : "unread";
}

export async function lookAt(files: Files, cwd: string): Promise<Look> {
  const at = slashes(cwd);
  let whole: string[];
  try { whole = (await files.list(WORKSPACE)).map((e) => e.name); } catch (e) { return { ok: false, why: closedBy(e) }; }
  const rel = cwd ? await insideWorkspace(cwd, files.stat) : null;
  if (rel === null) return { ok: true, project: { top: WORKSPACE, outside: true, here: "", root: WORKSPACE, name: "Your workspace folder", has: isProject(whole) } };
  const here = slashes(rel), top = here ? at.slice(0, -(here.length + 1)) || "/" : at, up = foldersUp(here);
  const names = await Promise.all((up.length > MAX_UP + 1 ? [...up.slice(0, MAX_UP), ""] : up).map(async (path) => ({ path, names: !path ? whole : await files.list(joined(top, path)).then((l) => l.map((e) => e.name), (e) => (path === here ? e : [])) })));
  const chain = names.filter((c): c is { path: string; names: string[] } => Array.isArray(c.names));
  if (chain.length < names.length) return { ok: false, why: closedBy(names[0]?.names) };
  const marked = chain.filter((c) => isProject(c.names)), repo = chain.find((c) => c.names.includes(".git"));
  // The repository it is in, unless what can be run lies above that; else the highest folder that says something.
  const root = joined(top, (repo ?? marked[marked.length - 1] ?? chain[0])?.path ?? "");
  return { ok: true, project: { top, outside: false, here, root, name: lastName(root), has: marked.length > 0 } };
}

export function commandsOf(files: Files, p: Project, windows: boolean): Promise<ProjectCommand[]> {
  return findProjectCommands({
    // A file too long to be a list of scripts is not read.
    names: async (folder) => (await files.list(joined(p.top, folder))).filter((e) => e.kind === "dir" || (e.size ?? 0) <= PROJECT_FILE_MAX).map((e) => e.name),
    read: (path) => files.read(joined(p.top, path)),
  }, { at: p.here, windows, packages: true });
}

/** What the picker says instead of a list. */
export function closedWords(why: Closed): { title: string; body: string; library: boolean } {
  switch (why) {
    case "access": return { title: "Terminal is not allowed to look in your workspace folder", body: "It needs that to see what your project can run. You can allow it on Terminal's page in the Library. Everything else in Terminal works without it.", library: true };
    case "folder": return { title: "This workspace has no folder", body: "Give it one in Settings, then Terminal can see what the project in it can run.", library: false };
    case "gone": return { title: "This folder is not there any more", body: "Go to another folder in the terminal and open this list again.", library: false };
    case "unread": return { title: "Could not read your workspace folder", body: "Close this list and open it again to try once more.", library: false };
  }
}
