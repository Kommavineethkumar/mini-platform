// "Check as I write" (Labs, `labsCheck`): which checkers a project uses for a file, read from the project's own files, and how
// each one is asked. Reading only: nothing here runs, and no view, SDK or clock is imported. The formatter's half of the same
// question is ../projectformat/tools.ts.
//
// Two kinds. A `live` checker is handed the text as it is typed. The others read the files as they are saved, and then speak
// either of that one file or of the whole project it belongs to (`scope`).
import type { Look } from "../projectformat/tools";
import { basename, dirname, extname, join } from "../paths";

export type CheckId = "tsc" | "vue-tsc" | "eslint" | "biome" | "ruff" | "mypy" | "pyright" | "cargo" | "go" | "shellcheck";

/** Each program is also in the manifest's list (`host.process` `commands`); test/checks.test.ts holds the two together. */
export const CHECK_NAME: Record<CheckId, string> = {
  tsc: "TypeScript", "vue-tsc": "TypeScript", eslint: "ESLint", biome: "Biome", ruff: "Ruff", mypy: "mypy", pyright: "Pyright", cargo: "Rust", go: "Go vet", shellcheck: "ShellCheck",
};
/** Types and compilers first: where two say the same thing, the one that stands first keeps it. */
export const CHECK_ORDER: readonly CheckId[] = ["tsc", "vue-tsc", "cargo", "go", "pyright", "mypy", "eslint", "biome", "ruff", "shellcheck"];
/** These run code that comes with the project: settings that are a script, build scripts, plugins. */
export const RUNS_CODE: ReadonlySet<CheckId> = new Set(["eslint", "cargo", "mypy"]);

export interface Checker {
  tool: CheckId;
  /** The folder it is started in ("" is the workspace folder). */
  root: string;
  /** The file that said so, from the workspace folder; null for a tool that needs no settings. */
  from: string | null;
  live: boolean;
  scope: "file" | "project";
  /** TypeScript: the settings to check with, from `root`, and where it may keep what it found for next time. */
  config?: string;
  cache?: string;
  /** Python: the interpreter of the project's own environment, from `root`, so that its packages are known. */
  python?: string;
  manager?: "npm" | "pnpm" | "yarn" | "bun" | "uv";
  listed?: boolean;
}
/** The same checker over the same files. */
export const checkerKey = (c: Checker): string => `${c.tool}\n${c.root}\n${c.config ?? ""}`;

const TS = ["ts", "tsx", "mts", "cts"], JS = ["js", "jsx", "mjs", "cjs"], PY = ["py", "pyi"], SHELL = ["sh", "bash", "ksh", "bats"];
const BIOME = new Set([...TS, ...JS, "json", "jsonc", "css", "graphql", "gql"]);
const ESLINT = new Set([...TS, ...JS, "vue", "svelte", "astro"]);
const MANAGERS: readonly (readonly [string, NonNullable<Checker["manager"]>])[] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]];

/** The kinds of file any of these could be for: for the rest no folder is looked at. */
export const mayCheck = (path: string): boolean => {
  const e = extname(basename(path));
  return BIOME.has(e) || ESLINT.has(e) || PY.includes(e) || SHELL.includes(e) || e === "rs" || e === "go";
};

/** JSON as the tools' own settings are written: with comments and commas at the end. Null when it is not even that. */
export function looseJson(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  const plain = text.replace(/^\uFEFF/, "").replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : "")).replace(/"(?:[^"\\\n]|\\.)*"|,(?=\s*[}\]])/g, (m) => (m === "," ? "" : m));
  try { const v: unknown = JSON.parse(plain); return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null; } catch { return null; }
}
const object = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const section = (text: string | null, name: string): boolean => !!text && new RegExp(`^\\s*\\[+\\s*${name.replace(/\./g, "\\s*\\.\\s*")}\\s*(?:\\.[^\\]]*)?\\]`, "m").test(text);
const packages = (pkg: Record<string, unknown> | null): Set<string> => new Set(Object.keys({ ...object(pkg?.dependencies), ...object(pkg?.devDependencies) }));

const ESLINT_FLAT = /^eslint\.config\.[cm]?[jt]s$/, ESLINT_OLD = /^\.eslintrc(?:\.(?:json|ya?ml|[cm]?js))?$/;

