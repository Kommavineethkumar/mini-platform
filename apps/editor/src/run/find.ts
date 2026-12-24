// Run and fix (Labs, `labsRun`): what in a file can run by itself, and on which line (pure). JavaScript, Rust and package.json
// are read from their syntax trees; Python, Go and make files by rules that skip strings and comments. A name that is only
// known when the test runs is not guessed: such a test has no mark of its own, and the group around it still has one.
import type { syntaxTree } from "@codemirror/language";
import type { RunKind } from "./kind";
import { ANY, hasHidden } from "./quote";

export type Tree = ReturnType<typeof syntaxTree>;
type SyntaxNode = Tree["topNode"];

/** What to run, before it is known which program runs it (plan.ts). */
export type Spec =
  /** `names`: from the outermost group to the test itself, `ANY` where a part is only known at run time. `alone`: nothing else in the file has its own name. */
  | { by: "js"; names: string[]; group: boolean; alone: boolean }
  /** `loose`: the attribute makes several tests of one function, so the name is where theirs starts. */
  | { by: "rust"; mods: string[]; name: string | null; loose: boolean }
  | { by: "rust-main" }
  | { by: "python"; parts: string[] }
  | { by: "go"; name: string }
  | { by: "npm" | "make" | "just"; name: string };
export interface Target {
  /** The same thing keeps its id while the file is edited: what it is and its names, never its line. */
  id: string;
  /** What a person calls it: a test, a group of tests, a script. */
  what: "test" | "group" | "script" | "program";
  name: string;
  /** Where it starts, and where its code ends. */
  from: number; to: number;
  spec: Spec;
}
/** More than this many marks and the file is generated: the rest go without. */
export const TARGETS_MAX = 2_000;

const isTestFile = (path: string): boolean => /[._](?:test|spec|e2e)\.[cm]?[jt]sx?$/.test(path) || /(?:^|\/)__tests__\//.test(path);

