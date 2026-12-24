// What a file takes from other files, and which file a name in an import means. The paths are worked out here; whether one is
// there is asked of the caller, so all of it is unit-tested without a folder. No imports but ./defs and ./kinds.
import type { Code } from "./defs";
import { endingOf, familyOf } from "./kinds";

export interface Taken {
  /** The name used in this file. */
  local: string;
  /** Its name where it comes from: "default" for the file's own export, "*" for the whole file. */
  name: string;
  /** What the import says: "./files", "@mini/kit", ".model", "crate::a::b". */
  from: string;
  at: number;
}

const strip = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, "$2");
/** `a, b as c, type d` → pairs. */
function listed(inner: string, as: RegExp): { name: string; local: string }[] {
  return inner.split(",").flatMap((p) => {
    const [name = "", local] = p.replace(/^\s*(?:type|static)\s+/, "").trim().split(as);
    return name.trim() ? [{ name: strip(name), local: strip(local ?? name) }] : [];
  });
}

/** The text at the same place, with what stands in quotes: ./mask blanks it. */
const quotedAt = (code: Code, from: number, to: number): string => /["']([^"'\n]+)["']/.exec(code.text.slice(from, to))?.[1] ?? "";

function jsTaken(code: Code): Taken[] {
  const out: Taken[] = [], s = code.clean;
  for (const m of s.matchAll(/(?:^|[;\n])[ \t]*import\s+(?:type\s+)?([^;"'()]*?)\s*\bfrom\s*["']/g)) {
    const at = m.index + m[0].length - 1, from = quotedAt(code, at, at + 300), what = m[1] ?? "";
    if (!from) continue;
    const braces = /\{([^}]*)\}/.exec(what), rest = what.replace(/\{[^}]*\}/, "");
    for (const p of listed(braces?.[1] ?? "", /\s+as\s+/)) out.push({ ...p, from, at: m.index });
    for (const part of rest.split(",")) {
      const all = /\*\s*as\s+([\w$]+)/.exec(part)?.[1], own = /^\s*([\w$]+)\s*$/.exec(part)?.[1];
      if (all) out.push({ local: all, name: "*", from, at: m.index }); else if (own && own !== "type") out.push({ local: own, name: "default", from, at: m.index });
    }
  }
  for (const m of s.matchAll(/\b(?:const|let|var|import)\s+(?:\{([^}]*)\}|([\w$]+))\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*["']/g)) {
    const at = m.index + m[0].length - 1, from = quotedAt(code, at, at + 300);
    if (!from) continue;
    if (m[2]) out.push({ local: m[2], name: "*", from, at: m.index }); else for (const p of listed(m[1] ?? "", /\s*:\s*/)) out.push({ ...p, from, at: m.index });
  }
  return out;
}

/** What a JavaScript file hands on from others: `export { a as b } from "./x"`, `export * from "./x"`, and `export { a as b }`. */
export function handedOn(code: Code): Taken[] {
  const out: Taken[] = [], s = code.clean;
  for (const m of s.matchAll(/\bexport\s+(?:type\s+)?(?:\{([^}]*)\}|\*(?:\s*as\s+([\w$]+))?)(\s*from\s*["'])?/g)) {
    const end = m.index + m[0].length, from = m[3] ? quotedAt(code, end - 1, end + 300) : "";
    if (m[1] !== undefined) for (const p of listed(m[1], /\s+as\s+/)) out.push({ ...p, from, at: m.index });
    else if (from) out.push({ local: m[2] ?? "*", name: "*", from, at: m.index });
  }
  const own = /\bexport\s+default\s+([\w$]+)\s*(?:;|\n|$)/.exec(s);
  if (own?.[1] && !/^(function|class|async|abstract)$/.test(own[1])) out.push({ local: "default", name: own[1], from: "", at: own.index });
  return out;
}

function pyTaken(code: Code): Taken[] {
  const out: Taken[] = [];
  for (const m of code.clean.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n]*))/gm)) {
    for (const p of listed(m[2] ?? m[3] ?? "", /\s+as\s+/)) out.push({ ...p, from: m[1] ?? "", at: m.index });
  }
  for (const m of code.clean.matchAll(/^[ \t]*import[ \t]+([^\n]+)/gm)) for (const p of listed(m[1] ?? "", /\s+as\s+/)) out.push({ local: p.local, name: "*", from: p.name, at: m.index });
  return out;
}

