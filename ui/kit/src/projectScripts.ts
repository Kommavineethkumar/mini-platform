// What a project can run, read from its own files: package.json, Makefile, justfile, Cargo.toml, pyproject.toml, tox.ini, noxfile.py,
// deno.json, composer.json, go.mod and Rakefile. Terminal lists them ("Run a script") and the Editor offers the one on the caret's
// line, so both read them by the same rules. Pure and self-contained: text in, a list out, nothing is ever run here. Import it as
// "@mini/kit/src/projectScripts" from a lazy module, so an app that does not use it does not carry it (it is not in index.ts).
//
// The files come from other people, so a name is data: one with a control or a misleading character is dropped, any other odd one is
// quoted, and one that a tool would read as an option is left out.

export interface ProjectScript {
  /** As the project calls it: "typecheck", "build", "cargo test". */
  name: string;
  /** The exact line for the shell. */
  command: string;
  /** The file it comes from, by name ("package.json"). */
  file: string;
  /** Where it is written there, from 1. */
  line: number;
  /** What the project says about it, else what it stands for. Never needed to run it. */
  about?: string;
  /** What it runs itself, its steps in one line, where the file says so. For telling what it does, not for showing. */
  does?: string;
  /** What has to be typed after the command before it can run ("target version"). */
  needs?: string;
  /** npm runs it by itself around another one (`pretest`, `posttest`). */
  hook?: boolean;
  /** The tool finds its file from a folder further down too, so it can be run from there. */
  below: boolean;
}

/** One word for the shell, or null when it can't be written safely there. */
export type Quote = (word: string) => string | null;

/** A folder as far as this needs it: what it holds, and the text of the files worth reading (`PROJECT_FILES`), by name. */
export interface ProjectFolder {
  /** Names in the folder. `src/main.rs` may be named too: it tells a program from a library. */
  names: readonly string[];
  texts: Readonly<Record<string, string>>;
}

export type NodeManager = "npm" | "pnpm" | "yarn" | "bun";

export interface ReadOptions {
  quote?: Quote;
  /** What runs package.json's scripts, when the folder itself does not say (it is said at the top of a monorepo). */
  manager?: NodeManager;
}

const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"]; // the order make looks in: it reads the first one only
const JUSTFILES = ["justfile", "Justfile", ".justfile"];
export const PROJECT_FILES: readonly string[] = [
  "package.json", "deno.json", "deno.jsonc", ...MAKEFILES, ...JUSTFILES, "Cargo.toml", ".cargo/config.toml", "pyproject.toml", "tox.ini", "noxfile.py",
  "composer.json", "go.mod", "Rakefile",
];
/** Files longer than this are not a project's list of scripts. */
export const PROJECT_FILE_MAX = 512 * 1024;
const MAX_SCRIPTS = 300, MAX_NAME = 200, MAX_COMMAND = 2000, MAX_ABOUT = 200, MAX_DOES = 2000;

/** Control characters, and those that make a line read as something else: direction overrides, zero-width and tag characters. */
const ODD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/u;
const ODD_ALL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]+/gu;

