// Go to where a name is defined (Labs, `labsGoTo`): from a place in a file to the place that defines what stands there. First the
// file itself, then the file an import names, then the workspace by text. An answer says whether it is sure: a name followed to
// its import is, one found by searching is a best guess. What it asks of the folder is passed in, so it is tested without one.
import { Code, type Def, defAt, defsOf, headingAt } from "./defs";
import { type Taken, besides, byPackage, byPaths, handedOn, jsFiles, looseJson, modFiles, resolvePath, rustFiles, takenBy } from "./imports";
import { type Pointed, endingsFor, familyOf, kindWords, pointedAt } from "./kinds";

export interface Place {
  path: string;
  /** From 1. */
  line: number;
  column: number;
  /** The line there, without its indent. */
  text: string;
  sure: boolean;
}
export type Answer =
  | { kind: "go"; place: Place }
  /** The place asked from is the definition itself. */
  | { kind: "here" }
  /** Several, the likeliest first. */
  | { kind: "several"; places: Place[]; partial: boolean }
  | { kind: "none"; words: string };

export interface Look {
  /** The text of a file, an open one as it is now; null when it can't be read. */
  read(path: string): Promise<string | null>;
  /** The first of these that is a file. */
  first(paths: readonly string[]): Promise<string | null>;
  /** The files of the workspace folder, as Quick open lists them. */
  files(): Promise<{ files: readonly string[]; truncated: boolean }>;
  cancelled(): boolean;
}
export interface Ask { path: string; text: string; pos: number }

class Stop extends Error {}
const folder = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isTest = (p: string): boolean => /(?:^|\/)(?:tests?|__tests__|__mocks__|spec|e2e|fixtures?)\/|[._-](?:test|spec|stories)\.\w+$|(?:^|\/)test_[^/]*$|_test\.\w+$/i.test(p);
const isMade = (p: string): boolean => /(?:^|\/)(?:dist|build|out|gen|generated|vendor|node_modules|coverage|public)\/|\.min\.|\.gen\.|\.d\.ts$|[._-]generated\./i.test(p);
/** How many folders apart two files are. */
function apart(a: string, b: string): number {
  const x = folder(a).split("/").filter(Boolean), y = folder(b).split("/").filter(Boolean);
  let same = 0;
  while (same < x.length && x[same] === y[same]) same++;
  return x.length + y.length - same * 2;
}

/** What JavaScript and the browser bring themselves. */
const JS_TYPES = new Set("Partial Required Readonly Record Pick Omit Exclude Extract NonNullable Parameters ReturnType Awaited InstanceType ConstructorParameters Uppercase Lowercase Capitalize Uncapitalize PromiseLike ArrayLike Iterable Iterator IterableIterator AsyncIterable Generator AsyncGenerator PropertyKey PropertyDescriptor ReadonlyMap ReadonlySet ReadonlyArray JSX NodeJS HTMLElementTagNameMap process Buffer __dirname __filename exports module require arguments MouseEventInit KeyboardEventInit EventListener RequestInit ResponseInit BlobPart Transferable".split(" "));
const RUST_OWN = new Set("String Vec Option Some None Result Ok Err Box Rc Arc Clone Copy Debug Default Drop Fn FnMut FnOnce Iterator IntoIterator From Into ToString ToOwned PartialEq Eq PartialOrd Ord Send Sync Sized AsRef AsMut println print eprintln eprint format vec assert assert_eq assert_ne panic unreachable todo unimplemented write writeln matches dbg include_str include_bytes env concat drop".split(" "));
const PY_OWN = new Set("print len range int str float bool list dict set tuple object type isinstance issubclass super open input sorted reversed enumerate zip map filter any all sum min max abs round repr getattr setattr hasattr callable iter next id hash bytes bytearray frozenset property staticmethod classmethod Exception ValueError TypeError KeyError IndexError RuntimeError OSError StopIteration NotImplementedError AttributeError __name__ __file__".split(" "));
function builtIn(name: string, family: string | null): boolean {
  if (family === "js") return JS_TYPES.has(name) || (name in globalThis && typeof (globalThis as Record<string, unknown>)[name] !== "undefined") || /^(?:HTML|SVG)\w*Element$/.test(name);
  return family === "rust" ? RUST_OWN.has(name) : family === "py" ? PY_OWN.has(name) : false;
}
const OWNERS: unknown[] = [Array, String, Map, Set, Promise, RegExp, Date, Number, Function, Object].map((c) => (c as { prototype: unknown }).prototype);
/** A method every text, list or promise has. */
const everyday = (name: string): boolean => OWNERS.some((p) => name in (p as object)) || ["innerHTML", "textContent", "classList", "addEventListener", "removeEventListener", "querySelector", "querySelectorAll", "preventDefault", "stopPropagation", "getBoundingClientRect", "appendChild", "current", "style", "dataset", "target", "log", "stringify", "parse"].includes(name);

