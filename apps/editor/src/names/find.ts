// Where the name at a place is defined, worked out the way a person would: what the file itself says first, then what it
// imports, then what the whole folder has. A place is only gone to straight away when it is the one answer; otherwise the
// choice is given, best first, and nothing found is said as that.
import { type Folder, type Packages, cFile, goFiles, javaFile, jsFile, jsonAt, namedFile, packagesOf, pythonFile, rustFile } from "./folder";
import { type Import, importsOf, jsImports, passedOn } from "./imports";
import type { Hit } from "./index";
import { type Binding, type Node, type Scopes, type Tree, meaning, scopesOf } from "./jsScope";
import { mask } from "./mask";
import { type Def, type Family, type Place, distance, familyOf, isTestPath, isVendorPath, placeAt, posOf } from "./model";
import { nearby } from "./near";
import { defsIn, pastBracket } from "./scan";

export type Answer =
  /** The one answer. `here`: it is the name itself, so there is nowhere to go. */
  | { kind: "at"; name: string; place: Place; here?: boolean }
  | { kind: "many"; name: string; places: Place[]; total: number }
  | { kind: "file"; path: string }
  | { kind: "link"; url: string }
  /** `why`: from a package that is not in the folder, part of the language, or a file that is not there. */
  | { kind: "none"; name: string; why?: { package: string } | "language" | "file" }
  | { kind: "nothing" };

export interface FindEnv extends Folder {
  /** The folder's definitions of a name, once they are read (index.ts). */
  known(name: string, family: Family): Promise<Hit[]>;
}
/** A definition in the file it is in. `shape`: where the braces of a type without a name open; `binding`: when it is the open file's own. */
interface Thing { path: string; text: string; def: Def; shape?: number; binding?: Binding }
export interface Spot { path: string; text: string; pos: number; /** The file's syntax tree, where there is one. */ tree?: Tree | null }

export const MAX_PLACES = 50;
const WORD = /[\p{L}\p{N}_$]/u;

/** The whole name around a position, or null between names. For CSS a name may hold dashes. */
export function wordAt(text: string, pos: number, dashes = false): { name: string; from: number; to: number } | null {
  const ok = (i: number): boolean => i >= 0 && i < text.length && (WORD.test(text[i] ?? "") || (dashes && text[i] === "-"));
  let from = pos, to = pos;
  while (ok(from - 1)) from--;
  while (ok(to)) to++;
  const name = text.slice(from, to);
  return name && !/^[\d-]+$/.test(name) && to - from <= 200 ? { name, from, to } : null;
}

const KEYWORDS: Partial<Record<Family, Set<string>>> = {
  js: new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield async await of as type namespace declare readonly abstract keyof infer is satisfies undefined string number boolean any unknown never object symbol bigint".split(" ")),
  py: new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self cls".split(" ")),
  rust: new Set("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while bool char str u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize f32 f64".split(" ")),
  go: new Set("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 byte rune bool error any float32 float64".split(" ")),
  java: new Set("abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static super switch synchronized this throw throws transient try void volatile while true false null var record".split(" ")),
  c: new Set("auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace template typename public private protected virtual override final using new delete this true false nullptr bool constexpr noexcept operator friend try catch throw include define ifdef ifndef endif pragma".split(" ")),
};
/** Names the language or the browser gives, which this folder does not define even if it has one that is spelt the same. */
const GIVEN = new Set("Promise Map Set WeakMap WeakSet WeakRef Object Array String Number Boolean Symbol BigInt Math JSON Date RegExp Error TypeError RangeError SyntaxError Function Proxy Reflect Intl Infinity NaN isNaN isFinite parseInt parseFloat console document window globalThis navigator location history localStorage sessionStorage indexedDB fetch setTimeout clearTimeout setInterval clearInterval queueMicrotask requestAnimationFrame cancelAnimationFrame structuredClone performance crypto process Buffer require module exports arguments URL URLSearchParams Headers Request Response Blob File FileReader FormData AbortController AbortSignal Event CustomEvent EventTarget KeyboardEvent MouseEvent PointerEvent HTMLElement Element Node Document Window TextEncoder TextDecoder ArrayBuffer Uint8Array Uint16Array Uint32Array Int8Array Int16Array Int32Array Float32Array Float64Array DataView MutationObserver ResizeObserver IntersectionObserver Worker WebSocket Partial Required Readonly Record Pick Omit Exclude Extract NonNullable Parameters ReturnType InstanceType Awaited ReadonlyArray ReadonlyMap ReadonlySet Iterable Iterator Generator AsyncGenerator AsyncIterable PromiseLike ArrayLike encodeURIComponent decodeURIComponent encodeURI decodeURI atob btoa alert confirm prompt".split(" "));
const GIVEN_IN: Partial<Record<Family, Set<string>>> = {
  js: GIVEN,
  py: new Set("print len range enumerate zip map filter sorted reversed list dict set tuple str int float bool bytes object type isinstance issubclass super property staticmethod classmethod getattr setattr hasattr open sum min max abs any all iter next repr hash id input vars dir format round pow divmod chr ord hex bin Exception ValueError TypeError KeyError IndexError AttributeError RuntimeError StopIteration OSError NotImplementedError __name__ __file__".split(" ")),
  rust: new Set("Option Some None Result Ok Err Vec String Box Rc Arc Self Iterator Clone Copy Debug Default Drop Eq Ord PartialEq PartialOrd Send Sync Sized Into From AsRef Fn FnMut FnOnce ToString ToOwned vec println eprintln print eprint format panic assert assert_eq assert_ne debug_assert write writeln matches todo unimplemented unreachable dbg derive test cfg".split(" ")),
  go: new Set("append cap close complex copy delete imag len make new panic print println real recover".split(" ")),
  java: new Set("String Integer Long Double Float Boolean Object List Map Set Optional System Math Override Deprecated Exception RuntimeException Thread Runnable".split(" ")),
  c: new Set("printf fprintf sprintf snprintf malloc calloc realloc free memcpy memset memmove strlen strcmp strncmp strcpy strncpy size_t ssize_t NULL std string vector int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE stdout stderr stdin".split(" ")),
};
/** What every array, text, list or element has: one place in the folder with that name says nothing about this use of it. */
export function isGivenMember(name: string): boolean {
  const things: unknown[] = [Array.prototype, String.prototype, Map.prototype, Set.prototype, Promise.prototype, RegExp.prototype, Date.prototype, Function.prototype, Object.prototype];
  if (typeof HTMLInputElement !== "undefined") things.push(HTMLInputElement.prototype);
  if (typeof KeyboardEvent !== "undefined") things.push(KeyboardEvent.prototype);
  return things.some((t) => { const at = t as object; return name in at || name.toLowerCase() in at; });
}

/** The headings' own way of making an address of their words. */
const slug = (s: string): string => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

export class Finder {
  private packages: Promise<Packages> | null = null;
  constructor(private env: FindEnv) {}
  /** Packages are read once and again only when one of them changed. */
  forgetPackages(): void { this.packages = null; }
  private pkgs = (): Promise<Packages> => (this.packages ??= packagesOf(this.env).catch((e: unknown) => { this.packages = null; throw e; }));

