// Which file an import means. The workspace is only asked "is this file there" and "what does it say", so this is tested
// against a list of files. Everything stays inside the workspace: what a package manager installed is not looked at.
import { pastBracket } from "./scan";

export interface Folder {
  has(path: string): Promise<boolean>;
  /** The text of a file, unsaved edits included; null when it cannot be read. */
  read(path: string): Promise<string | null>;
  /** Every file there is. */
  paths(): Promise<readonly string[]>;
}

const dirOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const up = (dir: string): string[] => { const out = [dir]; for (let d = dir; d; d = dirOf(d)) out.push(dirOf(d)); return out; };
/** `a/b` and `../c` make `a/c`; null when it leaves the folder. */
export function joined(dir: string, rel: string): string | null {
  const out = dir ? dir.split("/") : [];
  for (const s of rel.split("/")) { if (!s || s === ".") continue; if (s === "..") { if (!out.length) return null; out.pop(); } else out.push(s); }
  return out.join("/");
}
async function first(folder: Folder, paths: readonly (string | null)[]): Promise<string | null> { for (const p of paths) if (p && await folder.has(p)) return p; return null; }

/** JSON as configuration files write it: with comments and commas too many. */
export function looseJson(text: string): unknown {
  const clean = text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (s) => (s[0] === '"' ? s : " ")).replace(/"(?:[^"\\\n]|\\.)*"|,(?=\s*[}\]])/g, (s) => (s[0] === '"' ? s : ""));
  try { return JSON.parse(clean); } catch { return null; }
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ---------------------------------------------------------------- JavaScript

const EXT = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".css", ".scss", ".vue", ".svelte"];
const asFile = (p: string): string[] => {
  const written = /\.([mc]?)jsx?$/.exec(p), stem = written ? p.slice(0, written.index) : p;
  // `./x.js` in TypeScript is written for the file it becomes.
  return [p, ...(written ? [`${stem}.${written[1] ?? ""}ts`, `${stem}.tsx`, `${stem}.d.ts`] : []), ...EXT.map((e) => p + e), ...EXT.slice(0, 9).map((e) => (p ? `${p}/index${e}` : `index${e}`))];
};
/** What `import "x"` picks of a package's `exports`, best for reading first. */
function picked(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(picked);
  if (!isObj(v)) return [];
  const order = ["source", "development", "import", "module", "default", "require", "node", "browser", "types"];
  return Object.entries(v).sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)).flatMap(([, x]) => picked(x));
}

export interface Packages { byName: Map<string, { dir: string; json: Record<string, unknown> }> }
const MAX_PACKAGES = 800;
/** The packages of the workspace itself, by name. */
export async function packagesOf(folder: Folder): Promise<Packages> {
  const at = (await folder.paths()).filter((p) => p === "package.json" || p.endsWith("/package.json")).sort((a, b) => a.length - b.length).slice(0, MAX_PACKAGES), byName: Packages["byName"] = new Map();
  for (let i = 0; i < at.length; i += 12) await Promise.all(at.slice(i, i + 12).map(async (p) => {
    const json = looseJson(await folder.read(p) ?? "");
    if (isObj(json) && typeof json.name === "string" && !byName.has(json.name)) byName.set(json.name, { dir: dirOf(p), json });
  }));
  return { byName };
}

async function aliased(spec: string, from: string, folder: Folder): Promise<string | null> {
  for (const dir of up(dirOf(from))) for (const name of ["tsconfig.json", "jsconfig.json"]) {
    let at = dir ? `${dir}/${name}` : name;
    if (!await folder.has(at)) continue;
    // The nearest one decides; what it leaves out comes from the ones it extends.
    for (let hops = 0; hops < 5; hops++) {
      const json = looseJson(await folder.read(at) ?? "");
      if (!isObj(json)) return null;
      const o = isObj(json.compilerOptions) ? json.compilerOptions : {}, base = joined(dirOf(at), typeof o.baseUrl === "string" ? o.baseUrl : ".");
      if (isObj(o.paths) && base !== null) {
        const keys = Object.keys(o.paths).filter((k) => { const s = k.indexOf("*"); return s < 0 ? k === spec : spec.length >= k.length - 1 && spec.startsWith(k.slice(0, s)) && spec.endsWith(k.slice(s + 1)); }).sort((a, b) => b.indexOf("*") - a.indexOf("*"));
        for (const k of keys) {
          const s = k.indexOf("*"), rest = s < 0 ? "" : spec.slice(s, spec.length - (k.length - s - 1)), to = o.paths[k];
          for (const t of Array.isArray(to) ? to : []) if (typeof t === "string") { const p = joined(base, t.replace("*", rest)), hit = p === null ? null : await first(folder, asFile(p)); if (hit) return hit; }
        }
      }
      if (typeof o.baseUrl === "string" && base !== null) { const p = joined(base, spec), hit = p === null ? null : await first(folder, asFile(p)); if (hit) return hit; }
      const next = typeof json.extends === "string" ? json.extends : Array.isArray(json.extends) ? json.extends.find((x) => typeof x === "string") as string | undefined : undefined;
      if (!next?.startsWith(".")) break;
      const p = joined(dirOf(at), next), hit = p === null ? null : await first(folder, [p, `${p}.json`, `${p}/tsconfig.json`]);
      if (!hit) break;
      at = hit;
    }
    return null;
  }
  return null;
}