function rustTaken(code: Code): Taken[] {
  const out: Taken[] = [];
  const open = (tree: string, prefix: string, at: number): void => {
    let depth = 0, start = 0;
    const parts: string[] = [];
    for (let i = 0; i <= tree.length; i++) { const c = tree[i]; if (c === "{") depth++; else if (c === "}") depth--; if (i === tree.length || (c === "," && !depth)) { parts.push(tree.slice(start, i)); start = i + 1; } }
    for (const raw of parts) {
      const p = raw.trim(), group = /^((?:[\w]+::)*)\{([\s\S]*)\}$/.exec(p);
      if (group) { open(group[2] ?? "", prefix + (group[1] ?? ""), at); continue; }
      const m = /^((?:\w+::)*)(\w+|\*)(?:\s+as\s+(\w+))?$/.exec(p);
      if (!m) continue;
      const path = prefix + (m[1] ?? ""), last = m[2] ?? "";
      if (last === "self") { const mod = path.replace(/::$/, ""), name = mod.slice(mod.lastIndexOf(":") + 1); out.push({ local: m[3] ?? name, name, from: mod.replace(/(?:::)?\w+$/, ""), at }); }
      else out.push({ local: m[3] ?? last, name: last, from: path.replace(/::$/, ""), at });
    }
  };
  for (const m of code.clean.matchAll(/\buse\s+(?:::)?([^;]+);/g)) open(m[1] ?? "", "", m.index);
  return out;
}

function goTaken(code: Code): Taken[] {
  const out: Taken[] = [];
  for (const m of code.text.matchAll(/^import\s+(?:\(([\s\S]*?)\)|([^\n]+))/gm)) for (const l of (m[1] ?? m[2] ?? "").matchAll(/^[ \t]*(?:([\w.]+)[ \t]+)?"([^"\n]+)"/gm)) {
    const from = l[2] ?? "", last = from.replace(/\/v\d+$/, "").split("/").pop() ?? "";
    out.push({ local: l[1] ?? last, name: "*", from, at: m.index });
  }
  return out;
}

const dotted = (code: Code, re: RegExp, sep: string): Taken[] => [...code.clean.matchAll(re)].map((m) => {
  const from = m[1] ?? "", name = from.slice(from.lastIndexOf(sep) + 1);
  return { local: m[2] ?? name, name, from, at: m.index };
});

/** Every name `code` takes from another file. */
export function takenBy(code: Code): Taken[] {
  switch (code.family) {
    case "js": return jsTaken(code);
    case "py": return pyTaken(code);
    case "rust": return rustTaken(code);
    case "go": return goTaken(code);
    case "jvm": return dotted(code, /^[ \t]*import\s+(?:static\s+)?([\w.]+)(?:\s+as\s+(\w+))?/gm, ".");
    case "php": return dotted(code, /^[ \t]*use\s+(?:function\s+|const\s+)?\\?([\w\\]+)(?:\s+as\s+(\w+))?/gm, "\\");
    default: return [];
  }
}

// ---------------------------------------------------------------- which file

const folder = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** `rel` from the folder `dir`, or null when it leaves the workspace folder. */
export function resolvePath(dir: string, rel: string): string | null {
  const out = rel.startsWith("/") ? [] : dir.split("/").filter(Boolean);
  for (const part of rel.split("/")) { if (!part || part === ".") continue; if (part === "..") { if (!out.length) return null; out.pop(); } else out.push(part); }
  return out.join("/");
}

