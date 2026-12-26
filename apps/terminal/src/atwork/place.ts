// Labs: Sessions by what they are doing. Which project a folder belongs to, as far as a path and the commands run there can tell.
// The host says which repository a folder is in and its branch (`repo` of a session). Outside one, or with an older host, this is a careful guess, in this order: the nearest folder above where a project's own
// command ran (npm, cargo, make and the like work where the project's file is); the folder under a place people keep projects in
// (~/code/shop/src is shop); the folder above names that are always inside a project (src, packages/ui). Pure.
import { isWindowsPath, pathName, tidyPath } from "@mini/kit/src/nativePath";

export interface Project {
  /** Its folder: the same for every session in it. */
  key: string;
  name: string;
  /** Found by where it is kept or by its own command, not only by being a folder at home. */
  sure?: true;
  /** What is checked out there: a branch's name, or "at 4f1d2c3" when no branch is. */
  branch?: string;
}

/** The host's word on the repository a session's folder is in (`PtySession.repo`), or null. */
export interface Repo { root: string; branch: string | null; commit: string | null }
export function readRepo(raw: unknown): Repo | null {
  const o = raw && typeof raw === "object" ? raw as Partial<Record<keyof Repo, unknown>> : {}, word = (x: unknown) => (typeof x === "string" && x ? x.slice(0, 250) : null);
  return typeof o.root === "string" && o.root ? { root: o.root, branch: word(o.branch), commit: word(o.commit) } : null;
}

const HOME = "Home folder";
/** Places people keep projects in. */
const SHELVES = new Set(["code", "projects", "project", "dev", "develop", "development", "work", "workspace", "workspaces", "repos", "repositories", "repo", "src", "source", "sources", "git", "github", "github.com", "gitlab", "go", "documents", "desktop", "sites", "www", "apps", "playground", "sandbox", "tmp", "temp", "clients", "oss"]);
/** Folders inside a project, and the ones that hold its packages: there the next name is inside it too. */
const INSIDE = new Set(["src", "source", "lib", "libs", "test", "tests", "__tests__", "spec", "docs", "doc", "scripts", "tools", "tool", "bin", "dist", "build", "out", "target", "public", "static", "assets", "config", "examples", "e2e", "node_modules", ".git", ".github", ".venv", "venv", "cmd", "internal", "pkg", "packages", "crates", "apps", "services", "modules", "plugins", "infra", "deploy", "migrations"]);
/** Commands that work only where their project's file is. */
const HERE = /^\s*(?:\w+=\S*\s+)*(?:npm|pnpm|yarn|bun|cargo|make|just|mvn|\.\/mvnw|gradle|\.\/gradlew|poetry|pipenv|bundle|composer|docker[ -]compose|mix|rails)\b/;

const sep = (path: string): string => (isWindowsPath(path) ? "\\" : "/");
/** The parts under the root, and the root itself ("/", "C:\"). */
function parts(path: string): { root: string; names: string[] } {
  if (!isWindowsPath(path)) return { root: path.startsWith("/") ? "/" : "", names: path.split("/").filter(Boolean) };
  const m = /^(\\\\[^\\]+\\[^\\]+\\?|[A-Za-z]:\\?)(.*)$/.exec(path);
  return { root: m?.[1] ?? "", names: (m?.[2] ?? path).split("\\").filter(Boolean) };
}
/** How many names of a path are somebody's home folder: /home/ana, /Users/ana, /root, C:\Users\ana. */
function homeDepth(root: string, names: readonly string[]): number {
  const [a = "", b] = names;
  if (root === "/" && a === "root") return 1;
  return b && (/^users$/i.test(a) || (root === "/" && a === "home")) ? 2 : 0;
}

/**
 * The folder of a project, when this command ran there: only where the guess was no better than "a folder at home", and not in a
 * folder that is always inside a project (npm and cargo look above those).
 */
export function projectHint(cwd: string, command: string | null, known: Iterable<string> = []): string | null {
  if (!command || !HERE.test(command) || /\s(?:-g|--global|--prefix|-C|--dir|--cwd|--manifest-path|init|create|new)\b/.test(command)) return null;
  const path = tidyPath(cwd), guess = projectOf(path, known);
  if (!guess || guess.sure || guess.name === HOME) return null;
  return guess.key !== path && insideOf(path, guess).split(/[\\/]/).some((x) => INSIDE.has(x.toLowerCase())) ? null : path;
}

/** Is `path` this folder or inside it? */
export const within = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith(sep(folder)) ? folder : folder + sep(folder));

const bare = (path: string): string => tidyPath(path).replace(/(?<=[^:\\/])[\\/]+$/, "");

/** `known`: folders where a project's own command ran. `repo`: the repository the host found it in, which settles it. */
export function projectOf(cwd: string, known: Iterable<string> = [], repo: Repo | null = null): Project | null {
  const path = bare(cwd);
  if (!path) return null;
  const top = repo ? bare(repo.root) : "";
  // A home folder that is a repository (settings kept in git) is not the project of all that lies in it.
  if (repo && top && within(path, top)) {
    const at = parts(top);
    if (at.names.length > homeDepth(at.root, at.names)) return { key: top, name: pathName(top), sure: true, ...(repo.branch ? { branch: repo.branch } : repo.commit ? { branch: `at ${repo.commit}` } : {}) };
  }
  let near = "";
  for (const k of known) if (k.length > near.length && within(path, k)) near = k;
  if (near) return { key: near, name: pathName(near), sure: true };
  const { root, names } = parts(path), home = homeDepth(root, names), upTo = (n: number): Project => { const key = root + names.slice(0, n).join(sep(path)); return { key: key || path, name: n ? names[n - 1] ?? path : path }; };
  if (home && names.length <= home) return { key: path, name: HOME };
  let at = home;
  if (home) while (at < names.length - 1 && SHELVES.has((names[at] ?? "").toLowerCase())) at++;
  // Outside a home nothing says where projects are kept, so it is the folder above the first name that is only ever inside one.
  else { const first = names.findIndex((n, i) => i > 0 && INSIDE.has(n.toLowerCase()) && !SHELVES.has((names[i - 1] ?? "").toLowerCase())); at = (first > 0 ? first : names.length) - 1; }
  return names.length ? { ...upTo(Math.max(at, 0) + 1), ...(at > home || !home ? { sure: true as const } : {}) } : { key: path, name: path };
}

/** Where in its project a folder is: "packages/ui", or "" at the top. */
export const insideOf = (cwd: string, p: Project): string => { const path = tidyPath(cwd); return within(path, p.key) ? path.slice(p.key.length).replace(/^[\\/]+|[\\/]+$/g, "") : path; };