export async function findDefinition(ask: Ask, look: Look): Promise<Answer | null> {
  try { return await new Finder(ask, look).run(); } catch (e) { if (e instanceof Stop) return null; throw e; }
}

class Finder {
  private codes = new Map<string, Promise<Code | null>>();
  private sites = new Map<string, Promise<string | null>>();
  private readonly ask: Ask;
  private readonly look: Look;
  constructor(ask: Ask, look: Look) { this.ask = ask; this.look = look; this.codes.set(ask.path, Promise.resolve(new Code(ask.text, ask.path))); }

  private async files(): Promise<readonly string[]> { const { files } = await this.look.files(); this.check(); return files; }

  private check(): void { if (this.look.cancelled()) throw new Stop(); }

  private code(path: string): Promise<Code | null> {
    let c = this.codes.get(path);
    if (!c) { c = this.look.read(path).then((t) => (t === null || t.length > 2_000_000 ? null : new Code(t, path))); this.codes.set(path, c); }
    return c.then((v) => { this.check(); return v; });
  }

  private place(path: string, text: string, at: number, sure: boolean): Place {
    const start = text.lastIndexOf("\n", at - 1) + 1, nl = text.indexOf("\n", at);
    let line = 1;
    for (let i = text.indexOf("\n"); i >= 0 && i < start; i = text.indexOf("\n", i + 1)) line++;
    return { path, line, column: at - start + 1, text: text.slice(start, nl < 0 ? text.length : nl).trim().slice(0, 300), sure };
  }

  async run(): Promise<Answer> {
    const { path, text, pos } = this.ask;
    const start = text.lastIndexOf("\n", pos - 1) + 1, nl = text.indexOf("\n", pos), line = text.slice(start, nl < 0 ? text.length : nl);
    const at = pointedAt(line, pos - start, path);
    if (!at) return { kind: "none", words: "Put the caret on a name first, then go to where it is defined." };
    if (at.kind === "heading") {
      const h = headingAt(text, at.text);
      return h === null ? { kind: "none", words: `This page has no part called “${at.text}”.` } : { kind: "go", place: this.place(path, text, h, true) };
    }
    if (at.kind === "path") return this.file(at.text);
    if (at.kind === "class" || at.kind === "id" || at.kind === "var") return this.style(at, start + at.from);
    return this.name(at, start + at.from);
  }

  // ---------------------------------------------------------------- the file an import or a link names

  private async file(spec: string): Promise<Answer> {
    const { path } = this.ask, family = familyOf(path), to = await this.site(spec, path);
    if (to) {
      const part = family === "md" ? /#(.+)$/.exec(spec)?.[1] : undefined, code = part ? await this.code(to) : null, h = part && code ? headingAt(code.text, part) : null;
      return { kind: "go", place: h !== null && code ? this.place(to, code.text, h, true) : { path: to, line: 1, column: 1, text: "", sure: true } };
    }
    const near = besides(spec, path);
    return { kind: "none", words: near === null || (family === "c" && !near.length) ? `“${spec}” is not a file in your workspace folder. It comes from a package.` : `“${spec}” was not found in your workspace folder.` };
  }

  /** The file `spec` means in `path`, or null. */
  private site(spec: string, path: string): Promise<string | null> {
    const key = `${path}\n${spec}`, known = this.sites.get(key);
    if (known) return known;
    const p = this.findSite(spec, path).then((r) => { this.check(); return r; });
    this.sites.set(key, p);
    return p;
  }

