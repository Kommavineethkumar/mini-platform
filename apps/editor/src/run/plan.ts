// Run and fix (Labs, `labsRun`): which command runs a target, and in which folder. The project is the nearest folder
// up from the file that has the tool's own file (package.json, Cargo.toml, go.mod …), so a file in one package of a big
// repository runs in that package. Reads those few files only, through `look`, and starts nothing.
import { basename, dirname, join } from "../paths";
import type { Spec, Target } from "./find";
import type { RunKind } from "./kind";
import type { Runnable } from "./model";
import { ANY, commandLine, patternOf } from "./quote";

/** The files of the workspace as this needs them: the text of one, or null when there is none. */
export interface Look { read(path: string): Promise<string | null>; exists(path: string): Promise<boolean> }

type Runner = "vitest" | "jest" | "playwright" | "node" | "bun";
/** The words of the line, before they are quoted, and the project folder ("" is the workspace folder itself). */
interface Raw { words: string[]; folder: string }

/** The folders from the one `path` is in up to the workspace folder. */
export function foldersUp(path: string): string[] {
  const out: string[] = [];
  for (let d = dirname(path); ; d = dirname(d)) { out.push(d); if (!d) return out; }
}
async function nearest(look: Look, path: string, names: readonly string[]): Promise<{ folder: string; name: string } | null> {
  for (const folder of foldersUp(path)) for (const name of names) if (await look.exists(join(folder, name))) return { folder, name };
  return null;
}
/** `path` as it reads from `folder`, never as something a program takes for an option. */
export function within(folder: string, path: string): string {
  const rel = folder ? path.slice(folder.length + 1) : path;
  return rel.startsWith("-") ? `./${rel}` : rel;
}

// ------------------------------------------------------------------ JavaScript

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
function json(text: string | null): Json | null { try { const v: unknown = JSON.parse(text ?? ""); return isObject(v) ? v : null; } catch { return null; } }

const IMPORTS: [Runner, RegExp][] = [
  ["playwright", /["']@playwright\/test["']/], ["vitest", /["']vitest["']/], ["jest", /["']@jest\/globals["']/], ["node", /["']node:test["']/], ["bun", /["']bun:test["']/],
];
/** The runner a test file says it is for, when it says. */
const imported = (text: string): Runner | null => IMPORTS.find(([, r]) => new RegExp(`(?:from|require\\(|import)\\s*${r.source}`).test(text))?.[0] ?? null;

function uses(pkg: Json, runner: Runner): boolean {
  const has = (name: string) => ["dependencies", "devDependencies", "peerDependencies"].some((k) => { const deps = pkg[k]; return isObject(deps) && name in deps; });
  const test = isObject(pkg.scripts) && typeof pkg.scripts.test === "string" ? pkg.scripts.test : "";
  if (runner === "playwright") return has("@playwright/test");
  if (runner === "node") return /\bnode\b.*\s--test\b/.test(test);
  if (runner === "bun") return /\bbun\s+test\b/.test(test);
  return has(runner) || new RegExp(`\\b${runner}\\b`).test(test);
}

type Manager = "pnpm" | "yarn" | "bun" | "npm";
const LOCKS: [string, Manager][] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]];
async function manager(look: Look, folder: string): Promise<Manager> {
  for (const up of foldersUp(join(folder, "x"))) {
    for (const [lock, m] of LOCKS) if (await look.exists(join(up, lock))) return m;
    const said = json(await look.read(join(up, "package.json")))?.packageManager;
    const m = typeof said === "string" ? /^(pnpm|yarn|bun|npm)@/.exec(said)?.[1] : undefined;
    if (m) return m as Manager;
  }
  return "npm";
}
/** Runs a program the project has installed; `--no-install`: npx never fetches one that is missing. */
const EXEC: Record<Manager, string[]> = { pnpm: ["pnpm", "exec"], yarn: ["yarn", "run"], bun: ["bunx", "--no-install"], npm: ["npx", "--no-install"] };

async function jsProject(look: Look, path: string, text: string): Promise<{ runner: Runner; folder: string; pkg: Json | null } | null> {
  const wants = imported(text);
  let first: { folder: string; pkg: Json } | null = null;
  for (const folder of foldersUp(path)) {
    const pkg = json(await look.read(join(folder, "package.json")));
    if (!pkg) continue;
    first ??= { folder, pkg };
    if (wants === "node" || wants === "bun") return { runner: wants, folder, pkg };
    if (wants ? uses(pkg, wants) : false) return { runner: wants as Runner, folder, pkg };
    if (wants) continue;
    // Globals only: the one the package has, the one its test script names first. Playwright has no globals.
    const test = isObject(pkg.scripts) && typeof pkg.scripts.test === "string" ? pkg.scripts.test : "";
    const has = (["vitest", "jest", "node", "bun"] as const).filter((r) => uses(pkg, r));
    const runner = has.find((r) => test.includes(r)) ?? has[0];
    if (runner) return { runner, folder, pkg };
  }
  // It names its runner, though no package.json lists it (a hoisted or shared install): from its own package.
  return wants ? { runner: wants, folder: first?.folder ?? dirname(path), pkg: first?.pkg ?? null } : null;
}