/** For sh, bash, zsh and ksh: in single quotes nothing is special, and a ' is closed, escaped and opened again. */
export const quoteWord: Quote = (word) => (!word || ODD.test(word) ? null : /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) && !word.startsWith("=") ? word : `'${word.replace(/'/g, `'\\''`)}'`);

const plain = (text: string): string | undefined => {
  const t = text.replace(ODD_ALL, " ").replace(/\s+/g, " ").trim();
  return t ? (t.length > MAX_ABOUT ? `${t.slice(0, MAX_ABOUT - 1)}…` : t) : undefined;
};
const linesOf = (text: string): string[] => text.split(/\r\n|\n|\r/);

// ------------------------------------------------------------------ JSON, with where each key stands

type Json = { at: "text"; text: string } | { at: "list"; items: Json[] } | { at: "map"; entries: { key: string; line: number; value: Json }[] } | { at: "other" };

/** JSON as deno.jsonc allows it (comments, a last comma), with the line of every key. Null when it is broken. */
function readJson(src: string): Json | null {
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0, line = 1;
  const fail = (): never => { throw new SyntaxError(); };
  const space = () => {
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "\n") line++;
      else if (c === "/" && src[i + 1] === "/") { while (i + 1 < src.length && src[i + 1] !== "\n") i++; }
      else if (c === "/" && src[i + 1] === "*") {
        const end = src.indexOf("*/", i + 2);
        if (end < 0) fail();
        for (; i < end + 1; i++) if (src[i] === "\n") line++;
      } else if (c !== " " && c !== "\t" && c !== "\r") return;
    }
  };
  const string = (): string => {
    const from = i++;
    for (; src[i] !== '"'; i++) { if (i >= src.length || src[i] === "\n") fail(); if (src[i] === "\\") i++; }
    return JSON.parse(src.slice(from, ++i)) as string;
  };
  const value = (deep: number): Json => {
    if (deep > 60) fail();
    space();
    const c = src[i];
    if (c === '"') return { at: "text", text: string() };
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]", entries: { key: string; line: number; value: Json }[] = [], items: Json[] = [];
      i++;
      for (;;) {
        space();
        if (src[i] === close) { i++; break; }
        if (c === "{") {
          if (src[i] !== '"') fail();
          const at = line, key = string();
          space();
          if (src[i++] !== ":") fail();
          entries.push({ key, line: at, value: value(deep + 1) });
        } else items.push(value(deep + 1));
        space();
        if (src[i] === ",") i++; else if (src[i] !== close) fail();
      }
      return c === "{" ? { at: "map", entries } : { at: "list", items };
    }
    const word = /^[-+\w.]+/.exec(src.slice(i, i + 64))?.[0];
    if (!word) fail();
    else i += word.length;
    return { at: "other" };
  };
  try { const v = value(0); space(); return i < src.length ? null : v; } catch { return null; }
}
const inside = (v: Json | null | undefined, key: string): Json | undefined => (v?.at === "map" ? v.entries.filter((e) => e.key === key).pop()?.value : undefined); // written twice, the last one counts
const entriesOf = (v: Json | undefined) => {
  if (v?.at !== "map") return [];
  const last = new Map(v.entries.map((e) => [e.key, e]));
  return v.entries.filter((e) => last.get(e.key) === e);
};
const textOf = (v: Json | undefined): string | undefined => (v?.at === "text" ? v.text : v?.at === "list" ? v.items.map(textOf).filter(Boolean).join(", then ") || undefined : undefined);

// ------------------------------------------------------------------ TOML and INI, as far as names go

interface Row { section: string; key: string; value: string; line: number }
const bare = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, "$2");
/** `[a.b]` and `key = value` rows; a value over several lines is read to its end. Section and key names lose their quotes. */
function readToml(text: string): { rows: Row[]; sections: Map<string, number> } {
  const rows: Row[] = [], sections = new Map<string, number>(), all = linesOf(text);
  let section = "";
  for (let n = 0; n < all.length; n++) {
    const l = (all[n] ?? "").trim();
    const head = /^\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(l);
    if (head) { section = (head[1] ?? "").split(".").map(bare).join("."); if (!sections.has(section)) sections.set(section, n + 1); continue; }
    const pair = /^("[^"]*"|'[^']*'|[\w.-]+)\s*=\s*(.*)$/.exec(l);
    if (!pair) continue;
    const line = n + 1;
    let value = pair[2] ?? "";
    const long = /^("""|''')/.exec(value)?.[1];
    if (long) { while (value.indexOf(long, 3) < 0 && n + 1 < all.length) value += `\n${all[++n]}`; value = value.slice(3, Math.max(3, value.indexOf(long, 3))); }
    else if (value.startsWith("[")) while (!/\]\s*(?:#.*)?$/.test(value) && n + 1 < all.length) value += ` ${(all[++n] ?? "").trim()}`;
    rows.push({ section, key: bare(pair[1] ?? ""), value, line });
  }
  return { rows, sections };
}
/** What a TOML value says, for the eye only: a string without its quotes, a list as words. */
const said = (value: string): string => {
  const words = [...value.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
  return value.startsWith("[") ? words.join(" ") : /^["']/.test(value) ? words[0] ?? "" : value.replace(/\s+#.*$/, "");
};

// ------------------------------------------------------------------ what runs package.json's scripts

const LOCKS: readonly (readonly [string, NodeManager])[] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"]];

/** What a folder says about it: package.json's `packageManager`, else its lock file. */
export function nodeManagerOf(names: readonly string[], packageJson?: string): NodeManager | undefined {
  const field = packageJson && packageJson.length <= PROJECT_FILE_MAX ? textOf(inside(readJson(packageJson), "packageManager")) : undefined;
  const named = /^(npm|pnpm|yarn|bun)(?:@|$)/.exec(field ?? "")?.[1] as NodeManager | undefined;
  return named ?? LOCKS.find(([file]) => names.includes(file))?.[1];
}

/** `rel` and the folders above it, up to the workspace folder (""): "a/b" gives "a/b", "a", "". */
export function foldersUp(rel: string): string[] {
  const parts = rel.split("/").filter(Boolean);
  return parts.map((_, n) => parts.slice(0, parts.length - n).join("/")).concat("");
}

// ------------------------------------------------------------------ the files

/** The steps of a target or a recipe, in one line, without the marks that keep them quiet. */
const stepped = (was: string | undefined, step: string): string => { const s = step.trim().replace(/^[@+-]+\s*/, "").replace(/\s+/g, " "); return !s ? was ?? "" : `${was ? `${was} && ` : ""}${s}`.slice(0, MAX_DOES); };

/** What a file gives before its name and command are checked. `words`: the command, the odd ones still to be quoted. */
interface Found { name: string; words: readonly string[]; line: number; about?: string; does?: string; needs?: string; hook?: boolean }

function fromPackage(text: string, manager: NodeManager): Found[] {
  const all = entriesOf(inside(readJson(text), "scripts"));
  const names = new Set(all.map((e) => e.key));
  return all.flatMap(({ key, line, value }) => {
    if (value.at !== "text" || !value.text.trim() || key.startsWith("//")) return []; // "//build": "a remark"
    const around = /^(?:pre|post)(.+)$/.exec(key)?.[1];
    return [{ name: key, words: [manager, "run", key], line, about: value.text, does: value.text, ...(around && names.has(around) ? { hook: true } : {}) }];
  });
}

const fromDeno = (text: string): Found[] => entriesOf(inside(readJson(text), "tasks")).flatMap(({ key, line, value }) => {
  const does = textOf(value) ?? textOf(inside(value, "command")), about = textOf(value) ?? textOf(inside(value, "description")) ?? does;
  return value.at === "text" || value.at === "map" ? [{ name: key, words: ["deno", "task", key], line, about, does }] : [];
});

/** Composer runs these itself when something happens, and most make no sense by hand. */
const COMPOSER_EVENT = /^(?:pre|post)-(?:install|update|status|archive|autoload|root|create|package|operations|file|command|pool|dependencies)|^init$|^command$/;
function fromComposer(text: string): Found[] {
  const json = readJson(text), told = inside(json, "scripts-descriptions");
  return entriesOf(inside(json, "scripts")).flatMap(({ key, line, value }) =>
    COMPOSER_EVENT.test(key) || !textOf(value) ? [] : [{ name: key, words: ["composer", "run-script", key], line, about: textOf(inside(told, key)) ?? textOf(value), does: textOf(value) }]);
}

const MAKE_WORD = /^(?:-?include|sinclude|ifeq|ifneq|ifdef|ifndef|else|endif|export|unexport|override|undefine|vpath|private)(?:[\s(]|$)/;
function fromMake(text: string): Found[] {
  const all = linesOf(text), out = new Map<string, Found & { file: boolean }>(), phony = new Set<string>();
  let help = "", inDefine = false, now: Found[] = [];
  for (let n = 0; n < all.length; n++) {
    const at = n + 1;
    let l = all[n] ?? "";
    while (/(?:^|[^\\])(?:\\\\)*\\$/.test(l) && n + 1 < all.length) l = `${l.slice(0, -1)} ${(all[++n] ?? "").trim()}`;
    if (/^\s*(?:override\s+)?define\b/.test(l)) { inDefine = true; continue; }
    if (inDefine) { if (/^\s*endef\b/.test(l)) inDefine = false; continue; }
    if (/^##/.test(l)) { help = l.replace(/^#+/, "").trim(); continue; }
    const over = help;
    if (/^\.PHONY\s*:/.test(l)) { for (const t of l.replace(/^[^:]*:/, "").replace(/#.*$/, "").split(/\s+/)) if (t) phony.add(t); continue; } // a remark over .PHONY is about the target under it
    help = "";
    if (l.startsWith("\t")) { for (const t of now) t.does = stepped(t.does, l); continue; }
    if (!l || /^[\s#]/.test(l) || MAKE_WORD.test(l)) continue;
    now = [];
    const code = l.replace(/(^|[^\\])#.*$/, "$1");
    // A colon that is not part of `:=`, `::=` or `:::=`, with no `=` before it.
    const rule = /^([^:=]+?)\s*(::?)(?!:*=)(.*)$/.exec(code);
    if (!rule || /[$%]/.test(rule[1] ?? "")) continue;
    if (/^\s*(?:(?:export|override|private)\s+)*[\w.-]+\s*(?::{1,3}|[+?!])?=/.test(rule[3] ?? "")) continue; // `debug: CFLAGS = -g` only sets a value
    const own = /(?:^|[^#])##+\s*(.+)$/.exec(l)?.[1] ?? over;
    for (const name of (rule[1] ?? "").trim().split(/\s+/)) {
      if (name.startsWith(".") || name === "&") continue;
      const had = out.get(name);
      if (had) { had.about ??= own || undefined; now.push(had); continue; }
      // A target with a / or a . is a file make builds, unless the Makefile says otherwise.
      const target = { name, words: ["make", name], line: at, about: own || undefined, file: /[/.]/.test(name) && !own };
      out.set(name, target);
      now.push(target);
    }
    // `target: needs ; step`
    const step = /;(.*)$/.exec(rule[3] ?? "")?.[1];
    if (step) for (const t of now) t.does = stepped(t.does, step);
  }
  return [...out.values()].filter((t) => !t.file || phony.has(t.name)).map(({ file: _, ...t }) => t);
}

/** A recipe's parameters that have no value of their own, or null when the line is not the head of a recipe. */
function justNeeds(rest: string): string | null {
  const needs: string[] = [];
  let i = 0;
  const skipText = () => { const q = rest[i] ?? ""; for (i++; i < rest.length && rest[i] !== q; i++) if (q === '"' && rest[i] === "\\") i++; i++; };
  while (i < rest.length) {
    if (/\s/.test(rest[i] ?? "")) { i++; continue; }
    if (rest[i] === ":") return rest[i + 1] === "=" ? null : needs.join(" ");
    const m = /^([*+$]*)([A-Za-z_][\w-]*)/.exec(rest.slice(i));
    if (!m) return null;
    i += m[0].length;
    if (rest[i] !== "=") { if (!m[1]?.includes("*")) needs.push(m[2] ?? ""); continue; }
    i++;
    // Its value: up to the next space or colon that is not in quotes or brackets.
    for (let deep = 0; i < rest.length;) {
      const c = rest[i] ?? "";
      if (/["'`]/.test(c)) { skipText(); continue; }
      if (!deep && /[\s:]/.test(c)) break;
      deep += c === "(" ? 1 : c === ")" ? -1 : 0;
      i++;
    }
  }
  return null;
}
function fromJust(text: string): Found[] {
  const out: Found[] = [];
  let about = "", hidden = false, now: Found | undefined;
  for (const [n, l] of linesOf(text).entries()) {
    if (/^\s+\S/.test(l)) { if (now) now.does = stepped(now.does, l); continue; }
    if (!l.trim()) { about = ""; hidden = false; continue; }
    now = undefined;
    if (/^#(?!!)/.test(l)) { about = l.slice(1).trim(); continue; }
    if (/^\[/.test(l)) {
      if (/\bprivate\b/.test(l)) hidden = true;
      about = /\bdoc\(\s*(["'])(.*?)\1\s*\)/.exec(l)?.[2] ?? about;
      continue;
    }
    const m = /^@?([A-Za-z_][\w-]*)(.*)$/.exec(l);
    const needs = m && !/^(?:alias|set|export|import|mod)\s/.test(l) ? justNeeds(m[2] ?? "") : null;
    const name = m?.[1] ?? "";
    if (needs !== null && !hidden && !name.startsWith("_")) { now = { name, words: ["just", name], line: n + 1, about: about || undefined, ...(needs ? { needs } : {}) }; out.push(now); }
    about = ""; hidden = false;
  }
  return out;
}

function fromCargo(text: string, names: readonly string[]): Found[] {
  const { rows, sections } = readToml(text);
  const crate = sections.get("package");
  if (!crate && !sections.has("workspace")) return [];
  const line = crate ?? sections.get("workspace") ?? 1;
  const bins = rows.filter((r) => r.section === "bin" && r.key === "name");
  const start = rows.find((r) => r.section === "package" && r.key === "default-run");
  const run: Found[] = start || (names.includes("src/main.rs") && !bins.length)
    ? [{ name: "run", words: ["cargo", "run"], line: start?.line ?? line, about: start ? `Start ${said(start.value)}` : "Start the program" }] : [];
  return [
    ...run, ...bins.map((b) => { const name = said(b.value); return { name: `run ${name}`, words: ["cargo", "run", "--bin", name], line: b.line, about: `Start ${name}` }; }),
    { name: "test", words: ["cargo", "test"], line, about: "Run the tests" },
    { name: "check", words: ["cargo", "check"], line, about: "See whether it compiles" },
    { name: "build", words: ["cargo", "build"], line, about: "Build it" },
    { name: "clippy", words: ["cargo", "clippy"], line, about: "Look for common mistakes" },
  ];
}
const fromCargoAliases = (text: string): Found[] => readToml(text).rows.filter((r) => r.section === "alias").map((r) => ({ name: r.key, words: ["cargo", r.key], line: r.line, about: `cargo ${said(r.value)}` }));

/** What starts a program inside the project's own Python: the tool whose lock file is there. */
const pythonWith = (names: readonly string[]): string[] => (names.includes("uv.lock") ? ["uv", "run"] : names.includes("poetry.lock") ? ["poetry", "run"] : names.includes("pdm.lock") ? ["pdm", "run"] : []);
function fromPyproject(text: string, names: readonly string[]): Found[] {
  const { rows, sections } = readToml(text), inProject = pythonWith(names);
  const from = (section: string, words: readonly string[]): Found[] =>
    rows.filter((r) => r.section === section && !r.key.includes(".") && !r.key.startsWith("_")).map((r) => ({ name: r.key, words: [...words, r.key], line: r.line, about: r.value.startsWith("{") ? undefined : said(r.value) }));
  // Where the tool's own section is, there is one way to run it. A project's programs need the tool that made its environment.
  const out = [...from("tool.poe.tasks", [...inProject, "poe"]), ...from("tool.taskipy.tasks", [...inProject, "task"]), ...from("tool.pdm.scripts", ["pdm", "run"]), ...from("tool.hatch.envs.default.scripts", ["hatch", "run"])];
  if (inProject.length) out.push(...from("project.scripts", inProject));
  if (sections.has("tool.poetry.scripts")) out.push(...from("tool.poetry.scripts", ["poetry", "run"]));
  const tests = sections.get("tool.pytest.ini_options") ?? sections.get("tool.pytest");
  if (tests) out.push({ name: "pytest", words: [...inProject, "pytest"], line: tests, about: "Run the tests" });
  return out;
}
function fromTox(text: string): Found[] {
  const at = (re: RegExp) => linesOf(text).flatMap((l, n) => { const m = re.exec(l); return m ? [{ line: n + 1, name: m[1] ?? "" }] : []; });
  const main = at(/^\[tox\]/)[0] ?? at(/^\[testenv\]/)[0];
  return [
    ...(main ? [{ name: "tox", words: ["tox"], line: main.line, about: "Run everything tox is set up for" }] : []),
    ...at(/^\[testenv:([^\]{}]+)\]/).map(({ line, name }) => ({ name, words: ["tox", "-e", name], line })),
  ];
}
function fromNox(text: string): Found[] {
  const all = linesOf(text), out: Found[] = [];
  for (let n = 0; n < all.length; n++) {
    if (!/^@(?:nox\.)?session\b/.test(all[n] ?? "")) continue;
    let head = all[n] ?? "";
    let line = n + 1;
    while (n + 1 < all.length && !/^(?:async\s+)?def\s/.test(all[n + 1] ?? "")) head += ` ${all[++n]}`;
    const def = /^(?:async\s+)?def\s+(\w+)/.exec(all[n + 1] ?? "")?.[1];
    const named = /\bname\s*=\s*(["'])(.+?)\1/.exec(head)?.[2];
    if (!def || (!named && /\bname\s*=/.test(head))) continue; // its name is worked out by the file
    line = named ? line : n + 2;
    out.push({ name: named ?? def, words: ["nox", "-s", named ?? def], line, about: /^\s+(?:"""|''')\s*(.+?)\s*(?:"""|''')?\s*$/.exec(all[n + 2] ?? "")?.[1] });
  }
  return out;
}
const fromGo = (names: readonly string[]): Found[] => [
  ...(names.includes("main.go") ? [{ name: "run", words: ["go", "run", "."], line: 1, about: "Start the program" }] : []),
  { name: "test", words: ["go", "test", "./..."], line: 1, about: "Run the tests" },
];
/** Tasks with a description outside any namespace, and the ones RSpec and Minitest make: what `rake -T` lists and the text alone can tell. */
function fromRake(text: string, names: readonly string[]): Found[] {
  const out: Found[] = [];
  let about = "";
  for (const [n, l] of linesOf(text).entries()) {
    const desc = /^desc\s*\(?\s*(["'])(.*?)\1/.exec(l);
    if (desc) { about = desc[2] ?? ""; continue; }
    const task = /^(?:multi)?task\s*\(?\s*(?::(\w+)|(\w+):|(["'])([\w-]+)\3)/.exec(l);
    const name = task?.[1] ?? task?.[2] ?? task?.[4];
    const made = /^(RSpec::Core::RakeTask|(?:Rake|Minitest)::TestTask)\.(?:new|create)\s*\(?\s*(?::(\w+)|(["'])([\w-]+)\3)?/.exec(l);
    if (made) { const own = made[2] ?? made[4] ?? (made[1]?.startsWith("RSpec") ? "spec" : "test"); out.push({ name: own, words: [...(names.includes("Gemfile") ? ["bundle", "exec"] : []), "rake", own], line: n + 1, about: about || "Run the tests" }); }
    if (name && about) out.push({ name, words: [...(names.includes("Gemfile") ? ["bundle", "exec"] : []), "rake", name], line: n + 1, about });
    if (l.trim() && !l.startsWith("#")) about = "";
  }
  return out;
}

/** Whether a tool finds its file from further down. The rest read only the folder they are started in. */
const BELOW = new Set(["package.json", "deno.json", "deno.jsonc", "Cargo.toml", ".cargo/config.toml", "Rakefile", ...JUSTFILES]);

function read(file: string, text: string, folder: ProjectFolder, manager: NodeManager): Found[] {
  if (MAKEFILES.includes(file)) return fromMake(text);
  if (JUSTFILES.includes(file)) return fromJust(text);
  switch (file) {
    case "package.json": return fromPackage(text, manager);
    case "deno.json": case "deno.jsonc": return fromDeno(text);
    case "composer.json": return fromComposer(text);
    case "Cargo.toml": return fromCargo(text, folder.names);
    case ".cargo/config.toml": return fromCargoAliases(text);
    case "pyproject.toml": return fromPyproject(text, folder.names);
    case "tox.ini": return fromTox(text);
    case "noxfile.py": return fromNox(text);
    case "go.mod": return fromGo(folder.names);
    case "Rakefile": return fromRake(text, folder.names);
    default: return [];
  }
}

function finish(file: string, found: Found, quote: Quote): ProjectScript | null {
  const { name, words, about, does, ...rest } = found;
  if (!name.trim() || name.length > MAX_NAME || ODD.test(name)) return null;
  // The words that come from the file are its last one, or (`--bin name`) follow a word of ours. An option is not a name.
  const last = words[words.length - 1] ?? "";
  if (last.startsWith("-")) return null;
  const quoted = words.map((w) => quote(w));
  const command = quoted.includes(null) ? "" : quoted.join(" ");
  if (!command || command.length > MAX_COMMAND) return null;
  const told = about === undefined ? undefined : plain(about);
  return { name, command, file, ...rest, ...(told && told !== name ? { about: told } : {}), ...(does ? { does: does.replace(ODD_ALL, " ").slice(0, MAX_DOES) } : {}), below: BELOW.has(file) };
}

/** The scripts written in one file. */
export function scriptsIn(file: string, text: string, folder: ProjectFolder = { names: [file], texts: {} }, o: ReadOptions = {}): ProjectScript[] {
  if (text.length > PROJECT_FILE_MAX) return [];
  const quote = o.quote ?? quoteWord;
  const manager = file === "package.json" ? nodeManagerOf(folder.names, text) ?? o.manager ?? "npm" : "npm";
  return read(file, text, folder, manager).flatMap((f) => finish(file, f, quote) ?? []).slice(0, MAX_SCRIPTS);
}

/** Everything a folder can run, file by file in the order of `PROJECT_FILES`, each command once. */
export function projectScripts(folder: ProjectFolder, o: ReadOptions = {}): ProjectScript[] {
  const seen = new Set<string>(), firstOf = (files: readonly string[]) => files.find((f) => folder.texts[f] !== undefined);
  const make = firstOf(MAKEFILES), just = firstOf(JUSTFILES);
  return PROJECT_FILES.flatMap((file) => {
    const text = folder.texts[file];
    if (text === undefined || (MAKEFILES.includes(file) && file !== make) || (JUSTFILES.includes(file) && file !== just)) return [];
    return scriptsIn(file, text, folder, o).filter((s) => !seen.has(s.command) && seen.add(s.command));
  });
}