const LIBRARY = /(?:from|require\(|import)\s*["'](?:vitest|@jest\/globals|node:test|bun:test|@playwright\/test)["']/;

/** `parse` is the language's own parser, for the kinds that have one. */
export function findTargets(path: string, kind: RunKind, text: string, parse?: (text: string) => Tree): Target[] {
  const found = kind === "js" ? (isTestFile(path) || LIBRARY.test(text)) && parse ? javascript(text, parse(text)) : []
    : kind === "rust" ? (parse ? rust(text, parse(text), path) : [])
      : kind === "npm" ? (parse ? scripts(text, parse(text)) : [])
        : kind === "python" ? python(text)
          : kind === "go" ? go(text)
            : kind === "make" ? makefile(text)
              : kind === "just" ? justfile(text) : [];
  // The same name twice is two marks and two ids; what runs is what the runner makes of the name.
  const times = new Map<string, number>(), out: Target[] = [];
  let line = -1;
  for (const t of found.sort((a, b) => a.from - b.from)) {
    const start = text.lastIndexOf("\n", t.from - 1) + 1;
    if (start === line) continue; // one mark for one line: the outer one
    line = start;
    const n = (times.get(t.id) ?? 0) + 1;
    times.set(t.id, n);
    out.push({ ...t, from: start, id: n > 1 ? `${t.id}#${n}` : t.id });
    if (out.length >= TARGETS_MAX) break;
  }
  return out;
}

// ------------------------------------------------------------------ JavaScript and TypeScript

const GROUPS = new Set(["describe", "suite", "context"]), TESTS = new Set(["it", "test"]);
const ALSO = new Set(["only", "each", "for", "concurrent", "sequential", "fails", "failing", "runIf", "skipIf", "describe", "serial", "parallel", "shuffle"]);

/** `test.only.each(…)` → what it makes, or null when it is no test, or one that is switched off. */
function called(node: SyntaxNode, text: string): { group: boolean; each: boolean } | null {
  const props: string[] = [];
  let n: SyntaxNode | null = node;
  while (n && n.name !== "VariableName") {
    if (n.name === "MemberExpression") { const p = n.lastChild; if (p?.name !== "PropertyName") return null; props.push(text.slice(p.from, p.to)); }
    else if (n.name !== "CallExpression" && n.name !== "TaggedTemplateExpression" && n.name !== "InstantiationExpression") return null;
    n = n.firstChild;
  }
  if (!n) return null;
  const root = text.slice(n.from, n.to);
  if (!(GROUPS.has(root) || TESTS.has(root)) || props.some((p) => !ALSO.has(p))) return null;
  return { group: GROUPS.has(root) || props.includes("describe"), each: props.includes("each") || props.includes("for") };
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };
/** What a string says once its escapes are read. A NUL in a name reads as a part that is not known, which is right for a pattern. */
export function cooked(raw: string): string {
  return raw.replace(/\\(?:u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|\r?\n|([\s\S]))/g, (_all, long?: string, four?: string, two?: string, one?: string) => {
    const code = long ?? four ?? two;
    if (code !== undefined) { const n = Number.parseInt(code, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ANY; }
    return one === undefined ? "" : ESCAPES[one] ?? one;
  });
}

function literal(node: SyntaxNode | null, text: string, each: boolean): string | null {
  if (!node) return null;
  let s: string;
  if (node.name === "String") s = cooked(text.slice(node.from + 1, node.to - 1));
  else if (node.name === "TemplateString") {
    s = "";
    let at = node.from + 1;
    for (let c = node.firstChild; c; c = c.nextSibling) if (c.name === "Interpolation") { s += cooked(text.slice(at, c.from)) + ANY; at = c.to; }
    s += cooked(text.slice(at, node.to - 1));
  } else return null;
  // `%s` and `$name` stand for the row of the table the test runs with.
  return each ? s.replace(/%[a-zA-Z#$%]|\$[\w.]+/g, ANY) : s;
}

/** As a person reads it: on one line, with nothing in it that can't be seen, and not longer than a tab or a list can show. */
const shown = (name: string): string => {
  const plain = [...name.replaceAll(ANY, "…").replace(/\s+/g, " ")].filter((c) => !hasHidden(c)).join("").trim();
  return plain.length > 200 ? `${plain.slice(0, 199)}…` : plain;
};

function javascript(text: string, tree: Tree): Target[] {
  const out: Target[] = [], groups: { to: number; name: string }[] = [];
  tree.iterate({ enter: (ref) => {
    if (ref.name !== "CallExpression") return;
    const node = ref.node, callee = node.firstChild, args = node.lastChild;
    if (!callee || args?.name !== "ArgList") return;
    const call = called(callee, text);
    if (!call) return;
    const first = args.firstChild?.nextSibling ?? null, more = first?.nextSibling?.nextSibling;
    if (!first || !more || more.name === ")") return; // `test.each(rows)`, or a test still to be written
    while (groups.length && (groups[groups.length - 1]?.to ?? 0) <= node.from) groups.pop();
    const name = literal(first, text, call.each);
    const names = [...groups.map((g) => g.name), name ?? ANY];
    if (call.group) groups.push({ to: node.to, name: name ?? ANY });
    if (!name?.replaceAll(ANY, "").trim()) return;
    out.push({ id: `${call.group ? "g" : "t"}:${names.join("\u0001")}`, what: call.group ? "group" : "test", name: shown(name), from: node.from, to: node.to, spec: { by: "js", names, group: call.group, alone: true } });
  } });
  const times = new Map<string, number>(), own = (t: Target) => (t.spec.by === "js" ? t.spec.names[t.spec.names.length - 1] ?? "" : "");
  for (const t of out) times.set(own(t), (times.get(own(t)) ?? 0) + 1);
  for (const t of out) if (t.spec.by === "js") t.spec.alone = times.get(own(t)) === 1 && !own(t).includes(ANY);
  return out;
}

// ------------------------------------------------------------------ Rust

function rust(text: string, tree: Tree, path: string): Target[] {
  const out: Target[] = [];
  const name = (n: SyntaxNode) => { const b = n.getChild("BoundIdentifier"); return b ? text.slice(b.from, b.to).replace(/^r#/, "") : ""; };
  /** Whether anything in `parent` is a test. */
  const walk = (parent: SyntaxNode, mods: string[]): boolean => {
    let any = false;
    for (let c = parent.firstChild; c; c = c.nextSibling) {
      // An item with attributes is inside them.
      const attrs: string[] = [];
      let item: SyntaxNode | null = c;
      if (c.name === "AttributeItem") {
        for (let a = c.firstChild; a; a = a.nextSibling) if (a.name === "Attribute") attrs.push(/^#?\s*\[\s*([\w:\s]+)/.exec(text.slice(a.from, a.to))?.[1]?.replace(/\s/g, "") ?? "");
        item = c.lastChild;
      }
      if (item?.name === "ModItem") {
        const body = item.getChild("DeclarationList"), called = name(item);
        if (!body || !called) continue;
        const at = out.length;
        if (walk(body, [...mods, called])) {
          any = true;
          out.splice(at, 0, { id: `g:${[...mods, called].join("::")}`, what: "group", name: called, from: item.from, to: item.to, spec: { by: "rust", mods: [...mods, called], name: null, loose: false } });
        }
      } else if (item?.name === "FunctionItem") {
        const fn = name(item), last = attrs.map((a) => a.split("::").pop() ?? "");
        if (fn && last.some((a) => a === "test" || a === "rstest" || a === "test_case")) {
          any = true;
          out.push({ id: `t:${[...mods, fn].join("::")}`, what: "test", name: fn, from: item.from, to: item.to, spec: { by: "rust", mods, name: fn, loose: last.some((a) => a === "rstest" || a === "test_case") } });
        } else if (fn === "main" && !mods.length && /(?:^|\/)(?:src\/main|(?:src\/bin|examples)\/(?:[^/]+|[^/]+\/main))\.rs$/.test(path)) {
          out.push({ id: "main", what: "program", name: "main", from: item.from, to: item.to, spec: { by: "rust-main" } });
        }
      }
    }
    return any;
  };
  walk(tree.topNode, []);
  return out;
}

// ------------------------------------------------------------------ package.json

function scripts(text: string, tree: Tree): Target[] {
  const said = (n: SyntaxNode | null): string | null => { try { const v: unknown = n && JSON.parse(text.slice(n.from, n.to)); return typeof v === "string" ? v : null; } catch { return null; } };
  const out: Target[] = [];
  for (const p of tree.topNode.getChild("Object")?.getChildren("Property") ?? []) {
    if (said(p.firstChild) !== "scripts") continue;
    for (const s of p.getChild("Object")?.getChildren("Property") ?? []) {
      const name = said(s.firstChild);
      if (name && s.lastChild?.name === "String") out.push({ id: `s:${name}`, what: "script", name, from: s.from, to: s.to, spec: { by: "npm", name } });
    }
  }
  return out;
}

// ------------------------------------------------------------------ Python

const blank = (s: string) => s.replace(/[^\n]/g, " ");
/** The text with every string and comment blanked out, the same length. */
export const maskPython = (text: string): string => text.replace(/"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'''(?:\\[\s\S]|[^\\])*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|#[^\n]*/g, blank);

function python(text: string): Target[] {
  const code = maskPython(text), out: Target[] = [], classes: { indent: number; name: string; tests: boolean }[] = [];
  const open: { indent: number; target: Target }[] = [];
  /** How far in the function is whose body this is: what is defined in there is not a test. */
  let body: number | null = null;
  let at = 0, depth = 0, end = 0;
  for (const line of code.split("\n")) {
    const from = at, inside = depth > 0;
    at += line.length + 1;
    for (const ch of line) { if ("([{".includes(ch)) depth++; else if (")]}".includes(ch) && depth > 0) depth--; }
    if (inside) { end = from + line.length; continue; }
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    for (let o = open[open.length - 1]; o && o.indent >= indent; o = open[open.length - 1]) { o.target.to = end; open.pop(); }
    if (body !== null && indent <= body) body = null;
    while (classes.length && (classes[classes.length - 1]?.indent ?? 0) >= indent) classes.pop();
    end = from + line.length;
    const add = (id: string, what: Target["what"], name: string, spec: Spec) => { const target: Target = { id, what, name, from, to: text.length, spec }; out.push(target); open.push({ indent, target }); };
    const c = /^\s*class\s+([^\W\d]\w*)\s*(?:\(([^)]*))?/u.exec(line), f = /^\s*(?:async\s+)?def\s+(test\w*)\s*[([]/u.exec(line);
    const outer = classes[classes.length - 1], hidden = body !== null;
    if (body === null && /^\s*(?:async\s+)?def\b/.test(line)) body = indent;
    if (hidden) continue;
    if (c?.[1] && (outer || indent === 0)) {
      const yes = (!outer || outer.tests) && (/^Test/.test(c[1]) || /\w*TestCase\b/.test(c[2] ?? ""));
      const parts = [...classes.map((k) => k.name), c[1]];
      classes.push({ indent, name: c[1], tests: yes });
      if (yes) add(`g:${parts.join("::")}`, "group", c[1], { by: "python", parts });
    } else if (f?.[1] && (outer ? outer.tests : indent === 0)) {
      const parts = [...classes.map((k) => k.name), f[1]];
      add(`t:${parts.join("::")}`, "test", f[1], { by: "python", parts });
    }
  }
  for (const o of open) o.target.to = end;
  return out;
}

// ------------------------------------------------------------------ Go, make and just

const maskGo = (text: string) => text.replace(/`[^`]*(?:`|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, blank);

function go(text: string): Target[] {
  const code = maskGo(text), out: Target[] = [];
  for (const m of code.matchAll(/^func ((?:Test|Fuzz|Example)(?![\p{Ll}])[\p{L}\p{N}_]*)\(/gmu)) {
    const from = m.index, name = m[1] ?? "", close = code.indexOf("\n}", from);
    if (name !== "TestMain") out.push({ id: `t:${name}`, what: "test", name, from, to: close < 0 ? text.length : close + 2, spec: { by: "go", name } });
  }
  return out;
}

/** The lines a recipe owns: the ones under it that are indented, or empty between those. */
function recipeEnd(text: string, from: number): number {
  let end = text.indexOf("\n", from);
  if (end < 0) return text.length;
  for (let at = end + 1; at < text.length; ) {
    const stop = text.indexOf("\n", at), line = text.slice(at, stop < 0 ? text.length : stop);
    if (line.trim() && !/^\s/.test(line)) break;
    if (line.trim()) end = at + line.length;
    if (stop < 0) break;
    at = stop + 1;
  }
  return end;
}

function makefile(text: string): Target[] {
  const out: Target[] = [];
  let at = 0, joined = false, define = false;
  for (const line of text.split("\n")) {
    const from = at, more = joined;
    at += line.length + 1;
    joined = line.trimEnd().endsWith("\\");
    if (/^\s*define\b/.test(line)) define = true;
    else if (/^\s*endef\b/.test(line)) define = false;
    if (more || define) continue;
    // The first target of a rule; not a pattern rule, a variable, a special target, or a name make reads as an option.
    const m = /^([A-Za-z0-9_][\w./+@-]*)(?:[ \t]+[\w./+@-]+)*[ \t]*::?(?!=|:=)([^=]*)$/.exec(line.replace(/\s*[#;].*$/, "").trimEnd());
    if (m?.[1]) out.push({ id: `s:${m[1]}`, what: "script", name: m[1], from, to: recipeEnd(text, from), spec: { by: "make", name: m[1] } });
  }
  return out;
}

function justfile(text: string): Target[] {
  const out: Target[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    const from = at;
    at += line.length + 1;
    const m = /^@?([A-Za-z_][\w-]*)((?:[ \t]+[^:]*)?):(?!=)/.exec(line);
    if (!m?.[1] || /^(?:set|alias|export|import|mod)$/.test(m[1])) continue;
    // A recipe that must be given something can't be run by a press.
    const needs = (m[2] ?? "").replace(/=\s*(?:"[^"]*"|'[^']*'|[^\s]+)/g, "=").trim().split(/\s+/).filter(Boolean);
    if (needs.some((p) => !p.includes("=") && !p.startsWith("*"))) continue;
    out.push({ id: `s:${m[1]}`, what: "script", name: m[1], from, to: recipeEnd(text, from), spec: { by: "just", name: m[1] } });
  }
  return out;
}
