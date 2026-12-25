// What one file brings in, by language, and which file of the folder each of them is. The finding of files is the one that
// "Go to where a name is defined" uses (../names/folder.ts); what a package manager installed is not looked at, only named.
import { type Folder, type Packages, goFiles, jsFile, namedFile, packagesOf, pythonFile, rustFile } from "../names/folder";
import { importsOf } from "../names/imports";
import { mask } from "../names/mask";
import { familyOf, isTestPath } from "../names/model";
import { defsIn } from "../names/scan";
import { dirOf, nameOf } from "./model";

/** Files that can use others: code, styles and pages. */
export const canDraw = (path: string): boolean => { const f = familyOf(path); return (f !== null && f !== "md" && f !== "c" && f !== "java") || isPage(path); };
const isPage = (path: string): boolean => /\.html?$/i.test(path);

const SPEC = /(?<![\w$.])(?:from|import|require)[ \t\n]*(\([ \t\n]*)?(["'])/g;
/** The words between quotes after `from`, `import`, `import(` and `require(`, where they are code. A path that is worked out is left. */
export function jsSpecs(text: string): string[] {
  const masked = mask(text, "js"), out: string[] = [];
  for (const m of masked.matchAll(SPEC)) {
    const at = m.index + m[0].length, end = text.indexOf(m[2] ?? '"', at), said = text.slice(at, end < 0 ? at : end);
    // `require "x"` and `from("x")` are not how a file is brought in.
    if (!said || said.includes("\n") || (m[0].startsWith("require") && !m[1]) || (m[0].startsWith("from") && m[1])) continue;
    if (m[1] && !/^\s*[,)]/.test(masked.slice(end + 1, end + 40))) continue;
    out.push(said);
  }
  return [...new Set(out)];
}
/** `@import "x"`, `@import url(x)`, and Sass's `@use` and `@forward`. */
export const cssSpecs = (text: string): string[] => [...text.replace(/\/\*[\s\S]*?\*\//g, " ").matchAll(/@(?:import|use|forward)\s+(?:url\(\s*)?["']?([^"')\s;]+)/g)].flatMap((m) => (m[1] ? [m[1]] : []));
/** The scripts and styles a page loads, and what its own scripts import. */
export function pageSpecs(text: string): string[] {
  const s = text.replace(/<!--[\s\S]*?-->/g, " "), out: string[] = [];
  for (const m of s.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const link = m[1]?.toLowerCase() === "link", at = new RegExp(`\\b${link ? "href" : "src"}\\s*=\\s*["']?([^"'\\s>]+)`, "i").exec(m[2] ?? "")?.[1];
    if (at && (!link || /\brel\s*=\s*["']?(stylesheet|modulepreload)/i.test(m[2] ?? ""))) out.push(at);
  }
  for (const m of s.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) out.push(...jsSpecs(m[1] ?? ""));
  return [...new Set(out)];
}

const WEB = /^([a-z][\w+.-]*:|\/\/)/i;
/** What comes with Node, Python, Rust and Go is there for every file, so it says nothing about this one. */
const NODE = new Set("assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys test timers tls trace_events tty url util v8 vm wasi worker_threads zlib".split(" "));
const PYTHON = new Set("__future__ abc argparse array ast asyncio base64 bisect builtins bz2 calendar cmath cmd code codecs collections colorsys concurrent configparser contextlib contextvars copy csv ctypes curses dataclasses datetime decimal difflib dis doctest email enum errno faulthandler filecmp fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib gzip hashlib heapq hmac html http imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox math mimetypes mmap multiprocessing numbers operator os pathlib pdb pickle pkgutil platform plistlib poplib pprint profile queue random re readline resource sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat statistics string struct subprocess symtable sys sysconfig syslog tarfile tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo".split(" "));
const RUST = new Set(["std", "core", "alloc", "crate", "self", "super", "proc_macro", "test"]);

const packageName = (spec: string): string | null => {
  if (/^[./#~$]/.test(spec) || WEB.test(spec) || !/^(@[\w.-]+\/)?[\w.-]+/.test(spec)) return null;
  const name = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
  return NODE.has(name) ? null : name;
};

export interface Uses { uses: string[]; outside: string[] }
/** Finds what files use, one after another, keeping what was worked out for the next one. */
export function makeReader(folder: Folder) {
  let packages: Promise<Packages> | null = null;
  const known = new Map<string, Promise<string | null>>();
  const js = (spec: string, from: string): Promise<string | null> => {
    const key = `${dirOf(from)}|${spec}`;
    let hit = known.get(key);
    if (!hit) { hit = jsFile(spec, from, folder, () => { packages ??= packagesOf(folder); return packages; }); known.set(key, hit); }
    return hit;
  };
  return async (path: string, text: string): Promise<Uses> => {
    const uses = new Set<string>(), outside = new Set<string>(), family = familyOf(path);
    const add = (p: string | null | undefined): boolean => { if (p && p !== path) uses.add(p); return !!p; };
    if (isPage(path)) for (const s of pageSpecs(text)) { if (!WEB.test(s)) add(await namedFile(s, path, folder)); }
    else if (family === "js") for (const s of jsSpecs(text)) { if (WEB.test(s)) continue; if (!add(await js(s, path))) { const name = packageName(s); if (name) outside.add(name); } }
    else if (family === "css") for (const s of cssSpecs(text)) { if (WEB.test(s)) continue; const near = nameOf(s), partial = `${dirOf(s) ? `${dirOf(s)}/` : ""}_${near}`; if (!add(await js(s.startsWith(".") || s.startsWith("@") ? s : `./${s}`, path)) && !add(await js(`./${partial.replace(/^\.\//, "")}`, path))) { const name = packageName(s); if (name && !/\.(css|scss|less)$/.test(name)) outside.add(name); } }
    else if (family === "py") for (const i of importsOf(text, "py")) {
      // `from .a import b`: b may be a file of its own.
      const deep = i.name ? await pythonFile(`${i.module}${/^\.*$/.test(i.module) ? "" : "."}${i.name}`, path, folder) : null, hit = deep ?? await pythonFile(i.module, path, folder), top = i.module.split(".")[0] ?? "";
      if (!add(hit) && top && !i.module.startsWith(".") && !PYTHON.has(top)) outside.add(top);
    }
    else if (family === "rust") {
      const masked = mask(text, "rust");
      for (const m of masked.matchAll(/^[ \t]*(?:pub(?:\([^)]*\))?[ \t]+)?mod[ \t]+(?:r#)?(\w+)[ \t]*;/gm)) add((await rustFile(["self", m[1] ?? ""], path, folder))?.file);
      for (const i of importsOf(text, "rust", masked)) {
        const parts = [...i.module.split("::"), ...(i.name ? [i.name] : [])].filter(Boolean), head = parts[0] ?? "";
        const hit = head && !["std", "core", "alloc"].includes(head) ? await rustFile(parts, path, folder) : null;
        if (!add(hit?.file) && head && !RUST.has(head)) outside.add(head);
      }
    }
    else if (family === "go") for (const i of importsOf(text, "go")) {
      const all = (await goFiles(i.module, path, folder)).filter((p) => !isTestPath(p));
      if (!all.length) { if (/^[^/]*\.[^/]+\//.test(i.module)) outside.add(i.module.split("/").filter((p) => !/^v\d+$/.test(p)).slice(-1)[0] ?? i.module); continue; }
      // A Go package is a whole folder: only the files that hold a name this one uses are meant.
      const said = new Set([...text.matchAll(new RegExp(`(?<![\\w.])${i.local.replace(/[^\w]/g, "")}\\.([A-Z]\\w*)`, "g"))].map((m) => m[1] ?? ""));
      let found = false;
      for (const p of all) if (defsIn(p, await folder.read(p) ?? "").some((d) => !d.owner && said.has(d.name))) found = add(p) || found;
      if (!found) add(all.find((p) => nameOf(p) === `${nameOf(dirOf(p))}.go`) ?? all[0]);
    }
    return { uses: [...uses], outside: [...outside].sort() };
  };
}

/** What a file hands to others by name, in the order it is written; what is most its own when nothing says so. */
export function namesOf(path: string, text: string): string[] {
  const family = familyOf(path);
  if (family === null || family === "css") return [];
  const all = defsIn(path, text).filter((d) => !d.local && !d.weak && !d.owner && d.kind !== "heading" && d.kind !== "module").sort((a, b) => a.from - b.from), shared = all.filter((d) => d.shared || d.main);
  // JavaScript and Rust say what is for others. In Python and Go the name itself does.
  const own = family === "js" || family === "rust" ? shared : all.filter((d) => (family === "go" ? /^[A-Z]/.test(d.name) : !d.name.startsWith("_") && d.kind !== "variable"));
  return [...new Set(own.map((d) => d.name))];
}