  private async findSite(spec: string, path: string): Promise<string | null> {
    const near = besides(spec, path);
    if (near) {
      const got = near.length ? await this.look.first(near) : null;
      if (got || familyOf(path) !== "c") return got;
      return nearest((await this.files()).filter((f) => f === spec || f.endsWith(`/${spec}`)), path);
    }
    const family = familyOf(path);
    if (family === "py") {
      const rel = spec.replaceAll(".", "/"), tries: string[] = [];
      for (let dir = folder(path); ; dir = folder(dir)) { const at = dir ? `${dir}/` : ""; for (const s of ["", "src/"]) tries.push(`${at}${s}${rel}.py`, `${at}${s}${rel}/__init__.py`); if (!dir) break; }
      return this.look.first(tries);
    }
    return family === "js" ? this.package(spec, path) : null;
  }

  /** `@mini/kit`, `~/state` or `src/files`: by the paths of the nearest tsconfig.json, then as a package of this workspace. */
  private async package(spec: string, path: string): Promise<string | null> {
    if (/^(?:node|https?|data|virtual|bun):/.test(spec)) return null;
    for (let dir = folder(path); ; dir = folder(dir)) {
      const at = dir ? `${dir}/` : "";
      let file = await this.look.first([`${at}tsconfig.json`, `${at}jsconfig.json`]);
      for (let hop = 0; file && hop < 4; hop++) {
        const config = looseJson(await this.look.read(file) ?? ""), here = folder(file), bases = byPaths(spec, here, config);
        const hit = bases.length ? await this.look.first(bases.flatMap(jsFiles)) : null;
        if (hit) return hit;
        const more = config?.extends, next = typeof more === "string" ? more : Array.isArray(more) && typeof more[0] === "string" ? more[0] : "";
        const up = /^\./.test(next) ? resolvePath(here, next) : null;
        file = up ? await this.look.first([up, `${up}.json`]) : null;
      }
      if (file !== null || !dir) break;
    }
    const m = /^(@[^/]+\/[^/]+|[^@./][^/]*)(?:\/(.+))?$/.exec(spec), name = m?.[1];
    if (!name || !(await this.look.first(["pnpm-workspace.yaml", "lerna.json"]) || looseJson(await this.look.read("package.json") ?? "")?.workspaces)) return null;
    const last = name.slice(name.lastIndexOf("/") + 1);
    const all = (await this.files()).filter((f) => /(?:^|\/)package\.json$/.test(f)), likely = all.filter((f) => folder(f).split("/").pop() === last);
    this.check();
    for (const group of [likely, all.filter((f) => !likely.includes(f)).slice(0, 80)]) {
      const read = await Promise.all(group.map(async (f) => ({ dir: folder(f), pkg: looseJson(await this.look.read(f) ?? "") })));
      this.check();
      const hit = read.find((r) => r.pkg?.name === name);
      if (hit) return this.look.first(byPackage(hit.dir, m?.[2] ? `./${m[2]}` : ".", hit.pkg));
    }
    return null;
  }

  // ---------------------------------------------------------------- a name of a file, by its import

  /** Where the file `path` defines what others take from it as `name`. */
  private async given(path: string, name: string, seen = new Set<string>()): Promise<Place | null> {
    const key = `${path}\n${name}`;
    if (seen.has(key) || seen.size > 400) return null;
    seen.add(key);
    if (name === "*") return { path, line: 1, column: 1, text: "", sure: true };
    const code = await this.code(path);
    if (!code || (!code.text.includes(name) && !/\*/.test(code.text))) return null;
    if (name === "default") {
      const own = /\bexport\s+default\s+(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class)\s*([\w$]*)|\bmodule\.exports\s*=\s*/.exec(code.clean);
      if (own) return this.place(path, code.text, own[1] ? own.index + own[0].length - own[1].length : own.index, true);
    }
    const defs = defsOf(code, name).filter((d) => d.kind === "outer");
    const best = defs.find((d) => d.shared && !d.slight) ?? defs.find((d) => d.shared);
    if (best && !(code.family === "rust" && best.slight)) return this.place(path, code.text, best.at, true);
    if (code.family === "js") {
      const on = handedOn(code);
      for (const e of on) {
        if (e.local !== name) continue;
        if (e.from) { const to = await this.site(e.from, path), got = to ? await this.given(to, e.name, seen) : null; if (got) return got; continue; }
        const own = defsOf(code, e.name).find((d) => d.kind === "outer");
        if (own) return this.place(path, code.text, own.at, true);
        const t = takenBy(code).find((x) => x.local === e.name), got = t ? await this.taken(t, path, seen) : null;
        if (got) return got;
      }
      // An index can hand on a hundred files: they are read together, and the first that has the name counts.
      const all = name === "default" ? [] : on.filter((e) => e.local === "*");
      const got = (await Promise.all(all.map(async (e) => { const to = await this.site(e.from, path); return to ? this.given(to, name, seen) : null; }))).find((x) => x !== null);
      if (got) return got;
      if (name === "default") { const any = /\bexport\s+default\b/.exec(code.clean); if (any) return this.place(path, code.text, any.index, true); }
    } else if (code.family === "py" || code.family === "rust") {
      const t = takenBy(code).find((x) => x.local === name) , got = t ? await this.taken(t, path, seen) : null;
      if (got) return got;
      if (code.family === "rust") for (const x of takenBy(code)) if (x.name === "*") { const g = await this.taken({ ...x, name, local: name }, path, seen); if (g) return g; }
    }
    const any = defs[0];
    return any ? this.place(path, code.text, any.at, true) : null;
  }