  async at(spot: Spot): Promise<Answer> {
    const { path, text, pos } = spot, family = familyOf(path);
    if (family === "js" && spot.tree) return this.js(spot, spot.tree);
    if (family === "md") return this.markdown(spot);
    if (!family) return this.quoted(spot, text);
    const masked = mask(text, family, path), at = wordAt(text, pos, family === "css");
    if (family === "css") return this.css(spot, masked);
    // An import's own words say which file.
    const include = importsOf(text, family, masked).find((i) => pos >= i.at && pos <= i.at + i.module.length);
    if (include && (family === "c" || family === "go" || family === "java")) { const f = await this.moduleFile(include.module, path, family); return f ? { kind: "file", path: f } : { kind: "none", name: include.module, why: { package: include.module } }; }
    if (!at || masked.slice(at.from, at.to) !== at.name) return this.quoted(spot, masked);
    if (KEYWORDS[family]?.has(at.name)) return { kind: "nothing" };
    return this.plain(spot, family, masked, at);
  }

  // -------------------------------------------------------------- shared

  private place(path: string, text: string, d: Pick<Def, "from"> & Partial<Def>): Place { return { ...placeAt(path, text, d.from), ...(d.kind ? { kind: d.kind } : {}), ...(d.owner ? { owner: d.owner } : {}) }; }
  private one(name: string, spot: Spot, path: string, text: string, d: Pick<Def, "from"> & Partial<Def>): Answer {
    const here = path === spot.path && spot.pos >= d.from && spot.pos <= d.from + name.length;
    return { kind: "at", name, place: this.place(path, text, d), ...(here ? { here } : {}) };
  }

  /** What a list of definitions comes to: one place, a choice, or nothing. `sure`: a single one is certainly it. */
  private async choose(name: string, spot: Spot, hits: readonly Hit[], sure: boolean | "near" = true): Promise<Answer> {
    let list = [...hits];
    const brought = (list.length > 1 || sure === "near") && familyOf(spot.path) === "js" ? await this.broughtIn(spot) : new Set<string>(), far = (p: string) => (p === spot.path ? -2 : brought.has(p) ? -1 : distance(spot.path, p));
    const without = (bad: (h: Hit) => boolean) => { const rest = list.filter((h) => !bad(h)); if (rest.length) list = rest; };
    // A promise of one gives way to the one that is written out; a test's or a bundled copy's to the real one.
    without((h) => !!h.weak);
    if (!isTestPath(spot.path)) without((h) => isTestPath(h.path));
    if (!isVendorPath(spot.path)) without((h) => isVendorPath(h.path));
    if (familyOf(spot.path) === "css" || name.startsWith("--") || name.startsWith(".")) without((h) => h.kind === "selector" && !h.main);
    list.sort((a, b) => far(a.path) - far(b.path) || a.path.localeCompare(b.path) || a.from - b.from);
    // Several of one name in one file and one class are one thing written several times.
    const seen = new Set<string>();
    list = list.filter((h) => { const key = `${h.path}\0${h.owner ?? (h.kind === "property" ? h.from : "")}\0${h.kind === "type" ? "t" : ""}`; if (seen.has(key)) return false; seen.add(key); return true; });
    const total = list.length, places: Place[] = [], from: Hit[] = [];
    for (const h of list.slice(0, MAX_PLACES)) {
      const text = await this.env.read(h.path);
      if (text === null) continue;
      // The file may have changed since it was read: where the name is now is what counts.
      const now = text.startsWith(h.name, h.from) || h.kind === "heading" ? h : defsIn(h.path, text).find((d) => d.name === h.name && d.owner === h.owner) ?? null;
      if (now) { places.push(this.place(h.path, text, now)); from.push({ ...h, from: now.from }); }
    }
    const [only] = places, [hit] = from;
    if (!only || !hit) return { kind: "none", name };
    // Of what is not known, the one place there is must also be close by to be taken for it.
    if (places.length === 1 && (sure === true || (sure === "near" && far(hit.path) <= 2))) return { kind: "at", name, place: only, ...(hit.path === spot.path && spot.pos >= hit.from && spot.pos <= hit.from + name.length ? { here: true } : {}) };
    return { kind: "many", name, places, total };
  }

  /** The files the open one imports: what it uses is more likely theirs. */
  private async broughtIn(spot: Spot): Promise<Set<string>> {
    const out = new Set<string>();
    await Promise.all([...new Set(jsImports(spot.text, mask(spot.text, "js")).map((i) => i.module))].slice(0, 80).map(async (m) => { const f = await jsFile(m, spot.path, this.env, this.pkgs).catch(() => null); if (f) out.add(f); }));
    return out;
  }

  /** What a string, or a file of no known language, says at the place: a file's name, or a class of the page. */
  private async quoted(spot: Spot, code: string): Promise<Answer> {
    const { text, pos, path } = spot, ok = (i: number): boolean => i >= 0 && i < text.length && /[^\s"'`<>|(){}[\],;=*?]/.test(text[i] ?? "");
    let from = pos, to = pos;
    while (ok(from - 1)) from--;
    while (ok(to)) to++;
    const words = text.slice(from, to);
    if (familyOf(path) === null && /^#\//.test(words) && /\.(json|jsonc)$/.test(path)) {
      const found = jsonAt(text, words.slice(2).split("/").map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~")));
      if (found >= 0) return this.one(words, spot, path, text, { from: found });
    }
    if (/[./]/.test(words) && words.length < 400) { const f = await namedFile(words, path, this.env); if (f) return { kind: "file", path: f }; if (/^\.{1,2}\//.test(words)) return { kind: "none", name: words, why: "file" }; }
    // `class="card wide"`, `var(--gap)`: written in a string, defined in a style sheet.
    const css = wordAt(text, pos, true), inString = familyOf(path) === null ? /\.(html?|vue|svelte|astro|php|erb)$/i.test(path) : code[pos] !== text[pos] || code[pos - 1] !== text[pos - 1];
    if (css && inString && (familyOf(path) === "js" || familyOf(path) === null)) {
      const hits = await this.env.known(css.name.startsWith("--") ? css.name : `.${css.name}`, "css");
      if (hits.length) return this.choose(css.name.startsWith("--") ? css.name : `.${css.name}`, spot, hits);
      if (/\bclass(Name)?\s*=\s*["'{][^"'>]*$/.test(text.slice(Math.max(0, pos - 200), pos))) return { kind: "none", name: `.${css.name}` };
    }
    return { kind: "nothing" };
  }

  // -------------------------------------------------------------- styles and pages

  private async css(spot: Spot, masked: string): Promise<Answer> {
    const { text, pos } = spot, at = wordAt(text, pos, true);
    if (!at || masked.slice(at.from, at.to) !== at.name) return this.quoted(spot, masked);
    const sign = text[at.from - 1], line = text.slice(text.lastIndexOf("\n", at.from) + 1, at.from);
    const name = at.name.startsWith("--") ? at.name : (sign === "." || sign === "#" || sign === "$" || sign === "@") && !/\d$/.test(text[at.from - 2] ?? "") ? sign + at.name : at.name;
    if (name === at.name && !name.startsWith("--") && !/animation(-name)?\s*:|@include\s|@extend\s|@keyframes\s|@mixin\s|=\s*$/.test(line)) return this.quoted(spot, masked);
    const hits = await this.env.known(name, "css"), own = hits.find((h) => h.path === spot.path && h.from <= at.from && h.from + h.name.length >= at.to);
    // On a definition already: the others are shown, or that this is the only one.
    if (own && (own.main || !hits.some((h) => h.main))) return this.one(name, { ...spot, pos: own.from }, spot.path, text, own);
    return this.choose(name, spot, hits);
  }

  private async markdown(spot: Spot): Promise<Answer> {
    const { text, pos, path } = spot, from = text.lastIndexOf("\n", pos - 1) + 1, nl = text.indexOf("\n", pos), line = text.slice(from, nl < 0 ? text.length : nl), x = pos - from;
    let to: string | null = null;
    for (const m of line.matchAll(/!?\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]*)>?[^)]*\)|\[((?:[^\]\\]|\\.)*)\]\[([^\]]*)\]|<([a-z][\w+.-]*:[^>\s]+)>|(?<![(<\w])(https?:\/\/[^\s)>\]]+)|^\s{0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s|$)|\[([^\]]+)\](?![[(:])/g)) {
      if (x < m.index || x > m.index + m[0].length) continue;
      const label = m[2] !== undefined ? m[3] || m[2] : m[8];
      if (label !== undefined) {
        const ref = [...text.matchAll(/^ {0,3}\[([^\]\n]+)\]:/gm)].find((r) => r[1]?.trim().toLowerCase() === label.trim().toLowerCase());
        if (ref) return this.one(label, spot, path, text, { from: ref.index + ref[0].indexOf("[") + 1 });
        continue;
      }
      to = m[1] ?? m[4] ?? m[5] ?? m[7] ?? null;
      break;
    }
    if (to === null) return this.quoted(spot, text);
    if (/^[a-z][\w+.-]*:/i.test(to)) return { kind: "link", url: to };
    const hash = to.indexOf("#");
    let file = hash < 0 ? to : to.slice(0, hash), part = hash < 0 ? "" : to.slice(hash + 1);
    try { file = decodeURIComponent(file); part = decodeURIComponent(part); } catch { /* as written */ }
    const target = file ? await namedFile(/^\.{0,2}\//.test(file) ? file : `./${file}`, path, this.env) ?? await namedFile(file, path, this.env) : path;
    if (!target) return { kind: "none", name: file, why: "file" };
    if (!part) return { kind: "file", path: target };
    const there = target === path ? text : await this.env.read(target) ?? "", seen = new Map<string, number>(), line1 = /^L(\d+)/.exec(part);
    if (line1) { let p = 0; for (let n = 1; n < Number(line1[1]); n++) { const at = there.indexOf("\n", p); if (at < 0) break; p = at + 1; } return { kind: "at", name: part, place: placeAt(target, there, p) }; }
    for (const d of defsIn(target, there)) { const s = slug(d.name), n = seen.get(s) ?? 0; seen.set(s, n + 1); if ((n ? `${s}-${n}` : s) === part.toLowerCase()) return { kind: "at", name: d.name, place: this.place(target, there, d) }; }
    return target === path ? { kind: "none", name: `#${part}` } : { kind: "file", path: target };
  }

