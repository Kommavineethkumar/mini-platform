// What a project can run: finds the files that say so around a folder or a file, and lists their commands. What stands in
// package.json, a Makefile, a justfile, Cargo.toml, pyproject.toml, deno.json and so on is read by the kit's projectScripts.ts, whose rules the
// Editor's marks beside a script share; this adds the projects that are known by a file alone (Gradle, Maven, Compose, .NET, Mix),
// a monorepo's other packages, and the plain command for one file. Pure: it is handed two small readers and starts nothing.
// Terminal's list ("Run a script") and the Editor's "Run and fix" (`apps/editor/src/run`) both read it, so it has no SDK and no DOM.
//
// Every command is a whole line for a shell, exactly as it would be typed, so what is shown is what runs. Names that come out of
// a project's files are quoted for the shell, and one that could not be typed on one line is left out.

import { type NodeManager, nodeManagerOf, PROJECT_FILES, type ProjectScript, projectScripts, quoteWord } from "@mini/kit/src/projectScripts";
import type { CommandKind } from "./commandKinds";

export type { CommandKind };

export interface ProjectCommand {
  /** The same command of the same folder has the same id. */
  id: string;
  /** What a person calls it: "test", "build", "check.mjs". */
  name: string;
  /** The whole line, as it is typed. */
  command: string;
  /** The folder it runs in, inside the project; "" is the top. */
  folder: string;
  kind: CommandKind;
  /** The file that offers it, by name: "package.json". Missing for the plain command of one file. */
  file?: string;
  /** What the project says it is for, in its own words or as its steps. */
  about?: string;
  /** What a script, a target or a recipe itself runs, when the project's file says so. */
  does?: string;
  /** What it cannot run without, as its file names it: "version". */
  needs?: string;
}

/** The two readers, with paths inside the project ("" is its top). Both answer null for what is not there or cannot be read. */
export interface ProjectReader {
  /** The names in one folder, not in the ones under it. */
  names(folder: string): Promise<readonly string[] | null>;
  read(path: string): Promise<string | null>;
}

export interface FindOptions {
  /** The file in front, inside the project: its nearest project files count as well as the ones at the top. */
  file?: string | null;
  /** With no file: the folder to start from, inside the project. */
  at?: string;
  /** The scripts of the project's other packages as well (a monorepo), after everything else. */
  packages?: boolean;
  /** The shell is a Windows one. */
  windows?: boolean;
}

/** No more than this many names are taken from one file: past it the list is a machine's, and typing a command is quicker. */
export const PER_FILE = 40;
/** After the name of a file that is a test. */
const TESTS = " (tests)";
/** Packages of a monorepo that are looked at, and scripts taken from each. */
const MAX_PACKAGES = 40, PER_PACKAGE = 12;
/** Of what a target runs, this much is kept: enough to tell what it does. */
const DOES_MAX = 2000;
/** Folders looked at above the file in front. */
const MAX_UP = 12;

const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (path: string, folder: string) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);

/** One word for the shell; null when it holds something no single line can. */
const word = (w: string, windows: boolean): string | null => {
  const quoted = windows && /["%$`]/.test(w) ? null : quoteWord(w);
  return quoted && quoted !== w && windows ? `"${w}"` : quoted;
};
/** ... and null when it would be read as an option, whatever its quotes: for a name or a path. */
export const shellQuote = (w: string, windows = false): string | null => (w.startsWith("-") ? null : word(w, windows));

// ------------------------------------------------------------------ package.json

type Manager = NodeManager;
/** The scripts most people look for come first; the rest keep the file's own order. */
const FIRST = ["test", "check", "typecheck", "lint", "build", "start", "dev"];

export interface PackageJson { deps: ReadonlySet<string>; /** Every key it has: which tools are set up in it. */ keys: ReadonlySet<string>; /** Where its other packages are: "apps/*". */ workspaces: string[] }

/** What else package.json says; its scripts are the kit's to read. */
export function readPackageJson(text: string): PackageJson | null {
  let raw: unknown;
  try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const names = (v: unknown): string[] => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : []);
  const ws = Array.isArray(o.workspaces) ? o.workspaces : (o.workspaces as { packages?: unknown } | undefined)?.packages;
  return { workspaces: Array.isArray(ws) ? ws.filter((w): w is string => typeof w === "string") : [], deps: new Set([...names(o.dependencies), ...names(o.devDependencies), ...names(o.optionalDependencies)]), keys: new Set(Object.keys(o)) };
}

