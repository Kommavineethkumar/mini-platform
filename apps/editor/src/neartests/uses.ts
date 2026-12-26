// Which test files bring a file in, by what they import. Reads test files only, the nearest first, and stops at a limit: a very
// large folder gives a shorter answer that says so (`cut`), never a long wait.
import { cFile, type Folder, jsFile, joined, javaFile, type Packages, packagesOf, pythonFile, rustFile } from "../names/folder";
import { importsOf } from "../names/imports";
import { distance } from "../names/model";
import { basename, dirname } from "../paths";
import { flat, langOfFile } from "./byName";

/** Test files read for one question, how long that may take, and the longest one looked at. */
export const MAX_READ = 400, MAX_MS = 4_000, MAX_CHARS = 512 * 1024;
const AT_ONCE = 8, MAX_IMPORTS = 200;

/** The workspace as this folder needs it: its files as last listed, and the text of one (what is typed and not saved included). */
export interface Project {
  files: readonly string[];
  /** Not every file of the folder is in `files`. */
  truncated: boolean;
  folder: Folder;
  now(): number;
}
/** `read` is asked for each file once. */
export function makeProject(files: readonly string[], truncated: boolean, read: (path: string) => Promise<string | null>, now: () => number = () => Date.now()): Project {
  const all = new Set(files), texts = new Map<string, Promise<string | null>>();
  return { files, truncated, now, folder: {
    has: async (p) => all.has(p), paths: async () => files,
    read: (p) => { let t = texts.get(p); if (!t) { t = read(p).catch(() => null); texts.set(p, t); } return t; },
  } };
}
let packages: { of: Project; all: Promise<Packages> } | null = null;
const packagesIn = (project: Project): Promise<Packages> => { if (packages?.of !== project) packages = { of: project, all: packagesOf(project.folder) }; return packages.all; };

/** `import … from "x"`, `import "x"`, `import("x")`, `require("x")`. One in a remark is read too: it leads nowhere, or to a file the test talks about. */
const specifiers = (text: string): string[] => [...new Set([...text.matchAll(/(?:\bfrom|\bimport|\b(?:require|import)\s*\()\s*(["'`])([^"'`\n]+)\1/g)].map((m) => m[2] ?? ""))].slice(0, MAX_IMPORTS);
const stem = (path: string): string => flat(basename(path).replace(/\.[^.]*$/, ""));
/** The names an import may end with to mean one of `targets`; null when any may. */
function endings(targets: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of targets) { const own = stem(t); out.add(own); if (/^(?:index|mod|init|lib|main)$/.test(own)) for (const d of dirname(t).split("/")) out.add(flat(d)); }
  return out;
}

/** The files of this folder that a text brings in, in the order it names them. `wanted`: only those that may be one of these. */
export async function broughtIn(path: string, text: string, project: Project, wanted?: readonly string[]): Promise<string[]> {
  const { folder } = project, out = new Set<string>(), ends = wanted && endings(wanted);
  const may = (word: string): boolean => !ends || word === "" || /^\.+$/.test(word) || ends.has(stem(word)) || ends.has(flat(word));
  const add = (p: string | null | undefined) => { if (p && p !== path) out.add(p); };
  switch (langOfFile(path)) {
    case "js":
      for (const s of specifiers(text)) if (may(basename(s)) || (wanted && !s.startsWith("."))) {
        // A package's or an alias's own name may lead anywhere; one that is not of this folder ends at the first look.
        if (!s.startsWith(".") && !may(basename(s)) && !(await packagesIn(project)).byName.has(s)) continue;
        add(await jsFile(s, path, folder, () => packagesIn(project)));
      }
      break;
    case "py":
      for (const i of importsOf(text, "py").slice(0, MAX_IMPORTS)) {
        // `from shop import money`: a name of shop/__init__.py, or the file shop/money.py.
        const below = i.name ? await pythonFile(`${i.module}${i.module.endsWith(".") ? "" : "."}${i.name}`, path, folder) : null;
        add(below ?? await pythonFile(i.module, path, folder));
      }
      break;
    case "rs": for (const i of importsOf(text, "rust").slice(0, MAX_IMPORTS)) add((await rustFile([...i.module.split("::"), ...(i.name ? [i.name] : [])].filter(Boolean), path, folder))?.file); break;
    case "java": for (const i of importsOf(text, "java").slice(0, MAX_IMPORTS)) if (i.local !== "*" && may(i.local)) add(await javaFile(i.module, folder)); break;
    case "rb":
      for (const m of [...text.matchAll(/^\s*require(_relative)?\s*\(?\s*["']([^"'\n]+)["']/gm)].slice(0, MAX_IMPORTS)) {
        const rel = `${m[2]}${m[2]?.endsWith(".rb") ? "" : ".rb"}`, at = m[1] ? joined(dirname(path), rel) : null;
        add(m[1] ? (at && await folder.has(at) ? at : null) : await cFile(rel, path, folder));
      }
      break;
    default: // Go's tests are of their folder (./find.ts)
  }
  return [...out];
}

export interface UsedBy { /** For each file asked about, the tests that bring it in. */ by: Map<string, string[]>; /** Not every test file was read. */ cut: boolean }
/** Which of `tests` import one of `targets` directly. */
export async function testsUsing(targets: readonly string[], tests: readonly string[], project: Project): Promise<UsedBy> {
  const by = new Map<string, string[]>(targets.map((t) => [t, []])), langs = new Set(targets.map(langOfFile)), from = project.now();
  const far = (test: string) => Math.min(...targets.slice(0, 50).map((t) => distance(t, test)));
  const all = tests.filter((t) => langs.has(langOfFile(t)) && !by.has(t)).map((path) => ({ path, far: far(path) })).sort((a, b) => a.far - b.far || (a.path < b.path ? -1 : 1)).map((t) => t.path);
  const todo = all.slice(0, MAX_READ);
  let cut = todo.length < all.length || project.truncated;
  for (let i = 0; i < todo.length; i += AT_ONCE) {
    if (project.now() - from > MAX_MS) { cut = true; break; }
    await Promise.all(todo.slice(i, i + AT_ONCE).map(async (test) => {
      const text = await project.folder.read(test);
      if (text === null || text.length > MAX_CHARS) return;
      for (const p of await broughtIn(test, text, project, targets)) by.get(p)?.push(test);
    }));
  }
  for (const [, list] of by) list.sort((a, b) => todo.indexOf(a) - todo.indexOf(b));
  return { by, cut };
}
