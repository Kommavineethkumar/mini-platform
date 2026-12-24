// The line that runs one test, one group or one file of tests, worked out from the file and from the project files above it: which
// runner the project has, what starts it, and the folder it has to start in. Two steps, because the first asks for files and the
// second follows every edit: `testRunsFor` looks at the project once and gives back a reader of the text. Nothing is run here, and
// what is not certain (two runners that could be meant, a name only the program knows, a word the shell can't take) is left out.
import { foldersUp, type NodeManager, nodeManagerOf, PROJECT_FILE_MAX, type Quote, quoteWord } from "@mini/kit/src/projectScripts";
import { hasTable, NODE_EXEC, type PackageJson, type ProjectReader, PY_MARKS, pythonOf, pytestIn, readPackageJson } from "../../../terminal/src/projectCommands";
import { basename, dirname, join } from "../paths";
import { mayHoldTests, PLAINLY_JS } from "./testFiles";
import { goTests, jsTests, pythonTests, rustTests, type TestAt } from "./testsIn";

export interface TestRun {
  /** From 1. */
  line: number;
  /** The last line of the test or the group. */
  end: number;
  what: "test" | "group" | "file";
  /** What a person calls it: the test's own name, or the file's. */
  name: string;
  /** The groups around it. */
  path?: readonly string[];
  /** The whole line, as it is typed. */
  command: string;
  /** The folder it runs in, inside the workspace folder; "" is that folder itself. */
  folder: string;
}
type Reader = (text: string) => TestRun[];
/**
 * How one whole file of tests is run, in pieces, so that several files of one project make one command (../neartests/changedTests.ts):
 * `start` is this module's own words, then every group of `words` once, the odd ones still to be quoted.
 */
export interface Whole {
  folder: string;
  start: string;
  words: readonly (readonly string[])[];
  /** The words become one, with commas between them: `-Dtest=A,B`. */
  join?: string;
  /** Said after the rest, when all the files say the same: one program of a crate. */
  only?: readonly string[];
  /** Runs every test of the project. */
  every: string;
}
/** What a language's part gives back: the runs in a text, and how the file is run as a whole. */
interface Read { tests: Reader; whole(text: string): Whole | null }

/** Folders looked at above the file's; the workspace folder itself always is. */
const MAX_UP = 12;
const MAX_COMMAND = 2000, MAX_RUNS = 1000;

interface Folder { path: string; names: readonly string[] }
const under = (path: string, folder: string) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);
/** Every sign a pattern would read as its own. */
const literal = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

export interface RunOptions { quote?: Quote; windows?: boolean }
/** `start` is this module's own words; every one of `words` is quoted. Null when one can't be typed safely. */
export function commandOf(start: string, words: readonly string[], quote: Quote = quoteWord): string | null {
  const quoted = words.map((w) => quote(w));
  const command = quoted.includes(null) ? "" : [start, ...quoted].join(" ");
  return command && command.length <= MAX_COMMAND ? command : null;
}

async function readFor(path: string, io: ProjectReader, o: RunOptions): Promise<Read | null> {
  const all = foldersUp(dirname(path)), wanted = all.length > MAX_UP ? [...all.slice(0, MAX_UP - 1), ""] : all;
  const folders = (await Promise.all(wanted.map(async (f): Promise<Folder | null> => { const names = await io.names(f).catch(() => null); return names && { path: f, names }; }))).filter((f): f is Folder => f !== null);
  const read = async (f: Folder, name: string) => { const t = f.names.includes(name) ? await io.read(join(f.path, name)).catch(() => null) : null; return t !== null && t.length <= PROJECT_FILE_MAX ? t : null; };
  const project: Project = { path, folders, read, line: (start, words) => commandOf(start, words, o.quote), windows: o.windows === true };
  return /\.[mc]?[jt]sx?$/.test(path) ? javascript(project) : path.endsWith(".py") ? python(project) : path.endsWith(".go") ? go(project) : path.endsWith(".rs") ? rust(project) : others(project);
}

