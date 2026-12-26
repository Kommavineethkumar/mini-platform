// Read-only code intelligence over source text. Regex based, not a parser: good enough for outlines and import graphs, wrong
// on exotic syntax (see the shortcut notes). Pure functions, no I/O.
type Language = "typescript" | "javascript" | "rust" | "python" | "go" | "markdown" | "json" | "css" | "html" | "text";

const EXT: Record<string, Language> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  rs: "rust", py: "python", go: "go", md: "markdown", markdown: "markdown", json: "json", css: "css", html: "html", htm: "html",
};

export const languageOf = (path: string): Language => EXT[/\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ?? "text";

export interface Sym { name: string; kind: "function" | "class" | "type" | "const" | "method" | "struct" | "enum" | "trait" | "heading"; line: number; exported: boolean }

// --- masking ---------------------------------------------------------------------------------------------------------------
// Blank out comments and string contents (same length) so a declaration keyword inside them never matches. State carries over
// lines for block comments and multi-line strings.
// shortcut: no `${}` nesting in templates, no rust raw strings or nested block comments; upgrade if outlines show phantom symbols.
function mask(lines: string[], lang: Language): string[] {
  const hash = lang === "python";
  const slashes = !hash;
  let multi: string | null = null; // closing delimiter of an open block comment / template / triple-quoted string
  return lines.map((line) => {
    let out = "";
    for (let i = 0; i < line.length; ) {
      if (multi) {
        const end = line.indexOf(multi, i);
        const stop = end < 0 ? line.length : end + multi.length;
        out += " ".repeat(stop - i);
        i = stop;
        if (end >= 0) multi = null;
        continue;
      }
      const c = line[i];
      const two = line.slice(i, i + 2);
      if (slashes && two === "//") break;
      if (hash && c === "#") break;
      if (slashes && two === "/*") { multi = "*/"; out += "  "; i += 2; continue; }
      const triple = hash && (line.startsWith('"""', i) || line.startsWith("'''", i)) ? line.slice(i, i + 3) : null;
      if (triple) { multi = triple; out += "   "; i += 3; continue; }
      if (c === "`" && lang !== "rust" && !hash) { multi = "`"; out += " "; i++; continue; }
      if (c === '"' || (c === "'" && lang !== "rust" && lang !== "go")) {
        let j = i + 1;
        while (j < line.length && line[j] !== c) j += line[j] === "\\" ? 2 : 1;
        out += c + " ".repeat(Math.max(0, Math.min(j, line.length) - i - 1)) + (j < line.length ? c : "");
        i = j + 1;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  });
}

// --- outline -----------------------------------------------------------------------------------------------------------------
const ID = "[A-Za-z_$][\\w$]*";
const braces = (s: string): number => (s.match(/\{/g)?.length ?? 0) - (s.match(/\}/g)?.length ?? 0);
const isFnValue = (rest: string): boolean => new RegExp(`^\\s*(async\\s+)?(function\\b|\\([^)]*\\)\\s*(:[^=]+)?=>|${ID}\\s*=>)`).test(rest);
const NOT_METHOD = new Set(["if", "for", "while", "switch", "catch", "return", "function", "else", "do", "with", "super", "new", "typeof", "await"]);

function outlineTs(lines: string[]): Sym[] {
  const syms: Sym[] = [];
  const classes: number[] = []; // brace depth at which each open class body's members live
  let depth = 0;
  lines.forEach((l, i) => {
    const line = i + 1;
    let m: RegExpExecArray | null;
    const top = /^\S/.test(l);
    const add = (name: string, kind: Sym["kind"], exported: boolean) => syms.push({ name, kind, line, exported });
    if (top && (m = new RegExp(`^(export\\s+)?(default\\s+)?(?:declare\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})?\\s*[(<]`).exec(l))) {
      if (m[3] || m[2]) add(m[3] ?? "default", "function", !!m[1]);
    } else if (top && (m = new RegExp(`^(export\\s+)?(default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(${ID})`).exec(l))) {
      add(m[3], "class", !!m[1]);
      classes.push(depth + 1);
    } else if (top && (m = new RegExp(`^(export\\s+)?(?:declare\\s+)?(?:const\\s+)?enum\\s+(${ID})`).exec(l))) {
      add(m[2], "enum", !!m[1]);
    } else if (top && (m = new RegExp(`^(export\\s+)?(?:declare\\s+)?(?:interface\\s+(${ID})|type\\s+(${ID})\\s*[=<])`).exec(l))) {
      add(m[2] ?? m[3], "type", !!m[1]);
    } else if (top && (m = new RegExp(`^(export\\s+)?(?:declare\\s+)?(?:const|let|var)\\s+(${ID})`).exec(l))) {
      const eq = /(?<![=!<>])=(?![=>])/.exec(l);
      add(m[2], eq && isFnValue(l.slice(eq.index + 1)) ? "function" : "const", !!m[1]);
    } else if (classes.length && depth === classes[classes.length - 1] &&
      (m = new RegExp(`^\\s+(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\\s+)*\\*?\\s*(#?${ID})\\s*(?:<[^>]*>)?\\s*(?:\\(.*\\)\\s*(?::[^{]*)?\\{|=\\s*(?:async\\s*)?(?:\\([^)]*\\)|${ID})\\s*(?::[^=]+)?=>)`).exec(l)) && !NOT_METHOD.has(m[1])) {
      add(m[1], "method", false);
    }
    depth += braces(l);
    while (classes.length && depth < classes[classes.length - 1]) classes.pop();
  });
  return syms;
}

function outlineRust(lines: string[]): Sym[] {
  const syms: Sym[] = [];
  const owners: number[] = []; // depth of open impl/trait bodies
  let depth = 0;
  const vis = "(pub(?:\\([^)]*\\))?\\s+)?";
  lines.forEach((l, i) => {
    const line = i + 1;
    let m: RegExpExecArray | null;
    const add = (name: string, kind: Sym["kind"], pub: boolean) => syms.push({ name, kind, line, exported: pub });
    if ((m = /^\s*(?:unsafe\s+)?impl\b/.exec(l))) owners.push(depth + 1);
    else if ((m = new RegExp(`^\\s*${vis}(?:unsafe\\s+)?trait\\s+(\\w+)`).exec(l))) { add(m[2], "trait", !!m[1]); owners.push(depth + 1); }
    else if ((m = new RegExp(`^\\s*${vis}(?:(?:async|const|unsafe|extern(?:\\s+"[^"]*")?)\\s+)*fn\\s+(\\w+)`).exec(l))) {
      add(m[2], owners.length && depth === owners[owners.length - 1] ? "method" : "function", !!m[1]);
    } else if ((m = new RegExp(`^\\s*${vis}(struct|enum|type|const|static)\\s+(?:mut\\s+)?(\\w+)`).exec(l)) && depth === (owners.length ? owners[owners.length - 1] : 0)) {
      const k = m[2];
      add(m[3], k === "struct" ? "struct" : k === "enum" ? "enum" : k === "type" ? "type" : "const", !!m[1]);
    } else if ((m = /^\s*macro_rules!\s*(\w+)/.exec(l))) add(m[1], "function", false);
    depth += braces(l);
    while (owners.length && depth < owners[owners.length - 1]) owners.pop();
  });
  return syms;
}

function outlinePython(lines: string[]): Sym[] {
  const syms: Sym[] = [];
  const stack: { indent: number; kind: "class" | "def" }[] = [];
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    const indent = /^\s*/.exec(l)![0].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    let m = /^\s*(?:(async\s+)?def|(class))\s+(\w+)/.exec(l);
    const top = stack[stack.length - 1];
    if (m) {
      const kind = m[2] ? "class" : "def";
      if (!(kind === "def" && top?.kind === "def")) { // nested helper functions stay out of the outline
        syms.push({ name: m[3], kind: kind === "class" ? "class" : top ? "method" : "function", line: i + 1, exported: !m[3].startsWith("_") });
      }
      stack.push({ indent, kind });
    } else if (!stack.length && (m = /^([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=[^=]/.exec(l))) {
      syms.push({ name: m[1], kind: "const", line: i + 1, exported: true });
    }
  });
  return syms;
}

function outlineGo(lines: string[]): Sym[] {
  const syms: Sym[] = [];
  lines.forEach((l, i) => {
    const m = /^func\s+(\([^)]*\)\s*)?(\w+)/.exec(l) ?? /^type\s+(\w+)\s+(struct|interface)?/.exec(l) ?? /^(?:const|var)\s+(\w+)/.exec(l);
    if (!m) return;
    const kw = l.split(/\s/)[0];
    const name = kw === "func" ? m[2] : m[1];
    const kind: Sym["kind"] = kw === "func" ? (m[1] ? "method" : "function") : kw === "type" ? (m[2] === "struct" ? "struct" : "type") : "const";
    syms.push({ name, kind, line: i + 1, exported: /^[A-Z]/.test(name) });
  });
  return syms;
}

function outlineMarkdown(lines: string[]): Sym[] {
  const syms: Sym[] = [];
  let fenced = false;
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const m = fenced ? null : /^#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(l);
    if (m?.[1]) syms.push({ name: m[1], kind: "heading", line: i + 1, exported: false });
  });
  return syms;
}