  /** Where what `t` takes is defined. */
  private async taken(t: Taken, path: string, seen?: Set<string>): Promise<Place | null> {
    switch (familyOf(path)) {
      case "js": { const to = await this.site(t.from, path); return to ? this.given(to, t.name, seen) : null; }
      case "py": {
        const to = await this.site(t.from, path), got = to ? await this.given(to, t.name, seen) : null;
        if (got || t.name === "*") return got;
        const sub = await this.site(`${t.from}${t.from.endsWith(".") ? "" : "."}${t.name}`, path);
        return sub ? { path: sub, line: 1, column: 1, text: "", sure: true } : null;
      }
      case "rust": return this.rust(t.from, t.name, path, seen);
      case "go": { const dir = await this.goDir(t.from); return dir ? { path: dir[0] ?? "", line: 1, column: 1, text: "", sure: true } : null; }
      case "jvm": case "php": {
        const parts = t.from.split(/[.\\]/), files = await this.files(), ends = endingsFor(path);
        // The file is named for what it holds: by as much of the path as there is, down to its own folder.
        for (let i = 0; i < parts.length; i++) {
          const hits = files.filter((f) => ends.some((e) => { const w = `${parts.slice(i).join("/")}.${e}`; return f === w || f.endsWith(`/${w}`); }));
          const hit = hits.length === 1 || i < parts.length - 1 ? nearest(hits, path) : null;
          if (!hit) continue;
          const code = await this.code(hit), d = code ? defsOf(code, t.name).find((x) => x.kind === "outer") : undefined;
          if (code && d) return this.place(hit, code.text, d.at, true);
        }
        return null;
      }
      default: return null;
    }
  }

  private async rust(spec: string, name: string, path: string, seen = new Set<string>()): Promise<Place | null> {
    let root: string | null = null;
    for (let dir = folder(path); ; dir = folder(dir)) { const at = dir ? `${dir}/` : ""; if (await this.look.first([`${at}lib.rs`, `${at}main.rs`])) { root = dir; break; } if (!dir) break; }
    const head = spec.split("::")[0] ?? "";
    let tries = rustFiles(spec, path, root);
    if (!/^(crate|self|super|)$/.test(head)) {
      // Another crate of this workspace: a folder of its name, or a module next to this one.
      const own = nearest((await this.files()).filter((f) => { const m = /(?:^|\/)([^/]+)\/src\/lib\.rs$/.exec(f); return m?.[1]?.replaceAll("-", "_") === head; }), path);
      tries = [...rustFiles(`self::${spec}`, path, root), ...(own ? rustFiles(`crate::${spec.slice(head.length + 2)}`, own, folder(own)) : [])];
    }
    for (const t of tries.slice(0, 16)) {
      if (!await this.look.first([t])) continue;
      const got = await this.given(t, name, seen);
      if (got) return got;
    }
    const sub = await this.look.first(rustFiles(`${/^(crate|self|super)$/.test(head) ? "" : "self::"}${spec}::${name}`, path, root).slice(0, 2));
    return sub ? { path: sub, line: 1, column: 1, text: "", sure: true } : null;
  }

  /** The files of the Go package at the end of an import path. */
  private async goDir(from: string): Promise<string[] | null> {
    const files = (await this.files()).filter((f) => f.endsWith(".go") && !f.endsWith("_test.go")), parts = from.split("/");
    for (let i = 0; i < parts.length; i++) { const w = parts.slice(i).join("/"), hits = files.filter((f) => folder(f) === w || folder(f).endsWith(`/${w}`)); if (hits.length) return hits; }
    return null;
  }