export async function testRunsFor(path: string, io: ProjectReader, o: RunOptions = {}): Promise<Reader | null> {
  if (!mayHoldTests(path)) return null;
  const found = (await readFor(path, io, o))?.tests;
  return found ? (text) => {
    if (text.length > PROJECT_FILE_MAX) return [];
    const lines = new Set<number>();
    return found(text).filter((r) => !lines.has(r.line) && lines.add(r.line)).slice(0, MAX_RUNS);
  } : null;
}

/** How the whole file is run; null when it holds no test, or its runner is not known. */
export async function wholeRunFor(path: string, text: string, io: ProjectReader, o: RunOptions = {}): Promise<Whole | null> {
  return text.length > PROJECT_FILE_MAX ? null : (await readFor(path, io, o))?.whole(text) ?? null;
}

interface Project {
  path: string;
  /** The file's folder first, the workspace folder last. */
  folders: readonly Folder[];
  read(f: Folder, name: string): Promise<string | null>;
  line(start: string, words: readonly string[]): string | null;
  windows: boolean;
}

/** The whole file on its first line, then each test. A test on that very line has it to itself. */
function runs(p: Project, folder: string, tests: readonly TestAt[], file: string | null, one: (t: TestAt) => string | null): TestRun[] {
  if (!tests.some((t) => t.kind === "test")) return [];
  const each = tests.flatMap((t): TestRun[] => { const command = one(t); return command === null ? [] : [{ line: t.line, end: t.end, what: t.kind, name: t.name, ...(t.path.length ? { path: t.path } : {}), command, folder }]; });
  return [...each, ...(file === null ? [] : [{ line: 1, end: 1, what: "file" as const, name: basename(p.path), command: file, folder }])];
}

// ------------------------------------------------------------------ JavaScript and TypeScript

type Runner = "vitest" | "jest" | "mocha" | "@playwright/test" | "node";
const CONFIG: Record<Exclude<Runner, "node">, RegExp> = { vitest: /^vite(?:st)?\.config\./, jest: /^jest\.config\./, mocha: /^\.mocharc/, "@playwright/test": /^playwright(?:-ct)?\.config\./ };
const WORDS: Record<Runner, readonly string[]> = {
  vitest: ["test", "it", "describe", "suite"], jest: ["test", "it", "describe"], node: ["test", "it", "describe", "suite"], "@playwright/test": ["test"],
  mocha: ["it", "specify", "describe", "context", "suite", "test"],
};
const MODULES: readonly [RegExp, Runner | null][] = [["vitest", "vitest"], ["@jest\\/globals", "jest"], ["(?:node:)?test", "node"], ["@playwright\\/test", "@playwright/test"], ["mocha", "mocha"], ["(?:bun:test|jsr:[^\"']*|@std\\/testing[^\"']*)", null]]
  .map(([name, runner]) => [new RegExp(`^[ \\t]*(?:import\\b[^'"\`;]*|(?:const|let|var)\\b[^'"\`;]*\\brequire\\s*\\(\\s*)["']${name}["']`, "m"), runner as Runner | null]);

interface Package extends PackageJson { at: Folder }
const packageOf = (at: Folder, text: string | null): Package => ({ deps: new Set(), keys: new Set(), ...(text === null ? null : readPackageJson(text)), at });