/** The file `spec` means in the file `from`, or null when it is not one of this folder. */
export async function jsFile(spec: string, from: string, folder: Folder, packages: () => Promise<Packages>): Promise<string | null> {
  const plain = spec.replace(/[?#].*$/, "");
  if (!plain) return null;
  if (/^\.{1,2}(\/|$)/.test(plain)) { const p = joined(dirOf(from), plain); return p === null ? null : first(folder, asFile(p)); }
  const alias = await aliased(plain, from, folder);
  if (alias) return alias;
  if (plain.startsWith("/")) { for (const dir of up(dirOf(from))) { const hit = await first(folder, asFile(`${dir ? `${dir}/` : ""}${plain.slice(1)}`)); if (hit) return hit; } return null; }
  const parts = plain.split("/"), name = parts.slice(0, plain.startsWith("@") ? 2 : 1).join("/"), sub = parts.slice(plain.startsWith("@") ? 2 : 1).join("/");
  const pkg = (await packages()).byName.get(name);
  if (!pkg) return null;
  const at = (p: string): string | null => joined(pkg.dir, p), wanted: string[] = [], ex = pkg.json.exports, key = sub ? `./${sub}` : ".";
  if (typeof ex === "string" ? !sub : isObj(ex) && !Object.keys(ex).some((k) => k.startsWith("."))) wanted.push(...picked(sub ? undefined : ex));
  else if (isObj(ex)) {
    if (key in ex) wanted.push(...picked(ex[key]));
    else for (const k of Object.keys(ex)) { const s = k.indexOf("*"); if (s >= 0 && key.startsWith(k.slice(0, s)) && key.endsWith(k.slice(s + 1))) wanted.push(...picked(ex[k]).map((t) => t.replace("*", key.slice(s, key.length - (k.length - s - 1))))); }
  }
  if (!sub) for (const f of ["source", "module", "main", "types"]) { const v = pkg.json[f]; if (typeof v === "string") wanted.push(v); }
  // What is built is not there, or not to be read: the source it is built from is.
  const source = wanted.flatMap((w) => (/^(\.\/)?(dist|lib|build|out|esm|cjs)\//.test(w) ? [w.replace(/^(\.\/)?(dist|lib|build|out|esm|cjs)\//, "./src/").replace(/(\.d)?\.[mc]?[jt]s$/, "")] : []));
  const tries = [...source, ...wanted, ...(sub ? [sub, `src/${sub}`] : ["src/index", "index"])].map(at);
  return first(folder, tries.flatMap((p) => (p === null ? [] : asFile(p))));
}

// ---------------------------------------------------------------- the others

/** The file of a Python module, `.x` and `..y` from the file's own folder, others from the nearest folder that has them. */
export async function pythonFile(module: string, from: string, folder: Folder): Promise<string | null> {
  const dots = /^\.*/.exec(module)?.[0].length ?? 0, path = module.slice(dots).split(".").filter(Boolean).join("/"), here = dirOf(from);
  const tries = (dir: string): string[] => { const p = [dir, path].filter(Boolean).join("/"); return path ? [`${p}.py`, `${p}/__init__.py`, `${p}.pyi`] : [`${p ? `${p}/` : ""}__init__.py`]; };
  if (dots) { let dir = here; for (let i = 1; i < dots; i++) dir = dirOf(dir); return first(folder, tries(dir)); }
  for (const dir of up(here)) { const hit = await first(folder, [...tries(dir), ...tries(dir ? `${dir}/src` : "src")]); if (hit) return hit; }
  return null;
}

/** The folder of the crate a Rust file is in. */
async function crateOf(from: string, folder: Folder): Promise<string | null> { for (const dir of up(dirOf(from))) if (await folder.has(dir ? `${dir}/Cargo.toml` : "Cargo.toml")) return dir; return null; }
const at = (...p: string[]): string => p.filter(Boolean).join("/");
/** The folder the modules below a file are in: beside `mod.rs`, `lib.rs` and `main.rs`, in a folder of its own name for others. */
const below = (file: string): string => { const name = file.slice(file.lastIndexOf("/") + 1); return /^(mod|lib|main|build)\.rs$/.test(name) ? dirOf(file) : file.replace(/\.rs$/, ""); };

/** The file a Rust path's modules lead to, and what of the path is left to find in it. `from`: the file the path is written in. */
export async function rustFile(path: readonly string[], from: string, folder: Folder): Promise<{ file: string; rest: string[] } | null> {
  const [head = "", ...tail] = path, root = await crateOf(from, folder);
  const rootFile = async (dir: string): Promise<string | null> => first(folder, [at(dir, "src/lib.rs"), at(dir, "src/main.rs"), at(dir, "lib.rs"), at(dir, "main.rs")]);
  let file: string | null, rest: string[];
  if (head === "crate" || head === "$crate") { if (root === null) return null; file = await rootFile(root); rest = tail; }
  else if (head === "self") { file = from; rest = tail; }
  else if (head === "super") {
    let here = from;
    rest = [...path];
    while (rest[0] === "super") { rest.shift(); const dir = /\/?mod\.rs$/.test(here) ? dirOf(dirOf(here)) : dirOf(here); here = await first(folder, [at(dir, "mod.rs"), at(dir, "lib.rs"), at(dir, "main.rs"), `${dir}.rs`]) ?? ""; if (!here) return null; }
    file = here;
  } else {
    // A module below this file, or another crate of the workspace.
    if (await first(folder, [at(below(from), `${head}.rs`), at(below(from), head, "mod.rs")])) { file = from; rest = [...path]; }
    else { const dir = await crateNamed(head, folder); if (dir === null) return null; file = await rootFile(dir); rest = tail; }
  }
  while (file && rest.length > 0) { const next: string | null = await first(folder, [at(below(file), `${rest[0]}.rs`), at(below(file), rest[0] ?? "", "mod.rs")]); if (!next) break; file = next; rest = rest.slice(1); }
  return file ? { file, rest } : null;
}
async function crateNamed(name: string, folder: Folder): Promise<string | null> {
  const files = (await folder.paths()).filter((p) => p.endsWith("/Cargo.toml")), dashed = name.replaceAll("_", "-");
  // Nearly always the folder has the crate's name.
  files.sort((a, b) => Number(!a.endsWith(`/${dashed}/Cargo.toml`)) - Number(!b.endsWith(`/${dashed}/Cargo.toml`)));
  for (const p of files.slice(0, 200)) { const own = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(await folder.read(p) ?? "")?.[1]; if (own?.replaceAll("-", "_") === name) return dirOf(p); }
  return null;
}

/** The files of the Go package an import names, or of the folder a file is in. */
export async function goFiles(module: string | null, from: string, folder: Folder): Promise<string[]> {
  const paths = await folder.paths();
  const inDir = (dir: string) => paths.filter((p) => p.endsWith(".go") && dirOf(p) === dir);
  if (module === null) return inDir(dirOf(from));
  for (const m of paths.filter((p) => p === "go.mod" || p.endsWith("/go.mod"))) { const name = /^module\s+(\S+)/m.exec(await folder.read(m) ?? "")?.[1]; if (name && (module === name || module.startsWith(`${name}/`))) return inDir(at(dirOf(m), module.slice(name.length + 1))); }
  return [];
}
export async function javaFile(name: string, folder: Folder): Promise<string | null> {
  // `a.b.Outer.Inner` is written in Outer.java.
  for (let parts = name.split("."); parts.length; parts = parts.slice(0, -1)) { const end = `${parts.join("/")}.java`, hit = (await folder.paths()).find((p) => p === end || p.endsWith(`/${end}`)); if (hit) return hit; if (/^[a-z]/.test(parts.at(-1) ?? "")) break; }
  return null;
}
export async function cFile(name: string, from: string, folder: Folder): Promise<string | null> {
  const beside = joined(dirOf(from), name);
  if (beside && await folder.has(beside)) return beside;
  return (await folder.paths()).filter((p) => p === name || p.endsWith(`/${name.replace(/^(\.\.?\/)+/, "")}`)).sort((a, b) => a.length - b.length)[0] ?? null;
}
/** A file named in words or a string: from the file's own folder, then from each one above it. */
export async function namedFile(words: string, from: string, folder: Folder): Promise<string | null> {
  const plain = words.replace(/[?#].*$/, "").replace(/:\d+(:\d+)?$/, "");
  if (!plain || /^[a-z][\w+.-]*:/i.test(plain)) return null;
  if (plain.startsWith("/")) { for (const dir of up(dirOf(from))) { const p = joined(dir, plain.slice(1)); if (p && await folder.has(p)) return p; } return null; }
  for (const dir of up(dirOf(from))) { const p = joined(dir, plain); if (p && await folder.has(p)) return p; if (plain.startsWith(".")) break; }
  return null;
}
/** Where the keys of a JSON pointer (`#/a/b`) lead, or -1. */
export function jsonAt(text: string, keys: readonly string[]): number {
  const s = text.replace(/"(?:[^"\\\n]|\\.)*"/g, (q) => q.replace(/[{}[\]]/g, " "));
  let from = s.indexOf("{"), found = -1;
  for (const key of keys) {
    const end = pastBracket(s, from), want = JSON.stringify(key);
    found = -1;
    for (let i = from + 1; i < end - 1; i++) {
      if (s[i] === "{" || s[i] === "[") { i = pastBracket(s, i) - 1; continue; }
      if (s[i] !== '"') continue;
      const q = /^"(?:[^"\\\n]|\\.)*"/.exec(s.slice(i, i + 1_000))?.[0] ?? '"', after = i + q.length;
      if (text.slice(i, after) === want && /^\s*:/.test(s.slice(after, after + 20))) { found = i; break; }
      i = after - 1;
    }
    if (found < 0) return -1;
    from = s.slice(found, end).search(/[{[]/) + found;
  }
  return found;
}
