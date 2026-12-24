// Tidy a file the way your project does (Labs, `labsFormat`): which formatter a project uses, read from its own files, and how
// each one is asked for one file's text. Reading only: nothing here runs, and no view, SDK or clock is imported.
//
// Folder by folder upwards from the file, the first folder that says something wins, as the tools themselves look. In one folder
// a settings file says more than a name in a list of packages.
import { basename, dirname, extname, join } from "../paths";

export type ToolId = "prettier" | "biome" | "dprint" | "deno" | "rustfmt" | "goimports" | "gofmt" | "ruff" | "black" | "clang-format" | "shfmt" | "stylua" | "terraform" | "tofu";

/** Each program is also in the manifest's list (`host.process` `commands`); test/projectformat.test.ts holds the two together. */
export const TOOL_NAME: Record<ToolId, string> = {
  prettier: "Prettier", biome: "Biome", dprint: "dprint", deno: "deno fmt", rustfmt: "rustfmt", goimports: "goimports", gofmt: "gofmt",
  ruff: "Ruff", black: "Black", "clang-format": "clang-format", shfmt: "shfmt", stylua: "StyLua", terraform: "terraform fmt", tofu: "tofu fmt",
};

/** Settings of these can hold code, or name a program to run: Prettier's are often a script, and a Rust project can name its own toolchain. */
export const RUNS_SETTINGS: ReadonlySet<ToolId> = new Set(["prettier", "rustfmt"]);

export interface Chosen {
  tool: ToolId;
  /** The folder whose files said so, where the tool is started ("" is the workspace folder). */
  root: string;
  /** The file that said so, from the workspace folder; null when the language brings its own formatter. */
  from: string | null;
  /** Rust only: the edition its Cargo.toml names. */
  edition?: string;
  /** A package manager of the project, from its lock file. */
  manager?: "npm" | "pnpm" | "yarn" | "bun" | "uv";
  /** The project's list of packages names it, so installing those brings it. */
  listed?: boolean;
}

const JS = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"], JSONS = ["json", "jsonc"], CSS = ["css", "scss", "less"], MD = ["md", "markdown"], YAML = ["yml", "yaml"], HTML = ["html", "htm", "vue"], GQL = ["graphql", "gql"];
const SHELL = ["sh", "bash", "ksh", "bats"], PY = ["py", "pyi"], TF = ["tf", "tfvars", "hcl"];
const PRETTIER = new Set([...JS, ...JSONS, "json5", ...CSS, ...MD, "mdx", ...YAML, ...HTML, "hbs", ...GQL]);
const BIOME = new Set([...JS, ...JSONS, "css", ...GQL]);
const DENO = new Set([...JS, ...JSONS, ...CSS, ...MD, ...YAML, "html", "htm"]);
/** What deno wants to hear for an ending it does not know. */
const DENO_CALLS: Readonly<Record<string, string>> = { htm: "html", markdown: "md" };
const CLANG = new Set(["c", "h", "cc", "cpp", "cxx", "c++", "hh", "hpp", "hxx", "ipp", "m", "mm", "proto", "cs", "java"]);
/** Plugins of Prettier and dprint that bring more kinds of file, by a part of their name. */
const PRETTIER_PLUGINS: readonly (readonly [part: string, ext: string])[] = [["svelte", "svelte"], ["astro", "astro"], ["toml", "toml"], ["prettier/plugin-php", "php"], ["prettier/plugin-xml", "xml"], ["prettier/plugin-ruby", "rb"], ["prisma", "prisma"], ["plugin-sh", "sh"], ["plugin-sql", "sql"], ["plugin-java", "java"], ["plugin-solidity", "sol"]];
const DPRINT_PLUGINS: readonly (readonly [part: string, exts: readonly string[]])[] = [["typescript", JS], ["json", JSONS], ["markdown", MD], ["toml", ["toml"]], ["malva", CSS], ["markup_fmt", [...HTML, "svelte", "astro"]], ["pretty_yaml", YAML], ["pretty_graphql", GQL], ["biome", [...BIOME]], ["ruff", PY], ["prettier", [...PRETTIER]]];

const PRETTIER_FILES = /^(?:\.prettierrc(?:\.(?:json5?|ya?ml|toml|[cm]?[jt]s))?|prettier\.config\.[cm]?[jt]s)$/;
const MANAGERS: readonly (readonly [string, NonNullable<Chosen["manager"]>])[] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]];