/** Which runner the text says it is for, or the one kind the project has; null when that is not certain. */
function runnerOf(text: string, pkgs: readonly Package[]): { runner: Runner; home: Package } | null {
  const said = MODULES.filter(([re]) => re.test(text)).map(([, r]) => r);
  if (said.length > 1 || said[0] === null) return null;
  if (said[0] === "node") return pkgs[0] ? { runner: "node", home: pkgs[0] } : null;
  // Its words come from a file of the project's own (Playwright's fixtures, a helper), or are simply there (jest, mocha, vitest's globals).
  const own = /import\s*(?:type\s*)?\{[^}]*\b(?:test|it|describe)\b[^}]*\}\s*from/.test(text);
  const may: readonly Exclude<Runner, "node">[] = said[0] ? [said[0]] : own ? ["vitest", "jest", "mocha", "@playwright/test"] : ["vitest", "jest", "mocha"];
  const has = may.filter((r) => pkgs.some((p) => p.deps.has(r)));
  for (const home of pkgs) {
    const here = has.filter((r) => home.deps.has(r) || home.at.names.some((n) => CONFIG[r].test(n)) || home.keys.has(r));
    if (here.length) return here.length === 1 && here[0] ? { runner: here[0], home } : null;
  }
  return null;
}

async function javascript(p: Project): Promise<Read | null> {
  const homes = p.folders.filter((f) => f.names.includes("package.json"));
  const texts = await Promise.all(homes.map((f) => p.read(f, "package.json")));
  const pkgs = homes.map((f, n) => packageOf(f, texts[n] ?? null)), top = p.folders.at(-1);
  if (!pkgs.length && top) pkgs.push(packageOf(top, null)); // Node's own tests need no package.json
  const managerOf = (home: Folder): NodeManager => {
    for (const f of p.folders.slice(p.folders.indexOf(home))) { const said = nodeManagerOf(f.names, texts[homes.indexOf(f)] ?? undefined); if (said) return said; }
    return "npm";
  };
  const typed = /\.[mc]?tsx?$/.test(p.path), tags = /x$/.test(p.path);
  /** The runner's words for this file; `one` runs one test of it. */
  const how = (text: string): { runner: Runner; whole: Whole; one(t: TestAt): string | null } | null => {
    const got = runnerOf(text, pkgs);
    if (!got) return null;
    const { runner, home } = got, folder = home.at.path, file = under(p.path, folder), exec = NODE_EXEC[managerOf(home.at)];
    if (file.startsWith("-") || ((runner === "vitest" || runner === "@playwright/test") && !PLAINLY_JS.test(file))) return null; // they look at such names only
    const full = (t: TestAt) => literal([...t.path, t.name].join(" "));
    // A group's words are followed by those of its tests, so "cart" is not "carton".
    const pattern = (t: TestAt) => `^${full(t)}${t.kind === "group" ? " " : "$"}`;
    const make = (start: string, words: readonly string[], flag: string, say = pattern) => ({ runner, whole: { folder, start, words: words.map((w) => [w]), every: start }, one: (t: TestAt) => p.line(start, [...words, flag, say(t)]) });
    switch (runner) {
      // Older versions put a space before the first name.
      case "vitest": return make(`${exec} vitest run`, [file], "-t", (t) => `^ ?${pattern(t).slice(1)}`);
      case "jest": return make(`${exec} jest`, ["--runTestsByPath", file], "-t");
      case "mocha": return typed && !home.keys.has("mocha") && !home.at.names.some((n) => CONFIG.mocha.test(n)) ? null : make(`${exec} mocha`, [file], "-g");
      case "node": {
        if (tags) return null;
        const tsx = pkgs.some((k) => k.deps.has("tsx"));
        if (typed && !tsx && pkgs.some((k) => k.deps.has("ts-node") || k.deps.has("@swc-node/register"))) return null;
        const start = typed && tsx ? `${exec} tsx --test` : "node --test";
        // Node wants its options before the file. A group's own name runs all that is in it.
        return { ...make(start, [file], ""), one: (t) => p.line(start, ["--test-name-pattern", `^${full(t)}$`, file]) };
      }
      // It reads the file as a pattern, and finds a test by its line.
      case "@playwright/test": { const start = `${exec} playwright test`, as = file.replace(/[\\^$*+?()[\]{}|]/g, "\\$&"); return { ...make(start, [as], ""), one: (t) => p.line(start, [`${as}:${t.line}`]) }; }
    }
  };
  return {
    tests: (text) => { const h = how(text); return h ? runs(p, h.whole.folder, jsTests(text, WORDS[h.runner]), p.line(h.whole.start, h.whole.words.flat()), h.one) : []; },
    // Names that are made while the tests run count too: the file is run by its own name.
    whole: (text) => { const h = how(text); return h && new RegExp(`(?<![\\w$.])(?:${WORDS[h.runner].join("|")})(?:\\s*\\.\\s*\\w+)*\\s*[(\`]`).test(text) ? h.whole : null; },
  };
}