/** Whether `file` (from the folder of the settings) is one of those `include` takes: enough to tell two halves of a project apart. */
function covers(conf: Record<string, unknown>, file: string): boolean {
  const files = strings(conf.files), include = strings(conf.include);
  if (files.some((f) => f.replace(/^\.\//, "") === file)) return true;
  if (!include.length) return !Array.isArray(conf.files);
  return include.some((p) => {
    const plain = p.replace(/^\.\//, "").replace(/\/$/, ""), star = plain.search(/[*?]/);
    if (star < 0) return file === plain || file.startsWith(`${plain}/`);
    const from = plain.slice(0, star), to = /\*(\.[\w.]+)$/.exec(plain)?.[1];
    return file.startsWith(from) && (!to || file.endsWith(to)) && (plain.includes("**") || !file.slice(from.length).includes("/"));
  });
}

/** TypeScript for a file in `dir`, when the settings there take it. */
async function typescript(dir: string, path: string, ext: string, names: Set<string>, look: Look): Promise<Checker | null> {
  const name = names.has("tsconfig.json") ? "tsconfig.json" : JS.includes(ext) && names.has("jsconfig.json") ? "jsconfig.json" : null;
  if (!name) return null;
  const read = async (p: string) => looseJson(await look.read(join(dir, p)));
  const pkg = names.has("package.json") ? await read("package.json") : null, vue = packages(pkg).has("vue-tsc"), rel = dir ? path.slice(dir.length + 1) : path;
  let config = name, conf = await read(name);
  // A file that only points at others checks nothing itself (`tsc -b` projects): the half this file is in does.
  const parts = Array.isArray(conf?.references) ? conf.references.map((r) => object(r).path).filter((p): p is string => typeof p === "string").map((p) => p.replace(/^\.\//, "")).map((p) => (p.endsWith(".json") ? p : `${p.replace(/\/$/, "")}/tsconfig.json`)) : [];
  if (conf && parts.length && Array.isArray(conf.files) && !conf.files.length && !strings(conf.include).length) {
    type Part = { at: string; conf: Record<string, unknown> };
    let first: Part | undefined, hit: Part | undefined;
    for (const at of parts) {
      if (at.startsWith("..") || at.startsWith("/")) continue;
      const c = await read(at);
      if (!c) continue;
      const part = { at, conf: c }, under = at.includes("/") ? at.slice(0, at.lastIndexOf("/") + 1) : "";
      first ??= part;
      if (rel.startsWith(under) && covers(c, rel.slice(under.length))) { hit = part; break; }
    }
    const use = hit ?? first;
    if (!use) return null;
    config = use.at; conf = use.conf;
  } else {
    // The project's own "typecheck" names the settings it means.
    const scripts = Object.entries(object(pkg?.scripts)).filter(([n, c]) => /^(?:type-?check|check(?::types)?|types?|tsc|lint:types)$/i.test(n) && typeof c === "string").map(([, c]) => c as string);
    const named = scripts.map((c) => /^(?:vue-)?tsc\b[^&|;]*?\s(?:-p|--project)[ =](\S+)/.exec(c.trim())?.[1]?.replace(/^\.\//, "")).find((p) => p && p !== "." && names.has(p));
    if (named) { const c = await read(named); if (c) { config = named; conf = c; } }
  }
  if (JS.includes(ext) && object(conf?.compilerOptions).checkJs !== true) return null;
  // What it found last time is kept where tools keep such things, and nowhere when the project has no such place.
  let cache: string | undefined;
  for (let d = dir, up = ""; ; d = dirname(d), up += "../") {
    if ((d === dir ? names : new Set(await look.names(d))).has("node_modules")) { cache = `${up}node_modules/.cache/mini-editor/${(dir ? `${dir}/${config}` : config).replace(/[^\w.-]+/g, "_").replace(/\.json$/, "")}.tsbuildinfo`; break; }
    if (!d) break;
  }
  return { tool: vue ? "vue-tsc" : "tsc", root: dir, from: join(dir, config), live: false, scope: "project", config, ...(cache ? { cache } : {}), listed: vue || packages(pkg).has("typescript") };
}

/** The checkers this project uses for `path`, in the order they are named to a person. Empty when its files name none. */
export async function checkersFor(path: string, look: Look): Promise<Checker[]> {
  const ext = extname(basename(path));
  if (!mayCheck(path) || path.split("/").some((p) => p === "node_modules" || p === ".venv" || p === "site-packages")) return [];
  const found = new Map<string, Checker>();
  const has = (...tools: CheckId[]) => tools.some((t) => found.has(t));
  const web = BIOME.has(ext) || ESLINT.has(ext);
  let oldLint: Checker | null = null, deno = false, manager: Checker["manager"], python: string | undefined;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const names = new Set(await look.names(dir));
    const read = (name: string) => (names.has(name) ? look.read(join(dir, name)) : Promise.resolve(null));
    const first = (...of: string[]) => of.find((n) => names.has(n));
    const put = (c: Checker) => { if (!found.has(c.tool)) found.set(c.tool, c); };
    if (web) {
      manager ??= MANAGERS.find(([f]) => names.has(f))?.[1];
      if (names.has("deno.json") || names.has("deno.jsonc")) deno = true;
      if (!deno && !has("tsc", "vue-tsc") && (TS.includes(ext) || JS.includes(ext) || ext === "vue")) {
        const ts = await typescript(dir, path, ext, names, look);
        if (ts && (ext !== "vue" || ts.tool === "vue-tsc")) put(ts);
      }
      const pkg = looseJson(await read("package.json")), listed = packages(pkg);
      if (ESLINT.has(ext) && !has("eslint")) {
        const flat = [...names].find((n) => ESLINT_FLAT.test(n)), old = [...names].find((n) => ESLINT_OLD.test(n)) ?? (pkg?.eslintConfig ? "package.json" : undefined);
        const lint = (from: string): Checker => ({ tool: "eslint", root: dir, from: join(dir, from), live: true, scope: "file", listed: listed.has("eslint") });
        if (flat) { put(lint(flat)); oldLint = null; }
        // The older settings add up, folder over folder, and it is started from the one furthest up.
        else if (old) oldLint = lint(old);
      }
      const biome = first("biome.json", "biome.jsonc", ".biome.json", ".biome.jsonc");
      if (biome && BIOME.has(ext) && !has("biome")) {
        const conf = looseJson(await read(biome));
        if (object(conf?.linter).enabled !== false) put({ tool: "biome", root: dir, from: join(dir, biome), live: false, scope: "file", listed: listed.has("@biomejs/biome") });
      }
    }
    if (PY.includes(ext)) {
      if (names.has("uv.lock")) manager ??= "uv";
      const env = first(".venv", "venv");
      if (env && !python) { const inside = new Set(await look.names(join(dir, env)).catch((): string[] => [])); if (inside.has("bin")) python = join(dir, `${env}/bin/python`); else if (inside.has("Scripts")) python = join(dir, `${env}/Scripts/python.exe`); }
      const project = await read("pyproject.toml"), named = (tool: string) => !!project && new RegExp(`["']${tool}(?=["'\\s<>=~![;])|^\\s*${tool}\\s*=`, "m").test(project);
      const at = (tool: CheckId, from: string, live = false): Checker => ({ tool, root: dir, from: join(dir, from), live, scope: "file", listed: named(tool) });
      const ruff = first("ruff.toml", ".ruff.toml") ?? (section(project, "tool.ruff") || named("ruff") ? "pyproject.toml" : undefined);
      if (ruff) put(at("ruff", ruff, true));
      const mypy = first("mypy.ini", ".mypy.ini") ?? (section(await read("setup.cfg"), "mypy") ? "setup.cfg" : section(project, "tool.mypy") ? "pyproject.toml" : undefined);
      if (mypy) put(at("mypy", mypy));
      const pyright = first("pyrightconfig.json") ?? (section(project, "tool.pyright") ? "pyproject.toml" : undefined);
      if (pyright) put(at("pyright", pyright));
    }
    if (ext === "rs" && names.has("Cargo.toml") && !has("cargo") && section(await read("Cargo.toml"), "package")) put({ tool: "cargo", root: dir, from: join(dir, "Cargo.toml"), live: false, scope: "project" });
    if (ext === "go" && names.has("go.mod")) put({ tool: "go", root: dir, from: join(dir, "go.mod"), live: false, scope: "project" });
    if (!dir) break;
  }
  if (oldLint) found.set("eslint", oldLint);
  if (SHELL.includes(ext)) found.set("shellcheck", { tool: "shellcheck", root: dirname(path), from: null, live: true, scope: "file" });
  return [...found.values()].map((c): Checker => ({
    ...c, ...(manager && c.tool !== "cargo" && c.tool !== "go" ? { manager } : {}),
    ...(python && (c.tool === "mypy" || c.tool === "pyright") ? { python: fromFolder(c.root, python) } : {}),
  })).sort((a, b) => CHECK_ORDER.indexOf(a.tool) - CHECK_ORDER.indexOf(b.tool));
}

/** `path` seen from `folder`, both from the workspace folder: up as far as needed, then down. */
export function fromFolder(folder: string, path: string): string {
  const a = folder ? folder.split("/") : [], b = path.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

/** "ESLint, from eslint.config.js". */
export const checkWhy = (c: Checker): string => (c.from ? `from ${c.from}` : "for shell scripts");

/** `path` as the tool is told it, from the folder it is started in. A name that begins with a dash would read as an option. */
const told = (c: Checker, path: string): string => { const rel = c.root ? path.slice(c.root.length + 1) : path; return rel.startsWith("-") ? `./${rel}` : rel; };

/** What to start the program with. `plain`: the older report, for a Biome that does not know the one with repairs. */
export function checkArgs(c: Checker, path: string, plain = false): string[] {
  const file = told(c, path);
  switch (c.tool) {
    case "tsc": case "vue-tsc": return ["-p", c.config ?? "tsconfig.json", "--noEmit", "--pretty", "false", ...(c.cache ? ["--incremental", "--tsBuildInfoFile", c.cache] : [])];
    case "eslint": return ["--format", "json", "--stdin", "--stdin-filename", file];
    case "biome": return ["lint", `--reporter=${plain ? "github" : "rdjson"}`, "--max-diagnostics=200", file];
    case "ruff": return ["check", "--no-fix", "--force-exclude", "--output-format", "json", "--stdin-filename", file, "-"];
    case "mypy": return ["--show-column-numbers", "--show-error-end", "--hide-error-context", "--no-pretty", "--no-error-summary", "--no-color-output", ...(c.python ? ["--python-executable", c.python] : []), file];
    case "pyright": return ["--outputjson", ...(c.python ? ["--pythonpath", c.python] : []), file];
    // Offline: checking never fetches a package the project does not have yet.
    case "cargo": return ["check", "--offline", "--all-targets", "--message-format=json"];
    case "go": return ["vet", "./..."];
    case "shellcheck": { const e = extname(basename(path)); return ["--format=json1", ...(e === "bash" || e === "ksh" || e === "bats" ? [`--shell=${e}`] : []), "-"]; }
  }
}
/** The command as the question names it: what stands for every file is said once. */
export const checkCommand = (c: Checker, path: string): string[] => checkArgs(c, path).filter((a, i, all) => a !== "--incremental" && a !== "--tsBuildInfoFile" && all[i - 1] !== "--tsBuildInfoFile");

/** One line that adds a missing tool, to run in a terminal; `code` says whether it is a command or a sentence. */
export function howToAddCheck(c: Checker, on: "mac" | "windows" | "linux"): { line: string; code: boolean } {
  const cmd = (line: string) => ({ line, code: true }), say = (line: string) => ({ line, code: false });
  const web = (name: string) => cmd(c.listed ? `${c.manager && c.manager !== "uv" ? c.manager : "npm"} install` : ({ pnpm: `pnpm add -D ${name}`, yarn: `yarn add -D ${name}`, bun: `bun add -d ${name}` }[c.manager as string] ?? `npm install --save-dev ${name}`));
  switch (c.tool) {
    case "tsc": return web("typescript");
    case "vue-tsc": return web("vue-tsc");
    case "eslint": return web("eslint");
    case "biome": return web("@biomejs/biome");
    case "ruff": case "mypy": case "pyright": return cmd(c.manager === "uv" ? (c.listed ? "uv sync" : `uv add --dev ${c.tool}`) : `pip install ${c.tool}`);
    case "cargo": return say("It comes with Rust: install Rust to use it.");
    case "go": return say("It comes with Go: install Go to use it.");
    case "shellcheck": return cmd({ mac: "brew install shellcheck", windows: "winget install koalaman.shellcheck", linux: "sudo apt install shellcheck" }[on]);
  }
}