export function outline(path: string, source: string): Sym[] {
  const lang = languageOf(path);
  const lines = source.split(/\r?\n/);
  switch (lang) {
    case "typescript": case "javascript": return outlineTs(mask(lines, lang));
    case "rust": return outlineRust(mask(lines, lang));
    case "python": return outlinePython(mask(lines, lang));
    case "go": return outlineGo(mask(lines, lang));
    case "markdown": return outlineMarkdown(lines);
    default: return [];
  }
}

// --- imports -----------------------------------------------------------------------------------------------------------------
// One pass so specifiers keep source order: `import x from "a"`, `export * from "a"`, `import "a"`, `import("a")`, `require("a")`.
const JS_IMPORT = /(?:\b(?:import|export)\s[^'";]*?\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

/** Raw specifiers, in order, without duplicates. A rust `mod x;` is reported as `./x` so one resolver serves every language. */
export function imports(path: string, source: string): string[] {
  const lang = languageOf(path);
  const out: string[] = [];
  if (lang === "typescript" || lang === "javascript") {
    // shortcut: strips comments with a regex, so a "/*" inside a string can eat code; upgrade with the masker if graphs lose edges.
    const clean = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    for (const m of clean.matchAll(JS_IMPORT)) out.push(m[1]);
  } else if (lang === "rust") {
    // joined, so a `use a::{\n b,\n};` split over lines still reads as one statement
    const text = mask(source.split(/\r?\n/), lang).join("\n");
    for (const m of text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:mod\s+(\w+)\s*;|use\s+([^;]+);)/gm)) out.push(m[1] ? `./${m[1]}` : m[2].replace(/\s+/g, " ").trim());
  } else if (lang === "python") {
    for (const l of mask(source.split(/\r?\n/), lang)) {
      const from = /^\s*from\s+(\S+)\s+import\b/.exec(l);
      const imp = /^\s*import\s+(.+)$/.exec(l);
      if (from) out.push(from[1]);
      else if (imp) for (const part of imp[1].split(",")) out.push(part.trim().split(/\s+as\s+/)[0]);
    }
  }
  return [...new Set(out)];
}