// ------------------------------------------------------------------ Python

async function python(p: Project): Promise<Read | null> {
  const home = p.folders.find((f) => PY_MARKS.some((m) => f.names.includes(m))) ?? p.folders.at(-1);
  if (!home) return null;
  const file = under(p.path, home.path), has = new Set(home.names), run = pythonOf(has, p.windows), project = await pytestIn(has, (name) => p.read(home, name));
  if (file.startsWith("-") || project.custom) return null; // the project says itself which names are tests
  const parts = file.replace(/\.py$/, "").split("/");
  // Python has a package called "test" of its own, which comes first unless the folder is a package too.
  const module = parts.every((w) => /^[A-Za-z_]\w*$/.test(w)) && parts[0] !== "test" ? parts.join(".") : null;
  const by = (text: string): "pytest" | "unittest" | null =>
    project.pytest || /^\s*(?:import|from)\s+pytest\b/m.test(text) ? "pytest" : module && /^\s*(?:import|from)\s+unittest\b/m.test(text) && !/^\s*(?:import|from)\s+django\b/m.test(text) ? "unittest" : null;
  return {
    tests: (text) => {
      const runner = by(text);
      if (runner === "pytest") {
        const tests = pythonTests(text, (name, bases) => name.startsWith("Test") || /TestCase\b/.test(bases));
        return runs(p, home.path, tests, p.line(`${run} -m pytest`, [file]), (t) => p.line(`${run} -m pytest`, [[file, ...t.path, t.name].join("::")]));
      }
      if (!runner || !module) return [];
      const tests = pythonTests(text, (_, bases) => /TestCase\b/.test(bases)).filter((t) => t.kind === "group" || t.path.length > 0);
      return runs(p, home.path, tests, p.line(`${run} -m unittest`, [module]), (t) => p.line(`${run} -m unittest`, [[module, ...t.path, t.name].join(".")]));
    },
    whole: (text) => { const runner = by(text), start = `${run} -m ${runner}`; return runner && /^\s*(?:async\s+)?def\s+test/m.test(text) ? { folder: home.path, start, words: [[runner === "pytest" ? file : module ?? file]], every: start } : null; },
  };
}

// ------------------------------------------------------------------ Go

function go(p: Project): Read | null {
  const home = p.folders.find((f) => f.names.includes("go.mod"));
  if (!home) return null;
  const file = under(p.path, home.path), dir = file.includes("/") ? `./${dirname(file)}` : ".";
  return {
    tests: (text) => {
      const tests = goTests(text), names = tests.map((t) => t.name);
      const pick = (words: string) => p.line("go test", [dir, "-run", `^${words}$`]);
      return runs(p, home.path, tests, names.length > 1 && names.length <= 20 ? pick(`(${names.join("|")})`) : null, (t) => pick(t.name));
    },
    // Go runs a folder at a time: its package.
    whole: (text) => (goTests(text).length ? { folder: home.path, start: "go test", words: [[dir]], every: "go test ./..." } : null),
  };
}

// ------------------------------------------------------------------ Rust

