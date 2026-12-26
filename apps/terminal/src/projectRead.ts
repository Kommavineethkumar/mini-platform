// Run a script (Labs): reads the scripts of the folder a session is in and of the workspace folder above it. The rules for each file
// are the kit's (projectScripts.ts); this finds the files, through `host.fs`, which only reaches the workspace folder. Read when the
// list opens and never kept, so it always says what the files say now. Pure but for the calls passed in.
import { WORKSPACE, insideWorkspace, type FolderStat } from "@mini/kit/src/workspacePath";
import { projectFolders, projectName } from "@mini/kit/src/projectFolders";
import { PROJECT_FILE_MAX, PROJECT_FILES, foldersUp, nodeManagerOf, projectScripts, type NodeManager, type ProjectScript, type Quote } from "@mini/kit/src/projectScripts";

export interface FolderIo {
  stat(path: string): Promise<unknown>;
  list(path: string): Promise<readonly { name: string; kind: string; size: number }[]>;
  read(path: string): Promise<string>;
}

export interface ScriptRow extends ProjectScript {
  id: string;
  /** Its folder inside the workspace folder, "" for that folder itself. */
  dir: string;
  /** Its command does the same from the folder the session is in. */
  here: boolean;
  /** What its project is called, when the list has scripts of several that are further down than the session: "cart". */
  project?: string;
}
export type Scripts =
  | { at: "list"; rows: ScriptRow[]; /** Where the session is in the workspace folder; null when it is not in there. */ cwd: string | null; /** The workspace folder's own path, when the session's told it. */ root: string | null }
  /** Terminal may not read the workspace folder, there is none, or it did not answer. */
  | { at: "blocked" | "nofolder" | "failed" };

/** Folders above the session's that are looked at; the workspace folder always is. */
const MAX_UP = 12;
const at = (dir: string, name = ""): string => [WORKSPACE, dir, name].filter(Boolean).join("/");
/** Files a tool takes one for the other: `just` stops at whichever it meets first. */
const kin = (file: string): string => { const f = file.toLowerCase(); return f.startsWith("deno.") ? "deno" : f.replace(/^\.just/, "just"); };

const refusal = (e: unknown): "blocked" | "nofolder" | "failed" => {
  const x = e as { code?: unknown; message?: unknown } | null, message = String(x?.message ?? "");
  if (x?.code === "capability_not_granted" || x?.code === "capability_not_declared") return "blocked";
  if (/no folder/i.test(message)) return "nofolder";
  return x?.code === "forbidden" || x?.code === "denied" ? "blocked" : "failed";
};

export async function readScripts(io: FolderIo, cwd: string, quote?: Quote): Promise<Scripts> {
  const names = async (dir: string) => (await io.list(at(dir))).filter((e) => e.kind === "dir" || e.size <= PROJECT_FILE_MAX);
  let top: Awaited<ReturnType<typeof names>>;
  try { top = await names(""); } catch (e) { return { at: refusal(e) }; }
  const rel = cwd ? await insideWorkspace(cwd, io.stat as FolderStat) : null;
  const up = rel === null ? [""] : foldersUp(rel), dirs = up.length > MAX_UP + 1 ? [...up.slice(0, MAX_UP), ""] : up;
  const listed = new Map<string, Promise<typeof top>>([["", Promise.resolve(top)]]);
  const namesOf = (dir: string) => { const known = listed.get(dir) ?? names(dir).catch(() => []); listed.set(dir, known); return known; };
  const texts = new Map<string, Promise<string | undefined>>();
  const scriptsOf = scriptsIn(io, dirs, await Promise.all(dirs.map(namesOf)), texts, rel, quote);
  // The nearest folder with something to run, then the workspace folder's own.
  const rows: ScriptRow[] = [];
  for (let n = 0; n < dirs.length - 1 && !rows.length; n++) rows.push(...await scriptsOf(n));
  const near = rows.length > 0;
  rows.push(...await scriptsOf(dirs.length - 1));
  // In no project of its own: the ones this folder holds, each to run in its own folder.
  if (!near) {
    const all = await projectFolders({ list: (dir) => namesOf(dir), read: (path) => io.read(at("", path)) });
    const found = await Promise.all(all.map(async (dir) => {
      const up = foldersUp(dir);
      return (await scriptsIn(io, up, await Promise.all(up.map(namesOf)), texts, null, quote)(0)).map((r) => ({ ...r, project: projectName(dir, all) }));
    }));
    rows.push(...found.flat().filter((r) => !rows.some((o) => o.id === r.id)));
  }
  const tidy = cwd.replace(/[\\/]+$/, "") || cwd;
  const root = rel === null ? null : rel ? tidy.slice(0, -(rel.length + 1)) : tidy;
  return { at: "list", rows, cwd: rel, root };
}