const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".json"];
const JS_TO_TS: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

function join(dir: string, rel: string): string | undefined {
  const parts = dir ? dir.split("/") : [];
  for (const p of rel.split("/")) {
    if (p === "..") { if (!parts.length) return undefined; parts.pop(); } else if (p && p !== ".") parts.push(p);
  }
  return parts.join("/");
}

/** Resolves a relative specifier to a file in `files`, or undefined (packages, aliases and missing files all give undefined). */
export function resolveImport(fromPath: string, spec: string, files: Set<string>): string | undefined {
  if (!/^\.\.?(\/|$)/.test(spec)) return undefined;
  const slash = fromPath.lastIndexOf("/");
  const dir = slash < 0 ? "" : fromPath.slice(0, slash);
  if (languageOf(fromPath) === "rust") {
    // `mod x;` in src/a.rs lives at src/a/x.rs, but in mod.rs, lib.rs and main.rs it lives next to the file.
    const file = fromPath.slice(slash + 1);
    const base = ["mod.rs", "lib.rs", "main.rs"].includes(file) ? dir : join(dir, file.replace(/\.rs$/, ""));
    const x = join(base ?? dir, spec);
    return x === undefined ? undefined : [`${x}.rs`, `${x}/mod.rs`].find((c) => files.has(c));
  }
  const base = join(dir, spec);
  if (base === undefined) return undefined;
  const ext = /\.[a-z]+$/.exec(base)?.[0] ?? "";
  const swapped = (JS_TO_TS[ext] ?? []).map((e) => base.slice(0, -ext.length) + e);
  return [base, ...swapped, ...EXTS.map((e) => base + e), ...EXTS.map((e) => `${base ? `${base}/` : ""}index${e}`)].find((c) => files.has(c));
}

export function importGraph(files: Map<string, string>): { nodes: string[]; edges: { from: string; to: string }[] } {
  const set = new Set(files.keys());
  const edges: { from: string; to: string }[] = [];
  for (const [path, src] of files) {
    const seen = new Set<string>();
    for (const spec of imports(path, src)) {
      const to = resolveImport(path, spec, set);
      if (to && to !== path && !seen.has(to)) { seen.add(to); edges.push({ from: path, to }); }
    }
  }
  return { nodes: [...files.keys()], edges };
}

// --- stats and git -----------------------------------------------------------------------------------------------------------
export function fileStats(files: Map<string, string>): { path: string; lines: number; bytes: number; language: string }[] {
  const enc = new TextEncoder();
  return [...files].map(([path, src]) => ({
    path, bytes: enc.encode(src).length, language: languageOf(path),
    lines: src ? src.split("\n").length - (src.endsWith("\n") ? 1 : 0) : 0,
  }));
}

export interface GitCommit { hash: string; author: string; at: number; subject: string }

/** Parses `git log --pretty=format:%H%x1f%an%x1f%at%x1f%s`; `at` is milliseconds. */
export function parseGitLog(stdout: string): GitCommit[] {
  const out: GitCommit[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const [hash, author, at, ...subject] = line.split("\x1f");
    if (hash && at !== undefined && Number.isFinite(Number(at))) out.push({ hash, author, at: Number(at) * 1000, subject: subject.join("\x1f") });
  }
  return out;
}
