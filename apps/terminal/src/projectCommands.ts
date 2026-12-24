// What a project can run, read from the few files that say so: the scripts in package.json, a Makefile's targets, Cargo.toml,
// pyproject.toml, go.mod and so on, plus the plain command for one file. Pure: it is handed two small readers and starts
// nothing. Terminal's folder; the Editor's "Run and fix" imports it too (`apps/editor/src/run`), so it has no SDK and no DOM.
//
// Every command is a whole line for a shell, exactly as it would be typed, so what is shown is what runs. Names that come out of
// a project's files are quoted for the shell, and one that could not be typed on one line is left out.

export type CommandKind = "script" | "make" | "cargo" | "python" | "go" | "php" | "gradle" | "maven" | "file";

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
  /** What a package.json script itself runs. */
  does?: string;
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
  /** The shell is a Windows one. */
  windows?: boolean;
}

/** No more than this many names are taken from one file: past it the list is a machine's, and typing a command is quicker. */
export const PER_FILE = 40;
/** After the name of a file that is a test. */
const TESTS = " (tests)";
/** Folders looked at above the file in front. */
const MAX_UP = 12;

const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (path: string, folder: string) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);

/** One word for the shell; null when it holds something no single line can. */
export function shellQuote(word: string, windows = false): string | null {
  if (!word || [...word].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === "\x7f")) return null;
  // A leading dash would be read as an option, whatever its quotes.
  if (word.startsWith("-") || (windows && /["%$`]/.test(word))) return null;
  if (/^[\w@%+=:,./-]+$/.test(word)) return word;
  if (windows) return `"${word}"`;
  return `'${word.replace(/'/g, "'\\''")}'`;
}

// ------------------------------------------------------------------ package.json

type Manager = "npm" | "pnpm" | "yarn" | "bun";
const LOCKS: readonly [string, Manager][] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"]];
/** The scripts most people look for come first; the rest keep the file's own order. */
const FIRST = ["test", "check", "typecheck", "lint", "build", "start", "dev"];

interface PackageJson { scripts: [string, string][]; manager: Manager | null; deps: ReadonlySet<string> }

export function readPackageJson(text: string): PackageJson | null {
  let raw: unknown;
  try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const entries = (v: unknown): [string, unknown][] => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v) : []);
  const all = entries(o.scripts).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "");
  const names = new Set(all.map(([n]) => n));
  // `pretest` runs with `test`; on its own it is not something to pick.
  const scripts = all.filter(([n]) => { const m = /^(?:pre|post)(.+)$/.exec(n); return !(m && names.has(m[1] ?? "")); });
  const rank = (n: string) => { const i = FIRST.indexOf(n); return i < 0 ? FIRST.length : i; };
  scripts.sort((a, b) => rank(a[0]) - rank(b[0]));
  const pm = typeof o.packageManager === "string" ? /^(npm|pnpm|yarn|bun)@/.exec(o.packageManager)?.[1] : undefined;
  return { scripts, manager: (pm as Manager | undefined) ?? null, deps: new Set([...entries(o.dependencies), ...entries(o.devDependencies)].map(([n]) => n)) };
}

function scriptLine(manager: Manager, name: string, windows: boolean): string | null {
  const word = shellQuote(name, windows);
  if (word === null) return null;
  // `bun test` is Bun's own test runner, not the script.
  if (name === "test" && manager !== "bun") return `${manager} test`;
  return `${manager} run ${word}`;
}

/** A program that came with the packages: `npx vitest`, `pnpm exec vitest`. */
const EXEC: Record<Manager, string> = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" };

// ------------------------------------------------------------------ Makefile

const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];