const regexPath = (p: string) => p.replace(/[^A-Za-z0-9_/-]/g, ".");

async function js(look: Look, path: string, text: string, spec: Spec, windows: boolean): Promise<Raw | null> {
  if (spec.by !== "js") return null;
  const p = await jsProject(look, path, text);
  if (!p) return null;
  const { runner, folder } = p, file = within(folder, path), { names, group } = spec;
  const m = runner === "node" || runner === "bun" ? null : await manager(look, folder);
  // npx, yarn and bunx may hand the words to a second shell, and older ones quote them badly: a path must be plain there.
  if (m && m !== "pnpm" && /[`$"\\]/.test(path)) return null;
  const run = m ? EXEC[m] : [];
  // On Windows the programs are .cmd files, read twice, where `^` and `$` mean something: no anchors.
  const anchored = (names_: readonly string[]) => {
    const body = patternOf(names_.join(" "), windows);
    return windows ? body.replace(/^-/, ".") : `^${body}${group ? " " : "$"}`;
  };
  switch (runner) {
    case "vitest": return { words: [...run, "vitest", "run", file, "-t", anchored(names)], folder };
    case "jest": return { words: [...run, "jest", "--runTestsByPath", file, "-t", anchored(names)], folder };
    // What Playwright matches starts with the file's name and ends with the test's tags. Its line would do too, but that is
    // another one as soon as something is typed above it, and the same command has to stay good for the next run.
    case "playwright": return { words: [...run, "playwright", "test", regexPath(file), "-g", `${patternOf([basename(file), ...names].join(" "), windows).replace(/^-/, ".")}${group ? " " : windows ? "" : "( @.*)?$"}`], folder };
    case "bun": return { words: ["bun", "test", file.startsWith("./") ? file : `./${file}`, "-t", anchored(names)], folder };
    case "node": {
      const tsx = /\.[cm]?tsx?$/.test(path) && ["dependencies", "devDependencies"].some((k) => { const deps = p.pkg?.[k]; return isObject(deps) && "tsx" in deps; });
      // Node matches a test's own name, or a group's; since version 22 also with the groups around it, which only a name that is
      // there twice needs.
      const body = patternOf(spec.alone ? names[names.length - 1] ?? "" : names.join(" "), windows);
      return { words: ["node", ...(tsx ? ["--import", "tsx"] : []), "--test", `--test-name-pattern=${windows ? body : `^${body}$`}`, file], folder };
    }
  }
}

// ------------------------------------------------------------------ Rust

/** The names of the programs a Cargo.toml lists, by their file, and the package's own name. Just enough of TOML for that. */
export function cargoOf(toml: string): { name: string | null; bins: Map<string, string>; examples: Map<string, string>; tests: Map<string, string>; isPackage: boolean } {
  const out = { name: null as string | null, bins: new Map<string, string>(), examples: new Map<string, string>(), tests: new Map<string, string>(), isPackage: false };
  let table = "", name = "", path = "";
  const close = () => {
    const into = table === "[[bin]]" ? out.bins : table === "[[example]]" ? out.examples : table === "[[test]]" ? out.tests : null;
    if (into && name && path) into.set(path, name);
    if (table === "[package]") out.name = name || null;
    name = path = "";
  };
  for (const raw of toml.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) { close(); table = line.replace(/\s*#.*$/, "").replace(/\s/g, ""); if (table === "[package]") out.isPackage = true; continue; }
    const m = /^(name|path)\s*=\s*["']([^"']*)["']/.exec(line);
    if (m?.[1] === "name") name = m[2] ?? "";
    else if (m) path = m[2] ?? "";
  }
  close();
  return out;
}

const CRATE_NAME = /^[A-Za-z0-9_][\w-]*$/;

async function rust(look: Look, path: string, spec: Spec): Promise<Raw | null> {
  let folder: string | null = null, cargo: ReturnType<typeof cargoOf> | null = null;
  for (const up of foldersUp(path)) {
    const text = await look.read(join(up, "Cargo.toml"));
    if (text === null) continue;
    cargo = cargoOf(text);
    if (cargo.isPackage) { folder = up; break; }
  }
  if (folder === null || !cargo) return null;
  const file = folder ? path.slice(folder.length + 1) : path;
  // Which of the package's programs the file belongs to, and what its place adds to the names in it.
  let program: string[] | null, mods: string[] = [];
  const auto = (map: Map<string, string>, flag: string, dir: string): string[] | null => {
    const listed = map.get(file);
    if (listed) return CRATE_NAME.test(listed) ? [flag, listed] : null;
    const m = new RegExp(`^${dir}/([^/]+)(?:/main)?\\.rs$`).exec(file);
    return m?.[1] && CRATE_NAME.test(m[1]) ? [flag, m[1]] : null;
  };
  const listed = cargo.bins.get(file);
  if (listed) program = CRATE_NAME.test(listed) ? ["--bin", listed] : null;
  else if (file === "src/main.rs") program = cargo.name && CRATE_NAME.test(cargo.name) ? ["--bin", cargo.name] : null;
  else if (file.startsWith("src/bin/")) program = auto(cargo.bins, "--bin", "src/bin");
  else if (file.startsWith("examples/")) program = auto(cargo.examples, "--example", "examples");
  else if (file.startsWith("tests/")) program = auto(cargo.tests, "--test", "tests");
  else if (file.startsWith("src/")) {
    program = await look.exists(join(folder, "src/lib.rs")) ? ["--lib"] : ["--bins"];
    if (file !== "src/lib.rs") mods = file.slice(4, -3).split("/").filter((m, i, all) => !(m === "mod" && i === all.length - 1));
  } else program = null;
  if (!program) return null;
  if (spec.by === "rust-main") return program[0] === "--bin" || program[0] === "--example" ? { words: ["cargo", "run", ...program], folder } : null;
  const names = spec.by === "rust" ? [...mods, ...spec.mods, ...(spec.name ? [spec.name] : [])] : mods;
  if (names.some((n) => !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(n))) return null;
  const whole = spec.by === "rust" && spec.name !== null && !spec.loose;
  const filter = names.length ? `${names.join("::")}${whole ? "" : "::"}` : null;
  return { words: ["cargo", "test", ...program, ...(filter ? [filter] : []), ...(whole ? ["--", "--exact"] : [])], folder };
}

// ------------------------------------------------------------------ the others

const PYTHON = ["pytest.ini", "pyproject.toml", "setup.cfg", "tox.ini", "setup.py", "requirements.txt", "uv.lock", "poetry.lock"];
/** The project's own Python: from its lock file's tool, its own environment, or the one on this computer. */
async function pythonOf(look: Look, folder: string, windows: boolean): Promise<string[]> {
  for (const up of foldersUp(join(folder, "x"))) {
    if (await look.exists(join(up, "uv.lock"))) return ["uv", "run", "python"];
    if (await look.exists(join(up, "poetry.lock"))) return ["poetry", "run", "python"];
    for (const env of [".venv", "venv"]) {
      const own = `${env}/${windows ? "Scripts/python.exe" : "bin/python"}`;
      if (!(await look.exists(join(up, own)))) continue;
      const back = folder === up ? "" : "../".repeat(folder.split("/").length - (up ? up.split("/").length : 0));
      return [windows ? `${back}${own}`.replaceAll("/", "\\") : `${back}${own}`];
    }
  }
  return [windows ? "python" : "python3"];
}
async function python(look: Look, path: string, spec: Spec, windows: boolean): Promise<Raw | null> {
  if (spec.by !== "python") return null;
  const folder = (await nearest(look, path, PYTHON))?.folder ?? "";
  return { words: [...(await pythonOf(look, folder, windows)), "-m", "pytest", [within(folder, path), ...spec.parts].join("::")], folder };
}

async function go(look: Look, path: string, spec: Spec, windows: boolean): Promise<Raw | null> {
  const at = spec.by === "go" ? await nearest(look, path, ["go.mod"]) : null;
  if (!at || spec.by !== "go") return null;
  const dir = dirname(at.folder ? path.slice(at.folder.length + 1) : path);
  return { words: ["go", "test", "-run", windows ? spec.name : `^${spec.name}$`, dir ? `./${dir}` : "."], folder: at.folder };
}

/** How to run `target` of the file at `path`, or null when it is not known, or can't be typed safely. */
export async function planFor(look: Look, path: string, kind: RunKind, text: string, target: Pick<Target, "spec" | "name" | "what">, windows = false): Promise<Runnable | null> {
  const { spec, what } = target, folder = dirname(path), name = basename(path);
  let raw: Raw | null = null;
  if (kind === "js") raw = await js(look, path, text, spec, windows);
  else if (kind === "rust") raw = await rust(look, path, spec);
  else if (kind === "python") raw = await python(look, path, spec, windows);
  else if (kind === "go") raw = await go(look, path, spec, windows);
  else if (spec.by === "npm") {
    const m = await manager(look, folder);
    // As the list writes it (Terminal's projectCommands.ts), so it is one command to both. `bun test` is Bun's own test runner.
    raw = /^[-/]/.test(spec.name) ? null : { words: spec.name === "test" && m !== "bun" ? [m, "test"] : [m, "run", spec.name], folder };
  }
  else if (spec.by === "make") raw = { words: ["make", ...(/^(?:GNUm|[Mm])akefile$/.test(name) ? [] : ["-f", within(folder, path)]), spec.name], folder };
  else if (spec.by === "just") raw = { words: ["just", ...(/^\.?justfile$/i.test(name) ? [] : ["-f", within(folder, path)]), spec.name], folder };
  if (!raw) return null;
  // The folder is typed too when Terminal goes there.
  const command = commandLine(raw.words, windows);
  if (command === null || commandLine([raw.folder || "."], windows) === null) return null;
  return { name: target.name, command, folder: raw.folder, kind: what === "test" || what === "group" ? "test" : spec.by === "npm" ? "script" : spec.by === "make" ? "make" : "file" };
}