/** Reads the scripts of one of `dirs` (a folder and the ones above it), which hold `held`. `rel`: where the session is. */
function scriptsIn(io: FolderIo, dirs: readonly string[], held: readonly (readonly { name: string; kind: string }[])[], texts: Map<string, Promise<string | undefined>>, rel: string | null, quote?: Quote): (n: number) => Promise<ScriptRow[]> {
  const has = (n: number, name: string, dir = false) => held[n]?.some((e) => e.name === name && (e.kind === "dir") === dir) ?? false;
  const textOf = (n: number, name: string): Promise<string | undefined> => {
    const path = at(dirs[n] ?? "", name);
    const known = texts.get(path) ?? io.read(path).catch(() => undefined);
    texts.set(path, known);
    return known;
  };
  /** What runs package.json's scripts in folder `n`: often said only at the top of the project. */
  const manager = async (n: number): Promise<NodeManager | undefined> => {
    for (let k = n; k < dirs.length; k++) {
      const found = nodeManagerOf((held[k] ?? []).map((e) => e.name), has(k, "package.json") ? await textOf(k, "package.json") : undefined);
      if (found) return found;
    }
    return undefined;
  };
  return async (n: number): Promise<ScriptRow[]> => {
    const dir = dirs[n] ?? "", names = (held[n] ?? []).map((e) => e.name);
    const files = PROJECT_FILES.filter((f) => (f.includes("/") ? has(n, f.split("/")[0] ?? "", true) : has(n, f)));
    if (!files.length) return [];
    const read = await Promise.all(files.map(async (f) => [f, await textOf(n, f)] as const));
    if (files.includes("Cargo.toml") && has(n, "src", true)) {
      const src = await io.list(at(dir, "src")).catch(() => []);
      if (src.some((e) => e.name === "main.rs")) names.push("src/main.rs");
    }
    const list = projectScripts({ names, texts: Object.fromEntries(read.filter((r): r is [string, string] => r[1] !== undefined)) }, { quote, manager: await manager(n) });
    // A tool that looks upwards stops at the first file of its kind, so from the session's folder it finds this one or a nearer one.
    const nearest = (file: string) => dirs.findIndex((_, k) => PROJECT_FILES.some((f) => kin(f) === kin(file) && !f.includes("/") && has(k, f)));
    return list.filter((s) => !s.hook).map((s) => ({
      ...s, dir, id: `${dir}\n${s.command}`,
      here: rel !== null && (dir === rel || (s.below && nearest(s.file === ".cargo/config.toml" ? "Cargo.toml" : s.file) >= n)),
    }));
  };
}

// ------------------------------------------------------------------ how a script ended the last time

export interface Ran { at: number; /** Unknown when the shell does not report its commands. */ state: "running" | "ended" | "started"; exit: number | null }
const MAX_RUNS = 200;

/** `dir` of the workspace folder at `root`, as its shell would name it. */
export function folderPath(dir: string, root: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return dir ? `${root.replace(/[\\/]$/, "")}${sep}${dir.replaceAll("/", sep)}` : root;
}

/** The folders, by their full path, where `row`'s command is this script: its own, and the session's when it means the same there. */
const places = (row: ScriptRow, { root, cwd }: Extract<Scripts, { at: "list" }>): string[] =>
  (root === null ? [] : [row.dir, ...(row.here && cwd !== null ? [cwd] : [])].map((dir) => folderPath(dir, root)));
export const runsIn = (cwd: string, row: ScriptRow, found: Extract<Scripts, { at: "list" }>): boolean => places(row, found).includes(cwd);

/** The commands that ran since Terminal opened, by folder: in memory only, the text is never shown from here. */
export class RunLog {
  private readonly runs = new Map<string, Ran>();
  note(cwd: string, command: string, ran: Ran): void {
    const key = `${cwd}\n${command}`;
    this.runs.delete(key);
    this.runs.set(key, ran);
    if (this.runs.size > MAX_RUNS) for (const first of this.runs.keys()) { this.runs.delete(first); break; }
  }
  /** The latest run of `row`. */
  of(row: ScriptRow, found: Extract<Scripts, { at: "list" }>): Ran | undefined {
    const all = places(row, found).map((cwd) => this.runs.get(`${cwd}\n${row.command}`));
    return all.reduce((a, b) => (b && (!a || b.at > a.at) ? b : a), undefined);
  }
}