async function rust(p: Project): Promise<Read | null> {
  const homes = p.folders.filter((f) => f.names.includes("Cargo.toml")), crate = homes[0];
  if (!crate) return null;
  const toml = await Promise.all(homes.map((f) => p.read(f, "Cargo.toml"))), own = toml[0] ?? "", file = under(p.path, crate.path);
  const name = /^\s*\[package\][^[]*?^\s*name\s*=\s*["']([\w-]+)["']/m.exec(own)?.[1];
  const place = placeInCrate(file);
  // A crate that lays out its own targets: which module a file is, only cargo knows.
  if (!name || !place || /^\s*path\s*=\s*["'](?:\.\/)?src\//m.test(own) || (place.target === "--test" && hasTable(own, "test"))) return null;
  // From the workspace's own folder, because cargo names files from there in what it prints.
  const at = toml.findIndex((t) => t !== null && hasTable(t, "workspace")), member = at > 0 && !/^\s*exclude\s*=/m.test(toml[at] ?? "");
  const folder = member ? homes[at]?.path ?? "" : crate.path;
  const words = [...(member ? ["-p", name] : []), ...(place.target ? [place.target, place.name] : [])];
  return {
    tests: (text) => runs(p, folder, rustTests(text), place.target === "--test" ? p.line("cargo test", words) : null, (t) => {
      const full = [...place.modules, ...t.path, t.name].join("::");
      return t.kind === "test" ? p.line("cargo test", [...words, full, "--", "--exact"]) : p.line("cargo test", [...words, `${full}::`]);
    }),
    // The crate it is in; a file of tests/ alone when nothing else of the crate is wanted.
    whole: (text) => (rustTests(text).some((t) => t.kind === "test") ? { folder, start: "cargo test", words: member ? [["-p", name]] : [], ...(place.target === "--test" ? { only: ["--test", place.name] } : {}), every: "cargo test" } : null),
  };
}

/** Which of a crate's programs a file belongs to, and the module it is there; null for a file cargo does not find by its place. */
export function placeInCrate(file: string): { target: "" | "--bin" | "--test"; name: string; modules: string[] } | null {
  const alone = /^(src\/bin|tests)\/([\w-]+)(?:\.rs|\/main\.rs)$/.exec(file);
  if (alone) return { target: alone[1] === "tests" ? "--test" : "--bin", name: alone[2] ?? "", modules: [] };
  if (!file.startsWith("src/") || file.startsWith("src/bin/")) return null;
  const parts = file.slice(4, -3).split("/");
  if (parts.length === 1 && /^(?:lib|main)$/.test(parts[0] ?? "")) return { target: "", name: "", modules: [] };
  if (parts.at(-1) === "mod") parts.pop();
  return parts.length && parts.every((w) => /^[A-Za-z_]\w*$/.test(w)) ? { target: "", name: "", modules: parts } : null;
}

// ------------------------------------------------------------------ Ruby and Java, a whole file at a time

function others(p: Project): Read | null {
  const none = (): TestRun[] => [], own = basename(p.path).replace(/\.\w+$/, "");
  const make = (home: Folder, start: string, words: string[], join?: string): Read => ({ tests: none, whole: () => ({ folder: home.path, start, words: [words], ...(join ? { join } : {}), every: start }) });
  if (p.path.endsWith("_spec.rb")) {
    const home = p.folders.find((f) => f.names.includes("Gemfile") || f.names.includes(".rspec"));
    return home ? make(home, home.names.includes("Gemfile") ? "bundle exec rspec" : "rspec", [under(p.path, home.path)]) : null;
  }
  if (!/\.(?:java|kt)$/.test(p.path)) return null;
  const home = p.folders.find((f) => f.names.some((n) => /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/.test(n)));
  if (!home) return null;
  const here = (name: string, start: string) => (home.names.includes(p.windows ? `${name}.${name === "mvnw" ? "cmd" : "bat"}` : name) ? (p.windows ? `.\\${name}` : `./${name}`) : start);
  return home.names.includes("pom.xml") ? make(home, `${here("mvnw", "mvn")} test`, [own], "-Dtest=") : make(home, `${here("gradlew", "gradle")} test`, ["--tests", own]);
}
