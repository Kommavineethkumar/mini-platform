// The projects a folder holds, when it holds several: the packages a monorepo names (pnpm-workspace.yaml, package.json's
// `workspaces`, a Cargo workspace, go.work), or, in a folder that is no project itself, the folders under it that are. A folder with
// one project of its own answers none, so nothing changes for it. Pure but for the calls passed in, and bounded: it is read when a
// list opens. Import it as "@mini/kit/src/projectFolders" from a lazy module (it is not in index.ts).
import { PROJECT_FILES } from "./projectScripts";

export interface ProjectFoldersIo {
  /** Names in a folder; "" is the top. Throws or rejects when it can't be read. */
  list(dir: string): Promise<readonly { name: string; kind: string }[]>;
  read(path: string): Promise<string>;
}

/** Projects named at most, and folders looked in to find them. */
export const MOST_PROJECTS = 40;
const MOST_LISTED = 150, DEEP = 2, DEEPER = 4, AT_ONCE = 8;
const LEFT_OUT = new Set(["node_modules", "target", "dist", "build", "vendor", "__pycache__", "venv"]);
const isProject = (names: readonly string[]): boolean => PROJECT_FILES.some((f) => !f.includes("/") && names.includes(f));

const words = (list: string): string[] => [...list.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2] ?? "");
/** Where a monorepo says its packages are: "packages/*", "tools/cli", "!packages/old". Null when none of the files names any. */
export function memberPatterns(texts: Readonly<Record<string, string | undefined>>): string[] | null {
  const out: string[] = [];
  const pnpm = /^packages:[ \t]*(?:#.*)?\r?\n((?:[ \t]*(?:-.*|#.*)?\r?\n?)*)/m.exec(texts["pnpm-workspace.yaml"] ?? "")?.[1];
  for (const m of (pnpm ?? "").matchAll(/^[ \t]*-[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s#]+))/gm)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  try {
    const said = (JSON.parse(texts["package.json"] ?? "null") as { workspaces?: unknown } | null)?.workspaces;
    const list = Array.isArray(said) ? said : (said as { packages?: unknown } | undefined)?.packages;
    if (Array.isArray(list)) out.push(...list.filter((x): x is string => typeof x === "string"));
  } catch { /* not whole just now */ }
  const cargo = /^\s*\[workspace\][^\n]*\n((?:(?!^\s*\[[A-Za-z])[\s\S])*)/m.exec(texts["Cargo.toml"] ?? "")?.[1];
  if (cargo) {
    const list = (key: string) => words((new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, "m").exec(cargo)?.[1] ?? "").replace(/#.*$/gm, ""));
    out.push(...list("members"), ...list("exclude").map((x) => `!${x}`));
  }
  const go = texts["go.work"] ?? "";
  for (const m of go.matchAll(/^\s*use\s+(?:\(([^)]*)\)|(\S+))/gm)) out.push(...(m[1] ?? m[2] ?? "").split(/\s+/).filter(Boolean));
  const tidy = out.map((p) => p.trim().replace(/^(!?)\.\//, "$1").replace(/\/+$/, "")).filter((p) => p && p !== "." && !p.includes("..") && !/^!?\//.test(p));
  return tidy.length ? [...new Set(tidy)] : null;
}

/** Whether a folder is one that the pattern names: `*` is any part of one name, `**` any number of folders. */
export function matches(pattern: string, dir: string): boolean {
  const part = (p: string) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
  const go = (ps: readonly string[], ds: readonly string[]): boolean => {
    const [p, ...rest] = ps;
    if (p === undefined) return !ds.length;
    if (p === "**") return go(rest, ds) || (ds.length > 0 && go(ps, ds.slice(1)));
    return ds.length > 0 && part(p).test(ds[0] ?? "") && go(rest, ds.slice(1));
  };
  return go(pattern.split("/"), dir.split("/"));
}
/** Whether something the pattern names can be in `dir`. */
const leads = (pattern: string, dir: string): boolean => {
  const ps = pattern.split("/"), ds = dir.split("/"), deep = ps.indexOf("**");
  if (deep >= 0 && ds.length >= deep) return matches(ps.slice(0, deep).join("/") || "**", ds.slice(0, deep).join("/")) || deep === 0;
  return ds.length < ps.length && matches(ps.slice(0, ds.length).join("/"), dir);
};

/** The folders, inside the top one, that are projects of their own. */
export async function projectFolders(io: ProjectFoldersIo): Promise<string[]> {
  const top = await io.list("").catch(() => []), names = top.map((e) => e.name);
  const texts = Object.fromEntries(await Promise.all(["pnpm-workspace.yaml", "package.json", "Cargo.toml", "go.work"].filter((n) => names.includes(n))
    .map(async (n) => [n, await io.read(n).catch(() => undefined)] as const)));
  const said = memberPatterns(texts);
  if (!said && isProject(names)) return [];
  const want = said?.filter((p) => !p.startsWith("!")), not = said?.filter((p) => p.startsWith("!")).map((p) => p.slice(1)) ?? [];
  const out: string[] = [];
  let level = top.filter((e) => e.kind === "dir").map((e) => e.name), left = MOST_LISTED;
  for (let deep = 1; deep <= (want ? DEEPER : DEEP) && level.length && out.length < MOST_PROJECTS; deep++) {
    const now = level.filter((d) => { const name = d.slice(d.lastIndexOf("/") + 1); return !name.startsWith(".") && !LEFT_OUT.has(name) && (!want || want.some((p) => matches(p, d) || leads(p, d))); }).slice(0, left);
    left -= now.length;
    level = [];
    for (let i = 0; i < now.length; i += AT_ONCE) {
      const some = now.slice(i, i + AT_ONCE), held = await Promise.all(some.map((d) => io.list(d).catch(() => [])));
      for (const [k, d] of some.entries()) {
        const entries = held[k] ?? [], own = isProject(entries.map((e) => e.name));
        if (own && (!want || want.some((p) => matches(p, d))) && !not.some((p) => matches(p, d))) out.push(d);
        // A monorepo's packages can hold others; in a plain folder a project's own folders are its own business.
        if (want ? want.some((p) => leads(p, d)) : !own) level.push(...entries.filter((e) => e.kind === "dir").map((e) => `${d}/${e.name}`));
      }
    }
  }
  return out.sort((a, b) => a.localeCompare(b)).slice(0, MOST_PROJECTS);
}

/** What to call the project in `dir` beside the others: its folder's name, or all of the way when another one has the same. */
export const projectName = (dir: string, all: readonly string[]): string => {
  const base = (d: string) => d.slice(d.lastIndexOf("/") + 1);
  return all.some((d) => d !== dir && base(d) === base(dir)) ? dir : base(dir);
};