  // -------------------------------------------------------------- JavaScript and TypeScript

  private async js(spot: Spot, tree: Tree): Promise<Answer> {
    const { path, text, pos } = spot, node = leafAt(tree, pos, text);
    if (!node) return { kind: "nothing" };
    if (node.name === "String" || node.name === "TemplateString" || node.name === "JSXAttributeValue") {
      const up = node.parent?.name, spec = text.slice(node.from + 1, node.to - 1);
      const calls = /(?:\brequire|\bimport|\bmock|\bimportActual|\bresolve)\s*(?:<[^>]*>)?\(\s*$/.test(text.slice(Math.max(0, node.from - 60), node.from));
      if (up === "ImportDeclaration" || up === "ExportDeclaration" || up === "DynamicImport" || calls) {
        const file = await jsFile(spec, path, this.env, this.pkgs);
        return file ? { kind: "file", path: file } : { kind: "none", name: spec, why: spec.startsWith(".") ? "file" : { package: spec } };
      }
      return this.quoted(spot, blankAt(text, node));
    }
    if (/Comment/.test(node.name)) return this.quoted(spot, blankAt(text, node));
    const name = text.slice(node.from, node.to), up = node.parent;
    if (!/^#?[\p{L}\p{N}_$]+$/u.test(name) || KEYWORDS.js?.has(name)) return { kind: "nothing" };
    const scopes = scopesOf(text, tree);
    switch (node.name) {
      case "PropertyName": case "PrivatePropertyName": case "PropertyDefinition": case "PrivatePropertyDefinition": {
        if (up?.name === "Property" && up.firstChild === null) return { kind: "nothing" };
        const short = up?.name === "Property" && !up.firstChild?.nextSibling;
        if (!short) return this.member(spot, scopes, node, name);
        return this.named(spot, scopes, name, "value");
      }
      case "JSXIdentifier": {
        if (up?.name === "JSXAttribute") return this.member(spot, scopes, node, name);
        if (up?.name === "JSXBuiltin") return { kind: "nothing" };
        if (up?.name === "JSXMemberExpression" && up.firstChild && up.firstChild.from !== node.from) return this.member(spot, scopes, node, name);
        return this.named(spot, scopes, name, "value");
      }
      case "VariableName": case "VariableDefinition": {
        const from = up?.name === "ExportGroup" ? siblingString(up) : null;
        if (from) { const file = await jsFile(text.slice(from.from + 1, from.to - 1), path, this.env, this.pkgs); // `export { a as b } from "./x"`: b is what others say, and a is that file's word for both.
          const said = /([\w$]+)\s+(?:as\s+)$/.exec(text.slice(Math.max(0, node.from - 200), node.from))?.[1] ?? name, hit = file && await this.within(file, said); return hit ? this.one(said, spot, hit.path, hit.text, hit.def) : { kind: "none", name }; }
        // `import { a as b }`: a is the other file's word.
        if (up?.name === "ImportGroup") {
          const b = scopes.bindings.find((x) => x.kind === "import" && x.source && (x.from === node.from || (x.source.name === name && between(x, node, text))));
          if (b?.source) return this.imported(spot, b, name);
        }
        return this.named(spot, scopes, name, "value", node.from);
      }
      case "TypeName": case "TypeDefinition": return this.named(spot, scopes, name, "type", node.from);
      default: return { kind: "nothing" };
    }
  }

  private async named(spot: Spot, scopes: Scopes, name: string, space: "value" | "type", at = spot.pos): Promise<Answer> {
    const own = scopes.bindings.find((b) => b.from === at && b.name === name), found = own ? [own] : meaning(scopes, name, at, space), any = found.length ? found : meaning(scopes, name, at, "both");
    // Of overloads the last is the one written out.
    const b = any.at(-1);
    if (b?.source) return this.imported(spot, b, name);
    if (b) {
      const required = requiredFrom(spot.text, b);
      if (required) { const file = await jsFile(required.module, spot.path, this.env, this.pkgs), hit = file && (required.name === "*" ? null : await this.within(file, required.name)); if (hit) return this.one(required.name, spot, hit.path, hit.text, hit.def); if (file) return { kind: "file", path: file }; }
      const kind = b.kind === "import" || b.kind === "parameter" ? "variable" : b.kind;
      return this.one(name, spot, spot.path, spot.text, { from: b.from, kind });
    }
    if (GIVEN.has(name)) return { kind: "none", name, why: "language" };
    const hits = (await this.env.known(name, "js")).filter((h) => !h.owner && !h.local), shared = hits.filter((h) => h.shared || /\.d\.ts$/.test(h.path));
    // Neither made nor imported here: another file's own, unshared name is not what is meant, but it may be what is looked for.
    return this.choose(name, spot, shared.length ? shared : hits, shared.length > 0);
  }

  private async imported(spot: Spot, b: Binding, name: string): Promise<Answer> {
    const src = b.source;
    if (!src) return { kind: "none", name };
    const file = await jsFile(src.module, spot.path, this.env, this.pkgs);
    if (!file) return { kind: "none", name, why: src.module.startsWith(".") ? "file" : { package: src.module } };
    if (src.name === "*") return { kind: "file", path: file };
    const hit = await this.within(file, src.name);
    // The file is certain even when what it calls the name is not found.
    return hit ? this.one(src.name === "default" ? name : src.name, spot, hit.path, hit.text, hit.def) : { kind: "file", path: file };
  }

  /** `name` as a file gives it to others, through the files it takes it from. */
  private async within(path: string, name: string, seen = new Set<string>()): Promise<Thing | null> {
    const key = `${path}\0${name}`;
    if (seen.has(key) || seen.size > 200) return null;
    seen.add(key);
    const text = await this.env.read(path);
    if (text === null || familyOf(path) !== "js") return null;
    const masked = mask(text, "js"), defs = defsIn(path, text, masked).filter((d) => !d.owner && !d.local), pass = passedOn(text, masked);
    const own = defs.filter((d) => (name === "default" ? d.main : d.name === name && (d.shared || !pass.length || /\.d\.ts$/.test(path))));
    const best = own.find((d) => !d.weak) ?? own[0];
    if (best) return { path, text, def: best };
    for (const p of pass) {
      if (p.as !== name) continue;
      if (p.module === null) { const d = defs.find((x) => x.name === p.name && !x.weak) ?? defs.find((x) => x.name === p.name); if (d) return { path, text, def: d }; const i = jsImports(text, masked).find((x) => x.local === p.name); const hit = i && await this.through(path, i, seen); if (hit) return hit; continue; }
      const file = await jsFile(p.module, path, this.env, this.pkgs);
      if (!file) continue;
      if (p.name === "*") { const there = await this.env.read(file); return there === null ? null : { path: file, text: there, def: { name, kind: "module", from: 0 } }; }
      const hit = await this.within(file, p.name, seen);
      if (hit) return hit;
    }
    if (name === "default") {
      // `export default` of something without a name, or of what it imported.
      const m = /^[ \t]*export[ \t]+default\b[ \t]*([\w$]*)/m.exec(masked), i = m?.[1] ? jsImports(text, masked).find((x) => x.local === m[1]) : undefined, hit = i && await this.through(path, i, seen);
      if (hit) return hit;
      if (m) return { path, text, def: { name: "default", kind: "constant", from: m.index + m[0].indexOf("export") } };
    }
    for (const p of pass) if (p.as === "*" && p.module && name !== "default") { const file = await jsFile(p.module, path, this.env, this.pkgs), hit = file && await this.within(file, name, seen); if (hit) return hit; }
    return defs.find((d) => d.name === name) ? { path, text, def: defs.find((d) => d.name === name) as Def } : null;
  }
  private async through(path: string, i: Import, seen: Set<string>): Promise<Thing | null> { const file = await jsFile(i.module, path, this.env, this.pkgs); return file && i.name ? this.within(file, i.name, seen) : null; }

  /** `thing.name`: the member of what `thing` is, when that can be told; else every member of that name. */
  private async member(spot: Spot, scopes: Scopes, node: Node, name: string): Promise<Answer> {
    const { path, text } = spot, up = node.parent, defs = defsIn(path, text), here = defs.find((d) => d.from === node.from), in_ = { spot, scopes, defs };
    if (here) return this.one(name, spot, path, text, here);
    const dotted = up?.name === "MemberExpression" || up?.name === "JSXMemberExpression", obj = dotted ? up.firstChild : null;
    if (obj) {
      const word = text.slice(obj.from, obj.to), b = /^[\w$]+$/.test(word) ? meaning(scopes, word, obj.from, "both").at(-1) : undefined;
      if (b?.source?.name === "*") {
        const file = await jsFile(b.source.module, path, this.env, this.pkgs);
        if (!file) return { kind: "none", name, why: b.source.module.startsWith(".") ? "file" : { package: b.source.module } };
        const hit = await this.within(file, name);
        if (hit) return this.one(name, spot, hit.path, hit.text, hit.def);
      }
      const thing = await this.whatIs(in_, obj), hit = thing && await this.memberOf(thing, name, obj.name === "super");
      if (hit) return this.one(name, spot, hit.path, hit.text, hit.def);
      if (b?.source && !thing && !b.source.module.startsWith(".") && !await jsFile(b.source.module, path, this.env, this.pkgs)) return { kind: "none", name, why: { package: b.source.module } };
      if (!b && GIVEN.has(word)) return { kind: "none", name, why: "language" };
    } else if (up?.name === "JSXAttribute") {
      // `<Card wide />`: what the component says it takes.
      const tag = up.parent?.firstChild?.nextSibling, comp = tag && (tag.name === "JSXIdentifier" || tag.name === "JSXMemberExpression") ? tag : null;
      const a = comp && await this.at({ ...spot, pos: comp.to }), def = a ? await this.reached(a) : null, hit = def && await this.propOf(def, name);
      if (hit) return this.one(name, spot, hit.path, hit.text, hit.def);
      if (!comp) return { kind: "none", name, why: "language" };
    } else if (up?.name === "Property") {
      // A key of an object that is said to be of a type.
      const holder = up.parent?.parent, b = holder?.name === "VariableDeclaration" ? scopes.bindings.find((x) => x.init?.from === up.parent?.from) : undefined, thing = b?.type ? await this.typeIn(path, text, scopes, b.type) : null, hit = thing && await this.memberOf(thing, name);
      if (hit) return this.one(name, spot, hit.path, hit.text, hit.def);
    }
    // Shapes written out where they are used have no name to be listed under: the ones of this file are looked at too.
    const masked = mask(text, "js"), inline: Hit[] = [...masked.matchAll(new RegExp(String.raw`(?<=[{,;(\n]\s*)${name.replace(/[$]/g, "\\$&")}(?=\s*\??\s*:)`, "g"))].filter((m) => m.index !== node.from && !defs.some((d) => d.from === m.index)).slice(0, 10).map((m) => ({ name, kind: "property" as const, from: m.index, path }));
    const hits = (await this.env.known(name, "js")).filter((h) => (h.owner && h.kind !== "module") || (!h.local && h.kind !== "type"));
    const members = hits.filter((h) => h.owner), list = [...(members.length || inline.length ? members : hits), ...inline], given = isGivenMember(name);
    // A key nobody else has is made right there.
    if (!list.length && up?.name === "Property") return this.one(name, spot, path, text, { from: node.from, kind: "property" });
    if (!list.length && given) return { kind: "none", name, why: "language" };
    // What it belongs to is not known: only a name that is nobody else's is certain, and a key may be anybody's.
    return this.choose(name, spot, list, dotted && !given && "near");
  }

  /** What a value is, as far as the text says it: the class or type it has, or the object it was written as. */
  private async whatIs(at: { spot: Spot; scopes: Scopes; defs: Def[] }, n: Node, hops = 0): Promise<Thing | null> {
    const { spot: { path, text }, scopes, defs } = at;
    if (hops > 6) return null;
    const inner = (): Node | null => { for (let c = n.firstChild; c; c = c.nextSibling) if (!/^[(!]$|^(await|LogicOp|as|satisfies)$/.test(c.name)) return c; return null; };
    switch (n.name) {
      case "this": case "super": { let c: Node | null = n; while (c && c.name !== "ClassDeclaration" && c.name !== "ClassExpression") c = c.parent; const cls = c && defs.find((d) => d.kind === "class" && c && d.from > c.from && d.from < c.to); return cls ? { path, text, def: cls } : null; }
      case "ParenthesizedExpression": case "UnaryExpression": case "AwaitExpression": case "PostfixExpression": { const i = inner(); return i && i !== n ? this.whatIs(at, i, hops + 1) : null; }
      case "NewExpression": { let c = n.firstChild; while (c && c.name !== "VariableName") c = c.nextSibling; return c ? this.typeNamed(path, text, scopes, text.slice(c.from, c.to), c.from) : null; }
      case "BinaryExpression": { const as = n.firstChild?.nextSibling; return as && text.slice(as.from, as.to) === "as" && as.nextSibling ? this.typeIn(path, text, scopes, as.nextSibling) : n.firstChild ? this.whatIs(at, n.firstChild, hops + 1) : null; }
      case "CallExpression": { const f = n.firstChild && await this.valueAt(at, n.firstChild, hops + 1); return f ? this.givesBack(f) : null; }
      case "VariableName": case "JSXIdentifier": case "MemberExpression": case "JSXMemberExpression": { const v = await this.valueAt(at, n, hops + 1); return v ? this.typeOfDef(v, at, hops + 1) : null; }
      default: return null;
    }
  }
  /** Where the value a name or `a.b` stands for is made. */
  private async valueAt(at: { spot: Spot; scopes: Scopes; defs: Def[] }, n: Node, hops: number): Promise<Thing | null> {
    const { spot, scopes, defs } = at, { path, text } = spot, word = text.slice(n.from, n.to);
    if (n.name === "MemberExpression" || n.name === "JSXMemberExpression") {
      const obj = n.firstChild; let last: Node | null = obj;
      while (last?.nextSibling) last = last.nextSibling;
      if (!obj || !last || last === obj || !/PropertyName|JSXIdentifier/.test(last.name)) return null;
      const name = text.slice(last.from, last.to), of = /^[\w$]+$/.test(text.slice(obj.from, obj.to)) ? meaning(scopes, text.slice(obj.from, obj.to), obj.from, "both").at(-1) : undefined;
      if (of?.source?.name === "*") { const file = await jsFile(of.source.module, path, this.env, this.pkgs); return file ? this.within(file, name) : null; }
      const thing = await this.whatIs(at, obj, hops + 1);
      return thing && this.memberOf(thing, name, obj.name === "super");
    }
    const b = meaning(scopes, word, n.from, "value").at(-1);
    if (b?.source) return this.reached(await this.imported(spot, b, word));
    if (!b) return null;
    return { path, text, def: defs.find((d) => d.from === b.from) ?? { name: word, kind: b.kind === "constant" ? "constant" : "variable", from: b.from }, binding: b };
  }
  /** The type a definition says it has, or itself when it is a class, a type or an object. */
  private async typeOfDef(v: Thing, at: { spot: Spot; scopes: Scopes; defs: Def[] } | null, hops: number): Promise<Thing | null> {
    const b = v.binding;
    if (b && at) {
      if (b.type) return this.typeIn(v.path, v.text, at.scopes, b.type);
      if (b.init && b.init.name !== "ObjectExpression") return this.whatIs(at, b.init, hops + 1);
      return b.init ? v : null;
    }
    if (v.def.kind === "class" || v.def.kind === "type") return v;
    const masked = mask(v.text, "js"), after = masked.slice(v.def.from + v.def.name.length, v.def.from + v.def.name.length + 600), said = /^\s*[?!]?\s*:\s*(?=[\w${(])/.exec(after);
    if (said) return this.typeAt(v, masked, v.def.from + v.def.name.length + said[0].length);
    const made = /^\s*=\s*new\s+([\w$]+)/.exec(after)?.[1], call = /^\s*=\s*([\w$]+)\s*(?:<[^<>()]*>)?\(/.exec(after)?.[1];
    if (made) return this.typeNamed(v.path, v.text, null, made, v.def.from);
    if (call) { const f = defsIn(v.path, v.text, masked).find((d) => d.name === call && !d.owner && !d.local && !d.weak), i = f ? null : jsImports(v.text, masked).find((x) => x.local === call), fn = f ? { path: v.path, text: v.text, def: f } : i && await this.through(v.path, i, new Set()); return fn ? this.givesBack(fn) : null; }
    return /^\s*=\s*(?:Object\.freeze\(\s*)?\{/.test(after) ? v : null;
  }
  /** What a function says it gives back. */
  private async givesBack(f: Thing): Promise<Thing | null> {
    const masked = mask(f.text, "js"), from = f.def.from + f.def.name.length;
    // `name(…): Type`, `name = (…): Type =>`, `name: (…) => Type`.
    const m = /^\s*[?!]?\s*(?::\s*|=\s*(?:[\w$.]+\(\s*)?(?:async\s+)?)?(?:async\s+)?(?:function\s*[\w$]*\s*)?(?:<[^()]*?>\s*)?\(/.exec(masked.slice(from, from + 600));
    if (!m) return null;
    const past = pastBracket(masked, from + m[0].length - 1), said = /^\s*(?::|=>)\s*(?=[\w${(])/.exec(masked.slice(past, past + 40));
    if (!said || (said[0].includes("=>") && !/^\s*[?!]?\s*:/.test(m[0]))) return null;
    return this.typeAt(f, masked, past + said[0].length);
  }
  /** The type written at `at`: a shape written out right there, or the name of one. */
  private async typeAt(v: Thing, masked: string, at: number): Promise<Thing | null> {
    const words = masked.slice(at, at + 300);
    if (words[0] === "{") return { path: v.path, text: v.text, def: { ...v.def, kind: "type" }, shape: at };
    const wrapped = /^(?:Promise|Readonly|Partial|Required|NonNullable|Awaited)\s*<\s*/.exec(words);
    if (wrapped) return this.typeAt(v, masked, at + wrapped[0].length);
    const name = /^(?:readonly\s+)?([\w$]+)(?!\s*(?:<[^<>]*>\s*)?\[)/.exec(words)?.[1];
    return name ? this.typeNamed(v.path, v.text, null, name, at) : null;
  }
  private async typeIn(path: string, text: string, scopes: Scopes, n: Node): Promise<Thing | null> {
    const at = n.name === "TypeAnnotation" ? n.firstChild?.nextSibling : n;
    if (!at) return null;
    if (at.name === "ObjectType") return { path, text, def: { name: "", kind: "type", from: at.from }, shape: at.from };
    if (at.name === "ParameterizedType" && /^(Promise|Readonly|Partial|Required|NonNullable|Awaited)$/.test(text.slice(at.firstChild?.from, at.firstChild?.to))) { const arg = at.firstChild?.nextSibling?.firstChild?.nextSibling; return arg ? this.typeIn(path, text, scopes, arg) : null; }
    const named = at.name === "ParameterizedType" ? at.firstChild : at;
    if (named?.name === "TypeName") return this.typeNamed(path, text, scopes, text.slice(named.from, named.to), named.from);
    if (at.name === "UnionType" || at.name === "IntersectionType" || at.name === "ParenthesizedType") for (let c = at.firstChild; c; c = c.nextSibling) { const hit = /Type/.test(c.name) ? await this.typeIn(path, text, scopes, c) : null; if (hit) return hit; }
    return null;
  }
  /** What a component takes under `name`: from the type of its first parameter, or the pattern it takes it apart with. */
  private async propOf(comp: Thing, name: string): Promise<Thing | null> {
    const masked = mask(comp.text, "js"), from = comp.def.from + comp.def.name.length, open = masked.indexOf("(", from);
    if (open < 0 || open - from > 300) return null;
    // `memo(function Card({ … }: P) {`, `forwardRef<A, B>((…) =>`: the first bracket may be the wrapper's.
    let i = open + 1;
    const wrap = /^\s*(?:async\s+)?(?:function\s*[\w$]*\s*)?(?:<[^()]*?>\s*)?\(/.exec(masked.slice(i, i + 200));
    if (wrap) i += wrap[0].length;
    while (/\s/.test(masked[i] ?? "")) i++;
    const pattern = masked[i] === "{" ? i : -1, after = pattern >= 0 ? pastBracket(masked, i) : i + (/^[\w$]+/.exec(masked.slice(i, i + 100))?.[0].length ?? 0), said = /^\s*:\s*/.exec(masked.slice(after, after + 40));
    const type = said && await this.typeAt(comp, masked, after + said[0].length), hit = type && await this.memberOf(type, name);
    if (hit) return hit;
    const key = pattern >= 0 ? keyAt(masked, pattern, name) : -1;
    return key >= 0 ? { path: comp.path, text: comp.text, def: { name, kind: "property", from: key, owner: comp.def.name } } : null;
  }
  private async reached(a: Answer): Promise<Thing | null> {
    if (a.kind !== "at") return null;
    const text = await this.env.read(a.place.path);
    if (text === null) return null;
    const { path, line, col } = a.place, from = posOf(text, line, col);
    return { path, text, def: defsIn(path, text).find((d) => d.from === from) ?? { name: a.name, kind: a.place.kind ?? "constant", from } };
  }
  private async typeNamed(path: string, text: string, scopes: Scopes | null, name: string, at: number): Promise<Thing | null> {
    const own = defsIn(path, text).find((d) => d.name === name && (d.kind === "class" || d.kind === "type"));
    if (own) return { path, text, def: own };
    const b = scopes ? meaning(scopes, name, at, "type").at(-1)?.source : jsImports(text, mask(text, "js")).find((i) => i.local === name);
    if (!b?.name || b.name === "*") return null;
    const file = await jsFile(b.module, path, this.env, this.pkgs);
    return file ? this.within(file, b.name) : null;
  }
  /** The member `name` of a class or type, or a key of an object written out where it is made; else what it extends has. */
  private async memberOf(of: Thing, name: string, above = false, hops = 0): Promise<Thing | null> {
    const { path, text, def } = of;
    if (of.shape !== undefined) { const at = keyAt(mask(text, "js"), of.shape, name); return at < 0 ? null : { path, text, def: { name, kind: "property", from: at, ...(def.name ? { owner: def.name } : {}) } }; }
    if (!above) {
      const list = defsIn(path, text).filter((d) => d.owner === def.name && d.name === name), own = list.find((d) => !d.weak) ?? list[0];
      if (own) return { path, text, def: own };
    }
    const masked = mask(text, "js"), after = def.from + def.name.length;
    if (def.kind === "constant" || def.kind === "variable") {
      const m = /^(?:\s*:[^=;]*)?\s*=\s*(?:Object\.freeze\(\s*)?\{/.exec(masked.slice(after, after + 400));
      if (!m) return null;
      const at = keyAt(masked, after + m[0].length - 1, name);
      return at < 0 ? null : { path, text, def: { name, kind: "property", from: at, owner: def.name } };
    }
    if (def.kind !== "class" && def.kind !== "type") return null;
    if (hops > 4) return null;
    for (const m of (/^(?:<[^{]*?>)?\s*(?:extends|implements)\s+([^{]*)\{/.exec(masked.slice(after, after + 600))?.[1] ?? "").matchAll(/(?<![\w$.<])([\w$]+)/g)) {
      if (!m[1] || m[1] === "implements" || m[1] === "extends") continue;
      const next = await this.typeNamed(path, text, null, m[1], def.from), hit = next && await this.memberOf(next, name, false, hops + 1);
      if (hit) return hit;
    }
    return null;
  }

  // -------------------------------------------------------------- the languages read from their text

  private async moduleFile(module: string, path: string, family: Family): Promise<string | null> {
    if (family === "py") return pythonFile(module, path, this.env);
    if (family === "java") return javaFile(module, this.env);
    if (family === "c") return cFile(module, path, this.env);
    if (family === "go") { const files = (await goFiles(module, path, this.env)).filter((f) => !f.endsWith("_test.go")), last = module.slice(module.lastIndexOf("/") + 1); return files.find((f) => f.endsWith(`/${last}.go`) || f.endsWith("/doc.go")) ?? files[0] ?? null; }
    return null;
  }
  private async inFile(path: string, name: string, owner?: string): Promise<Thing | null> {
    const text = await this.env.read(path);
    if (text === null) return null;
    const list = defsIn(path, text).filter((d) => d.name === name && (owner ? d.owner === owner : !d.local)), def = list.find((d) => !d.weak && !d.owner === !owner) ?? list.find((d) => !d.weak) ?? list[0];
    return def ? { path, text, def } : null;
  }

  private async plain(spot: Spot, family: Family, masked: string, at: { name: string; from: number; to: number }): Promise<Answer> {
    const { path, text } = spot, { name } = at, defs = defsIn(path, text, masked);
    const here = defs.find((d) => d.from === at.from);
    if (here && !(family === "rust" && here.kind === "module" && here.weak)) return this.one(name, { ...spot, pos: at.from }, path, text, here);
    const found = (f: Thing | null | undefined): Answer | null => (f ? this.one(name, spot, f.path, f.text, f.def) : null);
    const imports = importsOf(text, family, masked);
    // What stands before it: `a.b.name`, `a::b::name`, `p->name`.
    const before = /((?:[\p{L}_$][\p{L}\p{N}_$]*(?:::<[^<>]*>|\(\))?\s*(?:\.|::|->)\s*)+)$/u.exec(masked.slice(Math.max(0, at.from - 300), at.from)), chain = before?.[1]?.split(/\s*(?:\.|::|->)\s*/).filter(Boolean) ?? [];
    const dotted = /(?:[.]|::|->)\s*$/.test(masked.slice(Math.max(0, at.from - 20), at.from));
    // Rust: `mod name;` is its file, and `use` says its path.
    if (family === "rust") { const r = await this.rust(spot, masked, at, imports, chain, !!here); if (r) return r; }
    if (family === "py") {
      const line = masked.slice(masked.lastIndexOf("\n", at.from) + 1, at.from), from = /^\s*from\s+(\.*[\w.]*)$/.exec(line), imp = /^\s*import\s+(?:[\w. ]+,\s*)*([\w.]*)$/.exec(line);
      if (from || imp) { const module = ((from ?? imp)?.[1] ?? "") + name, f = await pythonFile(module, path, this.env); return f ? { kind: "file", path: f } : { kind: "none", name: module, why: { package: module } }; }
      const inner = !dotted ? nearby(masked, at.from, name, family) : null;
      if (inner !== null) { const i = imports.find((x) => x.local === name && x.name !== undefined && masked.slice(Math.max(0, inner - 200), inner).split("\n").at(-1)?.includes("import")); if (!i) return this.one(name, spot, path, text, { from: inner, kind: "variable" }); }
      if (chain.length && dotted) {
        const [head = ""] = chain;
        if (head === "self" || head === "cls") { const cls = [...defs].reverse().find((d) => d.kind === "class" && d.from < at.from); const hit = cls && chain.length === 1 && (await this.inFile(path, name, cls.name) ?? await this.pyParent(path, text, cls, name)); if (hit) return found(hit) as Answer; }
        const whole = chain.join("."), i = imports.find((x) => x.local === whole) ?? imports.find((x) => x.local === head);
        if (i) {
          const rest = i.local === whole ? [] : chain.slice(1), module = i.name ? `${i.module}${i.module.endsWith(".") ? "" : "."}${i.name}` : i.module, f = await pythonFile([module, ...rest].join("."), path, this.env);
          if (f) { const hit = await this.pyWithin(f, name); if (hit) return found(hit) as Answer; }
          const src = i.name ? await pythonFile(i.module, path, this.env) : null, cls = src && i.name ? await this.pyWithin(src, i.name) : null, hit = cls && await this.inFile(cls.path, name, cls.def.name);
          if (hit) return found(hit) as Answer;
          if (!f && !src) return { kind: "none", name, why: { package: i.module } };
        }
        const cls = defs.find((d) => d.name === chain.at(-1) && d.kind === "class"), own = cls && await this.inFile(path, name, cls.name);
        if (own) return found(own) as Answer;
      } else if (!dotted) {
        const top = defs.filter((d) => d.name === name && !d.owner && !d.local), own = top.find((d) => d.kind !== "variable") ?? top[0];
        if (own) return this.one(name, spot, path, text, own);
        const i = imports.find((x) => x.local === name || (!x.name && x.local.split(".")[0] === name && x.local !== "*"));
        if (i) {
          const f = await pythonFile(i.module, path, this.env), hit = f && i.name ? await this.pyWithin(f, i.name) : null;
          if (hit) return found(hit) as Answer;
          const sub = i.name ? await pythonFile(`${i.module}${i.module.endsWith(".") ? "" : "."}${i.name}`, path, this.env) : null;
          if (sub ?? f) return { kind: "file", path: (sub ?? f) as string };
          return { kind: "none", name, why: { package: i.module } };
        }
        for (const star of imports) if (star.local === "*") { const f = await pythonFile(star.module, path, this.env), hit = f && await this.pyWithin(f, name); if (hit) return found(hit) as Answer; }
      }
    } else {
      const inner = !dotted ? nearby(masked, at.from, name, family) : null;
      if (inner !== null) return this.one(name, { ...spot, pos: at.from }, path, text, { from: inner, kind: "variable" });
    }
    if (family === "go") {
      const [head] = chain, i = dotted && chain.length === 1 ? imports.find((x) => x.local === head) : undefined;
      if (i || !dotted) {
        const files = await goFiles(i ? i.module : null, path, this.env);
        if (i && !files.length) return { kind: "none", name, why: { package: i.module } };
        for (const f of [...files].sort((a, b) => Number(b === path) - Number(a === path) || Number(a.endsWith("_test.go")) - Number(b.endsWith("_test.go")))) { const hit = await this.inFile(f, name); if (hit && !hit.def.owner) return found(hit) as Answer; }
      }
    }
    if (family === "java") {
      if (!dotted) {
        const own = defs.filter((d) => d.name === name && !d.weak), one = own[0];
        if (one && new Set(own.map((d) => d.owner)).size === 1) return this.one(name, spot, path, text, one);
        const i = imports.find((x) => x.local === name), dir = path.slice(0, path.lastIndexOf("/") + 1);
        const f = i ? await javaFile(i.module, this.env) : /^[A-Z]/.test(name) && await this.env.has(`${dir}${name}.java`) ? `${dir}${name}.java` : null, hit = f && await this.inFile(f, name);
        if (hit) return found(hit) as Answer;
        if (i) return { kind: "none", name, why: { package: i.module } };
      } else if (chain.at(-1) === "this") { const own = defs.find((d) => d.name === name); if (own) return this.one(name, spot, path, text, own); }
    }
    if (family === "c" && !dotted) {
      const own = defs.find((d) => d.name === name && !d.weak && !d.owner);
      if (own) return this.one(name, spot, path, text, own);
      // What the headers it includes only promise is written out somewhere else, which the folder's list knows better.
      for (const i of imports) { const f = await cFile(i.module, path, this.env), hit = f && await this.inFile(f, name); if (hit && !hit.def.weak) return found(hit) as Answer; }
    }
    if (GIVEN_IN[family]?.has(name) && !defs.some((d) => d.name === name)) return { kind: "none", name, why: "language" };
    const owner = dotted ? chain.at(-1) : undefined, typed = owner && /^[a-z_]/.test(owner) ? typeBefore(masked, at.from, owner, family) : owner;
    const all = (await this.env.known(name, family)).filter((h) => !h.local || h.path === path);
    const members = all.filter((h) => h.owner), tops = all.filter((h) => !h.owner), mine = typed ? members.filter((h) => h.owner === typed) : [];
    const list = mine.length ? mine : dotted ? (members.length ? members : tops) : tops.length ? tops : members;
    const given = dotted && !mine.length && (isGivenMember(name) || GIVEN_MEMBERS.has(name));
    if (!list.length && given) return { kind: "none", name, why: "language" };
    return this.choose(name, spot, list, given ? false : dotted && !mine.length ? "near" : true);
  }

  private async pyWithin(path: string, name: string, hops = 0): Promise<Thing | null> {
    const own = await this.inFile(path, name);
    if (own && !own.def.owner) return own;
    const text = await this.env.read(path);
    if (text === null || hops > 6) return null;
    for (const i of importsOf(text, "py")) if (i.local === name || i.local === "*") { const f = await pythonFile(i.module, path, this.env), hit = f && f !== path ? await this.pyWithin(f, i.name ?? name, hops + 1) : null; if (hit) return hit; }
    return null;
  }
  private async pyParent(path: string, text: string, cls: Def, name: string, hops = 0): Promise<Thing | null> {
    const from = /^\s*\(([^)]*)\)/.exec(mask(text, "py").slice(cls.from + cls.name.length, cls.from + cls.name.length + 400))?.[1] ?? "";
    for (const m of from.matchAll(/(?<![\w.=])([A-Za-z_]\w*)(?!\s*=)/g)) {
      if (!m[1] || hops > 4) continue;
      const own = await this.inFile(path, m[1]) ?? await this.pyWithin(path, m[1]);
      if (!own) continue;
      const hit = await this.inFile(own.path, name, own.def.name) ?? await this.pyParent(own.path, own.text, own.def, name, hops + 1);
      if (hit) return hit;
    }
    return null;
  }

  private async rust(spot: Spot, masked: string, at: { name: string; from: number; to: number }, imports: Import[], chain: string[], declared: boolean): Promise<Answer | null> {
    const { path, text } = spot, { name } = at;
    if (declared) { const f = await rustFile(["self", name], path, this.env); return f && f.file !== path ? { kind: "file", path: f.file } : { kind: "none", name, why: "file" }; }
    const go = async (segs: string[], from: string, hops = 0): Promise<Answer | null> => {
      const f = await rustFile(segs, from, this.env);
      if (!f) return null;
      if (!f.rest.length) return { kind: "file", path: f.file };
      const last = f.rest.at(-1) ?? "", owner = f.rest.length > 1 ? f.rest.at(-2) : undefined, hit = await this.inFile(f.file, last, owner) ?? (owner ? null : await this.inFile(f.file, last));
      if (hit) return this.one(last, spot, hit.path, hit.text, hit.def);
      // Passed on: `pub use a::b::Name;` or `pub use a::*;`.
      const there = await this.env.read(f.file);
      if (there === null || hops > 6) return null;
      const [head = ""] = f.rest;
      for (const i of importsOf(there, "rust")) if (i.local === head || i.local === "*") { const p = i.module.split("::").filter(Boolean), next = i.local === "*" ? [...p, ...f.rest] : [...p, i.name ?? "", ...f.rest.slice(1)], a = await go(next, f.file, hops + 1); if (a) return a; }
      return null;
    };
    // Inside a `use`: the path up to and with this word.
    const use = imports.find((i) => i.at === at.from);
    if (use) { const p = [...use.module.split("::").filter(Boolean), name], a = await go(p, path); return a ?? { kind: "none", name, why: { package: p[0] ?? name } }; }
    if (!chain.length) {
      if (nearby(masked, at.from, name, "rust") !== null) return null;
      const own = defsIn(path, text, masked).filter((d) => d.name === name && !d.owner), best = own.find((d) => !d.weak) ?? own[0];
      if (best && !best.weak) return this.one(name, spot, path, text, best);
      const i = imports.find((x) => x.local === name);
      if (i) { const p = [...i.module.split("::").filter(Boolean), i.name ?? name]; return await go(p, path) ?? { kind: "none", name, why: { package: p[0] ?? name } }; }
      for (const g of imports) if (g.local === "*") { const a = await go([...g.module.split("::").filter(Boolean), name], path); if (a && a.kind === "at") return a; }
      return null;
    }
    if (!/::\s*$/.test(masked.slice(Math.max(0, at.from - 10), at.from))) {
      if (chain.length === 1 && chain[0] === "self") { const own = await this.inFile(path, name, implAround(masked, at.from) ?? undefined); if (own?.def.owner) return this.one(name, spot, own.path, own.text, own.def); }
      return null;
    }
    const segs = chain.map((s) => s.replace(/::<.*$|\(\)$/g, "")), [head = ""] = segs;
    if (head === "Self") { const own = await this.inFile(path, name, implAround(masked, at.from) ?? undefined); return own ? this.one(name, spot, own.path, own.text, own.def) : null; }
    const i = imports.find((x) => x.local === head), a = await go(i ? [...i.module.split("::").filter(Boolean), i.name ?? head, ...segs.slice(1), name] : [...segs, name], path);
    if (a) return a;
    const own = segs.length === 1 ? await this.inFile(path, name, head) : null;
    return own ? this.one(name, spot, own.path, own.text, own.def) : i ? { kind: "none", name, why: { package: i.module.split("::")[0] ?? head } } : null;
  }
}

/** Where `name` is a key of the braces that open at `open`, or -1. */
function keyAt(masked: string, open: number, name: string): number {
  const end = pastBracket(masked, open);
  for (let i = open + 1, start = true; i < end - 1; i++) {
    const c = masked[i] ?? "";
    if (start) {
      const k = /^\s*(?:readonly\s+|async\s+(?=[\w$*])|[gs]et\s+(?=[\w$]))*\*?\s*([\w$]+)\s*(?=[?:(,;}=<\n])/.exec(masked.slice(i, i + 300));
      if (k?.[1] === name) return i + k[0].trimEnd().length - name.length;
      start = false;
    }
    if (c === "(" || c === "[" || c === "{") i = pastBracket(masked, i) - 1;
    else if (c === "," || c === ";" || c === "\n") start = true;
  }
  return -1;
}

/** What containers and texts of other languages have: as in `isGivenMember`, one place of that name proves nothing. */
const GIVEN_MEMBERS = new Set("get set len iter iter_mut into_iter map collect unwrap unwrap_or unwrap_or_else unwrap_or_default expect clone push pop insert remove contains is_empty is_some is_none is_ok is_err as_ref as_mut as_str to_string to_owned into from ok err and_then or_else map_err filter find next take append extend add size equals hashCode toString items keys values update format split strip join startswith endswith lower upper replace read write close open Error String begin end push_back c_str data empty clear find count length".split(" "));

/** The smallest piece of the tree at the position: the one that starts there wins over the one that ends there, if it is a name. */
function leafAt(tree: Tree, pos: number, text: string): Node | null {
  const down = (n: Node, side: number): Node => { for (let c = n.firstChild; c; c = c.nextSibling) if (side > 0 ? c.from <= pos && c.to > pos : c.from < pos && c.to >= pos) return down(c, side); return n; };
  const right = down(tree.topNode, 1), left = down(tree.topNode, -1);
  const name = (n: Node): boolean => !n.firstChild && /^#?[\p{L}\p{N}_$]+$/u.test(text.slice(n.from, n.to)) && /Name|Definition|Identifier/.test(n.name);
  const said = (n: Node): boolean => /String|AttributeValue|Comment/.test(n.name);
  return name(right) ? right : name(left) ? left : said(right) ? right : said(left) ? left : null;
}
const siblingString = (n: Node): Node | null => { for (let c = n.nextSibling; c; c = c.nextSibling) if (c.name === "String") return c; return null; };
const blankAt = (text: string, n: { from: number; to: number }): string => text.slice(0, n.from) + " ".repeat(n.to - n.from) + text.slice(n.to);
/** `a as b`: the word at `n` is the first half of the import that makes `b`. */
const between = (b: Binding, n: Node, text: string): boolean => /^\s+as\s+$/.test(text.slice(n.to, b.from));
/** `const { a } = require("./x")`. */
function requiredFrom(text: string, b: Binding): { module: string; name: string } | null {
  if (b.kind !== "constant" && b.kind !== "variable") return null;
  const m = /^[^;=]*=\s*(?:await\s+)?(?:require|import)\(\s*(["'])([^"'\n]+)\1\s*\)/.exec(text.slice(b.from, b.from + 600));
  if (!m?.[2]) return null;
  const line = text.slice(Math.max(0, b.from - 60), b.from), key = /([\w$]+)\s*:\s*$/.exec(line)?.[1];
  return { module: m[2], name: b.short ? b.name : key ?? "*" };
}
/** The type a Rust `impl` block around a position is for. */
function implAround(masked: string, pos: number): string | null {
  let best: string | null = null;
  for (const m of masked.slice(0, pos).matchAll(/^[ \t]*(?:unsafe[ \t]+)?impl\b[^{;]*\{/gm)) if (pastBracket(masked, m.index + m[0].length - 1) > pos) { const head = m[0].replace(/^[ \t]*(?:unsafe[ \t]+)?impl\s*(?:<(?:[^<>]|<[^<>]*>)*>)?/, "").split(/\bwhere\b/)[0] ?? "", to = /\bfor\s+([\s\S]*)/.exec(head)?.[1] ?? head; best = /^[\s&]*(?:\w+::)*(\w+)/.exec(to)?.[1] ?? null; }
  return best;
}
/** The type a variable is written with just before: `name: Type`, `Type name`, `name = Type(`, `let name = Type::new(`. */
function typeBefore(masked: string, pos: number, name: string, family: Family): string | undefined {
  const at = nearby(masked, pos, name, family);
  if (at === null) return undefined;
  const after = masked.slice(at + name.length, at + name.length + 200), before = masked.slice(Math.max(0, at - 120), at);
  if (family === "rust") return /^\s*:\s*&?\s*(?:'\w+\s+)?(?:mut\s+)?(?:\w+::)*([A-Z]\w*)/.exec(after)?.[1] ?? /^\s*=\s*(?:\w+::)*([A-Z]\w*)(?:::|\s*\{)/.exec(after)?.[1];
  if (family === "py") return /^\s*:\s*["']?(?:\w+\.)*([A-Z]\w*)/.exec(after)?.[1] ?? /^\s*=\s*(?:\w+\.)*([A-Z]\w*)\(/.exec(after)?.[1];
  if (family === "go") return /^(?:\s*,\s*\w+)*\s+\*?(?:\w+\.)?([A-Z]\w*)/.exec(after)?.[1] ?? /^\s*:=\s*&?(?:\w+\.)?([A-Z]\w*)\{/.exec(after)?.[1];
  return /([A-Za-z_]\w*)(?:<[^<>;]*>)?\s*[*&]*\s*$/.exec(before)?.[1];
}