const JS_ENDS = ["ts", "tsx", "d.ts", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "json", "css"];
/** The files `base` can stand for in JavaScript, the likeliest first. */
export function jsFiles(base: string): string[] {
  const out: string[] = [], swap = /^(.*)\.([mc]?)jsx?$/.exec(base);
  if (/\.[\w]+$/.test(base.slice(base.lastIndexOf("/") + 1))) out.push(base);
  // "./a.js" in TypeScript is a.ts.
  if (swap) out.push(`${swap[1]}.${swap[2]}ts`, `${swap[1]}.tsx`, `${swap[1]}.d.ts`);
  if (base) for (const e of JS_ENDS) out.push(`${base}.${e}`);
  for (const e of ["ts", "tsx", "js", "jsx", "mjs", "d.ts"]) out.push(base ? `${base}/index.${e}` : `index.${e}`);
  return [...new Set(out)];
}

/** JSON with comments and commas too many, as tsconfig.json is written. */
export function looseJson(text: string): Record<string, unknown> | null {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s: string | undefined) => s ?? "").replace(/,(\s*[}\]])/g, "$1");
  try { const v = JSON.parse(bare) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : null; } catch { return null; }
}

/** The bases `spec` can stand for by the `paths` and `baseUrl` of a tsconfig.json in the folder `dir`. */
export function byPaths(spec: string, dir: string, config: Record<string, unknown> | null): string[] {
  const o = config?.compilerOptions as { baseUrl?: unknown; paths?: Record<string, unknown> } | undefined;
  if (!o || typeof o !== "object") return [];
  const root = typeof o.baseUrl === "string" ? resolvePath(dir, o.baseUrl) : dir, out: string[] = [];
  if (root === null) return [];
  for (const [key, to] of Object.entries(o.paths && typeof o.paths === "object" ? o.paths : {})) {
    const star = key.indexOf("*"), head = star < 0 ? key : key.slice(0, star), tail = star < 0 ? "" : key.slice(star + 1);
    if (star < 0 ? spec !== key : !(spec.startsWith(head) && spec.endsWith(tail) && spec.length >= head.length + tail.length)) continue;
    const mid = star < 0 ? "" : spec.slice(head.length, spec.length - tail.length);
    for (const t of Array.isArray(to) ? to : []) { const p = typeof t === "string" ? resolvePath(root, t.replace("*", mid)) : null; if (p !== null) out.push(p); }
  }
  if (typeof o.baseUrl === "string") { const p = resolvePath(root, spec); if (p !== null) out.push(p); }
  return out;
}

/** The files a package.json in `dir` opens for `sub` ("." or "./styles"), its sources before what is built from them. */
export function byPackage(dir: string, sub: string, pkg: Record<string, unknown> | null): string[] {
  if (!pkg) return [];
  const found: string[] = [];
  const pick = (v: unknown, star = ""): void => {
    if (typeof v === "string") found.push(v.replace("*", star));
    else if (Array.isArray(v)) for (const x of v) pick(x, star);
    else if (v && typeof v === "object") for (const k of ["source", "types", "import", "module", "default", "require", "node"]) pick((v as Record<string, unknown>)[k], star);
  };
  const ex = pkg.exports;
  if (ex && typeof ex === "object" && Object.keys(ex).some((k) => k.startsWith("."))) {
    for (const [k, v] of Object.entries(ex)) {
      if (k === sub) { pick(v); continue; }
      const star = k.indexOf("*");
      if (star > 0 && sub.startsWith(k.slice(0, star)) && sub.endsWith(k.slice(star + 1))) pick(v, sub.slice(star, sub.length - (k.length - star - 1)));
    }
  } else if (sub === ".") { pick(ex); for (const k of ["source", "types", "module", "main"]) pick(pkg[k]); }
  const own = sub === "." ? ["src/index", "index", "src/main"] : [sub, sub.replace("./", "./src/")];
  const files = [...found, ...own].flatMap((f) => { const p = resolvePath(dir, f); return p === null ? [] : jsFiles(p); });
  const built = (p: string): boolean => /(?:^|\/)(?:dist|build|lib|out)\//.test(p.slice(dir.length)) || p.endsWith(".d.ts");
  return [...new Set([...files.filter((p) => !built(p)), ...files])];
}