/** A program that came with the packages: `npx vitest`, `pnpm exec vitest`. */
export const NODE_EXEC: Record<Manager, string> = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" };

// ------------------------------------------------------------------ Task and Docker Compose

const joined = (was: string | undefined, step: string) => `${was ? `${was} && ` : ""}${step.trim()}`.slice(0, DOES_MAX);

interface Task { name: string; does?: string }

/** The keys right under one key of a YAML file, each with its own lines. Enough for files whose shape is known; no more than that. */
function keysUnder(text: string, key: string): [string, string[]][] {
  const lines = text.split(/\r?\n/), from = lines.findIndex((l) => new RegExp(`^${key}:\\s*(?:#.*)?$`).test(l)), out: [string, string[]][] = [];
  if (from < 0) return out;
  let depth = -1;
  for (const l of lines.slice(from + 1)) {
    if (!l.trim() || /^\s*#/.test(l)) continue;
    const at = l.length - l.trimStart().length;
    if (at === 0) break;
    if (depth < 0) depth = at;
    const m = at === depth ? /^\s*(["']?)([\w.:/-]+?)\1:(?:\s+(.*))?$/.exec(l) : null;
    if (m?.[2]) out.push([m[2], m[3] ? [m[3]] : []]); else out[out.length - 1]?.[1].push(l);
  }
  return out;
}
/** A Taskfile's tasks, without the ones it keeps to itself. */
export function taskNames(text: string): Task[] {
  return keysUnder(text, "tasks").filter(([, body]) => !body.some((l) => /^\s*internal:\s*true\b/.test(l)))
    .map(([name, body]) => { const does = body.filter((l) => /^(?:\s*-\s|\s*cmds?:\s*\S|[^\s])/.test(l)).map((l) => l.replace(/^\s*(?:-|cmds?:)\s*(?:cmd:\s*)?/, "")).reduce<string | undefined>((a, b) => joined(a, b), undefined); return { name, ...(does ? { does } : {}) }; });
}
export const composeServices = (text: string): string[] => keysUnder(text, "services").map(([n]) => n);

/** Where a monorepo keeps its packages, as pnpm-workspace.yaml says. */
export function pnpmPackages(text: string): string[] {
  const m = /^packages:\s*\r?\n((?:\s*(?:-.*|#.*)?\r?\n?)*)/m.exec(text);
  return (m?.[1] ?? "").split(/\r?\n/).flatMap((l) => /^\s*-\s*["']?([^"'#\s]+)/.exec(l)?.[1] ?? []);
}

// ------------------------------------------------------------------ the rest

/** A table or a key of a TOML file, by its header; enough to know whether a tool is set up there. */
export const hasTable = (text: string, name: string) => new RegExp(`^\\s*\\[+\\s*${name.replace(/\./g, "\\s*\\.\\s*")}\\s*(?:\\]|\\.)`, "m").test(text);

interface Folder { path: string; names: ReadonlySet<string> }

/** The Python of the folder that holds these names. */
export function pythonOf(names: ReadonlySet<string>, windows: boolean): string {
  const venv = [".venv", "venv"].find((n) => names.has(n));
  if (names.has("uv.lock")) return "uv run python";
  if (names.has("poetry.lock")) return "poetry run python";
  if (venv) return windows ? `${venv}\\Scripts\\python.exe` : `${venv}/bin/python`;
  return windows ? "python" : "python3";
}
const COMPOSE = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"], TASK = ["Taskfile.yml", "Taskfile.yaml", "taskfile.yml", "taskfile.yaml"];
const DOTNET = /\.(?:sln|slnx|csproj|fsproj|vbproj)$/;
/** Any of these makes a folder a Python project. */
export const PY_MARKS = ["pyproject.toml", "noxfile.py", "pytest.ini", "tox.ini", "setup.cfg", "setup.py", "requirements.txt", "conftest.py"];

/** Whether such a folder's tests are pytest's; `custom`: it says itself which names are tests. */
export async function pytestIn(names: ReadonlySet<string>, read: (name: string) => Promise<string | null>): Promise<{ pytest: boolean; custom: boolean }> {
  const all = (await Promise.all(["pyproject.toml", "pytest.ini", "requirements.txt", "requirements-dev.txt", "setup.cfg", "tox.ini"].filter((n) => names.has(n)).map(read))).join("\n");
  return { pytest: names.has("pytest.ini") || names.has("conftest.py") || /\bpytest\b/.test(all), custom: /^\s*python_(?:classes|functions)\s*=/m.test(all) };
}

/** The files the kit reads, in the order their commands are listed, and what each one's are called. */
const READ: readonly [CommandKind, readonly string[]][] = [
  ["script", ["package.json"]], ["cargo", ["Cargo.toml", ".cargo/config.toml"]], ["python", ["pyproject.toml", "tox.ini", "noxfile.py"]], ["go", ["go.mod"]],
  ["php", ["composer.json"]], ["make", ["GNUmakefile", "makefile", "Makefile"]], ["just", ["justfile", "Justfile", ".justfile"]], ["deno", ["deno.json", "deno.jsonc"]], ["ruby", ["Rakefile"]],
];
const MARKS = new Set([...PROJECT_FILES, "gradlew", "gradlew.bat", "pom.xml", "mix.exs", ...PY_MARKS, ...COMPOSE, ...TASK]);
/** Whether a folder with these names in it is a project: it has a file that says what can be run. */
export const isProject = (names: readonly string[]): boolean => names.some((n) => MARKS.has(n) || DOTNET.test(n));

/**
 * What this project can run: the files nearest to the one in front first, then the ones at the top, and a line to run the file in
 * front itself, first when it is a test and second when it is not (most files are read by others, not run). At most a dozen folders are listed and a few files read.
 */
export async function findProjectCommands(io: ProjectReader, opts: FindOptions = {}): Promise<ProjectCommand[]> {
  const windows = opts.windows === true, file = opts.file || null;
  const chain: string[] = [];
  for (let at = file ? parent(file) : opts.at ?? ""; ; at = parent(at)) { chain.push(at); if (!at) break; }
  // Too deep to look at every folder: the nearest ones and the top.
  const wanted = chain.length > MAX_UP ? [...chain.slice(0, MAX_UP - 1), ""] : chain;
  const folders = (await Promise.all(wanted.map(async (path): Promise<Folder | null> => {
    const names = await io.names(path).catch(() => null);
    return names && { path, names: new Set(names) };
  }))).filter((f): f is Folder => f !== null);
  if (!folders.length) return [];

  const out: ProjectCommand[] = [], seen = new Set<string>();
  type More = Pick<ProjectCommand, "does" | "needs" | "about" | "file">;
  const add = (folder: string, kind: CommandKind, name: string, command: string | null, { file: from, about, does, needs }: More = {}) => {
    if (command === null) return;
    const id = `${folder}\n${command}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, name, command, folder, kind, ...(from ? { file: from } : {}), ...(about ? { about } : {}), ...(does ? { does } : {}), ...(needs ? { needs } : {}) });
  };
  const holds = (f: Folder, mark: string) => f.names.has(mark.split("/")[0] ?? ""), nearest = (marks: readonly string[]) => folders.find((f) => marks.some((m) => holds(f, m)));
  const top = folders[folders.length - 1];
  /** The nearest folder that has one of `marks`, and the top when it has one too. */
  const homes = (marks: readonly string[]) => { const near = nearest(marks); return [near, top].filter((f, i, a): f is Folder => !!f && marks.some((m) => holds(f, m)) && a.indexOf(f) === i); };
  const texts = new Map<string, Promise<string | null>>();
  const text = (f: Folder, name: string): Promise<string | null> => { const path = join(f.path, name), had = texts.get(path) ?? io.read(path).catch(() => null); texts.set(path, had); return had; };

  // ---- the package this file is in, and what its folder or one above it says it is run with
  const pkgHomes = homes(["package.json"]);
  const pkgs = new Map(await Promise.all(pkgHomes.map(async (f) => { const t = await text(f, "package.json"); return [f.path, t === null ? null : readPackageJson(t)] as const; })));
  const managerOf = async (f: Folder): Promise<Manager> => {
    for (const up of folders.slice(folders.indexOf(f))) { const found = nodeManagerOf([...up.names], up.names.has("package.json") ? (await text(up, "package.json")) ?? undefined : undefined); if (found) return found; }
    return "npm";
  };
  /** What the kit reads out of the files of one folder. */
  const read = async (f: Folder, files: readonly string[], manager?: Manager): Promise<ProjectScript[]> => {
    const here = files.filter((n) => holds(f, n)), names = [...f.names];
    if (files.includes("Cargo.toml") && f.names.has("src") && (await io.names(join(f.path, "src")).catch(() => null))?.includes("main.rs")) names.push("src/main.rs");
    const got = await Promise.all(here.map(async (n) => [n, await text(f, n)] as const));
    const all = projectScripts({ names, texts: Object.fromEntries(got.flatMap(([n, t]) => (t === null ? [] : [[n, t]]))) }, { quote: (w) => word(w, windows), manager });
    // What npm runs around another script by itself is not something to pick.
    const list = all.filter((x) => !x.hook && x.command.length < 4000), rank = (n: string) => { const i = FIRST.indexOf(n); return i < 0 ? FIRST.length : i; };
    // A Makefile and a justfile are in the order their writer chose.
    return (/make|just/i.test(files.join()) ? list : list.sort((a, b) => rank(a.name) - rank(b.name))).slice(0, PER_FILE);
  };

  for (const [kind, files] of READ) {
    if (kind === "python") await ownPython();
    for (const f of homes(files)) {
      const manager = kind === "script" ? await managerOf(f) : undefined, list = await read(f, files, manager);
      for (const x of list) if (x.name !== "pytest" || !out.some((c) => c.folder === f.path && c.name === "pytest")) add(f.path, kind, x.name, x.command, x);
      // Bun and Deno have a test runner of their own, which needs no script.
      if (manager === "bun" && !list.some((x) => x.name === "test")) add(f.path, "script", "bun test", "bun test", { file: "package.json" });
      if (kind === "deno" && !list.some((x) => x.name === "test")) add(f.path, "deno", "test", "deno test", { file: files.find((n) => f.names.has(n)) });
      if (kind === "go") for (const what of ["vet", "build"]) add(f.path, "go", what, `go ${what} ./...`, { file: "go.mod" });
    }
  }
  for (const f of homes([windows ? "gradlew.bat" : "gradlew"])) for (const task of ["test", "build"]) add(f.path, "gradle", task, `${windows ? ".\\gradlew.bat" : "./gradlew"} ${task}`, { file: windows ? "gradlew.bat" : "gradlew" });
  for (const f of homes(["pom.xml"])) {
    const run = f.names.has(windows ? "mvnw.cmd" : "mvnw") ? (windows ? ".\\mvnw.cmd" : "./mvnw") : "mvn";
    for (const goal of ["test", "package"]) add(f.path, "maven", goal, `${run} ${goal}`, { file: "pom.xml" });
  }
  /** Each home of one of `marks`, with that file and its text. */
  const files = async (marks: readonly string[]) => (await Promise.all(homes(marks).map(async (f) => { const file = marks.find((m) => f.names.has(m)) ?? ""; return { f, file, t: (await text(f, file)) ?? "" }; })));
  for (const { f, file, t } of await files(TASK)) for (const x of taskNames(t).slice(0, PER_FILE)) add(f.path, "task", x.name, `task ${x.name}`, { file, does: x.does, about: x.does });
  for (const f of homes(["Gemfile", ".rspec"])) if (f.names.has("spec") && !out.some((c) => c.kind === "ruby" && c.name === "spec")) add(f.path, "ruby", "rspec", `${f.names.has("Gemfile") ? "bundle exec " : ""}rspec`, { file: f.names.has("Gemfile") ? "Gemfile" : ".rspec" });
  for (const { f, file, t } of await files(["mix.exs"])) for (const n of ["test", "compile", "format", ...(/:phoenix\b/.test(t) ? ["phx.server"] : [])]) add(f.path, "mix", n, `mix ${n}`, { file });
  {
    const has = (f: Folder) => [...f.names].filter((n) => DOTNET.test(n)), near = folders.find((f) => has(f).length);
    for (const f of [near, top].filter((f, i, a): f is Folder => !!f && has(f).length > 0 && a.indexOf(f) === i)) {
      for (const n of ["test", "build", ...(has(f).some((n) => n.endsWith("proj")) ? ["run"] : [])]) add(f.path, "dotnet", n, `dotnet ${n}`, { file: has(f)[0] });
    }
  }
  for (const { f, file, t } of await files(COMPOSE)) {
    add(f.path, "compose", "up", "docker compose up", { file });
    for (const n of composeServices(t).slice(0, PER_FILE)) add(f.path, "compose", `up ${n}`, `docker compose up ${n}`, { file });
    add(f.path, "compose", "logs", "docker compose logs --follow", { file });
    add(f.path, "compose", "stop", "docker compose stop", { file });
  }
  // What stands nearest comes first, whatever kind it is.
  const near = (path: string) => folders.findIndex((f) => f.path === path);
  out.sort((a, b) => near(a.folder) - near(b.folder));
  if (opts.packages) await otherPackages();
  if (file) {
    const n = out.length;
    await runFile();
    const own = out.splice(n);
    out.splice(own[0]?.name.endsWith(TESTS) ? 0 : 1, 0, ...own);
  }
  return out;

  /** The checks of a Python project, with the Python beside it. */
  async function ownPython(): Promise<void> {
    for (const f of homes(PY_MARKS)) {
      const t = f.names.has("pyproject.toml") ? (await text(f, "pyproject.toml")) ?? "" : "", from = { file: PY_MARKS.find((m) => f.names.has(m)) };
      const run = pythonOf(f.names, windows);
      if ((await pytestIn(f.names, (n) => text(f, n))).pytest) add(f.path, "python", "pytest", `${run} -m pytest`, { ...from, about: "Run the tests" });
      else if (f.names.has("tests") || f.names.has("test")) add(f.path, "python", "unittest", `${run} -m unittest`, { ...from, about: "Run the tests" });
      if (hasTable(t, "tool.ruff") || f.names.has("ruff.toml")) add(f.path, "python", "ruff", "ruff check .", from);
      if (hasTable(t, "tool.mypy") || f.names.has("mypy.ini")) add(f.path, "python", "mypy", `${run} -m mypy .`, from);
    }
  }

  /** The scripts of the packages a monorepo names, each in its own folder. */
  async function otherPackages(): Promise<void> {
    const root = pkgHomes.find((f) => pkgs.get(f.path)?.workspaces.length || f.names.has("pnpm-workspace.yaml")) ?? folders.find((f) => f.names.has("pnpm-workspace.yaml"));
    if (!root) return;
    const yaml = root.names.has("pnpm-workspace.yaml") ? (await text(root, "pnpm-workspace.yaml")) ?? "" : "";
    const globs = [...(pkgs.get(root.path)?.workspaces ?? []), ...pnpmPackages(yaml)].map((g) => g.replace(/^\.\//, "").replace(/\/$/, "")).filter((g) => /^[\w@.-]+(?:\/[\w@.-]+)*(?:\/\*\*?)?$/.test(g) && !g.split("/").includes(".."));
    const found = (await Promise.all([...new Set(globs)].map(async (g) => {
      const at = join(root.path, g.replace(/\/\*\*?$/, ""));
      return /\*$/.test(g) ? ((await io.names(at).catch(() => null)) ?? []).filter((n) => !n.startsWith(".") && n !== "node_modules" && !/\.(?:md|json|[cm]?[jt]sx?|ya?ml|txt|toml)$/.test(n)).map((n) => join(at, n)) : [at];
    }))).flat();
    const rest = [...new Set(found)].filter((p) => !pkgHomes.some((f) => f.path === p)).sort().slice(0, MAX_PACKAGES), manager = await managerOf(root);
    const lists = await Promise.all(rest.map(async (p) => { const names = await io.names(p).catch(() => null); return [p, names?.includes("package.json") ? await read({ path: p, names: new Set(names) }, ["package.json"], manager) : []] as const; }));
    for (const [p, list] of lists) for (const x of list.slice(0, PER_PACKAGE)) add(p, "script", x.name, x.command, x);
  }

  /** The file in front: its tests with the project's own runner when it is a test, and the plain command for it. */
  async function runFile(): Promise<void> {
    if (!file) return;
    const name = base(file), ext = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    const at = (marks: readonly string[]) => nearest(marks) ?? top;
    const line = (f: Folder | undefined, before: string, label = name) => { if (!f) return; const path = shellQuote(under(file, f.path), windows); add(f.path, "file", label, path && `${before} ${path}`); };
    if (/^(?:js|mjs|cjs|ts|mts|cts|tsx|jsx)$/.test(ext)) {
      const home = at(["package.json"]);
      if (!home) return;
      const deps = new Set([...(pkgs.get(home.path)?.deps ?? []), ...((top && pkgs.get(top.path)?.deps) ?? [])]);
      const manager = await managerOf(home), exec = NODE_EXEC[manager], typed = /^[mc]?tsx?$/.test(ext);
      const test = /\.(?:test|spec)\.[mc]?[jt]sx?$/.test(name) || /(?:^|\/)__tests__\//.test(file);
      if (test && deps.has("vitest")) { line(home, `${exec} vitest run`, `${name}${TESTS}`); return; }
      if (test && deps.has("jest")) { line(home, `${exec} jest`, `${name}${TESTS}`); return; }
      if (ext === "tsx" || ext === "jsx") { if (deps.has("tsx")) line(home, `${exec} tsx`); return; }
      const run = !typed ? "node" : home.names.has("deno.json") || home.names.has("deno.jsonc") ? "deno run" : manager === "bun" ? "bun" : deps.has("tsx") ? `${exec} tsx` : deps.has("ts-node") ? `${exec} ts-node` : "node";
      if (test && run === "node") line(home, "node --test", `${name}${TESTS}`);
      else line(home, run);
    } else if (ext === "py") {
      const home = at(PY_MARKS);
      if (!home) return;
      const run = pythonOf(home.names, windows);
      line(home, /^test_|_test\.py$/.test(name) ? `${run} -m pytest` : run, /^test_|_test\.py$/.test(name) ? `${name}${TESTS}` : name);
    } else if (ext === "go") {
      if (!name.endsWith("_test.go")) line(at(["go.mod"]), "go run");
    } else if (ext === "rb") line(top, "ruby");
    else if ((ext === "sh" || ext === "bash") && !windows) line(top, "bash");
  }
}