/** The kinds of file any of these tools could be for: for the rest no folder is looked at. */
export function mayFormat(path: string): boolean {
  const e = extname(basename(path));
  return PRETTIER.has(e) || CLANG.has(e) || [...SHELL, ...PY, ...TF, "rs", "go", "lua", "luau", "toml"].includes(e) || PRETTIER_PLUGINS.some(([, x]) => x === e);
}

/** What the search needs of the disk: the names in a folder, and a file's text (null: it could not be read, or is too long). */
export interface Look { names(folder: string): Promise<readonly string[]>; read(path: string): Promise<string | null> }

/** One folder's word for one tool: 3 its settings name the formatter, 2 it has settings, 1 it is only in a list of packages. */
interface Word { tool: ToolId; file: string; says: 1 | 2 | 3; listed?: boolean }

interface PackageJson { prettier?: unknown; scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
const packageJson = (text: string | null): PackageJson | null => {
  if (!text) return null;
  try { const v: unknown = JSON.parse(text.replace(/^\uFEFF/, "")); return v && typeof v === "object" && !Array.isArray(v) ? (v as PackageJson) : null; } catch { return null; }
};
const packagesOf = (p: PackageJson | null): string[] => Object.keys({ ...(typeof p?.dependencies === "object" ? p.dependencies : {}), ...(typeof p?.devDependencies === "object" ? p.devDependencies : {}) });
const section = (text: string | null, name: string): boolean => !!text && new RegExp(`^\\s*\\[+\\s*${name.replace(/\./g, "\\s*\\.\\s*")}\\s*(?:\\.[^\\]]*)?\\]`, "m").test(text);

/** What one folder says about a file with the ending `ext`. */
async function wordsOf(folder: string, ext: string, look: Look): Promise<Word[]> {
  const names = new Set(await look.names(folder)), out: Word[] = [];
  const read = (name: string) => (names.has(name) ? look.read(join(folder, name)) : Promise.resolve(null));
  const first = (...of: string[]) => of.find((n) => names.has(n));
  const web = PRETTIER.has(ext) || PRETTIER_PLUGINS.some(([, x]) => x === ext);
  if (web || PY.includes(ext)) {
    const dprint = first("dprint.json", "dprint.jsonc", ".dprint.json", ".dprint.jsonc");
    if (dprint) {
      const plugins = [...((await read(dprint))?.matchAll(/"([^"]+)\.(?:wasm|json)(?:@[^"]*)?"/g) ?? [])].map((m) => m[1] ?? "");
      if (DPRINT_PLUGINS.some(([part, exts]) => exts.includes(ext) && plugins.some((p) => p.includes(part)))) out.push({ tool: "dprint", file: dprint, says: 2 });
    }
  }
  if (web) {
    const pkg = packageJson(await read("package.json")), packages = packagesOf(pkg);
    const biome = first("biome.json", "biome.jsonc", ".biome.json", ".biome.jsonc"), biomeText = biome ? await read(biome) : null;
    const biomeOff = !!biomeText && /"formatter"\s*:\s*\{[^{}]*"enabled"\s*:\s*false/.test(biomeText), hasBiome = packages.includes("@biomejs/biome");
    if (BIOME.has(ext) && !biomeOff && (biome || hasBiome)) out.push({ tool: "biome", file: biome ?? "package.json", says: biome ? 2 : 1, listed: hasBiome });
    const conf = [...names].find((n) => PRETTIER_FILES.test(n)), listed = packages.includes("prettier");
    if (PRETTIER.has(ext) || PRETTIER_PLUGINS.some(([part, x]) => x === ext && packages.some((p) => p.includes(part)))) {
      if (conf || pkg?.prettier) out.push({ tool: "prettier", file: conf ?? "package.json", says: 2, listed });
      else if (listed) out.push({ tool: "prettier", file: "package.json", says: 1, listed });
    }
    const deno = first("deno.json", "deno.jsonc");
    if (deno && DENO.has(ext)) out.push({ tool: "deno", file: deno, says: /"fmt"\s*:/.test((await read(deno)) ?? "") ? 2 : 1 });
    // Two with settings side by side: the project's own "format" command says which one lays out the text.
    const command = Object.entries(pkg?.scripts ?? {}).filter(([n, c]) => /^(?:format|fmt|prettier|pretty)\b/i.test(n) && typeof c === "string").map(([, c]) => c as string).join("\n");
    if (command) for (const w of out) if (command.includes(w.tool) && !out.some((o) => o !== w && command.includes(o.tool))) w.says = 3;
  }
  if (PY.includes(ext)) {
    const project = await read("pyproject.toml"), ruffFile = first("ruff.toml", ".ruff.toml"), ruffText = ruffFile ? await read(ruffFile) : null;
    const named = (tool: string) => !!project && new RegExp(`["']${tool}(?=["'\\s<>=~![;])|^\\s*${tool}\\s*=`, "m").test(project);
    if (section(ruffText, "format") || section(project, "tool.ruff.format")) out.push({ tool: "ruff", file: section(ruffText, "format") ? (ruffFile ?? "") : "pyproject.toml", says: 3, listed: named("ruff") });
    // A project with settings for both checks with Ruff and lays out with Black, so Black stands first.
    if (section(project, "tool.black")) out.push({ tool: "black", file: "pyproject.toml", says: 2, listed: named("black") });
    if (ruffFile || section(project, "tool.ruff")) out.push({ tool: "ruff", file: ruffFile ?? "pyproject.toml", says: 2, listed: named("ruff") });
    for (const tool of ["black", "ruff"] as const) if (named(tool)) out.push({ tool, file: "pyproject.toml", says: 1, listed: true });
  }
  if (ext === "rs") { const f = first("rustfmt.toml", ".rustfmt.toml", "Cargo.toml"); if (f) out.push({ tool: "rustfmt", file: f, says: 2 }); }
  if (ext === "go") {
    const lint = first(".golangci.yml", ".golangci.yaml"), text = lint ? await read(lint) : null, imports = !!text && /^\s*-\s*goimports\b/m.test(text);
    const f = imports ? lint : first("go.mod", "go.work");
    if (f) out.push({ tool: imports ? "goimports" : "gofmt", file: f, says: 2 });
  }
  if (CLANG.has(ext)) { const f = first(".clang-format", "_clang-format"); if (f) out.push({ tool: "clang-format", file: f, says: 2 }); }
  if (SHELL.includes(ext)) {
    const text = await read(".editorconfig");
    if (text && (/^\s*\[[^\n]*\b(?:sh|bash|bats|ksh)\b[^\n]*\]/m.test(text) || /^\s*(?:shell_variant|switch_case_indent|binary_next_line|space_redirects|function_next_line)\s*=/m.test(text))) out.push({ tool: "shfmt", file: ".editorconfig", says: 2 });
  }
  if (ext === "lua" || ext === "luau") { const f = first("stylua.toml", ".stylua.toml"); if (f) out.push({ tool: "stylua", file: f, says: 2 }); }
  if (TF.includes(ext) && names.has(".terraform.lock.hcl")) out.push({ tool: /registry\.opentofu\.org/.test((await read(".terraform.lock.hcl")) ?? "") ? "tofu" : "terraform", file: ".terraform.lock.hcl", says: 2 });
  return out;
}

/** The edition for a Rust file: its package's, or the one its workspace gives to its packages. */
export async function editionOf(folder: string, look: Look): Promise<string> {
  let theirs = false;
  for (let dir = folder; ; dir = dirname(dir)) {
    const text = await look.read(join(dir, "Cargo.toml")).catch(() => null);
    if (text) {
      const parts = text.split(/^\s*(?=\[)/m), under = (head: RegExp) => parts.find((p) => head.test(p));
      const shared = /^\s*edition\s*=\s*["'](\d{4})["']/m.exec(under(/^\[workspace\.package\]/) ?? "")?.[1], pack = under(/^\[package\]/);
      if (pack && !theirs) {
        const own = /^\s*edition\s*=\s*["'](\d{4})["']/m.exec(pack)?.[1];
        if (own) return own;
        if (!/^\s*edition(?:\s*\.\s*workspace\s*=\s*true|\s*=\s*\{)/m.test(pack)) return "2015"; // what cargo takes when none is named
        theirs = true;
      }
      if (shared) return shared;
      if (/^\[workspace\]/m.test(text)) return theirs ? "2015" : "2021";
    }
    if (!dir) return "2021";
  }
}

/** The formatter this project uses for `path`, or null when its files name none. */
export async function toolFor(path: string, look: Look): Promise<Chosen | null> {
  const ext = extname(basename(path));
  if (!mayFormat(path)) return null;
  // A file inside installed packages is not the project's to lay out.
  if (path.split("/").includes("node_modules")) return null;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const words = await wordsOf(dir, ext, look);
    const best = words.reduce<Word | null>((a, b) => (!a || b.says > a.says ? b : a), null);
    if (best) {
      const chosen: Chosen = { tool: best.tool, root: dir, from: join(dir, best.file), ...(best.listed ? { listed: true } : {}) };
      if (best.tool === "rustfmt") chosen.edition = await editionOf(dir, look);
      if (["prettier", "biome", "dprint", "ruff", "black"].includes(best.tool)) { const manager = await managerOf(dir, PY.includes(ext) && best.tool !== "dprint", look); if (manager) chosen.manager = manager; }
      return chosen;
    }
    if (!dir) break;
  }
  // These two languages come with one way to lay a file out, whether or not the project says so.
  const dir = dirname(path);
  if (ext === "go") return { tool: "gofmt", root: dir, from: null };
  if (ext === "tf" || ext === "tfvars") return { tool: "terraform", root: dir, from: null };
  return null;
}

async function managerOf(folder: string, python: boolean, look: Look): Promise<Chosen["manager"]> {
  for (let dir = folder; ; dir = dirname(dir)) {
    const names = new Set(await look.names(dir).catch((): string[] => []));
    if (python) { if (names.has("uv.lock")) return "uv"; } else { const hit = MANAGERS.find(([f]) => names.has(f)); if (hit) return hit[1]; }
    if (!dir) return undefined;
  }
}

/** "Prettier, from package.json". */
export const whyWords = (c: Chosen): string => (c.from ? `from ${c.from}` : c.tool === "gofmt" ? "Go's own" : "Terraform's own");

/** The file as the tool is told it, from the folder it is started in. A name that begins with a dash would read as an option. */
export function nameFor(c: Chosen, path: string): string {
  const rel = c.root ? path.slice(c.root.length + 1) : path;
  return rel.startsWith("-") ? `./${rel}` : rel;
}

/** What to hand the program so that it reads the text from its input and writes it, laid out, to its output. */
export function argsFor(c: Chosen, path: string): string[] {
  const file = nameFor(c, path);
  switch (c.tool) {
    case "prettier": return ["--stdin-filepath", file];
    case "biome": return ["format", `--stdin-file-path=${file}`];
    case "dprint": return ["fmt", "--stdin", file];
    case "deno": return ["fmt", "--ext", DENO_CALLS[extname(basename(path))] ?? extname(basename(path)), "-"];
    case "rustfmt": return ["--edition", c.edition ?? "2021"];
    case "goimports": return ["-srcdir", file];
    case "gofmt": return [];
    case "ruff": return ["format", "--stdin-filename", file, "-"];
    case "black": return ["--stdin-filename", file, "-"];
    case "clang-format": return [`--assume-filename=${file}`];
    case "shfmt": return ["--filename", file];
    case "stylua": return ["--search-parent-directories", "--stdin-filepath", file, "-"];
    case "terraform": case "tofu": return ["fmt", "-"];
  }
}

/** The line a person would type for the same thing. Only for reading: what runs is a program and its arguments, never a line. */
export const commandLine = (program: string, args: readonly string[]): string => [program, ...args].map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(" ");

/** One line that adds a missing tool, to run in a terminal; `code` says whether it is a command or a sentence. */
export function howToAdd(c: Chosen, on: "mac" | "windows" | "linux"): { line: string; code: boolean } {
  const cmd = (line: string) => ({ line, code: true }), say = (line: string) => ({ line, code: false });
  const web = (name: string) => {
    if (c.listed) return cmd(`${c.manager && c.manager !== "uv" ? c.manager : "npm"} install`);
    return cmd({ pnpm: `pnpm add -D ${name}`, yarn: `yarn add -D ${name}`, bun: `bun add -d ${name}` }[c.manager as string] ?? `npm install --save-dev ${name}`);
  };
  switch (c.tool) {
    case "prettier": return web("prettier");
    case "biome": return web("@biomejs/biome");
    case "dprint": return web("dprint");
    case "ruff": case "black": return cmd(c.manager === "uv" ? (c.listed ? "uv sync" : `uv add --dev ${c.tool}`) : `pip install ${c.tool}`);
    case "rustfmt": return cmd("rustup component add rustfmt");
    case "goimports": return cmd("go install golang.org/x/tools/cmd/goimports@latest");
    case "clang-format": return cmd({ mac: "brew install clang-format", windows: "winget install LLVM.LLVM", linux: "sudo apt install clang-format" }[on]);
    case "shfmt": return cmd({ mac: "brew install shfmt", windows: "winget install mvdan.shfmt", linux: "sudo apt install shfmt" }[on]);
    case "stylua": return cmd(on === "mac" ? "brew install stylua" : "cargo install stylua");
    case "gofmt": return say("It comes with Go: install Go to use it.");
    case "deno": return say("It comes with Deno: install Deno to use it.");
    case "terraform": return say("It comes with Terraform: install Terraform to use it.");
    case "tofu": return say("It comes with OpenTofu: install OpenTofu to use it.");
  }
}