/** The targets a person would type: not patterns, not files, not the special ones. */
export function makeTargets(text: string): string[] {
  const out: string[] = [], phony = new Set<string>();
  const lines = text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
  for (const l of lines) { const m = /^\.PHONY\s*:\s*(.*)$/.exec(l); if (m) for (const n of (m[1] ?? "").replace(/#.*/, "").split(/\s+/)) if (n) phony.add(n); }
  for (const l of lines) {
    // `name: needs`, never an assignment (`name := x`, `name ::= x`) and never a recipe's line, which starts with a tab.
    const m = /^([A-Za-z0-9_][^:=#$%\t]*?)\s*::?(?![:=])/.exec(l);
    if (!m || /^(?:define|export|include|override|unexport|vpath|ifn?eq|ifn?def)\b/.test(l)) continue;
    for (const n of (m[1] ?? "").split(/\s+/)) if (/^[\w.+-]+$/.test(n) && (phony.has(n) || !n.includes(".")) && !out.includes(n)) out.push(n);
  }
  return out;
}

// ------------------------------------------------------------------ the rest

/** A table or a key of a TOML file, by its header; enough to know whether a tool is set up there. */
const hasTable = (text: string, name: string) => new RegExp(`^\\s*\\[+\\s*${name.replace(/\./g, "\\s*\\.\\s*")}\\s*(?:\\]|\\.)`, "m").test(text);

interface Folder { path: string; names: ReadonlySet<string> }

function python(f: Folder, windows: boolean): string {
  const venv = [".venv", "venv"].find((n) => f.names.has(n));
  if (f.names.has("uv.lock")) return "uv run python";
  if (f.names.has("poetry.lock")) return "poetry run python";
  if (venv) return windows ? `${venv}\\Scripts\\python.exe` : `${venv}/bin/python`;
  return windows ? "python" : "python3";
}
const PY_MARKS = ["pyproject.toml", "pytest.ini", "tox.ini", "setup.cfg", "setup.py", "requirements.txt", "conftest.py"];

/**
 * What this project can run: the files nearest to the one in front first, then the ones at the top, and a line to run the file in
 * front itself, first when it is a test and second when it is not (most files are read by others, not run). At most a dozen folders are listed and a few files read.
 */
export async function findProjectCommands(io: ProjectReader, opts: FindOptions = {}): Promise<ProjectCommand[]> {
  const windows = opts.windows === true, file = opts.file || null;
  const chain: string[] = [];
  for (let at = file ? parent(file) : ""; ; at = parent(at)) { chain.push(at); if (!at) break; }
  // Too deep to look at every folder: the nearest ones and the top.
  const wanted = chain.length > MAX_UP ? [...chain.slice(0, MAX_UP - 1), ""] : chain;
  const folders = (await Promise.all(wanted.map(async (path): Promise<Folder | null> => {
    const names = await io.names(path).catch(() => null);
    return names && { path, names: new Set(names) };
  }))).filter((f): f is Folder => f !== null);
  if (!folders.length) return [];

  const out: ProjectCommand[] = [], seen = new Set<string>();
  const add = (folder: string, kind: CommandKind, name: string, command: string | null, does?: string) => {
    if (command === null) return;
    const id = `${folder}\n${command}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, name, command, folder, kind, ...(does ? { does } : {}) });
  };
  const nearest = (marks: readonly string[]) => folders.find((f) => marks.some((m) => f.names.has(m)));
  const top = folders[folders.length - 1];
  /** The nearest folder that has one of `marks`, and the top when it has one too. */
  const homes = (marks: readonly string[]) => { const near = nearest(marks); return [near, top].filter((f, i, a): f is Folder => !!f && marks.some((m) => f.names.has(m)) && a.indexOf(f) === i); };
  const text = (f: Folder, name: string) => io.read(join(f.path, name)).catch(() => null);

  // ---- the package this file is in, and what its lockfile says it is run with
  const pkgHomes = homes(["package.json"]);
  const pkgs = new Map(await Promise.all(pkgHomes.map(async (f) => { const t = await text(f, "package.json"); return [f.path, t === null ? null : readPackageJson(t)] as const; })));
  const managerOf = (f: Folder): Manager => {
    for (const up of folders.slice(folders.indexOf(f))) { const lock = LOCKS.find(([n]) => up.names.has(n)); if (lock) return lock[1]; }
    return pkgs.get(f.path)?.manager ?? (top && pkgs.get(top.path)?.manager) ?? "npm";
  };

  for (const f of pkgHomes) {
    const manager = managerOf(f);
    for (const [name, does] of (pkgs.get(f.path)?.scripts ?? []).slice(0, PER_FILE)) add(f.path, "script", name, scriptLine(manager, name, windows), does);
  }
  for (const f of homes(["Cargo.toml"])) {
    const t = (await text(f, "Cargo.toml")) ?? "";
    add(f.path, "cargo", "test", "cargo test");
    add(f.path, "cargo", "check", "cargo check");
    add(f.path, "cargo", "build", "cargo build");
    if (hasTable(t, "bin") || (hasTable(t, "package") && (await io.names(join(f.path, "src")).catch(() => null))?.includes("main.rs"))) add(f.path, "cargo", "run", "cargo run");
  }
  for (const f of homes(PY_MARKS)) {
    const t = f.names.has("pyproject.toml") ? (await text(f, "pyproject.toml")) ?? "" : "";
    const others = await Promise.all(["requirements.txt", "requirements-dev.txt", "setup.cfg", "tox.ini"].filter((n) => f.names.has(n)).map((n) => text(f, n)));
    const run = python(f, windows);
    if (f.names.has("pytest.ini") || f.names.has("conftest.py") || /\bpytest\b/.test(`${t}\n${others.join("\n")}`)) add(f.path, "python", "pytest", `${run} -m pytest`);
    else if (f.names.has("tests") || f.names.has("test")) add(f.path, "python", "unittest", `${run} -m unittest`);
    if (hasTable(t, "tool.ruff") || f.names.has("ruff.toml")) add(f.path, "python", "ruff", "ruff check .");
    if (hasTable(t, "tool.mypy") || f.names.has("mypy.ini")) add(f.path, "python", "mypy", `${run} -m mypy .`);
  }
  for (const f of homes(["go.mod"])) {
    add(f.path, "go", "test", "go test ./...");
    add(f.path, "go", "vet", "go vet ./...");
    add(f.path, "go", "build", "go build ./...");
    if (f.names.has("main.go")) add(f.path, "go", "run", "go run .");
  }
  for (const f of homes(["composer.json"])) {
    const t = await text(f, "composer.json");
    for (const [name] of (t === null ? null : readPackageJson(t))?.scripts.slice(0, PER_FILE) ?? []) { const word = shellQuote(name, windows); add(f.path, "php", name, word && `composer run ${word}`); }
  }
  for (const f of homes([windows ? "gradlew.bat" : "gradlew"])) for (const task of ["test", "build"]) add(f.path, "gradle", task, `${windows ? ".\\gradlew.bat" : "./gradlew"} ${task}`);
  for (const f of homes(["pom.xml"])) {
    const run = f.names.has(windows ? "mvnw.cmd" : "mvnw") ? (windows ? ".\\mvnw.cmd" : "./mvnw") : "mvn";
    for (const goal of ["test", "package"]) add(f.path, "maven", goal, `${run} ${goal}`);
  }
  for (const f of homes(MAKEFILES)) {
    const name = MAKEFILES.find((n) => f.names.has(n));
    for (const target of makeTargets((name && (await text(f, name))) || "").slice(0, PER_FILE)) add(f.path, "make", target, `make ${target}`);
  }
  if (file) {
    const n = out.length;
    await runFile();
    const own = out.splice(n);
    out.splice(own[0]?.name.endsWith(TESTS) ? 0 : 1, 0, ...own);
  }
  return out;

  /** The file in front: its tests with the project's own runner when it is a test, and the plain command for it. */
  async function runFile(): Promise<void> {
    if (!file) return;
    const name = base(file), ext = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
    const at = (marks: readonly string[]) => nearest(marks) ?? top;
    const line = (f: Folder | undefined, before: string, label = name) => { if (!f) return; const word = shellQuote(under(file, f.path), windows); add(f.path, "file", label, word && `${before} ${word}`); };
    if (/^(?:js|mjs|cjs|ts|mts|cts|tsx|jsx)$/.test(ext)) {
      const home = at(["package.json"]);
      if (!home) return;
      const deps = new Set([...(pkgs.get(home.path)?.deps ?? []), ...((top && pkgs.get(top.path)?.deps) ?? [])]);
      const manager = managerOf(home), exec = EXEC[manager], typed = /^[mc]?tsx?$/.test(ext);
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
      const run = python(home, windows);
      line(home, /^test_|_test\.py$/.test(name) ? `${run} -m pytest` : run, /^test_|_test\.py$/.test(name) ? `${name}${TESTS}` : name);
    } else if (ext === "go") {
      if (!name.endsWith("_test.go")) line(at(["go.mod"]), "go run");
    } else if (ext === "rb") line(top, "ruby");
    else if ((ext === "sh" || ext === "bash") && !windows) line(top, "bash");
  }
}