/** The files a relative import can mean from `path`, the likeliest first, or null when it names no place next to it (a package). */
export function besides(spec: string, path: string): string[] | null {
  const dir = folder(path), family = familyOf(path);
  const all = (...list: (string | null)[]): string[] => [...new Set(list.filter((p): p is string => !!p))];
  switch (family) {
    case "js": case "html": {
      const bare = spec.replace(/[?#].*$/, "");
      if (family === "js" && !/^\.{1,2}(\/|$)|^\//.test(bare)) return null;
      const base = resolvePath(dir, bare);
      return base === null ? [] : family === "html" ? all(base) : jsFiles(base);
    }
    case "py": {
      const dots = /^\.+/.exec(spec)?.[0].length ?? 0, rest = spec.slice(dots).replaceAll(".", "/");
      if (!dots) return null;
      const up = resolvePath(dir, "../".repeat(dots - 1) + rest);
      return up === null ? [] : all(rest ? `${up}.py` : null, `${up ? `${up}/` : ""}__init__.py`, rest ? `${up}.pyi` : null);
    }
    case "css": {
      if (/^[a-z]+:|^~?@|^\/\//.test(spec)) return null;
      const base = resolvePath(dir, spec.replace(/^~/, "")), name = base?.slice(base.lastIndexOf("/") + 1) ?? "", at = base ? folder(base) : "", e = endingOf(path);
      return base === null ? [] : all(base, `${base}.${e}`, `${base}.scss`, `${base}.css`, `${at ? `${at}/` : ""}_${name}.scss`, `${base}/_index.scss`);
    }
    case "c": return all(resolvePath(dir, spec));
    case "rb": return all(resolvePath(dir, /\.rb$/.test(spec) ? spec : `${spec}.rb`));
    case "php": return all(resolvePath(dir, spec.replace(/^\//, "")));
    case "md": { const p = resolvePath(dir, decodeURI(spec.replace(/#.*$/, ""))); return p === null ? [] : all(p, /\.\w+$/.test(p) ? null : `${p}.md`, `${p}/README.md`); }
    default: return null;
  }
}

/** The file of the Rust module `mod name;` in `path` names. */
export function modFiles(path: string, name: string): string[] {
  const file = path.slice(path.lastIndexOf("/") + 1), dir = folder(path), own = /^(mod|lib|main)\.rs$/.test(file) ? dir : `${dir ? `${dir}/` : ""}${file.replace(/\.rs$/, "")}`;
  const at = own ? `${own}/` : "";
  return [`${at}${name}.rs`, `${at}${name}/mod.rs`];
}

/** The files a Rust path (`crate::a::b`, `super::c`) can mean, from the longest part of it to the shortest. `root`: the crate's src folder. */
export function rustFiles(spec: string, path: string, root: string | null): string[] {
  const parts = spec.split("::").filter(Boolean), file = path.slice(path.lastIndexOf("/") + 1);
  let base = /^(mod|lib|main)\.rs$/.test(file) ? folder(path) : path.replace(/\.rs$/, "");
  const first = parts[0];
  if (first === "crate") { if (root === null) return []; base = root; parts.shift(); }
  else if (first === "self") parts.shift();
  else if (first === "super") while (parts[0] === "super") { base = folder(base); parts.shift(); }
  else return [];
  const out: string[] = [];
  for (let n = parts.length; n >= 0; n--) {
    const at = [base, ...parts.slice(0, n)].filter(Boolean).join("/");
    if (n || base !== root) out.push(`${at}.rs`, `${at}/mod.rs`);
    if (!n || !parts.length) out.push(`${at}/lib.rs`, `${at}/main.rs`, `${at}/mod.rs`);
  }
  return [...new Set(out)];
}
