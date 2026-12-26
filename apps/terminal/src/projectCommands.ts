// What Run and fix can start in a project. What the project's own files name (package.json, a Makefile, pyproject.toml and so on) is
// read by the kit's reader (@mini/kit/src/projectScripts), the same one "Run a script" and the Editor's Run marks use; this adds the
// plain commands every project of a kind has (cargo check, go vet, pytest) and the one for the file in front. Pure: it is handed
// two small readers and starts nothing. Terminal's folder; the Editor imports it too (`apps/editor/src/run`), so no SDK and no DOM.
//
// Every command is a whole line for a shell, exactly as it would be typed, so what is shown is what runs.
import { type NodeManager, nodeManagerOf, PROJECT_FILES, type ProjectScript, type Quote, quoteWord, scriptsIn } from "@mini/kit/src/projectScripts";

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
  /** What the project says about it, else what it stands for (what a package.json script runs). */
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

/** cmd and PowerShell read these inside double quotes too. */
const windowsWord: Quote = (word) => (quoteWord(word) === null || /["%$`]/.test(word) ? null : /^[\w@+=:,./-]+$/.test(word) ? word : `"${word}"`);
/** One word for the shell; null when it holds something no single line can, or would be read as an option. */
export const shellQuote = (word: string, windows = false): string | null => (word.startsWith("-") ? null : (windows ? windowsWord : quoteWord)(word));

// ------------------------------------------------------------------ what the project's own files name

/** The scripts most people look for come first; the rest keep the file's own order. */
const FIRST = ["test", "check", "typecheck", "lint", "build", "start", "dev"];
const rank = (s: ProjectScript) => { const i = FIRST.indexOf(s.name); return i < 0 ? FIRST.length : i; };

/** What a package.json says besides its scripts: the packages it needs, and which parts it has. */
export interface PackageJson { deps: ReadonlySet<string>; keys: ReadonlySet<string> }
export function readPackageJson(text: string): PackageJson | null {
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\ufeff/, "")); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>, names = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : []);
  return { deps: new Set([...names(o.dependencies), ...names(o.devDependencies), ...names(o.optionalDependencies)]), keys: new Set(Object.keys(o)) };
}