  // ---------------------------------------------------------------- a name in this file

  private async name(at: Pointed, pos: number): Promise<Answer> {
    const { path } = this.ask, name = at.text, code = await this.code(path);
    if (!code) return { kind: "none", words: "This file can't be read." };
    const family = code.family, defs = defsOf(code, name), own = defs.find((d) => d.at === pos);
    const go = (place: Place): Answer => ({ kind: "go", place });
    const mod = family === "rust" && own?.slight && own.kind === "outer" ? await this.look.first(modFiles(path, name)) : null;
    if (mod) return go({ path: mod, line: 1, column: 1, text: "", sure: true });
    // A key of an object, and what a header only announces, are defined somewhere else.
    if (own && !own.slight) return { kind: "here" };
    const tag = family === "js" && at.of === undefined && !own && /^\s*(?:=\s*["'{]|[\s/>]|$)/.test(code.clean.slice(pos + name.length, pos + name.length + 40)) && /\s$/.test(code.clean.slice(0, pos)) ? code.tagOf(pos) : null;
    if (tag) {
      if (/^[a-z]/.test(tag)) return { kind: "none", words: `“${name}” is part of the page's own <${tag}>, so there is no file to go to.` };
      const w = await this.what(tag, pos, code), got = w && !w.whole ? await this.prop(w.path, w.at, w.name, name) : null;
      return got ? go(got) : this.everywhere(name, true, [], code);
    }
    if (at.of === undefined) {
      const t = own ? undefined : takenBy(code).find((x) => x.local === name);
      const near = own ? null : defAt(defs, pos, name);
      if (near && !(t && near.kind === "outer") && !(near.slight && family === "c")) return go(this.place(path, code.text, near.at, true));
      // `export { a as b } from "./x"`: a and b are both the a of that file.
      const on = family === "js" && !t && !near && !own ? handedOn(code).find((e) => (e.local === name || e.name === name) && e.at <= pos && pos < e.at + 4000 && !code.clean.slice(e.at, pos).includes("}")) : undefined;
      if (on) { const got = on.from ? await this.taken(on, path) : null; if (got) return go(got); }
      if (t) {
        const got = await this.taken(t, path);
        if (got) return go(got);
        const to = family === "js" || family === "py" ? await this.site(t.from, path) : null;
        if (to) return go({ path: to, line: 1, column: 1, text: "", sure: false });
        if (family !== "go" && !(family === "js" && besides(t.from, path))) return { kind: "none", words: `“${name}” comes from ${t.from}, which is not in your workspace folder.` };
      }
      // Where a class's own things need no "this".
      if (/^(jvm|c|swift|rb)$/.test(family)) { const own = defs.filter((d) => d.kind === "member"), only = own.filter((d) => !d.slight); const m = only.length === 1 ? only[0] : own.length === 1 ? own[0] : undefined; if (m && m.at !== pos) return go(this.place(path, code.text, m.at, true)); }
      if (builtIn(name, family)) return { kind: "none", words: `“${name}” is built in, so there is no file to go to.` };
      const all = await this.everywhere(name, own?.kind === "member", defs.filter((d) => d.at !== pos && d.kind !== "local"), code);
      return own && all.kind === "none" ? { kind: "here" } : all;
    }
    const got = await this.member(at.of, name, pos, code, defs);
    if (got) return go(got);
    if (at.of && family === "js" && builtIn(at.of, family) && !defsOf(code, at.of).length && !takenBy(code).some((t) => t.local === at.of)) return { kind: "none", words: `“${at.of}” is built in, and so is its “${name}”.` };
    if (family === "js" && everyday(name) && !defs.some((d) => d.kind === "member" && !d.slight)) return { kind: "none", words: `“${name}” is most likely built in, so there is no file to go to.` };
    return this.everywhere(name, true, defs.filter((d) => d.kind === "member" || family === "go" || family === "rust" || family === "c"), code);
  }

  /** The member `name` of what `owner` is, at `pos` of the file asked from. */
  private async member(owner: string, name: string, pos: number, code: Code, defs: Def[]): Promise<Place | null> {
    const { path } = this.ask;
    if (/^(this|self|Self|cls|super|static)$/.test(owner)) {
      const mine = defs.filter((d) => d.kind === "member" && d.at !== pos);
      let home = code.around(pos);
      while (home && !/\b(?:class|impl|object|struct|extension|trait)\b/.test(code.headOf(home))) home = code.around(home.from);
      const inside = home ? mine.filter((d) => d.at > home.from && d.at < home.to) : mine, best = inside.find((d) => !d.slight) ?? inside[0] ?? mine.find((d) => !d.slight) ?? mine[0];
      return best ? this.place(path, code.text, best.at, inside.includes(best)) : null;
    }
    if (!owner) return null;
    const line = code.text.slice(code.text.lastIndexOf("\n", pos - 1) + 1, pos), lazy = new RegExp(`\\bimport\\(\\s*["']([^"']+)["']\\s*\\)[^;]*\\(?\\s*${owner.replace(/\$/g, "\\$")}\\)?\\s*=>[^;]*$`).exec(line)?.[1];
    if (lazy) { const to = await this.site(lazy, path); return to ? this.given(to, name) : null; }
    const found = await this.what(owner, pos, code);
    if (!found) return null;
    if (found.whole) return found.go ? this.inPackage(found.go, name) : this.given(found.path, name);
    return this.within(found.path, found.at, found.name, name, 0);
  }

  private async inPackage(files: string[], name: string): Promise<Place | null> {
    for (const f of files.slice(0, 60)) { const c = await this.code(f), d = c ? defsOf(c, name).find((x) => x.kind === "outer") : undefined; if (c && d) return this.place(f, c.text, d.at, true); }
    return null;
  }

  /** What the name `owner` stands for at `pos`: a whole file, or a definition. */
  private async what(owner: string, pos: number, code: Code, path = this.ask.path): Promise<{ whole: true; path: string; go?: string[] } | { whole: false; path: string; at: number; name: string } | null> {
    const near = defAt(defsOf(code, owner), pos, owner);
    if (near) return { whole: false, path, at: near.at, name: owner };
    const t = takenBy(code).find((x) => x.local === owner);
    if (!t) {
      // `model::Thing` with `mod model;` in this file, or a crate by its name.
      if (code.family === "rust") { const f = await this.look.first(modFiles(path, owner)); if (f) return { whole: true, path: f }; }
      return null;
    }
    if (code.family === "go") { const go = await this.goDir(t.from); return go ? { whole: true, path: go[0] ?? "", go } : null; }
    const to = await this.taken(t, path);
    if (!to) return null;
    if (t.name === "*" || !to.text) return { whole: true, path: to.path };
    const there = await this.code(to.path);
    if (!there) return null;
    const lineStart = (n: number): number => { let i = 0; for (let l = 1; l < n; l++) i = there.text.indexOf("\n", i) + 1; return i; };
    const at = lineStart(to.line) + to.column - 1;
    return { whole: false, path: to.path, at, name: /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(there.text.slice(at))?.[0] ?? t.name };
  }

  /** The member `name` of the class, type or object defined at `at` of `path`; or, for a value, of the type it says it has. */
  private async within(path: string, at: number, owner: string, name: string, hop: number): Promise<Place | null> {
    const code = await this.code(path);
    if (!code || hop > 4) return null;
    const members = defsOf(code, name).filter((d) => d.kind === "member"), s = code.clean, rest = s.slice(at + owner.length, at + owner.length + 1200);
    if (code.family === "rust") {
      const re = new RegExp(`\\b(?:impl\\b[^{]*\\b|enum\\s+|struct\\s+|trait\\s+)${owner}\\b[^{]*$`);
      const own = members.find((d) => { const b = code.around(d.at); return b && re.test(code.headOf(b)); });
      if (own) return this.place(path, code.text, own.at, true);
    } else if (code.family === "py") {
      const cls = /\bclass\s+$/.test(s.slice(Math.max(0, at - 20), at)) ? members.filter((d) => d.at > at) : [];
      const next = s.slice(at).search(/\n(?=[^\s#)])/), own = cls.find((d) => next < 0 || d.at < at + next);
      if (own) return this.place(path, code.text, own.at, true);
    } else {
      const before = s.slice(Math.max(0, at - 60), at), isType = /\b(?:class|interface|enum|type|struct|record|object|protocol|trait|namespace)\s+$/.test(before);
      // `= {` or `= Object.freeze({`, and what a class or type opens.
      const open = isType ? /^[^;{]*\{/.exec(rest) : /^\s*\??\s*:\s*\{|^\s*(?::[^=;]*)?=\s*(?:[\w.]+\(\s*)?(?:async\s+)?(?:\([^)]*\)\s*(?::[^=]*)?=>\s*\(\s*)?\{/.exec(rest);
      if (open) {
        const from = at + owner.length + open[0].length - 1, to = code.closer(from), own = members.filter((d) => d.at > from && d.at < to && code.around(d.at)?.from === from);
        const best = own.find((d) => !d.slight) ?? own[0];
        if (best) return this.place(path, code.text, best.at, true);
      }
      if (isType) {
        const up = /^[^;{]*?\bextends\s+([\w$]+)/.exec(rest)?.[1] ?? /^\s*(?:<[^=;]*>)?\s*=\s*([A-Z][\w$]*)\s*[&;\n]/.exec(rest)?.[1];
        return up ? this.typed(path, code, at, up, name, hop) : null;
      }
    }
    // The type it says it has: `x: Type`, `x = new Type(`, `let x = Type::new(`, `Type x`.
    const type = (code.family === "jvm" || code.family === "c") && !/^\s*:/.test(rest) ? /\b([A-Z]\w*)(?:<[^;(){}]*>)?[\s*&]+$/.exec(s.slice(Math.max(0, at - 80), at))?.[1]
      : /^\s*[?!]?\s*:\s*(?:readonly\s+)?(?:&\s*)?(?:'\w+\s+)?(?:mut\s+)?(?:dyn\s+|impl\s+)?(?:(?:Ref|MutableRef|RefObject|Partial|Readonly|Arc|Rc|Box|Option|Optional|Promise|Signal)\s*[<[]\s*)?(?:\w+::)*([A-Z][\w$]*)/.exec(rest)?.[1]
        ?? /^\s*(?::[^=;\n]*)?=\s*(?:await\s+)?(?:new\s+)?(?:\w+::)*([A-Z][\w$]*)(?:::\w+)?\s*(?:<[^()]*>)?\s*[({]/.exec(rest)?.[1];
    if (type) return this.typed(path, code, at, type, name, hop);
    // `({ tab }: { tab: Tab })`: the type stands later in the same list.
    const list = code.family === "js" && /^\s*[,}=]/.test(rest) ? code.openers(at).find((o) => s[o] === "(") : undefined, close = list === undefined ? -1 : code.closer(list);
    if (close < 0) return null;
    const later = new RegExp(`(?<![\\w$.])${owner.replace(/\$/g, "\\$")}\\??\\s*:\\s*(?:readonly\\s+)?(?:(?:Partial|Readonly|Signal)<)?([A-Z][\\w$]*)(?!\\s*(?:\\[|<))`).exec(s.slice(at + owner.length, close));
    return later?.[1] ? this.typed(path, code, at, later[1], name, hop) : null;
  }

  /** The attribute `name` of the component defined at `at`: in the type its function takes. */
  private async prop(path: string, at: number, owner: string, name: string): Promise<Place | null> {
    const code = await this.code(path);
    if (!code) return null;
    const s = code.clean, open = s.indexOf("(", at + owner.length), end = open < 0 || open - at > 400 ? -1 : code.closer(open);
    if (end < 0) return null;
    const own = defsOf(code, name).find((d) => d.kind === "member" && d.at > open && d.at < end);
    if (own) return this.place(path, code.text, own.at, true);
    const type = /[}\w$]\s*:\s*(?:\w+<)?([A-Z][\w$]*)/.exec(s.slice(open, end))?.[1];
    return type ? this.typed(path, code, at, type, name, 0) : null;
  }

  private async typed(path: string, code: Code, at: number, type: string, name: string, hop: number): Promise<Place | null> {
    const w = await this.what(type, at, code, path);
    return w && !w.whole ? this.within(w.path, w.at, w.name, name, hop + 1) : null;
  }

  // ---------------------------------------------------------------- the workspace, by its text

  /** The folder of the project the file is in: the nearest one with a package.json, a Cargo.toml and the like. */
  private async project(): Promise<string> {
    for (let dir = folder(this.ask.path); dir; dir = folder(dir)) if (await this.look.first(["package.json", "Cargo.toml", "go.mod", "pyproject.toml", "setup.py", "pom.xml", "build.gradle", "build.gradle.kts", "composer.json", "Gemfile", "Package.swift", "CMakeLists.txt"].map((f) => `${dir}/${f}`))) return dir;
    return "";
  }

  private async everywhere(name: string, member: boolean, here: Def[], code: Code): Promise<Answer> {
    const { path } = this.ask;
    return this.search(name, endingsFor(path), (c) => defsOf(c, name).filter((d) => {
      if (d.kind !== (member ? "member" : "outer")) return member && d.kind === "outer" && /^(go|rust|c|py)$/.test(c.family);
      // A module's own things can't be used from here by their name alone.
      return member || d.shared || c === code || c.family !== "js" || !/^\s*(?:import|export)\b/m.test(c.clean);
    }), here.length > 0 ? code : null, kindWords(path));
  }

  private async style(at: Pointed, pos: number): Promise<Answer> {
    const { path } = this.ask, code = await this.code(path);
    if (familyOf(path) === "css" && code && defsOf(code, at.text).some((d) => d.at === pos && !d.slight)) return { kind: "here" };
    const mark = at.kind === "class" ? "." : at.kind === "id" ? "#" : "";
    return this.search(at.text, ["css", "scss", "less", "sass"], (c) => defsOf(c, at.text).filter((d) => mark ? c.clean[d.at - 1] === mark : at.kind === "var"), familyOf(path) === "css" ? code : null, "style sheets");
  }

  private async search(name: string, ends: readonly string[], pick: (c: Code) => Def[], here: Code | null, where: string): Promise<Answer> {
    const { path, pos } = this.ask, fromTest = isTest(path), found: { place: Place; score: number }[] = [], done = new Set<string>();
    const add = (p: string, c: Code) => {
      done.add(p);
      for (const d of pick(c)) {
        if (p === path && pos >= d.at && pos <= d.at + name.length) continue;
        const score = (d.shared ? 40 : 0) + (d.slight ? 0 : 30) - Math.min(24, apart(p, path) * 4) + (p === path ? 15 : 0) - (isTest(p) && !fromTest ? 30 : 0) - (isMade(p) ? 35 : 0);
        found.push({ place: this.place(p, c.text, d.at, false), score });
      }
    };
    if (here) add(path, here);
    const { files, truncated } = await this.look.files(), project = await this.project(), until = performance.now() + SCAN_MS;
    this.check();
    let partial = truncated, room = SCAN_BYTES, left = SCAN_FILES;
    for (const dir of project ? [project, ""] : [""]) {
      const todo = files.filter((p) => !done.has(p) && (!dir || p.startsWith(`${dir}/`)) && ends.some((e) => p.endsWith(`.${e}`))).map((p) => ({ p, far: apart(p, path) + (isTest(p) || isMade(p) ? 100 : 0) })).sort((a, b) => a.far - b.far);
      for (let i = 0; i < todo.length; i += SCAN_AT_ONCE) {
        if (left <= 0 || room <= 0 || performance.now() > until) { partial = true; break; }
        const texts = await Promise.all(todo.slice(i, i + SCAN_AT_ONCE).map(async ({ p }) => ({ p, text: await this.look.read(p) })));
        this.check();
        for (const { p, text } of texts) { done.add(p); left--; room -= text?.length ?? 0; if (text?.includes(name) && text.length < 2_000_000) add(p, new Code(text, p)); }
      }
      // Its own project answers for itself, unless all there is only repeats the name.
      if (found.some((f) => f.score >= 40)) break;
    }
    if (!found.length) return { kind: "none", words: `No place that defines “${name}” was found in your ${where}.${partial ? " Not every file could be searched." : ""}` };
    found.sort((a, b) => b.score - a.score || a.place.path.localeCompare(b.place.path) || a.place.line - b.place.line);
    const [one, two] = found;
    if (one && (!two || one.score - two.score >= CLEAR)) return { kind: "go", place: one.place };
    return { kind: "several", places: found.slice(0, 40).map((f) => f.place), partial: partial || found.length > 40 };
  }
}
/** The most that is read of the workspace for one name. */
const SCAN_FILES = 2500, SCAN_BYTES = 24_000_000, SCAN_MS = 4_000, SCAN_AT_ONCE = 24;
/** How far ahead the likeliest must be of the next to be gone to without asking. */
const CLEAR = 25;
const nearest = (list: readonly string[], path: string): string | null => [...list].sort((a, b) => Number(isMade(a)) - Number(isMade(b)) || apart(a, path) - apart(b, path) || a.localeCompare(b))[0] ?? null;