/** A program that came with the packages: `npx vitest`, `pnpm exec vitest`. */
export const NODE_EXEC: Record<NodeManager, string> = { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" };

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
/** Any of these makes a folder a Python project. */
export const PY_MARKS = ["pyproject.toml", "pytest.ini", "tox.ini", "setup.cfg", "setup.py", "requirements.txt", "conftest.py"];
/** Whether such a folder's tests are pytest's; `custom`: it says itself which names are tests. */
export async function pytestIn(names: ReadonlySet<string>, read: (name: string) => Promise<string | null>): Promise<{ pytest: boolean; custom: boolean }> {
  const texts = await Promise.all(["pyproject.toml", "pytest.ini", "requirements.txt", "requirements-dev.txt", "setup.cfg", "tox.ini"].filter((n) => names.has(n)).map(read));
  const all = texts.join("\n");
  return { pytest: names.has("pytest.ini") || names.has("conftest.py") || /\bpytest\b/.test(all), custom: /^\s*python_(?:classes|functions)\s*=/m.test(all) };
}
/** A file's kind of command, by the tool that reads it. */
const KIND: Record<string, CommandKind> = { "package.json": "script", "deno.json": "script", "deno.jsonc": "script", "Cargo.toml": "cargo", ".cargo/config.toml": "cargo", "pyproject.toml": "python", "tox.ini": "python", "noxfile.py": "python", "composer.json": "php", "go.mod": "go" };
/** The order they are offered in, and the files of which only the first one counts. */
const FILES: readonly (readonly string[])[] = [["package.json"], ["deno.json", "deno.jsonc"], ["Cargo.toml"], [".cargo/config.toml"], ["pyproject.toml"], ["tox.ini"], ["noxfile.py"], ["go.mod"], ["composer.json"], ["gradlew"], ["gradlew.bat"], ["pom.xml"],
  PROJECT_FILES.filter((f) => /makefile$/i.test(f)), PROJECT_FILES.filter((f) => /justfile$/i.test(f)), ["Rakefile"]];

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
  const texts = new Map<string, Promise<string | null>>();
  const text = (f: Folder, name: string): Promise<string | null> => {
    const path = join(f.path, name), was = texts.get(path) ?? io.read(path).catch(() => null);
    texts.set(path, was);
    return was;
  };

  // ---- the package this file is in, and what its lockfile says it is run with
  const pkgTexts = new Map(await Promise.all(homes(["package.json"]).map(async (f) => [f.path, await text(f, "package.json")] as const)));
  const pkgs = new Map([...pkgTexts].map(([path, t]) => [path, t === null ? null : readPackageJson(t)]));
  const managerOf = (f: Folder): NodeManager => {
    for (const up of folders.slice(folders.indexOf(f))) { const said = nodeManagerOf([...up.names], pkgTexts.get(up.path) ?? undefined); if (said) return said; }
    return "npm";
  };
  const quote = windows ? windowsWord : quoteWord;

  for (const files of FILES) for (const f of homes(files.map((n) => n.replace(/\/.*/, "")))) {
    const name = files.find((n) => f.names.has(n.replace(/\/.*/, ""))) ?? "", names = [...f.names];
    if (/^(?:gradlew|pom)/.test(name)) { plain(f, name); continue; }
    const t = await text(f, name);
    if (t === null) continue;
    if (name === "Cargo.toml" && (await io.names(join(f.path, "src")).catch(() => null))?.includes("main.rs")) names.push("src/main.rs");
    const found = scriptsIn(name, t, { names, texts: {} }, { quote, ...(name === "package.json" ? { manager: managerOf(f) } : {}) });
    // One that needs a word typed after it can't be started with a press, and pytest is offered with the project's own Python below.
    const rows = found.filter((s) => !s.hook && !s.needs && !(name === "pyproject.toml" && s.name === "pytest")).sort((a, b) => rank(a) - rank(b));
    for (const s of rows.slice(0, PER_FILE)) add(f.path, KIND[name] ?? "make", s.name, s.command, s.about);
    if (rows.length) plain(f, name);
  }
  for (const f of homes(PY_MARKS)) {
    const t = f.names.has("pyproject.toml") ? (await text(f, "pyproject.toml")) ?? "" : "", run = pythonOf(f.names, windows);
    if ((await pytestIn(f.names, (n) => text(f, n))).pytest) add(f.path, "python", "pytest", `${run} -m pytest`);
    else if (f.names.has("tests") || f.names.has("test")) add(f.path, "python", "unittest", `${run} -m unittest`);
    if (hasTable(t, "tool.ruff") || f.names.has("ruff.toml")) add(f.path, "python", "ruff", "ruff check .");
    if (hasTable(t, "tool.mypy") || f.names.has("mypy.ini")) add(f.path, "python", "mypy", `${run} -m mypy .`);
  }
  if (file) {
    const n = out.length;
    await runFile();
    const own = out.splice(n);
    out.splice(own[0]?.name.endsWith(TESTS) ? 0 : 1, 0, ...own);
  }
  return out;

  /** What every project of a kind can do, whatever its file names. */
  function plain(f: Folder, name: string): void {
    if (name === "Cargo.toml") add(f.path, "cargo", "check", "cargo check");
    if (name === "go.mod") for (const word of ["vet", "build"]) add(f.path, "go", word, `go ${word} ./...`);
    if (name === (windows ? "gradlew.bat" : "gradlew")) for (const task of ["test", "build"]) add(f.path, "gradle", task, `${windows ? ".\\gradlew.bat" : "./gradlew"} ${task}`);
    if (name === "pom.xml") {
      const run = f.names.has(windows ? "mvnw.cmd" : "mvnw") ? (windows ? ".\\mvnw.cmd" : "./mvnw") : "mvn";
      for (const goal of ["test", "package"]) add(f.path, "maven", goal, `${run} ${goal}`);
    }
  }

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
      const manager = managerOf(home), exec = NODE_EXEC[manager], typed = /^[mc]?tsx?$/.test(ext);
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
